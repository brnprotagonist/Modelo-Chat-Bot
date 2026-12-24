import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe.sequential : describe.skip;
const tenant = 'f4000000-0000-4000-8000-000000000001';
const otherTenant = 'f4000000-0000-4000-8000-000000000002';
const phoneA = 'phone-payment-card-340-a';
const phoneB = 'phone-payment-card-340-b';

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));
  return {
    async inject(app: Awaited<ReturnType<typeof buildApp>>, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      for (const value of response.headers['set-cookie'] ?? []) {
        const first = (Array.isArray(value) ? value[0]! : value).split(';', 1)[0]!;
        const equals = first.indexOf('=');
        if (equals <= 0) continue;
        const name = first.slice(0, equals);
        const cookieValue = first.slice(equals + 1);
        if (cookieValue) cookies.set(name, cookieValue);
      }
      return response;
    },
  };
}

type Seeded = { contactId: string; conversationId: string; verificationId: string };

suite('card Comprovante enviado: confirma ou recusa com autorização e uma mensagem só', () => {
  let admin: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDatabase>;
  let appPool: Pool;
  let owner: ReturnType<typeof authenticatedSession>;
  let member: ReturnType<typeof authenticatedSession>;
  let otherOwner: ReturnType<typeof authenticatedSession>;
  const sent: Array<{ to: string; body: string }> = [];
  const pending = new Map<string, Seeded>();

  async function seed(tenantId: string, suffix: string, stage = 'Comprovante enviado') {
    const contact = await admin.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [tenantId, `5511999${suffix}`, `Cliente ${suffix}`, stage],
    );
    const contactId = contact.rows[0]!.id;
    const conversation = await admin.query<{ id: string }>(
      `INSERT INTO conversations (tenant_id, contact_id, phone_number_id, control_state)
       VALUES ($1, $2, $3, 'HUMAN_ACTIVE') RETURNING id`,
      [tenantId, contactId, tenantId === tenant ? phoneA : phoneB],
    );
    const conversationId = conversation.rows[0]!.id;
    const message = await admin.query<{ external_message_id: string }>(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Paguei, segue o comprovante', now())
       RETURNING external_message_id`,
      [tenantId, conversationId, `wamid.receipt.${suffix}`],
    );
    const opportunity = await admin.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, 'PAYMENT_PENDING_VERIFICATION', 'QUENTE',
         '[]', '[]', 'Comprovante aguardando conferência', 'Conferir pagamento',
         'NONE', '{}') RETURNING id`,
      [tenantId, conversationId, contactId],
    );
    const quote = await admin.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, $3, $4, $5, '{}', $6, 'SENT') RETURNING id`,
      [
        tenantId,
        contactId,
        conversationId,
        opportunity.rows[0]!.id,
        message.rows[0]!.external_message_id,
        `fp-${suffix}`,
      ],
    );
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, presented_at
       ) VALUES ($1, $2, 1, 'FINAL', 100000, $3, 'SENT', now())`,
      [
        tenantId,
        quote.rows[0]!.id,
        tenantId === tenant ? 'auth-payments-owner' : 'auth-payments-cross',
      ],
    );
    const verification = await admin.query<{ id: string }>(
      `INSERT INTO payment_verifications (
         tenant_id, contact_id, conversation_id, opportunity_id,
         quote_request_id, quote_version, source_external_message_id, receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, 1, $6, now()) RETURNING id`,
      [
        tenantId,
        contactId,
        conversationId,
        opportunity.rows[0]!.id,
        quote.rows[0]!.id,
        message.rows[0]!.external_message_id,
      ],
    );
    const seeded = { contactId, conversationId, verificationId: verification.rows[0]!.id };
    pending.set(`${suffix}`, seeded);
    return seeded;
  }

  beforeAll(async () => {
    await migrate(url!);
    admin = new Pool({ connectionString: url });
    await admin.query(
      `DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pulso_payment_card_340') THEN CREATE ROLE pulso_payment_card_340 NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$`,
    );
    const schema = (await admin.query('SELECT quote_ident(current_schema()) AS name')).rows[0]
      .name as string;
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO pulso_payment_card_340`);
    await admin.query(
      `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO pulso_payment_card_340`,
    );
    await admin.query(
      `GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO pulso_payment_card_340`,
    );
    for (const [subject, email] of [
      ['auth-payments-owner', 'auth-payments-owner@example.test'],
      ['auth-payments-member', 'auth-payments-member@example.test'],
      ['auth-quote-member', 'auth-quote-member@example.test'],
      ['auth-payments-cross', 'auth-payments-cross@example.test'],
    ])
      await admin.query(
        'INSERT INTO admin_identities(auth_subject,email) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [subject, email],
      );
    await admin.query(
      `INSERT INTO tenants(id,slug,name) VALUES($1,'payment-card-340','Pagamento 340'),($2,'payment-card-340-other','Pagamento 340 outro')`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
       ($1,'auth-payments-owner','OWNER'),($1,'auth-payments-member','MEMBER'),
       ($1,'auth-quote-member','MEMBER'),($2,'auth-payments-cross','OWNER')`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO membership_permissions(tenant_id,auth_subject,permission)
       VALUES ($1,'auth-payments-member','APROVAR_PAGAMENTOS')`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations(phone_number_id,tenant_id) VALUES($1,$2),($3,$4)`,
      [phoneA, tenant, phoneB, otherTenant],
    );
    await seed(tenant, '1', 'Comprovante enviado');
    await seed(tenant, '2', 'Comprovante enviado');
    await seed(otherTenant, '3', 'Comprovante enviado');

    const runtime = new URL(url!);
    runtime.searchParams.set(
      'options',
      (runtime.searchParams.get('options') ?? '') + ' -c role=pulso_payment_card_340',
    );
    db = createDatabase(runtime.toString());
    appPool = new Pool({ connectionString: runtime.toString() });
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: runtime.toString(),
      crmEnabled: true,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'payment-card-test-cookie-secret-at-least-32',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      whatsappSender: async (input) => {
        sent.push({ to: input.to, body: input.body });
        return { messageId: `wamid.payment.card.${sent.length}` };
      },
      dataLifecycleWorker: false,
    });
    owner = authenticatedSession('auth-payments-owner');
    member = authenticatedSession('auth-payments-member');
    otherOwner = authenticatedSession('auth-payments-cross');
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await db?.close();
    await appPool?.end();
    await admin?.end();
  });

  it('lists the pending receipt to authorized members and hides it from others', async () => {
    const visible = await owner.inject(app, { method: 'GET', url: '/api/crm/payment-cards' });
    expect(visible.statusCode, visible.body).toBe(200);
    expect(visible.json().canDecide).toBe(true);
    expect(visible.json().items).toHaveLength(2);
    expect(visible.json().items[0]).toEqual(
      expect.objectContaining({
        contactStage: 'Comprovante enviado',
        quoteAmountCents: 100_000,
      }),
    );
    expect(visible.json().defaultText).toContain('Ainda não identificamos seu pagamento');

    const denied = await authenticatedSession('auth-quote-member').inject(app, {
      method: 'GET',
      url: '/api/crm/payment-cards',
    });
    expect(denied.statusCode).toBe(200);
    expect(denied.json()).toEqual(expect.objectContaining({ canDecide: false, items: [] }));
  });

  it('keeps the payment text inside the tenant and audits who changed it', async () => {
    const initial = await member.inject(app, { method: 'GET', url: '/api/settings' });
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.json()).toMatchObject({
      canEditPaymentNotIdentifiedText: true,
      paymentNotIdentifiedText: expect.stringContaining('Ainda não identificamos seu pagamento'),
    });

    const forbidden = await authenticatedSession('auth-quote-member').inject(app, {
      method: 'PUT',
      url: '/api/settings/payment-not-identified-text',
      headers: { 'content-type': 'application/json' },
      payload: { message: 'Texto não autorizado' },
    });
    expect(forbidden.statusCode).toBe(403);

    const saved = await member.inject(app, {
      method: 'PUT',
      url: '/api/settings/payment-not-identified-text',
      headers: { 'content-type': 'application/json' },
      payload: { message: 'Confira o comprovante e o horário do Pix.' },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({
      paymentNotIdentifiedText: 'Confira o comprovante e o horário do Pix.',
    });

    const cards = await owner.inject(app, { method: 'GET', url: '/api/crm/payment-cards' });
    expect(cards.json().defaultText).toBe('Confira o comprovante e o horário do Pix.');

    const otherSettings = await otherOwner.inject(app, { method: 'GET', url: '/api/settings' });
    expect(otherSettings.statusCode).toBe(200);
    expect(otherSettings.json().paymentNotIdentifiedText).toContain(
      'Ainda não identificamos seu pagamento',
    );
    expect(otherSettings.json().paymentNotIdentifiedText).not.toBe(
      'Confira o comprovante e o horário do Pix.',
    );

    const otherCards = await otherOwner.inject(app, {
      method: 'GET',
      url: '/api/crm/payment-cards',
    });
    expect(otherCards.json().items).toHaveLength(1);
    expect(otherCards.json().items[0].id).toBe(pending.get('3')!.verificationId);
    expect(otherCards.json().defaultText).not.toBe('Confira o comprovante e o horário do Pix.');

    const audit = await admin.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 AND action = 'PAYMENT_NOT_IDENTIFIED_TEXT_UPDATED'
         AND target_type = 'TENANT' AND target_id = $1`,
      [tenant],
    );
    expect(audit.rows).toEqual([
      {
        action: 'PAYMENT_NOT_IDENTIFIED_TEXT_UPDATED',
        actor_auth_subject: 'auth-payments-member',
      },
    ]);
  });

  it('forces RLS on the payment text table for a restricted role', async () => {
    const flags = await admin.query<{ rowsecurity: boolean; forcerowsecurity: boolean }>(
      `SELECT relrowsecurity AS rowsecurity, relforcerowsecurity AS forcerowsecurity
       FROM pg_class WHERE oid = 'tenant_payment_settings'::regclass`,
    );
    expect(flags.rows[0]).toEqual({ rowsecurity: true, forcerowsecurity: true });

    const client = await appPool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.auth_subject', 'auth-payments-member', true),
                set_config('app.tenant_id', $1, true)`,
        [tenant],
      );
      const own = await client.query<{ tenant_id: string }>(
        'SELECT tenant_id FROM tenant_payment_settings',
      );
      expect(own.rows).toEqual([{ tenant_id: tenant }]);
      await client.query('ROLLBACK');

      await client.query('BEGIN');
      await client.query(
        `SELECT set_config('app.auth_subject', 'auth-payments-cross', true),
                set_config('app.tenant_id', $1, true)`,
        [otherTenant],
      );
      const hidden = await client.query(
        'SELECT tenant_id FROM tenant_payment_settings WHERE tenant_id = $1',
        [tenant],
      );
      expect(hidden.rows).toEqual([]);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('requires a reason and authorization before refusing a receipt', async () => {
    const item = pending.get('1')!;
    const noReason = await owner.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/not-identified`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: '   ', message: 'Mensagem pronta' },
    });
    expect(noReason.statusCode).toBe(400);

    const forbidden = await authenticatedSession('auth-quote-member').inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/not-identified`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'Pix não localizado', message: 'Mensagem pronta' },
    });
    expect(forbidden.statusCode).toBe(403);

    const other = await otherOwner.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/not-identified`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'Pix não localizado', message: 'Mensagem pronta' },
    });
    expect(other.statusCode).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it('sends Pagamento não identificado once and moves the contact to Aguardando pagamento', async () => {
    const item = pending.get('1')!;
    // A IA está no controle: enviar "Pagamento não identificado" não pode abrir
    // a janela de 15 minutos (jornada real de 02/12/2026, achado B).
    await admin.query(
      `UPDATE conversations SET control_state = 'AI_ACTIVE', control_mode = 'AI',
         human_owner_auth_subject = NULL
       WHERE tenant_id = $1 AND id = $2`,
      [tenant, item.conversationId],
    );
    const body = {
      reason: 'Pix não localizado na conta da empresa.',
      message: 'Ainda não identificamos seu pagamento. Pode conferir o comprovante?',
    };
    const first = await member.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/not-identified`,
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual(expect.objectContaining({ status: 'NOT_FOUND' }));
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('55119991');

    const retry = await member.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/not-identified`,
      headers: { 'content-type': 'application/json' },
      payload: body,
    });
    expect(retry.statusCode).toBe(409);
    expect(sent).toHaveLength(1);

    const state = await admin.query<{
      status: string;
      decision_note: string;
      stage: string;
      relationship: string;
      sent_by: string;
    }>(
      `SELECT payment_verifications.status, payment_verifications.decision_note,
              contacts.stage, contacts.relationship,
              payment_verifications.not_identified_by_auth_subject AS sent_by
       FROM payment_verifications
       JOIN contacts
         ON contacts.tenant_id = payment_verifications.tenant_id
        AND contacts.id = payment_verifications.contact_id
       WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2`,
      [tenant, item.verificationId],
    );
    expect(state.rows[0]).toEqual({
      status: 'NOT_FOUND',
      decision_note: body.reason,
      stage: 'Aguardando pagamento',
      relationship: 'LEAD',
      sent_by: 'auth-payments-member',
    });

    const messages = await admin.query<{ direction: string; text_body: string }>(
      `SELECT direction, text_body FROM messages
       WHERE tenant_id = $1 AND conversation_id = $2 AND external_message_id LIKE 'wamid.payment.card.%'`,
      [tenant, item.conversationId],
    );
    expect(messages.rows).toEqual([{ direction: 'OUTBOUND', text_body: body.message }]);

    const control = await admin.query<{ control_state: string; control_mode: string }>(
      'SELECT control_state, control_mode FROM conversations WHERE tenant_id = $1 AND id = $2',
      [tenant, item.conversationId],
    );
    expect(control.rows[0]).toEqual({ control_state: 'AI_ACTIVE', control_mode: 'AI' });

    const audit = await admin.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'PAYMENT_VERIFICATION' AND target_id = $2`,
      [tenant, item.verificationId],
    );
    expect(audit.rows).toContainEqual({
      action: 'PAYMENT_NOT_IDENTIFIED',
      actor_auth_subject: 'auth-payments-member',
    });

    const cards = await owner.inject(app, { method: 'GET', url: '/api/crm/payment-cards' });
    expect(cards.json().items).toHaveLength(1);
    expect(cards.json().items[0].id).toBe(pending.get('2')!.verificationId);

    const forbiddenConfirm = await authenticatedSession('auth-quote-member').inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: { result: 'CONFIRMED', amountCents: 100_000 },
    });
    expect(forbiddenConfirm.statusCode).toBe(403);
  });

  it('makes Confirmar pagamento the only path to Comprou and is idempotent', async () => {
    const item = pending.get('2')!;
    const payload = { result: 'CONFIRMED', amountCents: 100_000 };
    const first = await member.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/decision`,
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json()).toEqual(
      expect.objectContaining({ status: 'CONFIRMED', customerNotice: 'sent' }),
    );
    const notice = {
      to: '55119992',
      body: 'Seu pagamento de R$ 1.000,00 foi confirmado. ✅ Se tiver alguma dúvida ou precisar de mais alguma coisa, é só me chamar por aqui.',
    };
    expect(sent.at(-1)).toEqual(notice);

    const retry = await member.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${item.verificationId}/decision`,
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(
      expect.objectContaining({ status: 'CONFIRMED', idempotent: true, customerNotice: 'already' }),
    );
    // Clicar de novo não manda o aviso duas vezes.
    expect(sent.filter(({ to }) => to === notice.to)).toEqual([notice]);

    const contact = await admin.query<{ stage: string; relationship: string }>(
      `SELECT stage, relationship FROM contacts WHERE tenant_id = $1 AND id = $2`,
      [tenant, item.contactId],
    );
    expect(contact.rows[0]).toEqual({ stage: 'Comprou', relationship: 'CUSTOMER' });

    await expect(
      db.moveContactStage('auth-payments-owner', tenant, item.contactId, 'Comprou'),
    ).rejects.toThrow();
    const audit = await admin.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'PAYMENT_VERIFICATION' AND target_id = $2`,
      [tenant, item.verificationId],
    );
    expect(audit.rows).toContainEqual({
      action: 'PAYMENT_CONFIRMED',
      actor_auth_subject: 'auth-payments-member',
    });
  });

  /** Cliente que pagou um preço publicado: sem orçamento e sem reserva. */
  async function seedReceiptWithoutQuote(tenantId: string, suffix: string, hoursAgo: number) {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const opportunityId = randomUUID();
    const verificationId = randomUUID();
    const mediaId = randomUUID();
    const messageId = `wamid.published.${suffix}`;
    const at = new Date(Date.now() - hoursAgo * 3_600_000);
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, $4, 'Comprovante enviado')`,
      [contactId, tenantId, `5511888${suffix}`, `Cliente ${suffix}`],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
       VALUES ($1, $2, $3, $4, 'AI_ACTIVE')`,
      [conversationId, tenantId, contactId, tenantId === tenant ? phoneA : phoneB],
    );
    const message = await admin.query<{ id: string }>(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, sent_at,
         received_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'image', $4, $4) RETURNING id`,
      [tenantId, conversationId, messageId, at],
    );
    await admin.query(
      `INSERT INTO message_media (
         id, tenant_id, message_id, external_media_id, kind, mime_type, storage_key, storage_status
       ) VALUES ($1, $2, $3, $4, 'IMAGE', 'image/jpeg', $4, 'STORED')`,
      [mediaId, tenantId, message.rows[0]!.id, `media.${suffix}`],
    );
    await admin.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'CLOSING', 'QUENTE', '[]', '[]', 'Comprovante', 'Conferir',
         'REPLY_ONLY', '{}')`,
      [opportunityId, tenantId, conversationId, contactId],
    );
    await admin.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [verificationId, tenantId, contactId, conversationId, opportunityId, messageId, at],
    );
    await admin.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at
       ) VALUES ($1, 'PAYMENT_VERIFICATION', $2::text, 'PAYMENT_VERIFICATION', $2::uuid, $3,
         'APROVAR_PAGAMENTOS', 'Cliente enviou comprovante para conferir', $4)`,
      [tenantId, verificationId, conversationId, at],
    );
    return { contactId, conversationId, verificationId, mediaId };
  }

  it.each([
    { segment: 'pet shop', tenantId: tenant, subject: 'auth-payments-owner', suffix: '7' },
    { segment: 'clínica', tenantId: otherTenant, subject: 'auth-payments-cross', suffix: '8' },
  ])(
    'opens the receipt, confirms the typed amount and tells the customer ($segment)',
    async ({ tenantId, subject, suffix }) => {
      const session = authenticatedSession(subject);
      const seeded = await seedReceiptWithoutQuote(tenantId, suffix, 1);
      const receipt = expect.objectContaining({ id: seeded.mediaId, kind: 'IMAGE' });

      const waiting = await session.inject(app, { method: 'GET', url: '/api/waiting-customers' });
      expect(waiting.statusCode, waiting.body).toBe(200);
      const items = waiting.json().items as Array<{ conversationId: string; payment: unknown }>;
      expect(items.find((item) => item.conversationId === seeded.conversationId)?.payment).toEqual(
        expect.objectContaining({ verificationId: seeded.verificationId, amountCents: 0, receipt }),
      );
      const cards = await session.inject(app, { method: 'GET', url: '/api/crm/payment-cards' });
      expect(cards.json().items).toContainEqual(
        expect.objectContaining({ id: seeded.verificationId, receipt }),
      );
      const center = await session.inject(app, { method: 'GET', url: '/api/action-center' });
      expect(center.json().paymentsAwaitingVerification.items).toContainEqual(
        expect.objectContaining({ id: seeded.verificationId, receipt }),
      );

      const url = `/api/payment-verifications/${seeded.verificationId}/decision`;
      const headers = { 'content-type': 'application/json' };
      const outsider = authenticatedSession(
        tenantId === tenant ? 'auth-payments-cross' : 'auth-payments-owner',
      );
      const payload = { result: 'CONFIRMED', amountCents: 18_990 };
      const crossed = await outsider.inject(app, { method: 'POST', url, headers, payload });
      expect(crossed.statusCode).toBe(404);

      const confirmed = await session.inject(app, { method: 'POST', url, headers, payload });
      expect(confirmed.statusCode, confirmed.body).toBe(200);
      expect(confirmed.json()).toMatchObject({ status: 'CONFIRMED', customerNotice: 'sent' });
      expect(sent.at(-1)).toEqual({
        to: `5511888${suffix}`,
        body: expect.stringMatching(/^Seu pagamento de R\$ 189,90 foi confirmado\. ✅ Se tiver/u),
      });

      const state = await admin.query(
        `SELECT contacts.stage, conversations.control_state,
                (SELECT text_body FROM messages
                 WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'OUTBOUND') AS notice,
                (SELECT status FROM actionable_pendencies
                 WHERE tenant_id = $1 AND conversation_id = $2) AS pendency
         FROM conversations JOIN contacts
           ON contacts.tenant_id = conversations.tenant_id
          AND contacts.id = conversations.contact_id
         WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
        [tenantId, seeded.conversationId],
      );
      // A IA continua ligada e lê o aviso no histórico.
      expect(state.rows[0]).toEqual({
        stage: 'Comprou',
        control_state: 'AI_ACTIVE',
        notice: sent.at(-1)!.body,
        pendency: 'RESOLVED',
      });
    },
  );

  it('confirms but asks the owner to notify when the 24-hour window is closed', async () => {
    const seeded = await seedReceiptWithoutQuote(tenant, '9', 25);
    const before = sent.length;
    const confirmed = await owner.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${seeded.verificationId}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: { result: 'CONFIRMED', amountCents: 5_000 },
    });
    expect(confirmed.json()).toMatchObject({
      status: 'CONFIRMED',
      customerNotice: 'window_closed',
    });
    expect(sent).toHaveLength(before);
  });
});
