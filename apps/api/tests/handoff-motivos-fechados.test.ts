import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  EMERGENCY_REASON_CODE,
  migrate,
  OPEN_HANDOFF_PENDENCY_SQL,
  POLICY_EXCEPTION_REASON_CODE,
} from '@pulso/database';
import { pushPayloadFor } from '../src/notifications/worker.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  FITTING_FIXED_TEXTS,
  HANDOFF_CUSTOMER_MESSAGES,
  quoteRequestSummary,
  RejectedDecisionError,
  validateSalesDecision,
  waitingMessageForSubject,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback, SALES_FALLBACK_REPLY } from '../src/sales/fallback.js';
import { handoffPendencyForDecision, openHandoffPendency } from '../src/sales/handoff.js';
import type { ClaimedSalesJob } from '@pulso/database';

/**
 * Issues #457 e #458: estilo nunca vira Handoff; Handoff só por motivo fechado,
 * com mensagem fixa e Pendência do tipo certo.
 */

const job = {
  id: randomUUID(),
  tenantId: 'a6300000-0000-4000-8000-000000000777',
  conversationId: randomUUID(),
  phoneNumberId: 'w-fechados',
  latestExternalMessageId: 'wamid.fechados.1',
  generation: 1,
} as unknown as ClaimedSalesJob;

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: job.tenantId, name: 'Empresa Fechada' },
    contact: { name: null, relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento NR-17 para equipes.' },
    contact_memory: [],
    approved_sources: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Oi',
        sent_at: new Date().toISOString(),
        interaction: null,
        media: null,
      },
    ],
    missing_required_fields: [],
    quote_state: null,
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

function decision(
  overrides: Partial<SalesTurnDecision> & {
    handoff?: Partial<SalesTurnDecision['handoff']>;
  } = {},
): SalesTurnDecision {
  const { handoff: handoffOverride, ...rest } = overrides;
  return {
    reply_parts: ['Oi! Tudo bem? Me conta o que você precisa'],
    intent: 'GREETING',
    commercial_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Cliente cumprimentou.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Continuar a conversa.',
    proposed_action: 'REPLY_ONLY',
    memory_updates: [],
    opportunity_updates: [],
    ...rest,
    handoff: { requested: false, reason: null, ...handoffOverride },
  };
}

describe('estilo nunca vira Handoff (#457)', () => {
  it.each(['period_heavy_bubble', 'high_customer_repetition'])(
    'envia a resposta reparada com %s, sem Pendência e sem Handoff',
    async (warning) => {
      const reply =
        warning === 'period_heavy_bubble'
          ? 'Poxa, entendo. A gente olha com calma. Me manda uma foto. Aí eu vejo pra você.'
          : 'Tenho uma transportadora com doze funcionarios e preciso de um treinamento de seguranca do trabalho para a equipe';
      let calls = 0;
      const customerBody =
        warning === 'high_customer_repetition'
          ? 'Tenho uma transportadora com doze funcionarios e preciso de treinamento de seguranca do trabalho'
          : 'Oi, tudo bem?';
      const accepted = await acceptSalesDecision(
        async () => {
          calls += 1;
          return decision({ reply_parts: [reply] });
        },
        context({
          recent_messages: [
            {
              direction: 'INBOUND',
              body: customerBody,
              sent_at: new Date().toISOString(),
              interaction: null,
              media: null,
            },
          ],
        }),
      );

      expect(calls).toBe(1);
      expect(accepted.decision.proposed_action).toBe('REPLY_ONLY');
      expect(accepted.styleWarnings).toContain(warning);
      expect(handoffPendencyForDecision(accepted.decision, job)).toBeNull();
      expect(accepted.decision.reply_parts.length).toBeLessThanOrEqual(2);
    },
  );

  it('não exporta mais o aviso genérico que o cliente recebia', async () => {
    const decisionModule = await import('../src/sales/decision.js');
    expect('HANDOFF_CUSTOMER_NOTICE' in decisionModule).toBe(false);
  });

  it('continua barrando preço inventado', () => {
    expect(() =>
      validateSalesDecision(decision({ reply_parts: ['Fica R$ 500,00.'] }), context()),
    ).toThrow(RejectedDecisionError);
    expect(rejectedDecisionFallback(context()).proposed_action).not.toBe('HANDOFF');
  });
});

