import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  FITTING_FIXED_TEXTS,
  HANDOFF_CUSTOMER_MESSAGES,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, seedCompleteAssistant, webhookHelpers } from './test-helpers.js';

/**
 * Jornada real de 11/12/2026 (#466, Blessing Consultoria): o dono aprova e
 * envia um orçamento fora do catálogo; o cliente repete a pergunta do valor e o
 * modelo propõe outro pedido de orçamento para o mesmo escopo. O backend repete
 * o valor enviado e não abre pedido nem Pendência nova.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const quoteItem = 'PGR (Programa de Gerenciamento de Riscos)';

function baseDecision(): SalesTurnDecision {
  return {
    reply_parts: ['Um momento, vou avaliar com a equipe e já te retorno com o valor.'],
    intent: 'PEDIDO_ORCAMENTO',
    commercial_stage: 'Aguardando orçamento',
    contact_stage: 'Aguardando orçamento',
    temperature: 'QUENTE',
    signals: ['cliente pediu orçamento de PGR'],
    classification_reason: 'O PGR não está no catálogo e depende do dono.',
    objection: null,
    facts_learned: [
      { key: 'item', value: 'PGR' },
      { key: 'quantidade', value: '1' },
    ],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar a aprovação do orçamento.',
    proposed_action: 'REQUEST_QUOTE',
    handoff: {
      requested: true,
      reason: 'Orçamento de algo fora do catálogo',
      reason_code: 'UNCATALOGUED_QUOTE',
    },
    quote_request: {
      item: quoteItem,
      quantity: '1',
      measurements: null,
      photo_received: false,
      desired_date: null,
    },
    memory_updates: [],
    opportunity_updates: [],
  };
}

function unitContext(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-000000009008', name: 'Blessing Consultoria' },
    contact: { name: null, relationship: 'CLIENT', stage: 'Orçamento enviado' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento e PGR para empresas.' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Só confirmando, quanto ficou o PGR mesmo?',
        sent_at: new Date().toISOString(),
        interaction: null,
        media: null,
      },
    ],
    missing_required_fields: [],
    quote_state: { status: 'SENT' },
    approved_quote: {
      amountCents: 180_000,
      conditions: null,
      expiresAt: inSevenDays(),
      item: quoteItem.toLowerCase(),
      quantity: '1',
    },
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  } as ContextPack;
}

describe('orçamento enviado responde o mesmo escopo sem novo pedido (jornada r4)', () => {
  it('repete o valor enviado quando o turno pede o mesmo item e a mesma quantidade', () => {
    const decision = validateSalesDecision(baseDecision(), unitContext());

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\?$/,
    );
    expect(decision.handoff).toEqual({ requested: false, reason: null, reason_code: null });
    expect(decision.quote_request ?? null).toBeNull();
    expect(decision.contact_stage).toBe('Orçamento enviado');
  });

  it('não regride a Etapa de um contato que já avançou para pagamento', () => {
    const decision = validateSalesDecision(
      baseDecision(),
      unitContext({
        contact: { name: null, relationship: 'CLIENT', stage: 'Aguardando pagamento' },
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.contact_stage).toBe('Aguardando pagamento');
  });

  it('também repete quando o modelo entrega o pedido como Handoff UNCATALOGUED_QUOTE', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        proposed_action: 'HANDOFF',
        reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(/R\$\s1\.800,00/);
  });

  it('mantém o pedido novo quando a quantidade muda', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        quote_request: { ...baseDecision().quote_request!, quantity: '2' },
      },
      unitContext({
        recent_messages: [
          {
            direction: 'INBOUND',
            body: 'Na verdade, preciso de 2 PGRs. Quanto fica?',
            sent_at: new Date().toISOString(),
            interaction: null,
            media: null,
          },
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts).not.toContain('R$ 1.800,00');
  });

  it('mantém o pedido novo quando o item é outro', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        quote_request: {
          ...baseDecision().quote_request!,
          item: 'Laudo de insalubridade',
        },
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts).not.toContain('R$ 1.800,00');
  });

  it('mantém o pedido novo depois de o orçamento vencer', () => {
    const decision = validateSalesDecision(
      baseDecision(),
      unitContext({
        approved_quote: {
          amountCents: 180_000,
          conditions: null,
          expiresAt: new Date(Date.now() - 86_400_000).toISOString(),
          item: quoteItem.toLowerCase(),
          quantity: '1',
        },
      }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts).not.toContain('R$ 1.800,00');
  });
});

/** Contexto com um orçamento já enviado do item informado, no valor da jornada. */
function sentQuoteContext(item: string, quantity = '1'): ContextPack {
  return unitContext({
    approved_quote: {
      amountCents: 180_000,
      conditions: null,
      expiresAt: inSevenDays(),
      item,
      quantity,
    },
  });
}

