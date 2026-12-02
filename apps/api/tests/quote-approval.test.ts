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
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES, waitingMessageForSubject } from '../src/sales/decision.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '52525252-5252-4252-8252-525252525252';
const phoneNumberId = 'phone-robinson-ticket52';
const appSecret = 'meta-app-secret-ticket-52';
const verifyToken = 'verify-token-ticket-52';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const collectingDecision: SalesTurnDecision = {
  reply_parts: [
    'Consigo confirmar o valor pra você. Antes, me passa a quantidade, as medidas aproximadas e a localização?',
  ],
  intent: 'PEDIDO_ORCAMENTO',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente pediu orçamento'],
  classification_reason: 'Há intenção de preço, mas ainda faltam dados para precificar.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['quantidade', 'medidas', 'localização'],
  next_best_action: 'Coletar os dados mínimos para orçamento.',
  proposed_action: 'REQUEST_QUOTE',
  handoff: { requested: false, reason: null },
  memory_updates: [{ key: 'item', value: 'sofá' }],
  opportunity_updates: [{ key: 'interesse', value: 'reforma de sofá' }],
};

const quoteReadyDecision: SalesTurnDecision = {
  ...collectingDecision,
  reply_parts: ['Com esses dados eu vou confirmar o valor certinho pra você'],
  commercial_stage: 'Orçamento prévio, aguardando valor humano',
  temperature: 'QUENTE',
  signals: ['pediu orçamento', 'informou quantidade, medidas e localização'],
  classification_reason: 'O pedido tem contexto suficiente para decisão humana de preço.',
  facts_learned: [
    { key: 'quantidade', value: '1' },
    { key: 'medidas', value: '2,10 m' },
    { key: 'localização', value: 'Centro, Bertioga' },
    { key: 'problema', value: 'tecido descascando' },
  ],
  missing_required_fields: [],
  next_best_action: 'Aguardar aprovação humana do orçamento.',
  proposed_action: 'REQUEST_QUOTE',
  opportunity_updates: [{ key: 'interesse', value: 'reforma de sofá com estimativa prévia' }],
};

function payload(id: string, from: string, body: string, timestamp: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket52',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Orçamento' }, wa_id: from }],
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

const waitFor = createWaitFor(7_000);

