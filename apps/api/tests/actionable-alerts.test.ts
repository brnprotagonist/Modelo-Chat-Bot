import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '33333333-3333-4333-8333-333333333333';
const phoneNumberId = 'phone-ticket54';
const appSecret = 'meta-app-secret-ticket-54';
const verifyToken = 'verify-token-ticket-54';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const quoteDecision: SalesTurnDecision = {
  reply_parts: ['Vou confirmar o valor certinho pra você'],
  intent: 'PEDIDO_ORCAMENTO',
  commercial_stage: 'QUOTE_READY',
  temperature: 'QUENTE',
  signals: ['pediu orçamento', 'contexto suficiente'],
  classification_reason: 'O pedido está pronto para decisão humana de preço.',
  objection: null,
  facts_learned: [
    { key: 'item', value: 'sofá' },
    { key: 'quantidade', value: '1' },
    { key: 'medidas', value: '2,10 m' },
    { key: 'localização', value: 'Bertioga' },
  ],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Aguardar valor humano.',
  proposed_action: 'REQUEST_QUOTE',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

const humanDecision: SalesTurnDecision = {
  ...quoteDecision,
  reply_parts: ['Vou chamar uma pessoa da equipe para continuar com você por aqui.'],
  intent: 'PEDIDO_HUMANO',
  commercial_stage: 'HUMAN_REQUESTED',
  classification_reason: 'O cliente pediu atendimento humano.',
  facts_learned: [],
  next_best_action: 'Equipe deve assumir a conversa.',
  proposed_action: 'HANDOFF',
  handoff: { requested: true, reason: 'Cliente pediu atendimento humano.' },
};

function payload(id: string, from: string, body: string, timestamp: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket54',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: `Lead ${from.slice(-4)}` }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp,
                  type: 'text',
                  text: { body },
                },
              ],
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

const waitFor = createWaitFor(8_000);

type NotificationSend = {
  recipientAuthSubject: string;
  kind: string;
  pendencyId: string;
  targetId: string;
  attemptNumber: number;
};

