import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES, RejectedDecisionError } from '../src/sales/decision.js';
import { MetaSendError } from '../src/sales/meta.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * Jornada real de 01/12/2026 no worker comercial (achados #7 e #12):
 *
 * - pergunta de aderência responde com o catálogo publicado e não abre Handoff;
 * - Handoff de decisão rejeitada guarda a regra que barrou e o texto recusado;
 * - o aviso ao cliente sai antes de a conversa ser silenciada; se o envio
 *   falhar, nada afirma que o cliente foi avisado.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'a6300000-0000-4000-8000-000000000001';
const phoneNumberId = 'w2a-phone';

const catalog = [
  {
    kind: 'SERVICE' as const,
    name: 'Treinamento NR-17',
    priceCents: 15000,
    chargedBy: 'por curso completo' as const,
  },
];

/** Texto exato do cliente na etapa 2 da jornada (achado #7). */
const FIT_QUESTION =
  'Tenho uma transportadora com 12 funcionarios e preciso de um treinamento de seguranca do trabalho pra equipe. Voces fazem?';

type Send = { body: string };

function handoffDecision(overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts: ['Vou chamar uma pessoa da equipe pra continuar com você por aqui'],
    intent: 'PEDIDO_HUMANO',
    commercial_stage: 'HANDOFF',
    temperature: 'MORNO',
    signals: ['cliente pediu uma pessoa'],
    classification_reason: 'O cliente precisa de uma pessoa.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Responsável humano deve continuar a conversa.',
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason_code: 'CUSTOMER_ASKED_PERSON',
      reason: 'Cliente pediu uma pessoa da equipe',
    },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

/** Erro do guard com o formato do erro real de estilo (warnings + decisão recusada). */
function styleRejection(decision: SalesTurnDecision): RejectedDecisionError {
  return Object.assign(
    new RejectedDecisionError(
      'AI reply still failed style guardrails after deterministic repair: period_heavy_bubble',
    ),
    { warnings: ['period_heavy_bubble'], decision },
  );
}