describe('Handoff só por motivos fechados (#458)', () => {
  it.each([
    [
      'CUSTOMER_ASKED_PERSON',
      HANDOFF_CUSTOMER_MESSAGES.PERSON,
      'HUMAN_REQUEST',
      'Cliente pediu para falar com uma pessoa',
    ],
    [
      'COMPLAINT_OR_REFUND',
      FITTING_FIXED_TEXTS.COMPLAINT,
      'HUMAN_REQUEST',
      'Cliente fez reclamação, pediu reembolso ou ameaçou cancelar',
    ],
    [
      'PAID_RESCHEDULE_OR_CANCEL',
      HANDOFF_CUSTOMER_MESSAGES.PERSON,
      'HUMAN_REQUEST',
      'Cliente quer remarcar ou cancelar depois do pagamento',
    ],
    [
      'COMMERCIAL_POLICY_EXCEPTION',
      HANDOFF_CUSTOMER_MESSAGES.CONDITION,
      'HUMAN_REQUEST',
      'Condição fora da política comercial',
    ],
    [
      // A fala do modelo que passa nas travas fica; a Pendência é a mesma.
      'UNANSWERED_QUESTION',
      'Texto livre do modelo',
      'UNANSWERED_QUESTION',
      'Pergunta sem resposta',
    ],
  ] as const)(
    'motivo %s usa a própria mensagem e a Pendência fixa',
    (reasonCode, message, kind, reason) => {
      const accepted = validateSalesDecision(
        decision({
          proposed_action: 'HANDOFF',
          reply_parts: ['texto livre do modelo'],
          handoff: {
            requested: true,
            reason: 'motivo do dono',
            reason_code: reasonCode,
          },
        }),
        context({
          recent_messages: context().recent_messages.map((inbound) => ({
            ...inbound,
            body: 'Quero falar com uma pessoa',
          })),
        }),
      );

      expect(accepted.reply_parts).toEqual([message]);
      expect(handoffPendencyForDecision(accepted, job)).toMatchObject({
        kind,
        reasonCode: reason,
      });
    },
  );

  it('comprovante usa o texto do fluxo do Pix e o orçamento fora do catálogo a fila de orçamento', () => {
    const receipt = validateSalesDecision(
      decision({
        proposed_action: 'HANDOFF',
        reply_parts: ['texto livre'],
        handoff: { requested: true, reason: 'comprovante', reason_code: 'PAYMENT_RECEIPT' },
      }),
      context(),
    );
    expect(receipt.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.RECEIPT]);
    // Sem alvo do fluxo do Pix, a conferência do comprovante é a Pendência do
    // turno; com o registro da mensagem, ela não duplica.
    expect(handoffPendencyForDecision(receipt, job)).toMatchObject({
      kind: 'PAYMENT_VERIFICATION',
      reasonCode: 'Cliente enviou comprovante para conferir',
      requiredPermission: 'APROVAR_PAGAMENTOS',
    });
    expect(
      handoffPendencyForDecision(receipt, job, undefined, { paymentVerificationOpened: true }),
    ).toBeNull();

    const quote = validateSalesDecision(
      decision({
        proposed_action: 'HANDOFF',
        reply_parts: ['texto livre'],
        handoff: { requested: true, reason: 'orçamento', reason_code: 'UNCATALOGUED_QUOTE' },
      }),
      context(),
    );
    expect(quote.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    // O orçamento abre QUOTE_REQUEST pelo fluxo do orçamento.
    expect(
      handoffPendencyForDecision(quote, job, undefined, { quoteRequestOpened: true }),
    ).toBeNull();
    // Sem pedido aberto no turno (o mesmo escopo já foi enviado), o aviso ainda
    // promete um retorno: o dono recebe a Pendência (jornada real de 09/12/2026).
    expect(handoffPendencyForDecision(quote, job)).toMatchObject({
      kind: 'HUMAN_REQUEST',
      dedupeKey: job.conversationId,
      reasonCode: 'Orçamento de algo fora do catálogo',
      requiredPermission: 'ASSUMIR_CHAT',
    });
  });

  it('só repete o valor de um orçamento depois que o dono aprova (#461)', () => {
    const approved = context({
      approved_quote: {
        amountCents: 200_000,
        conditions: 'Entrada de 50% no Pix e o restante na entrega.',
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    const withValue = (text: string) =>
      decision({
        reply_parts: [text],
        proposed_action: 'REPLY_ONLY',
      });

    expect(
      validateSalesDecision(
        withValue('Consegui confirmar: o valor final fica em R$ 2.000,00.'),
        approved,
      ).reply_parts,
    ).toEqual(['Consegui confirmar: o valor final fica em R$ 2.000,00.']);

    // Um valor inventado continua barrado, mesmo com um orçamento aprovado.
    expect(() =>
      validateSalesDecision(withValue('O valor final fica em R$ 1.800,00.'), approved),
    ).toThrow(RejectedDecisionError);
    // Sem orçamento aprovado nesta conversa, o mesmo valor também é barrado.
    expect(() =>
      validateSalesDecision(withValue('O valor final fica em R$ 2.000,00.'), context()),
    ).toThrow(RejectedDecisionError);
  });

  it('monta o resumo do orçamento e não repete o aviso com o assunto em espera (#461)', () => {
    const quote = decision({
      proposed_action: 'HANDOFF',
      reply_parts: ['texto livre'],
      handoff: { requested: true, reason: 'orçamento', reason_code: 'UNCATALOGUED_QUOTE' },
      quote_request: {
        item: 'Reforma de sofá 3 lugares',
        quantity: '1',
        measurements: '2,10 m',
        photo_received: true,
        desired_date: '10/12',
      },
    });
    expect(quoteRequestSummary(quote)).toBe(
      'Reforma de sofá 3 lugares · quantidade 1 · 2,10 m · foto enviada · para 10/12',
    );

    const pending = context({
      open_pendencies: [{ subject: 'orçamento', since: new Date().toISOString() }],
    });
    const repeated = validateSalesDecision(quote, pending);
    expect(repeated.reply_parts).toEqual([waitingMessageForSubject('orçamento')]);
    expect(repeated.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
  });

  it('pergunta sem resposta continua leve mesmo com knowledge_status GAP', () => {
    const unanswered = validateSalesDecision(
      decision({
        proposed_action: 'HANDOFF',
        reply_parts: ['texto livre'],
        knowledge_status: 'GAP',
        handoff: {
          requested: true,
          reason: 'pergunta sem resposta',
          reason_code: 'UNANSWERED_QUESTION',
        },
      }),
      context(),
    );

    expect(unanswered.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(handoffPendencyForDecision(unanswered, job)).toMatchObject({
      kind: 'UNANSWERED_QUESTION',
      reasonCode: 'Pergunta sem resposta',
    });
  });

  // Jornada real de 09/12/2026 (#466): o modelo marcou GAP junto com o motivo
  // fechado e a condição fora da política virou pergunta na lista do dono. O
  // motivo fechado que tem Pendência própria vence a lacuna de conhecimento.
  it('condição fora da política abre a Pendência da condição mesmo com knowledge_status GAP', () => {
    const accepted = validateSalesDecision(
      decision({
        proposed_action: 'HANDOFF',
        reply_parts: ['texto livre'],
        knowledge_status: 'GAP',
        handoff: {
          requested: true,
          reason: 'Cliente pediu 6x; a política permite 3x.',
          reason_code: 'COMMERCIAL_POLICY_EXCEPTION',
        },
      }),
      context(),
    );

    expect(accepted.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
    expect(handoffPendencyForDecision(accepted, job)).toMatchObject({
      kind: 'HUMAN_REQUEST',
      reasonCode: POLICY_EXCEPTION_REASON_CODE,
    });
  });

  it.each([
    ['CUSTOMER_ASKED_PERSON', 'Cliente pediu para falar com uma pessoa'],
    ['COMPLAINT_OR_REFUND', 'Cliente fez reclamação, pediu reembolso ou ameaçou cancelar'],
    ['PAID_RESCHEDULE_OR_CANCEL', 'Cliente quer remarcar ou cancelar depois do pagamento'],
  ] as const)(
    'motivo fechado %s abre a própria Pendência mesmo com knowledge_status GAP',
    (reasonCode, reason) => {
      const accepted = validateSalesDecision(
        decision({
          proposed_action: 'HANDOFF',
          reply_parts: ['texto livre'],
          knowledge_status: 'GAP',
          handoff: { requested: true, reason: 'motivo do dono', reason_code: reasonCode },
        }),
        context(),
      );

      expect(handoffPendencyForDecision(accepted, job)).toMatchObject({
        kind: 'HUMAN_REQUEST',
        reasonCode: reason,
      });
    },
  );

  it('lacuna de conhecimento sem motivo fechado continua abrindo o bloqueio crítico', () => {
    const gap = decision({
      proposed_action: 'HANDOFF',
      reply_parts: ['texto livre'],
      knowledge_status: 'GAP',
      handoff: { requested: true, reason: 'Informação que a IA não sabe responder.' },
    });

    expect(handoffPendencyForDecision(gap, job)).toMatchObject({
      kind: 'CRITICAL_BLOCK',
      reasonCode: 'KNOWLEDGE_GAP',
    });
  });

  it('orçamento fora do catálogo com GAP e sem orçamento aberto continua abrindo a lacuna', () => {
    const quoteGap = decision({
      proposed_action: 'HANDOFF',
      reply_parts: ['texto livre'],
      knowledge_status: 'GAP',
      handoff: {
        requested: true,
        reason: 'Orçamento de algo fora do catálogo',
        reason_code: 'UNCATALOGUED_QUOTE',
      },
    });

    expect(handoffPendencyForDecision(quoteGap, job)).toMatchObject({
      kind: 'CRITICAL_BLOCK',
      reasonCode: 'KNOWLEDGE_GAP',
    });
  });

  it('Handoff fora da lista vira resposta de venda, sem Pendência', () => {
    const fallback = rejectedDecisionFallback(
      context({
        recent_messages: [
          {
            direction: 'INBOUND',
            body: 'Meu nome é Bryan',
            sent_at: new Date().toISOString(),
            interaction: null,
            media: null,
          },
        ],
      }),
    );

    expect(fallback.proposed_action).toBe('REPLY_ONLY');
    expect(fallback.handoff.requested).toBe(false);
    expect(fallback.reply_parts).toEqual([SALES_FALLBACK_REPLY]);
    expect(handoffPendencyForDecision(fallback, job)).toBeNull();
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('Pendência leve não cala a IA (#458)', () => {
  const tenantId = 'a6300000-0000-4000-8000-000000000778';
  const contactId = randomUUID();
  const conversationId = randomUUID();
  let pool: Pool;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'w-fechados-leve', 'W Fechados Leve', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5511999990777', 'Cliente Leve')`,
      [contactId, tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl!, {
      tenantId,
      phoneNumberId: 'w-fechados',
    });
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, 'w-fechados')`,
      [conversationId, tenantId, contactId],
    );
  });

  afterAll(async () => {
    await pool?.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    await pool?.end();
  });

  it('mantém a IA ativa com a Pendência de pergunta sem resposta aberta', async () => {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'UNANSWERED_QUESTION', $2::text, 'CONVERSATION', $2::uuid, $2::uuid, 'ASSUMIR_CHAT', 'Pergunta sem resposta')`,
      [tenantId, conversationId],
    );

    // A Pendência leve não entra na regra que silencia a conversa.
    const result = await pool.query<{ silences: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM actionable_pendencies
         WHERE tenant_id = $1 AND conversation_id = $2 AND ${OPEN_HANDOFF_PENDENCY_SQL}
       ) AS silences`,
      [tenantId, conversationId],
    );
    expect(result.rows[0]?.silences).toBe(false);
    expect(OPEN_HANDOFF_PENDENCY_SQL).not.toContain(`kind = 'UNANSWERED_QUESTION'`);
    expect(OPEN_HANDOFF_PENDENCY_SQL).toContain(`kind <> 'UNANSWERED_QUESTION'`);
  });

  it('orçamento fora do catálogo não abre também uma Pendência de pergunta (jornada 02/12, achado D)', () => {
    const quoteGap = decision({
      proposed_action: 'REQUEST_QUOTE',
      knowledge_status: 'GAP',
      missing_required_fields: [],
      quote_request: {
        item: 'PGR (NR-35)',
        quantity: null,
        measurements: null,
        photo_received: false,
        desired_date: null,
      },
      handoff: {
        requested: true,
        reason_code: 'UNCATALOGUED_QUOTE',
        reason: 'Orçamento de algo fora do catálogo',
      },
    });

    expect(
      handoffPendencyForDecision(quoteGap, job, undefined, { quoteRequestOpened: true }),
    ).toBeNull();
  });

  it('cobrança de um assunto já em espera não abre outra Pendência de pergunta (achado D)', async () => {
    let ensured = 0;
    const database = {
      hasOpenQuestionPendency: async () => true,
      ensureActionablePendency: async () => {
        ensured += 1;
        return randomUUID();
      },
      holdConversationForHuman: async () => undefined,
    };
    const result = await openHandoffPendency(database as never, job, {
      kind: 'UNANSWERED_QUESTION',
      dedupeKey: job.conversationId,
      reasonCode: 'Pergunta sem resposta',
      rejectionRule: null,
      rejectedText: null,
      requiredPermission: 'ASSUMIR_CHAT',
    });
    expect(result).toEqual({ status: 'opened' });
    expect(ensured).toBe(0);
  });
});

/**
 * Achado D de 02/12/2026: a supressão da pergunta em espera só vale para outra
 * pergunta. Um pagamento, um orçamento ou uma condição abertos não podem fazer
 * a pergunta nova do cliente desaparecer sem item no painel.
 */
describeWithDatabase('Pergunta nova não é calada por outro assunto aberto (G2b)', () => {
  const tenantId = 'a6300000-0000-4000-8000-000000000779';
  const otherTenantId = 'a6300000-0000-4000-8000-000000000780';
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const otherContactId = randomUUID();
  const otherConversationId = randomUUID();
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  const question = {
    kind: 'UNANSWERED_QUESTION' as const,
    dedupeKey: conversationId,
    reasonCode: 'Pergunta sem resposta',
    rejectionRule: null,
    rejectedText: null,
    requiredPermission: 'ASSUMIR_CHAT' as const,
  };

  function jobFor(tenant = tenantId, conversation = conversationId) {
    return { ...job, tenantId: tenant, conversationId: conversation };
  }

  async function seedPendency(
    tenant: string,
    conversation: string,
    kind: string,
    reasonCode: string,
    requiredPermission: string,
  ) {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, $2, $3, 'CONVERSATION', $4::uuid, $4::uuid, $5, $6)`,
      [tenant, kind, `seed:${kind}:${reasonCode}`, conversation, requiredPermission, reasonCode],
    );
  }

  async function pendenciesOf(tenant: string, conversation: string) {
    const result = await pool.query<{ kind: string; reason_code: string | null }>(
      `SELECT kind, reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'
       ORDER BY kind`,
      [tenant, conversation],
    );
    return result.rows;
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled) VALUES
         ($1, 'w-fechados-g2b', 'W Fechados G2b', true),
         ($2, 'w-fechados-g2b-outro', 'W Fechados G2b Outro', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, $2, '5511999990779', 'Cliente G2b'),
         ($3, $4, '5511999990780', 'Cliente G2b Outro')`,
      [contactId, tenantId, otherContactId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id) VALUES
         ($1, $2, $3),
         ($4, $5, $6)`,
      [conversationId, tenantId, contactId, otherConversationId, otherTenantId, otherContactId],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(`DELETE FROM actionable_pendencies WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool?.query(`DELETE FROM tenants WHERE id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
    await database?.close();
    await pool?.end();
  });

  it.each([
    ['PAYMENT_VERIFICATION', 'Cliente enviou comprovante para conferir', 'APROVAR_PAGAMENTOS'],
    ['QUOTE_REQUEST', 'Orçamento de algo fora do catálogo', 'APROVAR_REJEITAR_ORCAMENTOS'],
  ])('abre a pergunta mesmo com %s aberto na conversa', async (kind, reason, permission) => {
    await seedPendency(tenantId, conversationId, kind, reason, permission);

    const result = await openHandoffPendency(database, jobFor(), question);

    expect(result).toEqual({ status: 'opened' });
    expect(await pendenciesOf(tenantId, conversationId)).toEqual([
      { kind, reason_code: reason },
      { kind: 'UNANSWERED_QUESTION', reason_code: 'Pergunta sem resposta' },
    ]);
  });

  it.each([
    ['UNANSWERED_QUESTION', 'Pergunta sem resposta', 'ASSUMIR_CHAT'],
    ['CRITICAL_BLOCK', 'KNOWLEDGE_GAP', 'ASSUMIR_CHAT'],
  ])('não abre outra pergunta quando %s já espera o dono', async (kind, reason, permission) => {
    await seedPendency(tenantId, conversationId, kind, reason, permission);

    const result = await openHandoffPendency(database, jobFor(), question);

    expect(result).toEqual({ status: 'opened' });
    expect(await pendenciesOf(tenantId, conversationId)).toEqual([{ kind, reason_code: reason }]);
  });

  it('o pedido novo troca o texto do item uma vez e só neste tenant', async () => {
    const booking = 'Quero agendar banho e tosa pro Thor na sexta às 14h';
    const messages = [{ direction: 'INBOUND' as const, body: booking }];
    await openHandoffPendency(database, jobFor(), question, [
      { direction: 'INBOUND', body: 'Vocês atendem coelho?' },
    ]);
    await openHandoffPendency(
      database,
      jobFor(otherTenantId, otherConversationId),
      { ...question, dedupeKey: otherConversationId },
      [{ direction: 'INBOUND', body: 'Vocês vendem aquário?' }],
    );
    const items = async () =>
      (
        await pool.query(
          `SELECT tenant_id, request_text, push_sequence FROM actionable_pendencies
           WHERE tenant_id = ANY($1::uuid[]) AND status = 'OPEN' ORDER BY tenant_id`,
          [[tenantId, otherTenantId]],
        )
      ).rows;

    await openHandoffPendency(database, jobFor(), question, messages);
    await pool.query(
      `UPDATE actionable_pendencies SET push_sequence = 1 WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantId, otherTenantId]],
    );
    // O retry do mesmo turno não avisa o dono de novo.
    await openHandoffPendency(database, jobFor(), question, messages);

    expect(await items()).toEqual([
      { tenant_id: tenantId, request_text: booking, push_sequence: 1 },
      { tenant_id: otherTenantId, request_text: 'Vocês vendem aquário?', push_sequence: 1 },
    ]);
  });

  it('a emergência deixa a pergunta de ontem urgente e com a própria hora, só neste tenant', async () => {
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const inbound = (body: string, sentAt: Date) => ({
      direction: 'INBOUND' as const,
      body,
      sentAt,
    });
    const openItem = async (tenant = tenantId) =>
      (
        await pool.query(
          `SELECT reason_code, request_text, opened_at, push_sequence, next_push_at <= now() AS due
           FROM actionable_pendencies WHERE tenant_id = $1 AND status = 'OPEN'`,
          [tenant],
        )
      ).rows;
    const first = [inbound('Vocês atendem coelho?', minutesAgo(700))];
    await openHandoffPendency(database, jobFor(), question, first);
    await openHandoffPendency(
      database,
      jobFor(otherTenantId, otherConversationId),
      { ...question, dedupeKey: otherConversationId },
      first,
    );
    await pool.query(
      `UPDATE actionable_pendencies
       SET opened_at = $2, push_sequence = 2, next_push_at = 'infinity'
       WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantId, otherTenantId], minutesAgo(700)],
    );

    const reportedAt = minutesAgo(2);
    const report = 'socorro, o Thor comeu uma barra de chocolate agora!!';
    const emergency = { ...question, reasonCode: EMERGENCY_REASON_CODE };
    const messages = [...first, inbound(report, reportedAt)];
    await openHandoffPendency(database, jobFor(), emergency, messages);
    const urgent = {
      reason_code: EMERGENCY_REASON_CODE,
      request_text: expect.stringContaining(report),
      opened_at: reportedAt,
      push_sequence: 0,
      due: true,
    };
    expect(await openItem()).toEqual([urgent]);
    expect(await openItem(otherTenantId)).toMatchObject([
      { reason_code: 'Pergunta sem resposta', push_sequence: 2, due: false },
    ]);

    const [dispatch] = await database.claimPushDispatches({ tenantId });
    expect(pushPayloadFor(dispatch!).title).toBe('Urgente: Cliente G2b relatou uma emergência 🚨');

    // Uma pergunta no meio da emergência entra no item sem tirar a urgência.
    const reply = {
      direction: 'OUTBOUND' as const,
      body: 'Isso é urgente!',
      sentAt: minutesAgo(1),
    };
    const next = [...messages, reply, inbound('Quanto custa a consulta?', minutesAgo(0))];
    await openHandoffPendency(database, jobFor(), question, next);
    expect(await openItem()).toEqual([
      { ...urgent, request_text: expect.stringMatching(/chocolate[^]*Quanto custa a consulta/) },
    ]);

    // Depois que o pet melhorou, o item volta a ser uma pergunta comum.
    const later = [...next, reply, inbound('ele já melhorou, tá ótimo', minutesAgo(0))];
    await openHandoffPendency(database, jobFor(), question, [
      ...later,
      reply,
      inbound('Vocês fazem hospedagem no natal?', minutesAgo(0)),
    ]);
    expect(await openItem()).toMatchObject([
      { reason_code: 'Pergunta sem resposta', request_text: 'Vocês fazem hospedagem no natal?' },
    ]);
  });

  it('não deixa a pergunta de outro tenant suprimir a pergunta deste tenant', async () => {
    await seedPendency(
      otherTenantId,
      otherConversationId,
      'UNANSWERED_QUESTION',
      'Pergunta sem resposta',
      'ASSUMIR_CHAT',
    );

    const result = await openHandoffPendency(database, jobFor(), question);

    expect(result).toEqual({ status: 'opened' });
    expect(await pendenciesOf(tenantId, conversationId)).toEqual([
      { kind: 'UNANSWERED_QUESTION', reason_code: 'Pergunta sem resposta' },
    ]);
    expect(await pendenciesOf(otherTenantId, otherConversationId)).toEqual([
      { kind: 'UNANSWERED_QUESTION', reason_code: 'Pergunta sem resposta' },
    ]);
  });
});