/** O modelo propõe um novo pedido de orçamento para o item do texto do cliente. */
function requestItem(item: string): SalesTurnDecision {
  return {
    ...baseDecision(),
    quote_request: { ...baseDecision().quote_request!, item },
  };
}

const repeatedJourneyValue = /R\$\s1\.800,00/;

describe('o orçamento enviado só cobre o mesmo item, sem escopo a mais (revisão de 11/12/2026)', () => {
  it('repete o valor de um orçamento "PGR" quando o cliente confirma o mesmo PGR', () => {
    const decision = validateSalesDecision(requestItem('PGR'), sentQuoteContext('PGR'));

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\?$/,
    );
    expect(decision.quote_request ?? null).toBeNull();
  });

  it.each(['PGR e PCMSO', 'Laudo PGR', 'PCMSO e PGR completo'])(
    'não repete o valor de um orçamento "PGR" para o pedido "%s"',
    (item) => {
      const decision = validateSalesDecision(requestItem(item), sentQuoteContext('PGR'));

      expect(decision.proposed_action).toBe('REQUEST_QUOTE');
      expect(decision.reply_parts.join(' ')).not.toMatch(repeatedJourneyValue);
    },
  );

  it('não usa o valor de "Laudo de insalubridade" para o pedido genérico "Laudo"', () => {
    const decision = validateSalesDecision(
      requestItem('Laudo'),
      sentQuoteContext('laudo de insalubridade'),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts.join(' ')).not.toMatch(repeatedJourneyValue);
  });

  it('repete quando o cliente nomeia a abreviação do próprio item orçado', () => {
    const decision = validateSalesDecision(
      requestItem('PGR'),
      sentQuoteContext(quoteItem.toLowerCase()),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedJourneyValue);
  });
});

describe('o turno que repete o valor não cala a outra pergunta (revisão de 11/12/2026)', () => {
  it('mantém a resposta do modelo à outra pergunta do mesmo turno', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: ['Sim, o treinamento é presencial.'],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\? Sim, o treinamento é presencial\.$/,
    );
    expect(decision.handoff).toEqual({ requested: false, reason: null, reason_code: null });
  });

  it('descarta a fala de espera do orçamento e mantém a resposta seguinte', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE, 'Sim, o treinamento é presencial.'],
      },
      unitContext(),
    );

    expect(decision.reply_parts.join(' ')).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\? Sim, o treinamento é presencial\.$/,
    );
  });

  it('não envia outro valor de dinheiro que o modelo escreveu junto', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: ['O treinamento é presencial e custa R$ 500,00.'],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedJourneyValue);
    expect(decision.reply_parts.join(' ')).not.toMatch(/R\$\s*500/);
  });

  it('não duplica o valor enviado quando o modelo o repete por conta própria', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: ['O PGR ficou em R$ 1.800,00.', 'Sim, o treinamento é presencial.'],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ').match(/R\$\s1\.800,00/g) ?? []).toHaveLength(1);
    expect(decision.reply_parts.join(' ')).toMatch(/presencial/);
  });

  it('descarta promessa parafraseada de novo orçamento e de retorno junto do valor repetido', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: ['Vou levantar um novo orçamento para você e te retorno em breve.'],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.quote_request ?? null).toBeNull();
    expect(decision.reply_parts).toHaveLength(1);
    expect(decision.reply_parts[0]).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\?$/,
    );
  });

  it('descarta prazo que o modelo inventou junto do valor repetido', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: ['Fica pronto em uma semana.'],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedJourneyValue);
    expect(decision.reply_parts.join(' ')).not.toMatch(/semana|pronto/i);
  });

  it('mantém a resposta de outro assunto sem promessa, prazo ou condição', () => {
    const decision = validateSalesDecision(
      {
        ...baseDecision(),
        reply_parts: ['É presencial, na nossa sala em Santos.'],
      },
      unitContext(),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\? É presencial, na nossa sala em Santos\.$/,
    );
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'a6300000-0000-4000-8000-000000004d41';
const phoneNumberId = 'phone-jornada-r4';
const appSecret = 'meta-app-secret-jornada-r4';
const verifyToken = 'verify-token-jornada-r4';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

function payload(id: string, from: string, body: string, timestamp: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-jornada-r4',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente PGR' }, wa_id: from }],
              messages: [{ from, id, timestamp, type: 'text', text: { body } }],
            },
          },
        ],
      },
    ],
  });
}