describeWithDatabase('jornada real 01/12 no worker: aderência, motivo do Handoff e aviso', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES ('w2a-owner', 'w2a@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled) VALUES ($1, 'w2a-jornada', 'W2A Jornada', true)
       ON CONFLICT (id) DO UPDATE SET ai_enabled = true`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '1.0',
      contentMarkdown: 'Treinamento NR-17 para equipes. Resposta de aderência usa o catálogo.',
      sourceRefs: [],
      publishedBy: 'w2a-owner',
    });
    await pool.query(
      `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
       VALUES ($1, 1, $2::jsonb, 'w2a-owner')
       ON CONFLICT (tenant_id, version) DO UPDATE SET entries = EXCLUDED.entries`,
      [tenantId, JSON.stringify(catalog)],
    );
    await pool.query(
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)
       ON CONFLICT (tenant_id) DO UPDATE SET version = 1`,
      [tenantId],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  async function seedTurn(input: {
    body: string;
    stage?: string;
    seenContext?: (context: ContextPack) => void;
  }) {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const externalMessageId = `wamid.${conversationId}`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente W2A', $4)`,
      [
        contactId,
        tenantId,
        `55119${conversationId.replace(/\D/g, '').slice(0, 8)}`,
        input.stage ?? 'Em atendimento',
      ],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction)
       VALUES ($1, $2, $3, 'text', $4, now(), 'INBOUND')`,
      [tenantId, conversationId, externalMessageId, input.body],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation)
       VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, externalMessageId],
    );
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable job');
    return { job, conversationId };
  }

  function adapters(decide: (context: ContextPack) => Promise<SalesTurnDecision>, sends: Send[]) {
    return {
      decide,
      sendWhatsAppText: async (input: { body: string }) => {
        sends.push({ body: input.body });
        return { messageId: `wamid.w2a.${sends.length}` };
      },
    };
  }

  async function openPendency(conversationId: string) {
    const result = await pool.query<{
      kind: string;
      reason_code: string | null;
      rejection_rule: string | null;
      rejected_text: string | null;
    }>(
      `SELECT kind, reason_code, rejection_rule, rejected_text
       FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    return result.rows;
  }

  async function controlState(conversationId: string): Promise<string> {
    const result = await pool.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2',
      [tenantId, conversationId],
    );
    return result.rows[0]?.control_state ?? 'MISSING';
  }

  async function quoteRequests(conversationId: string) {
    const result = await pool.query<{
      id: string;
      status: string;
      reason_code: string | null;
    }>(
      `SELECT requests.id, requests.status, pendencies.reason_code
       FROM quote_requests AS requests
       LEFT JOIN actionable_pendencies AS pendencies
         ON pendencies.tenant_id = requests.tenant_id
        AND pendencies.kind = 'QUOTE_REQUEST'
        AND pendencies.target_id = requests.id
        AND pendencies.status = 'OPEN'
       WHERE requests.tenant_id = $1 AND requests.conversation_id = $2`,
      [tenantId, conversationId],
    );
    return result.rows;
  }

  it('responde a pergunta de aderência do achado #7 com o catálogo, sem Handoff', async () => {
    const sends: Send[] = [];
    let seen: ContextPack | null = null;
    const { job, conversationId } = await seedTurn({ body: FIT_QUESTION });
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: adapters(async (context) => {
        seen = context;
        throw styleRejection(
          handoffDecision({
            reply_parts: ['Sim, fazemos o treinamento. Ele dura um dia. Quer marcar?'],
          }),
        );
      }, sends),
    });

    expect(seen).not.toBeNull();
    expect(outcome.outcome).toBe('delivered');
    expect(sends).toHaveLength(2);
    const reply = sends.map((send) => send.body).join(' ');
    expect(reply).toContain('Sim, fazemos');
    expect(reply).toContain('Treinamento NR-17');
    expect(reply).toContain('R$');
    expect(reply).toContain('150,00');
    expect(reply).toContain('por curso completo');
    expect(reply).toContain('Quer que eu te conte como funciona?');
    expect(reply).not.toContain(HANDOFF_CUSTOMER_MESSAGES.PERSON);
    expect(await openPendency(conversationId)).toEqual([]);
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
  });

  it('guarda a regra que barrou e o texto recusado quando o Handoff nasce da rejeição', async () => {
    const sends: Send[] = [];
    const rejectedReply = [
      'Sim, fazemos o curso de inglês',
      'Ele custa R$ 99,00 e começa na segunda',
    ];
    const { job, conversationId } = await seedTurn({ body: 'Vocês fazem curso de inglês?' });
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: adapters(async () => {
        throw styleRejection(handoffDecision({ reply_parts: rejectedReply }));
      }, sends),
    });

    expect(outcome.outcome).toBe('delivered');
    // A pergunta direta que o fallback não sabe responder recebe a fala fixa e
    // o dono recebe a Pendência leve, em vez do aviso genérico de descoberta.
    expect(sends).toEqual([{ body: HANDOFF_CUSTOMER_MESSAGES.QUESTION }]);
    expect(await openPendency(conversationId)).toEqual([
      {
        kind: 'UNANSWERED_QUESTION',
        reason_code: 'Pergunta sem resposta',
        rejection_rule: 'style:period_heavy_bubble',
        rejected_text: rejectedReply.join('\n'),
      },
    ]);
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
  });

  it('loga caminho e código do schema na recusa de sales_decision_rejected', async () => {
    const sends: Send[] = [];
    const warnings: Array<Record<string, unknown>> = [];
    const { job } = await seedTurn({
      body: 'Enquanto isso: vocês fazem o treinamento também no sábado?',
    });
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      logger: {
        info: () => {},
        warn: (bindings) => warnings.push(bindings),
        error: () => {},
      },
      adapters: adapters(
        async () => ({
          ...handoffDecision(),
          reply_parts: [],
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: false, reason: null, reason_code: null },
        }),
        sends,
      ),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([{ body: HANDOFF_CUSTOMER_MESSAGES.QUESTION }]);
    const rejected = warnings.find((entry) => entry.event === 'sales_decision_rejected');
    // O worker loga `reason: error.message`; a mensagem leva o campo e o código
    // do problema, sem texto do cliente (B3 da jornada de 09/12/2026).
    expect(rejected?.reason).toContain('SalesTurnDecision failed schema validation');
    expect(rejected?.reason).toContain('reply_parts:invalid_type');
    expect(JSON.stringify(rejected)).not.toContain('sábado');
  });

  it('avisa o cliente uma única vez e mantém a IA atendendo depois do Handoff', async () => {
    const sends: Send[] = [];
    const { job, conversationId } = await seedTurn({
      body: 'Preciso remarcar, surgiu um imprevisto',
      stage: 'Comprou',
    });
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: adapters(async () => handoffDecision(), sends),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([{ body: HANDOFF_CUSTOMER_MESSAGES.PERSON }]);
    expect(await openPendency(conversationId)).toEqual([
      {
        kind: 'HUMAN_REQUEST',
        reason_code: 'Cliente pediu para falar com uma pessoa',
        rejection_rule: null,
        rejected_text: null,
      },
    ]);
    // O assunto fica com o dono, mas a Pendência aberta não cala a IA (#459).
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
  });

  it('registra a falha do aviso e não abre Pendência de Handoff quando o envio falha', async () => {
    const { job, conversationId } = await seedTurn({ body: 'Quero falar com uma pessoa' });
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => handoffDecision(),
        sendWhatsAppText: async () => {
          throw new MetaSendError('Meta recusou o envio de teste', 'permanent');
        },
      },
    });

    expect(outcome.outcome).toBe('send_settled');
    // Nada afirma que o cliente foi avisado: a falha do envio fica registrada
    // como bloqueio operacional, nunca como Pendência de Handoff.
    expect(await openPendency(conversationId)).toEqual([
      {
        kind: 'CRITICAL_BLOCK',
        reason_code: 'SALES_DECISION_REJECTED',
        rejection_rule: null,
        rejected_text: null,
      },
    ]);
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    const jobState = await pool.query<{ last_error: string | null }>(
      'SELECT last_error FROM conversation_jobs WHERE id = $1',
      [job.id],
    );
    expect(jobState.rows[0]?.last_error).toContain('Meta recusou');
  });

  it('decisão rejeitada de orçamento fora do catálogo abre o pedido do dono antes do aviso', async () => {
    // Produção de 09/12/2026 (Blessing, #466 rodada 3): o PGR não está no
    // catálogo, o modelo devolveu reply_parts nulo e o guard rejeitou o turno.
    // O fallback é HANDOFF/UNCATALOGUED_QUOTE e o dono precisa receber o pedido
    // de orçamento mesmo sem decisão aceita.
    const sends: Send[] = [];
    const { job, conversationId } = await seedTurn({
      body: 'Vocês também fazem o PGR da empresa? Quanto fica?',
    });
    const first = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          throw new RejectedDecisionError('SalesTurnDecision failed schema validation');
        },
        // O primeiro aviso não sai: o job fica para o retry e o pedido do dono
        // já precisa existir antes de o cliente ser avisado.
        sendWhatsAppText: async () => ({ failure: 'retryable' as const, reason: 'Meta oscilou' }),
      },
    });

    expect(first.outcome).toBe('send_settled');
    expect(sends).toEqual([]);
    expect(await quoteRequests(conversationId)).toEqual([
      expect.objectContaining({ status: 'PENDING', reason_code: 'UNCATALOGUED_QUOTE' }),
    ]);

    // Retry do mesmo job: usa a decisão já gravada, sem segunda inferência, e
    // não abre um segundo pedido nem uma segunda Pendência.
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second' WHERE id = $1`,
      [job.id],
    );
    const retryJob = await database.claimSalesJob();
    if (!retryJob) throw new Error('expected the retried sales job');
    const second = await processSalesJob({
      database,
      job: retryJob,
      catalogTenantSlug: '*',
      adapters: adapters(async () => {
        throw new Error('AI must not run again for the persisted rejected decision');
      }, sends),
    });

    expect(second.outcome).toBe('delivered');
    expect(sends).toEqual([{ body: HANDOFF_CUSTOMER_MESSAGES.QUOTE }]);
    expect(await quoteRequests(conversationId)).toEqual([
      expect.objectContaining({ status: 'PENDING', reason_code: 'UNCATALOGUED_QUOTE' }),
    ]);
    expect(await controlState(conversationId)).toBe('AI_ACTIVE');
  });

  it('mantém a conversa com uma pessoa quando a Pendência do Handoff não abre', async () => {
    const sends: Send[] = [];
    const logged: string[] = [];
    const { job, conversationId } = await seedTurn({ body: 'Quero falar com uma pessoa' });
    // O aviso ao cliente sai; a gravação da Pendência falha (revisão da W2a).
    await pool.query(`
      CREATE OR REPLACE FUNCTION w2a_refuse_handoff_pendency() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced pendency failure for the W2A handoff test';
      END;
      $$ LANGUAGE plpgsql
    `);
    await pool.query(`
      CREATE TRIGGER w2a_refuse_handoff_pendency
      BEFORE INSERT ON actionable_pendencies
      FOR EACH ROW WHEN (NEW.tenant_id = '${tenantId}'::uuid)
      EXECUTE FUNCTION w2a_refuse_handoff_pendency()
    `);

    let outcome: Awaited<ReturnType<typeof processSalesJob>> | undefined;
    try {
      outcome = await processSalesJob({
        database,
        job,
        catalogTenantSlug: '*',
        logger: {
          info: () => {},
          warn: () => {},
          error: (_bindings, message) => {
            logged.push(message ?? '');
          },
        },
        adapters: adapters(async () => handoffDecision(), sends),
      });
    } finally {
      await pool.query(
        `DROP TRIGGER IF EXISTS w2a_refuse_handoff_pendency ON actionable_pendencies`,
      );
      await pool.query(`DROP FUNCTION IF EXISTS w2a_refuse_handoff_pendency()`);
    }

    expect(outcome?.outcome).toBe('delivered');
    expect(sends).toEqual([{ body: HANDOFF_CUSTOMER_MESSAGES.PERSON }]);
    // O cliente ouviu que uma pessoa vai responder: a IA não pode continuar
    // falando. Sem Pendência, o silêncio e o erro ficam registrados no job.
    expect(await openPendency(conversationId)).toEqual([]);
    expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');
    const jobState = await pool.query<{ last_error: string | null }>(
      'SELECT last_error FROM conversation_jobs WHERE id = $1',
      [job.id],
    );
    expect(jobState.rows[0]?.last_error).toContain('forced pendency failure');
    expect(logged).toContain('sales handoff pendency failed; conversation kept with a person');
  });
});