describeWithDatabase('actionable alert tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
      ('auth-notify-owner', 'notify-owner@example.test', 'Owner Notificações'),
      ('auth-notify-quote', 'notify-quote@example.test', 'Aprovador Orçamento'),
      ('auth-notify-payment', 'notify-payment@example.test', 'Aprovador Pagamento'),
      ('auth-notify-chat', 'notify-chat@example.test', 'Atendente Chat')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'ticket-54', 'Tenant Ticket 54')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-notify-owner', 'OWNER'),
       ($1, 'auth-notify-quote', 'MEMBER'),
       ($1, 'auth-notify-payment', 'MEMBER'),
       ($1, 'auth-notify-chat', 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission) VALUES
       ($1, 'auth-notify-quote', 'APROVAR_REJEITAR_ORCAMENTOS'),
       ($1, 'auth-notify-payment', 'APROVAR_PAGAMENTOS'),
       ($1, 'auth-notify-chat', 'ASSUMIR_CHAT')
       ON CONFLICT (tenant_id, auth_subject, permission) DO NOTHING`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: ['docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md'],
      publishedBy: 'test-operator',
    });
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('deduplicates a quote pending, alerts only capable users on the approved cadence, and stops after resolution', async () => {
    const notifications: NotificationSend[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => quoteDecision,
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket54.quote.ai' }),
      },
      whatsappSender: async () => ({ messageId: 'wamid.ticket54.quote.approved' }),
      notificationAdapter: {
        send: async (input) => {
          notifications.push(input);
        },
      },
    });
    const owner = authenticatedSession('auth-notify-owner');
    const body = payload(
      'wamid.ticket54.quote',
      '5513995400001',
      'Quero orçamento para meu sofá.',
      '1725005401',
    );
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    expect((await postWebhook(app, body)).statusCode).toBe(200);

    let quoteId = '';
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === '5513995400001',
        );
      quoteId = item?.id ?? '';
      return Boolean(quoteId);
    });
    await waitFor(() => notifications.filter((item) => item.targetId === quoteId).length === 2);
    expect(
      notifications
        .filter((item) => item.targetId === quoteId)
        .map((item) => item.recipientAuthSubject)
        .sort(),
    ).toEqual(['auth-notify-owner', 'auth-notify-quote']);

    // Reading Hoje is observational only.
    expect((await owner.inject(app, { method: 'GET', url: '/api/action-center' })).statusCode).toBe(
      200,
    );
    await forceNotificationDue(quoteId);
    await waitFor(
      () =>
        notifications.filter((item) => item.targetId === quoteId && item.attemptNumber === 2)
          .length === 2,
    );
    await forceNotificationDue(quoteId);
    await waitFor(
      () =>
        notifications.filter((item) => item.targetId === quoteId && item.attemptNumber === 3)
          .length === 2,
    );
    await forceNotificationDue(quoteId);
    await waitFor(
      () =>
        notifications.filter((item) => item.targetId === quoteId && item.attemptNumber === 4)
          .length === 2,
    );

    const approved = await owner.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${quoteId}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: { valueType: 'ESTIMATE', amountCents: 150_000 },
    });
    expect(approved.statusCode).toBe(201);
    const before = notifications.length;
    await forceNotificationDue(quoteId);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(notifications).toHaveLength(before);
    await app.close();
  });

  async function resolveOpenHandoff(conversationId: string) {
    // Simula a ação humana que resolve a Pendência e a janela de 15 minutos.
    await pool.query(
      `UPDATE actionable_pendencies
       SET status = 'RESOLVED', closed_at = now(), next_notification_at = now()
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    await pool.query(
      `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    const database = createDatabase(databaseUrl!);
    try {
      await database.resumeResolvedHandoffs();
    } finally {
      await database.close();
    }
  }

  it('keeps a failed external alert observable while the payment stays canonical in Hoje', async () => {
    const attempts: NotificationSend[] = [];
    let turn = 0;
    const paymentDecision: SalesTurnDecision = {
      ...quoteDecision,
      reply_parts: ['Recebi o comprovante e vou encaminhar para conferência'],
      intent: 'COMPROVANTE_PAGAMENTO',
      commercial_stage: 'PAYMENT_PENDING_VERIFICATION',
      classification_reason: 'Pagamento alegado aguardando validação.',
      facts_learned: [],
      proposed_action: 'NONE',
      next_best_action: 'Aguardar validação humana.',
    };
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => (++turn === 1 ? quoteDecision : paymentDecision),
        sendWhatsAppText: async () => ({ messageId: `wamid.ticket54.payment.ai.${turn}` }),
      },
      whatsappSender: async () => ({ messageId: 'wamid.ticket54.payment.quote' }),
      notificationAdapter: {
        send: async (input) => {
          attempts.push(input);
          if (input.kind === 'PAYMENT_VERIFICATION')
            throw new Error('external channel unavailable');
        },
      },
    });
    const owner = authenticatedSession('auth-notify-owner');
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket54.payment.quote',
            '5513995400002',
            'Quero orçamento.',
            '1725005411',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let quoteId = '';
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === '5513995400002',
        );
      quoteId = item?.id ?? '';
      return Boolean(quoteId);
    });
    expect(
      (
        await owner.inject(app, {
          method: 'POST',
          url: `/api/quote-requests/${quoteId}/approve`,
          headers: { 'content-type': 'application/json' },
          payload: { valueType: 'FINAL', amountCents: 100_000 },
        })
      ).statusCode,
    ).toBe(201);
    // O orçamento enviado reinicia os 15 minutos de silêncio; o teste avança a
    // janela para que o comprovante seja processado.
    const approvedQuote = await pool.query<{ conversation_id: string }>(
      `SELECT conversation_id FROM quote_requests WHERE tenant_id = $1 AND id = $2`,
      [tenantId, quoteId],
    );
    await resolveOpenHandoff(approvedQuote.rows[0]!.conversation_id);
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket54.payment.proof',
            '5513995400002',
            'Paguei o sinal, segue o comprovante.',
            '1725005412',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let paymentId = '';
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .paymentsAwaitingVerification.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === '5513995400002',
        );
      paymentId = item?.id ?? '';
      return Boolean(paymentId);
    });
    await waitFor(
      () =>
        attempts.filter(
          (item) => item.kind === 'PAYMENT_VERIFICATION' && item.targetId === paymentId,
        ).length === 2,
    );
    expect(
      attempts
        .filter((item) => item.kind === 'PAYMENT_VERIFICATION' && item.targetId === paymentId)
        .map((item) => item.recipientAuthSubject)
        .sort(),
    ).toEqual(['auth-notify-owner', 'auth-notify-payment']);
    await waitFor(async () =>
      (await notificationAttemptStatuses(paymentId)).every((status) => status === 'FAILED'),
    );
    expect(await notificationAttemptStatuses(paymentId)).toEqual(['FAILED', 'FAILED']);

    const stillPending = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
    expect(
      stillPending
        .json()
        .paymentsAwaitingVerification.items.some((item: { id: string }) => item.id === paymentId),
    ).toBe(true);

    const resolved = await owner.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${paymentId}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: { result: 'NOT_FOUND', note: 'cleanup do tracer' },
    });
    expect(resolved.statusCode).toBe(200);
    await app.close();
  });

  it('turns an uncertain approved-quote send into a critical actionable block', async () => {
    const notifications: NotificationSend[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => quoteDecision,
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket54.uncertain.ai' }),
      },
      whatsappSender: async () => {
        throw new Error('meta unavailable');
      },
      notificationAdapter: {
        send: async (input) => {
          notifications.push(input);
        },
      },
    });
    const owner = authenticatedSession('auth-notify-owner');
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket54.uncertain.quote',
            '5513995400005',
            'Quero o orçamento desse sofá.',
            '1725005431',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let quote: { id: string; conversationId: string } | null = null;
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      quote =
        center
          .json()
          .quotesAwaitingValue.items.find(
            (item: { contact: { whatsappUserId: string } }) =>
              item.contact.whatsappUserId === '5513995400005',
          ) ?? null;
      return quote !== null;
    });

    const approval = await owner.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${quote!.id}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: { valueType: 'FINAL', amountCents: 120_000 },
    });
    expect(approval.statusCode).toBe(502);
    expect(approval.json()).toEqual({ error: 'quote_send_uncertain' });

    let critical: { id: string; conversationId: string; reasonCode: string } | null = null;
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      critical =
        center
          .json()
          .humanAttention.items.find(
            (item: { kind: string; conversationId: string }) =>
              item.kind === 'CRITICAL_BLOCK' && item.conversationId === quote!.conversationId,
          ) ?? null;
      return critical !== null;
    });
    expect(critical).toEqual(
      expect.objectContaining({
        conversationId: quote!.conversationId,
        reasonCode: 'QUOTE_SEND_UNCERTAIN',
      }),
    );
    await waitFor(
      () => notifications.filter((item) => item.pendencyId === critical!.id).length === 2,
    );
    expect(
      notifications
        .filter((item) => item.pendencyId === critical!.id)
        .map((item) => item.recipientAuthSubject)
        .sort(),
    ).toEqual(['auth-notify-chat', 'auth-notify-owner']);

    const takeover = await owner.inject(app, {
      method: 'POST',
      url: `/api/conversations/${critical!.conversationId}/takeover`,
    });
    expect(takeover.statusCode).toBe(200);
    await app.close();
  });

  it('shows human requests and critical AI blocks in Hoje and stops reminders when the conversation is assumed', async () => {
    const notifications: NotificationSend[] = [];
    let failNext = false;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          if (failNext) throw new Error('provider unavailable');
          return humanDecision;
        },
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket54.human.ai' }),
      },
      notificationAdapter: {
        send: async (input) => {
          notifications.push(input);
        },
      },
    });
    const owner = authenticatedSession('auth-notify-owner');
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket54.human',
            '5513995400003',
            'Quero falar com uma pessoa.',
            '1725005421',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let humanItem: { id: string; conversationId: string } | null = null;
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      humanItem =
        center
          .json()
          .humanAttention.items.find((item: { kind: string }) => item.kind === 'HUMAN_REQUEST') ??
        null;
      return humanItem !== null;
    });
    await waitFor(
      () => notifications.filter((item) => item.pendencyId === humanItem!.id).length === 2,
    );
    expect(
      notifications
        .filter((item) => item.pendencyId === humanItem!.id)
        .map((item) => item.recipientAuthSubject)
        .sort(),
    ).toEqual(['auth-notify-chat', 'auth-notify-owner']);

    expect(
      (
        await owner.inject(app, {
          method: 'POST',
          url: `/api/conversations/${humanItem!.conversationId}/takeover`,
        })
      ).statusCode,
    ).toBe(200);
    const before = notifications.filter((item) => item.pendencyId === humanItem!.id).length;
    await forcePendencyDue(humanItem!.id);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(notifications.filter((item) => item.pendencyId === humanItem!.id)).toHaveLength(before);

    failNext = true;
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket54.critical',
            '5513995400004',
            'Ainda preciso de ajuda.',
            '1725005422',
          ),
        )
      ).statusCode,
    ).toBe(200);
    let criticalConversationId = '';
    await waitFor(async () => {
      const conversations = await owner.inject(app, { method: 'GET', url: '/api/conversations' });
      const conversation = conversations
        .json()
        .find(
          (item: { contact: { whatsappUserId: string } }) =>
            item.contact.whatsappUserId === '5513995400004',
        );
      criticalConversationId = conversation?.id ?? '';
      return Boolean(criticalConversationId);
    });

    let criticalItem: { id: string; conversationId: string } | null = null;
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      criticalItem =
        center
          .json()
          .humanAttention.items.find(
            (item: { kind: string; conversationId: string }) =>
              item.kind === 'CRITICAL_BLOCK' && item.conversationId === criticalConversationId,
          ) ?? null;
      return criticalItem !== null;
    });
    await waitFor(
      () => notifications.filter((item) => item.pendencyId === criticalItem!.id).length === 2,
    );
    expect(
      notifications
        .filter((item) => item.pendencyId === criticalItem!.id)
        .map((item) => item.recipientAuthSubject)
        .sort(),
    ).toEqual(['auth-notify-chat', 'auth-notify-owner']);

    const criticalTakeover = await owner.inject(app, {
      method: 'POST',
      url: `/api/conversations/${criticalConversationId}/takeover`,
    });
    expect(criticalTakeover.statusCode).toBe(200);
    const criticalBefore = notifications.filter(
      (item) => item.pendencyId === criticalItem!.id,
    ).length;
    await forcePendencyDue(criticalItem!.id);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(notifications.filter((item) => item.pendencyId === criticalItem!.id)).toHaveLength(
      criticalBefore,
    );
    await app.close();
  }, 15_000);

  async function forceNotificationDue(targetId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
      await client.query(
        `UPDATE actionable_pendencies SET next_notification_at = now()
         WHERE tenant_id = $1 AND target_id = $2 AND status = 'OPEN'`,
        [tenantId, targetId],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  async function forcePendencyDue(pendencyId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
      await client.query(
        `UPDATE actionable_pendencies SET next_notification_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, pendencyId],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }

  async function notificationAttemptStatuses(targetId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
      const result = await client.query<{ status: string }>(
        `SELECT notification_attempts.status
         FROM notification_attempts
         JOIN actionable_pendencies
           ON actionable_pendencies.tenant_id = notification_attempts.tenant_id
          AND actionable_pendencies.id = notification_attempts.pendency_id
         WHERE actionable_pendencies.tenant_id = $1 AND actionable_pendencies.target_id = $2
         ORDER BY notification_attempts.recipient_auth_subject`,
        [tenantId, targetId],
      );
      await client.query('COMMIT');
      return result.rows.map((row) => row.status);
    } finally {
      client.release();
    }
  }
});