const { postWebhook } = webhookHelpers(appSecret);

type TestApp = Awaited<ReturnType<typeof buildApp>>;

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));

  function absorb(raw: string | string[] | undefined) {
    for (const value of Array.isArray(raw) ? raw : raw ? [raw] : []) {
      const first = value.split(';', 1)[0]!;
      const equals = first.indexOf('=');
      if (equals <= 0) continue;
      const name = first.slice(0, equals);
      const cookieValue = first.slice(equals + 1);
      if (cookieValue) cookies.set(name, cookieValue);
      else cookies.delete(name);
    }
  }

  return {
    async inject(app: TestApp, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      absorb(response.headers['set-cookie']);
      return response;
    },
  };
}

const waitFor = createWaitFor(10_000);

describeWithDatabase('jornada r4: valor enviado não vira novo pedido de orçamento', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-quote-owner', 'quote-owner@example.test', 'Owner Orçamentos')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'jornada-r4-pgr', 'Blessing Consultoria', true)
       ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name, ai_enabled = true`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, 'auth-quote-owner', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantId],
    );
    await seedCompleteAssistant(pool, tenantId);
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    await pool.end();
    await database.close();
  });

  async function waitForSalesJobToSettle(externalMessageId: string) {
    await waitFor(async () => {
      const job = await pool.query<{ settled: boolean }>(
        `SELECT processed_generation >= generation
                AND processing_generation IS NULL
                AND send_state <> 'SENDING' AS settled
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = $2`,
        [tenantId, externalMessageId],
      );
      return job.rows[0]?.settled === true;
    });
  }

  it('aprova, envia e repete o valor sem abrir outro pedido nem outra Pendência', async () => {
    const firstDecision = baseDecision();
    const repeatDecision: SalesTurnDecision = {
      ...baseDecision(),
      reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
      facts_learned: [{ key: 'confirmacao', value: 'cliente repetiu a pergunta do valor' }],
      classification_reason: 'O cliente quer confirmar o valor do PGR.',
    };
    const changedQuantityDecision: SalesTurnDecision = {
      ...baseDecision(),
      reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
      facts_learned: [{ key: 'quantidade', value: '2' }],
      classification_reason: 'O cliente mudou a quantidade do PGR.',
      quote_request: { ...baseDecision().quote_request!, quantity: '2' },
    };
    const salesSends: Array<{ body: string }> = [];
    const quoteSends: Array<{ body: string }> = [];
    const contexts: ContextPack[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          const latest =
            context.recent_messages.filter((message) => message.direction === 'INBOUND').at(-1)
              ?.body ?? '';
          if (latest.startsWith('Na verdade')) return changedQuantityDecision;
          return latest.startsWith('Só confirmando') ? repeatDecision : firstDecision;
        },
        sendWhatsAppText: async ({ body }) => {
          salesSends.push({ body });
          return { messageId: `wamid.ai.jornada-r4.${salesSends.length}` };
        },
      },
      whatsappSender: async ({ body }) => {
        quoteSends.push({ body });
        return { messageId: `wamid.quote.jornada-r4.${quoteSends.length}` };
      },
    });
    const owner = authenticatedSession('auth-quote-owner');
    const from = '5513995200041';

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.jornada-r4.1',
            from,
            'Também preciso de um PGR pra minha empresa, somos 25 funcionários. Quanto fica?',
            '1765400001',
          ),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length === 1);
    await waitForSalesJobToSettle('wamid.jornada-r4.1');
    expect(salesSends[0]!.body).toBe(HANDOFF_CUSTOMER_MESSAGES.QUOTE);
    expect(salesSends[0]!.body).not.toMatch(/R\$\s*\d/);

    let requestId = '';
    let conversationId = '';
    await waitFor(async () => {
      const request = await pool.query<{ id: string; conversation_id: string; status: string }>(
        `SELECT id, conversation_id, status FROM quote_requests
         WHERE tenant_id = $1 AND status = 'PENDING'
         ORDER BY created_at DESC LIMIT 1`,
        [tenantId],
      );
      requestId = request.rows[0]?.id ?? '';
      conversationId = request.rows[0]?.conversation_id ?? '';
      return Boolean(requestId);
    });

    const approved = await owner.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${requestId}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: { valueType: 'FINAL', amountCents: 180_000 },
    });
    expect(approved.statusCode).toBe(201);
    await waitFor(() => quoteSends.length === 1);
    expect(quoteSends[0]!.body).toMatch(/R\$\s1\.800,00/);
    expect(quoteSends[0]!.body).toMatch(/fica em R\$\s1\.800,00\. Posso fechar pra você\?/);
    expect(quoteSends[0]!.body).not.toContain('7 dias');

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.jornada-r4.2',
            from,
            'Só confirmando, quanto ficou o PGR mesmo?',
            '1765400002',
          ),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length === 2);
    await waitForSalesJobToSettle('wamid.jornada-r4.2');

    // O turno recebeu o orçamento enviado no Context Pack e repetiu o valor do
    // dono, sem abrir outro pedido nem a mensagem de espera.
    expect(contexts[1]?.approved_quote).toEqual(
      expect.objectContaining({
        amountCents: 180_000,
        item: quoteItem.toLowerCase(),
        quantity: '1',
      }),
    );
    expect(salesSends[1]!.body).toMatch(
      /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\?$/,
    );

    const requests = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM quote_requests WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantId],
    );
    expect(requests.rows).toEqual([{ id: requestId, status: 'SENT' }]);

    const openPendencies = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2
         AND kind = 'QUOTE_REQUEST' AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(openPendencies.rows[0]?.count).toBe(0);

    // Escopo novo continua abrindo pedido: a quantidade mudou, então o valor
    // enviado não cobre o novo orçamento e o dono precisa decidir de novo.
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.jornada-r4.3',
            from,
            'Na verdade, preciso de 2 PGRs. Quanto fica?',
            '1765400003',
          ),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length === 3);
    await waitForSalesJobToSettle('wamid.jornada-r4.3');
    expect(salesSends[2]!.body).toBe(FITTING_FIXED_TEXTS.QUOTE_AGAIN);
    expect(salesSends[2]!.body).not.toMatch(/R\$\s*\d/);

    const changedScope = await pool.query<{ status: string }>(
      `SELECT status FROM quote_requests
       WHERE tenant_id = $1 AND opportunity_id = (
         SELECT opportunity_id FROM quote_requests WHERE tenant_id = $1 AND id = $2
       )
       ORDER BY created_at`,
      [tenantId, requestId],
    );
    expect(changedScope.rows.map((row) => row.status)).toEqual([
      'REVALIDATION_REQUIRED',
      'PENDING',
    ]);

    await app.close();
  }, 25_000);
});
