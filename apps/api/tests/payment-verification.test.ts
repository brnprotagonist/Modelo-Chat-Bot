import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { configureWhatsAppIntegration, migrate, publishPlaybookVersion } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '11111111-1111-4111-8111-111111111111';
const phoneNumberId = 'phone-robinson-ticket53';
const appSecret = 'meta-app-secret-ticket-53';
const verifyToken = 'verify-token-ticket-53';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const quoteReadyDecision: SalesTurnDecision = {
  reply_parts: ['Com esses dados eu vou confirmar o valor certinho pra você'],
  intent: 'PEDIDO_ORCAMENTO',
  commercial_stage: 'QUOTE_READY',
  temperature: 'QUENTE',
  signals: ['pediu orçamento', 'informou dados suficientes'],
  classification_reason: 'O pedido tem contexto suficiente para decisão humana de preço.',
  objection: null,
  facts_learned: [
    { key: 'item', value: 'sofá' },
    { key: 'quantidade', value: '1' },
    { key: 'medidas', value: '2,10 m' },
    { key: 'localização', value: 'Centro, Bertioga' },
  ],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Aguardar aprovação humana do orçamento.',
  proposed_action: 'REQUEST_QUOTE',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [{ key: 'interesse', value: 'reforma de sofá' }],
};

const paymentDecision: SalesTurnDecision = {
  ...quoteReadyDecision,
  reply_parts: [
    'Vou encaminhar o comprovante para conferência e seguimos assim que o recebimento for validado',
  ],
  intent: 'COMPROVANTE_PAGAMENTO',
  commercial_stage: 'PAYMENT_PENDING_VERIFICATION',
  signals: ['cliente informou pagamento e enviou comprovante'],
  classification_reason: 'Há alegação de pagamento aguardando validação humana.',
  facts_learned: [],
  next_best_action: 'Aguardar conferência humana do pagamento.',
  proposed_action: 'NONE',
  opportunity_updates: [],
};