describeWithDatabase('quote approval tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
      ('auth-quote-owner', 'quote-owner@example.test', 'Owner Orçamentos'),
      ('auth-quote-member', 'quote-member@example.test', 'Membro Orçamentos')
      ON CONFLICT (auth_subject) DO UPDATE
      SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'ticket-52-quotes', 'Tenant Ticket 52 Orçamentos', true)
       ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name, ai_enabled = true`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-quote-owner', 'OWNER'),
       ($1, 'auth-quote-member', 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE
       SET role = EXCLUDED.role, is_active = true`,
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
      sourceRefs: [
        'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md',
        'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md',
      ],
      publishedBy: 'test-operator',
    });
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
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

  async function resolveOpenHandoff(conversationId: string) {
    // Simula a ação humana que resolve a Pendência sem passar pelo Painel: o
    // teste só precisa do estado resultante para a IA seguir o atendimento.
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

  it('collects Quote Ready context, requires authorized approval, and sends only the approved proposal', async () => {
    const salesSends: Array<{ to: string; body: string }> = [];
    const quoteSends: Array<{ to: string; body: string }> = [];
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
          return latest.startsWith('Quanto fica') ? collectingDecision : quoteReadyDecision;
        },
        sendWhatsAppText: async ({ to, body }) => {
          salesSends.push({ to, body });
          return { messageId: `wamid.ai.ticket52.${salesSends.length}` };
        },
      },
      whatsappSender: async ({ to, body }) => {
        quoteSends.push({ to, body });
        return { messageId: `wamid.quote.ticket52.${quoteSends.length}` };
      },
    });
    const daniel = authenticatedSession('auth-quote-owner');
    const member = authenticatedSession('auth-quote-member');
    const from = '5513995200001';

    const early = payload(
      'wamid.ticket52.early',
      from,
      'Quanto fica para reformar meu sofá?',
      '1725005201',
    );
    expect((await postWebhook(app, early)).statusCode).toBe(200);
    await waitFor(() => salesSends.length === 1);
    await waitForSalesJobToSettle('wamid.ticket52.early');
    expect(salesSends[0]?.body).not.toMatch(/R\$\s*\d/);

    const beforeReady = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
    expect(beforeReady.statusCode).toBe(200);
    expect(
      beforeReady
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === from,
        ),
    ).toBeUndefined();

    const ready = payload(
      'wamid.ticket52.ready',
      from,
      'É 1 sofá de 2,10 m, no Centro de Bertioga. O tecido está descascando.',
      '1725005202',
    );
    expect((await postWebhook(app, ready)).statusCode).toBe(200);
    await waitFor(() => salesSends.length === 2);
    await waitForSalesJobToSettle('wamid.ticket52.ready');
    expect(salesSends[1]?.body).not.toMatch(/R\$\s*\d/);

    const actionCenter = await daniel.inject(app, {
      method: 'GET',
      url: '/api/action-center?tenant_id=22222222-2222-4222-8222-222222222222',
    });
    expect(actionCenter.statusCode).toBe(200);
    const pending = actionCenter.json().quotesAwaitingValue;
    const pendingItem = pending.items.find(
      (candidate: { contact: { whatsappUserId: string } }) =>
        candidate.contact.whatsappUserId === from,
    );
    expect(pendingItem).toEqual(
      expect.objectContaining({
        status: 'PENDING',
        contact: { name: 'Cliente Orçamento', whatsappUserId: from },
        scope: expect.objectContaining({
          facts: expect.arrayContaining([
            { key: 'item', value: 'sofá' },
            { key: 'quantidade', value: '1' },
            { key: 'medidas', value: '2,10 m' },
            { key: 'localização', value: 'Centro, Bertioga' },
          ]),
        }),
      }),
    );
    const requestId = pendingItem.id as string;
    const conversationId = pendingItem.conversationId as string;
    const opportunityId = pendingItem.opportunityId as string;

    const waiting = payload(
      'wamid.ticket52.waiting',
      from,
      'Ainda estou aguardando o orçamento.',
      '1725005203',
    );
    expect((await postWebhook(app, waiting)).statusCode).toBe(200);
    // Pendência de orçamento aberta: a IA fica em silêncio mesmo com nova
    // mensagem do cliente.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(salesSends).toHaveLength(2);
    expect(contexts).toHaveLength(2);

    const memberCenter = await member.inject(app, { method: 'GET', url: '/api/action-center' });
    expect(memberCenter.statusCode).toBe(200);
    expect(memberCenter.json().quotesAwaitingValue).toEqual({ count: 0, items: [] });

    const forbidden = await member.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${requestId}/approve?tenant_id=${tenantId}`,
      headers: { 'content-type': 'application/json' },
      payload: {
        valueType: 'ESTIMATE',
        amountCents: 200_000,
        conditions: '50% de entrada e 50% na entrega.',
      },
    });
    expect(forbidden.statusCode).toBe(403);
    expect(quoteSends).toHaveLength(0);

    const approved = await daniel.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${requestId}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: {
        valueType: 'ESTIMATE',
        amountCents: 200_000,
        conditions: '50% de entrada e 50% na entrega.',
      },
    });
    expect(approved.statusCode).toBe(201);
    await waitFor(() => quoteSends.length === 1);
    expect(quoteSends[0]).toEqual(
      expect.objectContaining({
        to: from,
        body: expect.stringMatching(/R\$\s2\.000,00/),
      }),
    );
    expect(quoteSends[0]!.body).toContain('50% de entrada e 50% na entrega.');
    expect(quoteSends[0]!.body).toContain('7 dias');

    const detail = await daniel.inject(app, {
      method: 'GET',
      url: `/api/quote-requests/${requestId}`,
    });
    expect(detail.statusCode).toBe(200);
    const quote = detail.json();
    expect(quote).toEqual(
      expect.objectContaining({
        id: requestId,
        status: 'SENT',
        conversationId,
        opportunityId,
        versions: [
          expect.objectContaining({
            version: 1,
            valueType: 'ESTIMATE',
            amountCents: 200_000,
            conditions: '50% de entrada e 50% na entrega.',
            approvedByAuthSubject: 'auth-quote-owner',
            approvedAt: expect.any(String),
            sendState: 'SENT',
          }),
        ],
      }),
    );
    const presentedAt = new Date(quote.versions[0].presentedAt as string).getTime();
    const expiresAt = new Date(quote.versions[0].expiresAt as string).getTime();
    expect(expiresAt - presentedAt).toBe(7 * 24 * 60 * 60 * 1000);

    const conversation = await daniel.inject(app, {
      method: 'GET',
      url: `/api/conversations/${conversationId}`,
    });
    expect(conversation.statusCode).toBe(200);
    expect(conversation.json()).toEqual(
      expect.objectContaining({
        // Enviar o orçamento resolve a Pendência sem calar a IA (#461).
        controlState: 'AI_ACTIVE',
        messages: expect.arrayContaining([
          expect.objectContaining({ direction: 'OUTBOUND', body: quoteSends[0]!.body }),
        ]),
      }),
    );

    const afterSend = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
    expect(afterSend.statusCode).toBe(200);
    expect(
      afterSend
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === from,
        ),
    ).toBeUndefined();
    await app.close();
  });

  it('invalidates a pending quote when a price-relevant scope field changes', async () => {
    const firstScope: SalesTurnDecision = {
      ...quoteReadyDecision,
      facts_learned: [
        { key: 'item', value: 'sofá' },
        { key: 'quantidade', value: '1' },
        { key: 'medidas', value: '2,10 m' },
        { key: 'localização', value: 'Centro, Bertioga' },
        { key: 'problema', value: 'tecido descascando' },
      ],
    };
    const changedScope: SalesTurnDecision = {
      ...firstScope,
      facts_learned: [{ key: 'medidas', value: '2,30 m' }],
      classification_reason: 'A medida mudou e o preço precisa ser revalidado.',
    };
    let sendSequence = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          const latest =
            context.recent_messages.filter((message) => message.direction === 'INBOUND').at(-1)
              ?.body ?? '';
          return latest.startsWith('Corrigindo:') ? changedScope : firstScope;
        },
        sendWhatsAppText: async () => {
          sendSequence += 1;
          return { messageId: `wamid.ai.ticket52.scope.${sendSequence}` };
        },
      },
    });
    const daniel = authenticatedSession('auth-quote-owner');
    const from = '5513995200002';

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket52.scope.1',
            from,
            'É 1 sofá de 2,10 m no Centro. Quero orçamento.',
            '1725005211',
          ),
        )
      ).statusCode,
    ).toBe(200);
    let firstRequestId = '';
    let firstConversationId = '';
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string }; conversationId: string }) =>
            candidate.contact.whatsappUserId === from,
        );
      firstRequestId = item?.id ?? '';
      firstConversationId = item?.conversationId ?? '';
      return Boolean(firstRequestId);
    });

    // O cliente corrige o escopo enquanto a Pendência está aberta: a IA só
    // processa a correção depois da ação humana que resolve o orçamento.
    await resolveOpenHandoff(firstConversationId);

    expect(
      (
        await postWebhook(
          app,
          payload('wamid.ticket52.scope.2', from, 'Corrigindo: a medida é 2,30 m.', '1725005212'),
        )
      ).statusCode,
    ).toBe(200);

    let replacement: {
      id: string;
      scope: { facts: Array<{ key: string; value: string }> };
    } | null = null;
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      replacement =
        center
          .json()
          .quotesAwaitingValue.items.find(
            (candidate: { contact: { whatsappUserId: string }; id: string }) =>
              candidate.contact.whatsappUserId === from && candidate.id !== firstRequestId,
          ) ?? null;
      return replacement !== null;
    });
    expect(replacement!.scope.facts).toContainEqual({ key: 'medidas', value: '2,30 m' });

    const old = await daniel.inject(app, {
      method: 'GET',
      url: `/api/quote-requests/${firstRequestId}`,
    });
    expect(old.statusCode).toBe(200);
    expect(old.json()).toEqual(expect.objectContaining({ status: 'REVALIDATION_REQUIRED' }));
    await app.close();
  }, 15_000);

  it('requires a new approval after the seven-day proposal validity expires', async () => {
    const scopeDecision: SalesTurnDecision = {
      ...quoteReadyDecision,
      facts_learned: [
        { key: 'item', value: 'sofá' },
        { key: 'quantidade', value: '1' },
        { key: 'medidas', value: '2,00 m' },
        { key: 'localização', value: 'Centro, Bertioga' },
        { key: 'problema', value: 'tecido rasgado' },
      ],
    };
    let turn = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => scopeDecision,
        sendWhatsAppText: async () => {
          turn += 1;
          return { messageId: `wamid.ai.ticket52.expiry.${turn}` };
        },
      },
      whatsappSender: async () => ({ messageId: 'wamid.quote.ticket52.expiry' }),
    });
    const daniel = authenticatedSession('auth-quote-owner');
    const from = '5513995200003';

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket52.expiry.1',
            from,
            'É 1 sofá de 2 m no Centro, com tecido rasgado. Quero orçamento.',
            '1725005221',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let originalRequestId = '';
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === from,
        );
      originalRequestId = item?.id ?? '';
      return Boolean(originalRequestId);
    });

    const approved = await daniel.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${originalRequestId}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: { valueType: 'ESTIMATE', amountCents: 180_000 },
    });
    expect(approved.statusCode).toBe(201);
    // O envio do orçamento não inicia silêncio: a IA segue a venda na hora.

    // Time travel only the fixture; the behavior under test remains HTTP -> engine -> Action Center.
    await pool.query(
      `UPDATE quote_versions
       SET presented_at = now() - interval '8 days', expires_at = now() - interval '1 day'
       WHERE tenant_id = $1 AND quote_request_id = $2`,
      [tenantId, originalRequestId],
    );

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket52.expiry.2',
            from,
            'Quero seguir com aquele orçamento.',
            '1725005222',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let replacementRequestId = '';
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string }; id: string }) =>
            candidate.contact.whatsappUserId === from && candidate.id !== originalRequestId,
        );
      replacementRequestId = item?.id ?? '';
      return Boolean(replacementRequestId);
    });
    expect(replacementRequestId).not.toBe(originalRequestId);

    const expired = await daniel.inject(app, {
      method: 'GET',
      url: `/api/quote-requests/${originalRequestId}`,
    });
    expect(expired.statusCode).toBe(200);
    expect(expired.json()).toEqual(expect.objectContaining({ status: 'REVALIDATION_REQUIRED' }));
    await app.close();
  });

  it('collects, waits once and resumes the sale with the owner value and Pix', async () => {
    const pixKey = 'pix@ticket52.example.test';
    await pool.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, method, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, 'PIX', 'Pix principal', 'EMAIL', $2, 'Tapeçaria Robinson', true, true)
       ON CONFLICT (tenant_id, pix_key) DO UPDATE SET is_active = true, is_default = true`,
      [tenantId, pixKey],
    );

    const collecting: SalesTurnDecision = {
      ...collectingDecision,
      reply_parts: ['Consigo ver sim. A reforma é de quantas peças?'],
      missing_required_fields: ['quantidade', 'medidas'],
      quote_request: null,
      proposed_action: 'REQUEST_QUOTE',
    };
    const quoteHandoff: SalesTurnDecision = {
      ...quoteReadyDecision,
      reply_parts: ['texto livre que o backend substitui'],
      proposed_action: 'HANDOFF',
      handoff: {
        requested: true,
        reason: 'Orçamento de reforma de sofá fora do catálogo',
        reason_code: 'UNCATALOGUED_QUOTE',
      },
      quote_request: {
        item: 'Reforma de sofá 3 lugares',
        quantity: '1',
        measurements: '2,10 m',
        photo_received: true,
        desired_date: '10/12',
      },
    };
    const pixWithOwnerValue: SalesTurnDecision = {
      ...quoteReadyDecision,
      reply_parts: [
        'Consegui confirmar pra você: o valor final fica em R$ 2.000,00.',
        `Pix: ${pixKey} — Tapeçaria Robinson. Me manda o comprovante?`,
      ],
      proposed_action: 'REPLY_ONLY',
      contact_stage: 'Aguardando pagamento',
      handoff: { requested: false, reason: null },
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
          if (latest.startsWith('Quanto fica mesmo')) {
            return {
              ...quoteHandoff,
              reply_parts: ['já te respondo'],
              chasing_pending_subject: true,
            };
          }
          if (latest.startsWith('Quanto fica')) return collecting;
          if (latest.startsWith('É 1 sofá')) return quoteHandoff;
          if (latest.startsWith('Qual a chave Pix')) return pixWithOwnerValue;
          return collecting;
        },
        sendWhatsAppText: async ({ body }) => {
          salesSends.push({ body });
          return { messageId: `wamid.ai.ticket52.full.${salesSends.length}` };
        },
      },
      whatsappSender: async ({ body }) => {
        quoteSends.push({ body });
        return { messageId: `wamid.quote.ticket52.full.${quoteSends.length}` };
      },
    });
    const daniel = authenticatedSession('auth-quote-owner');
    const from = '5513995200009';

    expect(
      (
        await postWebhook(
          app,
          payload('wamid.ticket52.full.1', from, 'Quanto fica a reforma do sofá?', '1725005301'),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length === 1);
    await waitForSalesJobToSettle('wamid.ticket52.full.1');
    // Coleta: uma pergunta curta e nenhum valor ao cliente.
    expect(salesSends[0]!.body).toContain('quantas peças');
    expect(salesSends[0]!.body).not.toMatch(/R\$\s*\d/);

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket52.full.2',
            from,
            'É 1 sofá de 2,10 m, no Centro de Bertioga. Mandei foto.',
            '1725005302',
          ),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length === 2);
    await waitForSalesJobToSettle('wamid.ticket52.full.2');
    // Aviso único do orçamento, exatamente a mensagem fixa e sem valor inventado.
    expect(salesSends[1]!.body).toBe(HANDOFF_CUSTOMER_MESSAGES.QUOTE);
    expect(salesSends[1]!.body).not.toMatch(/R\$\s*\d/);

    let requestId = '';
    let conversationId = '';
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: {
            contact: { whatsappUserId: string };
            id: string;
            conversationId: string;
          }) => candidate.contact.whatsappUserId === from,
        );
      requestId = item?.id ?? '';
      conversationId = item?.conversationId ?? '';
      return Boolean(requestId);
    });

    const detail = await daniel.inject(app, {
      method: 'GET',
      url: `/api/quote-requests/${requestId}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual(
      expect.objectContaining({
        status: 'PENDING',
        summary: 'Reforma de sofá 3 lugares · quantidade 1 · 2,10 m · foto enviada · para 10/12',
      }),
    );
    const pendency = await pool.query<{ kind: string }>(
      `SELECT kind FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(pendency.rows.map((row) => row.kind)).toContain('QUOTE_REQUEST');

    // Cobrança do orçamento em espera: a IA usa a espera fixa, uma vez a cada
    // 30 minutos — nunca repete o aviso do orçamento.
    expect(
      (
        await postWebhook(
          app,
          payload('wamid.ticket52.full.3', from, 'Quanto fica mesmo?', '1725005303'),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length === 3);
    await waitForSalesJobToSettle('wamid.ticket52.full.3');
    expect(salesSends[2]!.body).toBe(waitingMessageForSubject('orçamento'));
    expect(salesSends[2]!.body).not.toMatch(/R\$\s*\d/);

    const approved = await daniel.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${requestId}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: {
        valueType: 'FINAL',
        amountCents: 200_000,
        // Observação opcional do pop-up de orçamento (#463): vai ao cliente como
        // condição do orçamento aprovado.
        note: 'Entrada de 50% no Pix e o restante na entrega.',
      },
    });
    expect(approved.statusCode).toBe(201);
    await waitFor(() => quoteSends.length === 1);
    expect(quoteSends[0]!.body).toMatch(/R\$\s*2\.000,00/);
    expect(quoteSends[0]!.body).toContain('Entrada de 50% no Pix e o restante na entrega.');
    // A aprovação resolve a Pendência de orçamento: o dono não a vê mais aberta.
    const openQuotePendencies = await pool.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2
         AND kind = 'QUOTE_REQUEST' AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(openQuotePendencies.rowCount).toBe(0);
    // Sem silêncio de 15 minutos: a conversa já está com a IA para a próxima
    // mensagem ser respondida na hora, sem esperar relógio (#461).
    const control = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');

    expect(
      (
        await postWebhook(
          app,
          payload('wamid.ticket52.full.4', from, 'Qual a chave Pix?', '1725005304'),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => salesSends.length >= 4);
    await waitForSalesJobToSettle('wamid.ticket52.full.4');
    // O valor do dono vira o preço da conversa e a IA segue para o Pix.
    expect(contexts.at(-1)?.approved_quote).toEqual(
      expect.objectContaining({ amountCents: 200_000 }),
    );
    expect(salesSends[3]!.body).toContain('R$ 2.000,00');
    const pixTurn = salesSends
      .slice(3)
      .map((send) => send.body)
      .join(' ');
    expect(pixTurn).toContain(pixKey);
    expect(pixTurn).not.toMatch(/R\$\s*(?!2\.000,00)\d/);

    await app.close();
  }, 25_000);

  it('keeps an approved quote uncertain after a permanent Meta failure and never resends it', async () => {
    const quoteSends: string[] = [];
    let aiSends = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => quoteReadyDecision,
        sendWhatsAppText: async () => {
          aiSends += 1;
          return { messageId: `wamid.ai.ticket52.uncertain.${aiSends}` };
        },
      },
      whatsappSender: async ({ body }) => {
        quoteSends.push(body);
        return { failure: 'permanent', reason: 'Meta rejected message with HTTP 400' };
      },
    });
    const daniel = authenticatedSession('auth-quote-owner');
    const from = '5513995200005';

    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket52.uncertain.1',
            from,
            'É 1 sofá de 2 m no Centro, com tecido rasgado. Quero orçamento.',
            '1725005241',
          ),
        )
      ).statusCode,
    ).toBe(200);

    let requestId = '';
    let conversationId = '';
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === from,
        );
      requestId = item?.id ?? '';
      conversationId = item?.conversationId ?? '';
      return Boolean(requestId);
    });

    const approve = () =>
      daniel.inject(app, {
        method: 'POST',
        url: `/api/quote-requests/${requestId}/approve`,
        headers: { 'content-type': 'application/json' },
        payload: { valueType: 'ESTIMATE', amountCents: 180_000 },
      });

    const uncertain = await approve();
    expect(uncertain.statusCode).toBe(502);
    expect(uncertain.json()).toEqual({ error: 'quote_send_uncertain' });
    expect(quoteSends).toHaveLength(1);

    const detail = await daniel.inject(app, {
      method: 'GET',
      url: `/api/quote-requests/${requestId}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual(
      expect.objectContaining({
        status: 'APPROVED',
        versions: [
          expect.objectContaining({
            version: 1,
            sendState: 'UNCERTAIN',
            externalMessageId: null,
          }),
        ],
      }),
    );

    const pendency = await pool.query<{ reason_code: string }>(
      `SELECT reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND dedupe_key = $2 AND status = 'OPEN'`,
      [tenantId, `quote-send:${requestId}`],
    );
    expect(pendency.rows.map((row) => row.reason_code)).toEqual(['QUOTE_SEND_UNCERTAIN']);
    const persisted = await pool.query(
      `SELECT 1 FROM messages WHERE tenant_id = $1 AND conversation_id = $2 AND text_body = $3`,
      [tenantId, conversationId, quoteSends[0]!],
    );
    expect(persisted.rowCount).toBe(0);

    const repeated = await approve();
    expect(repeated.statusCode).toBe(409);
    expect(repeated.json()).toEqual({ error: 'quote_not_pending' });
    expect(quoteSends).toHaveLength(1);
    await app.close();
  });
});
