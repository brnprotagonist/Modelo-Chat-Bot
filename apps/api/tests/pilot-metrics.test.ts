import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '88888888-8888-4888-8888-888888888888';
const otherTenantId = '99999999-9999-4999-8999-999999999999';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

function monthBounds(offset = 0) {
  const now = new Date();
  return {
    from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)),
    to: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset + 1, 1)),
  };
}

function at(base: Date, minutes: number) {
  return new Date(base.getTime() + minutes * 60_000);
}

async function signIn(app: Awaited<ReturnType<typeof buildApp>>, email: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
    payload: { email, password: 'segredo-teste' },
  });
  expect(response.statusCode).toBe(200);
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw : [raw])
    .filter(Boolean)
    .map((value) => String(value).split(';')[0])
    .join('; ');
}

describeWithDatabase('pilot metrics tracer', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>> | undefined;
  let paymentId = '';
  const current = monthBounds();
  const previous = monthBounds(-1);

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-metrics-owner', 'metrics-owner@example.test', 'Owner Métricas'),
       ('auth-metrics-other', 'metrics-other@example.test', 'Owner Outro Métricas')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-57-metrics', 'Tenant Métricas'),
       ($2, 'ticket-57-metrics-other', 'Outro Tenant Métricas')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-metrics-owner', 'OWNER'),
       ($2, 'auth-metrics-other', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId, otherTenantId],
    );

    const contacts = [
      ['81000000-0000-4000-8000-000000000001', '5513000001001', 'WON atual'],
      ['81000000-0000-4000-8000-000000000002', '5513000001002', 'Pagamento pendente'],
      ['81000000-0000-4000-8000-000000000003', '5513000001003', 'Orçamento pendente'],
      ['81000000-0000-4000-8000-000000000004', '5513000001004', 'Perdido preço'],
    ] as const;
    const conversations = [
      '82000000-0000-4000-8000-000000000001',
      '82000000-0000-4000-8000-000000000002',
      '82000000-0000-4000-8000-000000000003',
      '82000000-0000-4000-8000-000000000004',
    ] as const;
    const opportunities = [
      '83000000-0000-4000-8000-000000000001',
      '83000000-0000-4000-8000-000000000002',
      '83000000-0000-4000-8000-000000000003',
      '83000000-0000-4000-8000-000000000004',
    ] as const;

    for (let index = 0; index < contacts.length; index += 1) {
      const [contactId, whatsappUserId, displayName] = contacts[index]!;
      await pool.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
         VALUES ($1, $2, $3, $4)`,
        [contactId, tenantId, whatsappUserId, displayName],
      );
      await pool.query(
        `INSERT INTO conversations (id, tenant_id, contact_id, control_state)
         VALUES ($1, $2, $3, 'AI_ACTIVE')`,
        [conversations[index], tenantId, contactId],
      );
      const startedAt = at(current.from, 60 + index * 60);
      await pool.query(
        `INSERT INTO opportunities (
           id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
           signals, signal_history, classification_reason, next_best_action,
           proposed_action, summary, started_at, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, 'DISCOVERY', 'MORNO', '[]'::jsonb, '[]'::jsonb,
           'Fixture independente de métricas.', 'Continuar fluxo conhecido.', 'NONE',
           '{"facts":[],"updates":[],"objection":null}'::jsonb, $5, $5, $5
         )`,
        [opportunities[index], tenantId, conversations[index], contactId, startedAt],
      );
      await pool.query(
        `INSERT INTO messages (
           tenant_id, conversation_id, external_message_id, direction, message_type,
           text_body, sent_at, received_at
         ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Mensagem do período', $4, $4)`,
        [tenantId, conversations[index], `wamid.ticket57.in.${index + 1}`, at(startedAt, 1)],
      );
    }
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type,
         text_body, sent_at, received_at
       ) VALUES ($1, $2, 'wamid.ticket57.duplicate', 'INBOUND', 'text', 'Segunda mensagem', $3, $3)`,
      [tenantId, conversations[0], at(current.from, 90)],
    );

    const quoteRequests = [
      '84000000-0000-4000-8000-000000000001',
      '84000000-0000-4000-8000-000000000002',
      '84000000-0000-4000-8000-000000000003',
    ] as const;
    const quoteReadyMinutes = [10, 20, 30] as const;
    for (let index = 0; index < quoteRequests.length; index += 1) {
      const startedAt = at(current.from, 60 + index * 60);
      const readyAt = at(startedAt, quoteReadyMinutes[index]!);
      await pool.query(
        `INSERT INTO quote_requests (
           id, tenant_id, contact_id, conversation_id, opportunity_id,
           source_external_message_id, scope_snapshot, scope_fingerprint, status,
           created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7, $8, $9, $9)`,
        [
          quoteRequests[index],
          tenantId,
          contacts[index]![0],
          conversations[index],
          opportunities[index],
          `wamid.ticket57.in.${index + 1}`,
          `scope-ticket57-${index + 1}`,
          index < 2 ? 'SENT' : 'PENDING',
          readyAt,
        ],
      );
    }
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
         approved_by_auth_subject, approved_at, send_state, external_message_id,
         presented_at, expires_at
       ) VALUES
       ($1, $2, 1, 'FINAL', 120000, 'condição A', 'auth-metrics-owner', $4::timestamptz, 'SENT',
        'wamid.ticket57.quote.1', $4::timestamptz, $4::timestamptz + interval '7 days'),
       ($1, $3, 1, 'FINAL', 80000, 'condição B', 'auth-metrics-owner', $5::timestamptz, 'SENT',
        'wamid.ticket57.quote.2', $5::timestamptz, $5::timestamptz + interval '7 days')`,
      [tenantId, quoteRequests[0], quoteRequests[1], at(current.from, 75), at(current.from, 145)],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type,
         text_body, sent_at, received_at
       ) VALUES
       ($1, $2, 'wamid.ticket57.payment.1', 'INBOUND', 'text', 'Comprovante 1', $4, $4),
       ($1, $3, 'wamid.ticket57.payment.2', 'INBOUND', 'text', 'Comprovante 2', $5, $5)`,
      [tenantId, conversations[0], conversations[1], at(current.from, 100), at(current.from, 170)],
    );
    const payment = await pool.query<{ id: string }>(
      `INSERT INTO payment_verifications (
         tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
         quote_version, source_external_message_id, receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, 1, 'wamid.ticket57.payment.1', $6)
       RETURNING id`,
      [
        tenantId,
        contacts[0]![0],
        conversations[0],
        opportunities[0],
        quoteRequests[0],
        at(current.from, 100),
      ],
    );
    paymentId = payment.rows[0]!.id;
    await pool.query(
      `INSERT INTO payment_verifications (
         tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
         quote_version, source_external_message_id, receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, 1, 'wamid.ticket57.payment.2', $6)`,
      [
        tenantId,
        contacts[1]![0],
        conversations[1],
        opportunities[1],
        quoteRequests[1],
        at(current.from, 170),
      ],
    );
    await pool.query(
      `UPDATE opportunities
       SET result = 'LOST', commercial_stage = 'LOST', lost_reason = 'PRICE',
           lost_at = $3, lost_by_auth_subject = 'auth-metrics-owner', updated_at = $3
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, opportunities[3], at(current.from, 260)],
    );
    await pool.query(
      `UPDATE opportunities
       SET temperature = 'QUENTE', proposed_action = 'NONE', updated_at = $3
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, opportunities[2], at(current.from, 190)],
    );
    await pool.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id, created_at)
       VALUES
       ($1, 'auth-metrics-owner', 'CONVERSATION_TAKEOVER', 'CONVERSATION', $2, $4),
       ($1, 'auth-metrics-owner', 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $5)`,
      [tenantId, conversations[1], conversations[2], at(current.from, 200), at(current.from, 210)],
    );

    const otherContact = '91000000-0000-4000-8000-000000000001';
    const otherConversation = '92000000-0000-4000-8000-000000000001';
    const otherOpportunity = '93000000-0000-4000-8000-000000000001';
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, relationship)
       VALUES ($1, $2, '5513999999999', 'Outro Tenant', 'CUSTOMER')`,
      [otherContact, otherTenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, control_state)
       VALUES ($1, $2, $3, 'HUMAN_ACTIVE')`,
      [otherConversation, otherTenantId, otherContact],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary, result, won_at, won_by_auth_subject, started_at
       ) VALUES (
         $1, $2, $3, $4, 'WON', 'QUENTE', '[]'::jsonb, '[]'::jsonb,
         'Outro tenant.', 'Pós-venda.', 'NONE', '{"facts":[],"updates":[],"objection":null}'::jsonb,
         'WON', $5, 'auth-metrics-other', $6
       )`,
      [
        otherOpportunity,
        otherTenantId,
        otherConversation,
        otherContact,
        at(current.from, 300),
        at(current.from, 250),
      ],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type,
         text_body, sent_at, received_at
       ) VALUES ($1, $2, 'wamid.ticket57.other', 'INBOUND', 'text', 'Não pode vazar', $3, $3)`,
      [otherTenantId, otherConversation, at(current.from, 251)],
    );

    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    if (authServer) await authServer.close();
    await pool.end();
  });

  it('aggregates only real period events and keeps payment retry idempotent', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer!.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'metrics-app-secret',
      metaWebhookVerifyToken: 'metrics-verify-token',
    });
    const cookie = await signIn(app, 'metrics-owner@example.test');
    const query = `from=${encodeURIComponent(current.from.toISOString())}&to=${encodeURIComponent(current.to.toISOString())}&tenant_id=${otherTenantId}`;

    const before = await app.inject({
      method: 'GET',
      url: `/api/metrics?${query}`,
      headers: { cookie },
    });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({
      period: { from: current.from.toISOString(), to: current.to.toISOString() },
      customersServed: 4,
      wonCount: 0,
      confirmedValueCents: 0,
      quotesAwaitingApproval: 1,
      quoteToWonRate: { won: 0, quotesPresented: 2, rate: 0 },
      quoteReadyCount: 3,
      medianTimeToQuoteReadySeconds: 1_200,
      pendingPayments: { count: 2, amountCents: 200_000 },
      humanHandoffs: 2,
      hotLeadsWithoutNextStep: 1,
      lostReasons: [{ reason: 'PRICE', count: 1 }],
    });

    const confirmation = { result: 'CONFIRMED', amountCents: 120_000 };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const decision = await app.inject({
        method: 'POST',
        url: `/api/payment-verifications/${paymentId}/decision`,
        headers: { cookie, 'content-type': 'application/json' },
        payload: confirmation,
      });
      expect(decision.statusCode).toBe(200);
    }

    const after = await app.inject({
      method: 'GET',
      url: `/api/metrics?${query}`,
      headers: { cookie },
    });
    expect(after.statusCode).toBe(200);
    expect(after.json()).toEqual({
      period: { from: current.from.toISOString(), to: current.to.toISOString() },
      customersServed: 4,
      wonCount: 1,
      confirmedValueCents: 120_000,
      quotesAwaitingApproval: 1,
      quoteToWonRate: { won: 1, quotesPresented: 2, rate: 0.5 },
      quoteReadyCount: 3,
      medianTimeToQuoteReadySeconds: 1_200,
      pendingPayments: { count: 1, amountCents: 80_000 },
      humanHandoffs: 2,
      hotLeadsWithoutNextStep: 1,
      lostReasons: [{ reason: 'PRICE', count: 1 }],
    });

    const oldPeriod = await app.inject({
      method: 'GET',
      url: `/api/metrics?from=${encodeURIComponent(previous.from.toISOString())}&to=${encodeURIComponent(previous.to.toISOString())}`,
      headers: { cookie },
    });
    expect(oldPeriod.statusCode).toBe(200);
    expect(oldPeriod.json()).toEqual({
      period: { from: previous.from.toISOString(), to: previous.to.toISOString() },
      customersServed: 0,
      wonCount: 0,
      confirmedValueCents: 0,
      quotesAwaitingApproval: 1,
      quoteToWonRate: { won: 0, quotesPresented: 0, rate: null },
      quoteReadyCount: 0,
      medianTimeToQuoteReadySeconds: null,
      pendingPayments: { count: 0, amountCents: 0 },
      humanHandoffs: 0,
      hotLeadsWithoutNextStep: 1,
      lostReasons: [],
    });
    await app.close();
  });

  it('rejects invalid metric periods', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer!.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'metrics-app-secret',
      metaWebhookVerifyToken: 'metrics-verify-token',
    });
    const cookie = await signIn(app, 'metrics-owner@example.test');
    const response = await app.inject({
      method: 'GET',
      url: `/api/metrics?from=${encodeURIComponent(current.to.toISOString())}&to=${encodeURIComponent(current.from.toISOString())}`,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_metric_period' });
    await app.close();
  });
});