function payload(id: string, from: string, body: string, timestamp: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket53',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: `Cliente ${from.slice(-4)}` }, wa_id: from }],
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

function imagePayload(id: string, from: string, timestamp: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket53',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: `Cliente ${from.slice(-4)}` }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp,
                  type: 'image',
                  image: {
                    id: `media-${id}`,
                    mime_type: 'image/jpeg',
                  },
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

describeWithDatabase('payment verification tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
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
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES ('auth-member-ticket50', 'member@example.test', 'Integrante Teste')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, 'auth-member-ticket50', 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId],
    );
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  function buildPaymentApp(imageVisibleFacts = ['Comprovante Pix visível na imagem.']) {
    let aiMessage = 0;
    let quoteMessage = 0;
    return buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          const latestMessage = context.recent_messages
            .filter((message) => message.direction === 'INBOUND')
            .at(-1);
          const latestEvidence = [
            latestMessage?.body ?? '',
            ...(latestMessage?.media?.observation?.visible_facts ?? []),
          ].join('\n');
          return /paguei|comprovante/i.test(latestEvidence) ? paymentDecision : quoteReadyDecision;
        },
        sendWhatsAppText: async () => {
          aiMessage += 1;
          return { messageId: `wamid.ai.ticket53.${aiMessage}` };
        },
      },
      mediaAdapters: {
        downloadWhatsAppMedia: async () => ({
          bytes: Buffer.from('receipt-image'),
          mimeType: 'image/jpeg',
          sha256: null,
        }),
        storeRawMedia: async () => undefined,
        deleteRawMedia: async () => undefined,
        transcribeAudio: async () => '',
        interpretMedia: async () => ({
          visibleFacts: imageVisibleFacts,
          inferredFacts: [],
          uncertainty: [],
          needsMoreEvidence: false,
          suggestedQuestions: [],
        }),
      },
      whatsappSender: async () => {
        quoteMessage += 1;
        return { messageId: `wamid.quote.ticket53.${quoteMessage}` };
      },
    });
  }

  async function createApprovedQuote(app: TestApp, from: string, sequence: number) {
    const daniel = authenticatedSession('auth-daniel');
    const quoteBody = payload(
      `wamid.ticket53.quote.${sequence}`,
      from,
      'Quero o orçamento para 1 sofá de 2,10 m no Centro de Bertioga.',
      String(1725005300 + sequence * 10),
    );
    expect((await postWebhook(app, quoteBody)).statusCode).toBe(200);

    let quoteId = '';
    let conversationId = '';
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      const item = center
        .json()
        .quotesAwaitingValue.items.find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === from,
        );
      quoteId = item?.id ?? '';
      conversationId = item?.conversationId ?? '';
      return Boolean(quoteId && conversationId);
    });

    const approval = await daniel.inject(app, {
      method: 'POST',
      url: `/api/quote-requests/${quoteId}/approve`,
      headers: { 'content-type': 'application/json' },
      payload: {
        valueType: 'FINAL',
        amountCents: 100_000,
        conditions: '50% de sinal e 50% na entrega.',
      },
    });
    expect(approval.statusCode).toBe(201);
    // O envio do orçamento resolve a Pendência sem calar a IA (#461): a conversa
    // segue AI_ACTIVE para o comprovante ser processado na hora.
    const control = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
    return { daniel, conversationId };
  }

  async function createPendingPayment(app: TestApp, from: string, sequence: number) {
    const { daniel } = await createApprovedQuote(app, from, sequence);

    const paymentBody = payload(
      `wamid.ticket53.payment.${sequence}`,
      from,
      'Paguei o sinal. Segue o comprovante para conferência.',
      String(1725005301 + sequence * 10),
    );
    expect((await postWebhook(app, paymentBody)).statusCode).toBe(200);

    let payment: { id: string; conversationId: string; opportunityId: string } | null = null;
    await waitFor(async () => {
      const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
      payment =
        center
          .json()
          .paymentsAwaitingVerification.items.find(
            (candidate: { contact: { whatsappUserId: string } }) =>
              candidate.contact.whatsappUserId === from,
          ) ?? null;
      return payment !== null;
    });
    // A Pendência de comprovante não cala a IA (#459): o pagamento fica com o
    // dono e a IA continua o resto do atendimento.
    await waitFor(async () => {
      const state = await pool.query<{ control_state: string }>(
        `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
        [tenantId, payment!.conversationId],
      );
      return state.rows[0]?.control_state === 'AI_ACTIVE';
    });
    return { daniel, payment: payment! };
  }

  it('creates pending verification from image-only receipt evidence and ignores unrelated images', async () => {
    const receiptApp = await buildPaymentApp(['Comprovante Pix visível na imagem.']);
    const receiptFrom = '5513995300005';
    const { daniel } = await createApprovedQuote(receiptApp, receiptFrom, 5);

    expect(
      (
        await postWebhook(
          receiptApp,
          imagePayload('wamid.ticket53.payment.image.5', receiptFrom, String(1725005301 + 5 * 10)),
        )
      ).statusCode,
    ).toBe(200);

    let receiptPayment: { status: string } | null = null;
    await waitFor(async () => {
      const center = await daniel.inject(receiptApp, { method: 'GET', url: '/api/action-center' });
      receiptPayment =
        center
          .json()
          .paymentsAwaitingVerification.items.find(
            (candidate: { contact: { whatsappUserId: string } }) =>
              candidate.contact.whatsappUserId === receiptFrom,
          ) ?? null;
      return receiptPayment !== null;
    });
    expect(receiptPayment).toEqual(expect.objectContaining({ status: 'PENDING_VERIFICATION' }));
    await receiptApp.close();

    const unrelatedApp = await buildPaymentApp(['Foto de um sofá com tecido rasgado.']);
    const unrelatedFrom = '5513995300006';
    const { daniel: unrelatedDaniel, conversationId: unrelatedConversationId } =
      await createApprovedQuote(unrelatedApp, unrelatedFrom, 6);

    expect(
      (
        await postWebhook(
          unrelatedApp,
          imagePayload(
            'wamid.ticket53.payment.image.6',
            unrelatedFrom,
            String(1725005301 + 6 * 10),
          ),
        )
      ).statusCode,
    ).toBe(200);

    await waitFor(async () => {
      const settled = await pool.query<{ settled: boolean }>(
        `SELECT processed_generation >= generation AND processing_generation IS NULL AS settled
         FROM conversation_jobs
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, unrelatedConversationId],
      );
      return settled.rows[0]?.settled === true;
    });
    const unrelatedCenter = await unrelatedDaniel.inject(unrelatedApp, {
      method: 'GET',
      url: '/api/action-center',
    });
    expect(
      unrelatedCenter
        .json()
        .paymentsAwaitingVerification.items.some(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === unrelatedFrom,
        ),
    ).toBe(false);
    await unrelatedApp.close();
  }, 20_000);

  it('keeps a payment claim pending and blocks a user without APROVAR_PAGAMENTOS', async () => {
    const app = await buildPaymentApp();
    const from = '5513995300001';
    const { daniel, payment } = await createPendingPayment(app, from, 1);

    const before = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = before
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) => item.contact.whatsappUserId === from,
      );
    expect(conversation).toEqual(
      expect.objectContaining({
        // Pendência de comprovante não cala a IA (#459).
        controlState: 'AI_ACTIVE',
        contact: expect.objectContaining({ relationship: 'LEAD' }),
        opportunity: expect.objectContaining({ result: null }),
      }),
    );

    const member = authenticatedSession('auth-member-ticket50');
    const memberCenter = await member.inject(app, { method: 'GET', url: '/api/action-center' });
    expect(memberCenter.statusCode).toBe(200);
    expect(memberCenter.json().paymentsAwaitingVerification).toEqual({ count: 0, items: [] });

    const forbidden = await member.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${payment.id}/decision?tenant_id=${tenantId}`,
      headers: { 'content-type': 'application/json' },
      payload: { result: 'CONFIRMED', amountCents: 50_000 },
    });
    expect(forbidden.statusCode).toBe(403);

    const detail = await daniel.inject(app, {
      method: 'GET',
      url: `/api/payment-verifications/${payment.id}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual(
      expect.objectContaining({
        status: 'PENDING_VERIFICATION',
        verifiedByAuthSubject: null,
        verifiedAt: null,
      }),
    );
    await app.close();
  });

  it.each([
    ['AMOUNT_MISMATCH', 2, 40_000],
    ['NOT_FOUND', 3, null],
  ] as const)(
    'records %s without closing the opportunity',
    async (result, sequence, amountCents) => {
      const app = await buildPaymentApp();
      const from = `551399530000${sequence}`;
      const { daniel, payment } = await createPendingPayment(app, from, sequence);
      const decision = await daniel.inject(app, {
        method: 'POST',
        url: `/api/payment-verifications/${payment.id}/decision`,
        headers: { 'content-type': 'application/json' },
        payload: {
          result,
          ...(amountCents ? { amountCents } : {}),
          note:
            result === 'AMOUNT_MISMATCH'
              ? 'Valor recebido não bate com o sinal.'
              : 'Pix não localizado.',
        },
      });
      expect(decision.statusCode).toBe(200);

      const detail = await daniel.inject(app, {
        method: 'GET',
        url: `/api/payment-verifications/${payment.id}`,
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json()).toEqual(
        expect.objectContaining({
          status: result,
          verifiedByAuthSubject: 'auth-daniel',
          verifiedAt: expect.any(String),
        }),
      );

      const conversations = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
      const conversation = conversations
        .json()
        .find(
          (item: { contact: { whatsappUserId: string } }) => item.contact.whatsappUserId === from,
        );
      expect(conversation).toEqual(
        expect.objectContaining({
          controlState: 'AI_ACTIVE',
          contact: expect.objectContaining({ relationship: 'LEAD' }),
          opportunity: expect.objectContaining({ result: null }),
        }),
      );
      await app.close();
    },
  );

  it('confirms payment exactly once, converts the contact, updates revenue and closes only the payment Pendência', async () => {
    const app = await buildPaymentApp();
    const from = '5513995300004';
    const { daniel, payment } = await createPendingPayment(app, from, 4);
    // Uma condição fora da política segue aberta na mesma conversa: confirmar o
    // pagamento não pode fechar nem assumir este outro assunto (jornada real de
    // 02/12/2026, achado B).
    const otherPendency = await pool.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'HUMAN_REQUEST', $2, 'CONVERSATION', $3, $3,
         'ASSUMIR_CHAT', 'Condição fora da política comercial')
       RETURNING id`,
      [tenantId, `payment-confirm-other-${payment.id}`, payment.conversationId],
    );
    const outboundBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM messages
       WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'OUTBOUND'`,
      [tenantId, payment.conversationId],
    );

    const baseline = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
    const baselineValue = baseline.json().confirmedValueCents as number;

    const payloadDecision = { result: 'CONFIRMED', amountCents: 50_000 };
    await waitFor(async () => {
      const settled = await pool.query<{ settled: boolean }>(
        `SELECT processed_generation >= generation AND processing_generation IS NULL AS settled
         FROM conversation_jobs
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, payment.conversationId],
      );
      return settled.rows[0]?.settled === true;
    });
    const forcedSending = await pool.query(
      `UPDATE conversation_jobs SET send_state = 'SENDING'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, payment.conversationId],
    );
    expect(forcedSending.rowCount).toBe(1);
    const busy = await daniel.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${payment.id}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: payloadDecision,
    });
    expect(busy.statusCode).toBe(409);
    expect(busy.json()).toEqual({ error: 'conversation_busy' });
    await pool.query(
      `UPDATE conversation_jobs SET send_state = 'SENT'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, payment.conversationId],
    );
    await pool.query(
      `INSERT INTO calendar_reservations (
         tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key
       ) VALUES ($1, $2, 'svc_payment_verification', 'Corte', 'Cliente',
         now() + interval '1 day', now() + interval '1 day 30 minutes',
         'AGUARDANDO_PIX', now() + interval '30 minutes', $3)`,
      [tenantId, payment.conversationId, `payment-verification-${payment.id}`],
    );

    const confirmed = await daniel.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${payment.id}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: payloadDecision,
    });
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.json()).toEqual(expect.objectContaining({ status: 'CONFIRMED' }));

    // A reserva da agenda foi marcada na mesma transação do pagamento, antes
    // de qualquer trabalho no Google (#442).
    const reservation = await pool.query<{
      status: string;
      payment_confirmed_at: Date | null;
    }>(
      `SELECT status, payment_confirmed_at
       FROM calendar_reservations
       WHERE tenant_id = $1 AND conversation_id = $2
       ORDER BY created_at DESC
       LIMIT 1`,
      [tenantId, payment.conversationId],
    );
    expect(reservation.rows[0]).toMatchObject({
      status: 'CONFIRMADA',
      payment_confirmed_at: expect.any(Date),
    });

    const retry = await daniel.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${payment.id}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: payloadDecision,
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(
      expect.objectContaining({ status: 'CONFIRMED', idempotent: true }),
    );

    const conversations = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = conversations
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) => item.contact.whatsappUserId === from,
      );
    expect(conversation).toEqual(
      expect.objectContaining({
        controlState: 'AI_ACTIVE',
        contact: expect.objectContaining({ relationship: 'CUSTOMER' }),
        opportunity: expect.objectContaining({ result: 'WON' }),
      }),
    );

    const otherStillOpen = await pool.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenantId, otherPendency.rows[0]!.id],
    );
    expect(otherStillOpen.rows[0]?.status).toBe('OPEN');
    const paymentPendency = await pool.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'PAYMENT_VERIFICATION' AND target_id = $2`,
      [tenantId, payment.id],
    );
    expect(paymentPendency.rows[0]?.status).toBe('RESOLVED');

    // A dúvida pós-venda recebe um turno da IA, sem Devolver para a IA.
    expect(
      (
        await postWebhook(
          app,
          payload(
            'wamid.ticket53.afterpay.4',
            from,
            'Obrigado! Precisa levar alguma coisa no dia?',
            '1725005399',
          ),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(async () => {
      const outbound = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM messages
         WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'OUTBOUND'`,
        [tenantId, payment.conversationId],
      );
      return Number(outbound.rows[0]?.count) > Number(outboundBefore.rows[0]?.count);
    });

    const center = await daniel.inject(app, { method: 'GET', url: '/api/action-center' });
    expect(center.json().confirmedValueCents).toBe(baselineValue + 50_000);
    expect(
      center
        .json()
        .paymentsAwaitingVerification.items.some((item: { id: string }) => item.id === payment.id),
    ).toBe(false);

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'PAYMENT_VERIFICATION' AND target_id = $2
       ORDER BY created_at`,
      [tenantId, payment.id],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(['PAYMENT_CONFIRMED']);
    await app.close();
  });
});
