import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe : describe.skip;
const tenantA = 'c3840000-0000-4000-8000-000000000001';
const tenantB = 'c3840000-0000-4000-8000-000000000002';
const ownerA = 'auth-metrics-owner';
const ownerB = 'auth-metrics-other';

/** Um único instante para todas as fixtures: dois `Date.now()` criam 1 ms de deriva. */
const now = Date.now();

function seconds(value: number) {
  return new Date(now - value * 1_000);
}

function days(value: number) {
  return new Date(now - value * 86_400_000);
}

withDatabase('today summary', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ($1, 'metrics-owner@example.test', 'Owner Hoje'),
       ($2, 'metrics-other@example.test', 'Owner Outro Hoje')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerA, ownerB],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'today-summary-a', 'Tenant Hoje A'),
       ($2, 'today-summary-b', 'Tenant Hoje B')`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, $3, 'OWNER'), ($2, $4, 'OWNER')`,
      [tenantA, tenantB, ownerA, ownerB],
    );

    const tenantContacts = [
      ['c3841000-0000-4000-8000-000000000001', tenantA, '5513993840001', 'Hoje'],
      ['c3841000-0000-4000-8000-000000000002', tenantA, '5513993840002', 'Sete dias'],
      ['c3841000-0000-4000-8000-000000000003', tenantA, '5513993840003', 'Trinta dias'],
      ['c3841000-0000-4000-8000-000000000004', tenantA, '5513993840004', 'Fora do período'],
      ['c3841000-0000-4000-8000-000000000005', tenantB, '5513993840005', 'Outro tenant'],
    ] as const;
    for (const [id, tenant, whatsappUserId, name] of tenantContacts) {
      await pool.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
         VALUES ($1, $2, $3, $4)`,
        [id, tenant, whatsappUserId, name],
      );
    }

    const tenantConversations = [
      ['c3842000-0000-4000-8000-000000000001', tenantA, tenantContacts[0][0]],
      ['c3842000-0000-4000-8000-000000000002', tenantA, tenantContacts[1][0]],
      ['c3842000-0000-4000-8000-000000000003', tenantA, tenantContacts[2][0]],
      ['c3842000-0000-4000-8000-000000000004', tenantA, tenantContacts[3][0]],
      ['c3842000-0000-4000-8000-000000000005', tenantB, tenantContacts[4][0]],
    ] as const;
    for (const [id, tenant, contactId] of tenantConversations) {
      await pool.query(
        `INSERT INTO conversations (id, tenant_id, contact_id, control_state)
         VALUES ($1, $2, $3, 'AI_ACTIVE')`,
        [id, tenant, contactId],
      );
    }

    const messages = [
      ['a1-in', tenantA, tenantConversations[0][0], 'INBOUND', seconds(0)],
      ['a1-out', tenantA, tenantConversations[0][0], 'OUTBOUND', new Date(now + 1_000)],
      ['a2-in', tenantA, tenantConversations[1][0], 'INBOUND', days(2)],
      [
        'a2-out',
        tenantA,
        tenantConversations[1][0],
        'OUTBOUND',
        new Date(days(2).getTime() + 30_000),
      ],
      ['a3-in', tenantA, tenantConversations[2][0], 'INBOUND', days(10)],
      [
        'a3-out',
        tenantA,
        tenantConversations[2][0],
        'OUTBOUND',
        new Date(days(10).getTime() + 90_000),
      ],
      ['a3-receipt', tenantA, tenantConversations[2][0], 'INBOUND', days(9)],
      ['a4-in', tenantA, tenantConversations[3][0], 'INBOUND', days(40)],
      ['b1-in', tenantB, tenantConversations[4][0], 'INBOUND', seconds(1)],
    ] as const;
    for (const [externalId, tenant, conversationId, direction, sentAt] of messages) {
      await pool.query(
        `INSERT INTO messages (
           tenant_id, conversation_id, external_message_id, direction, message_type,
           text_body, sent_at, received_at
         ) VALUES ($1, $2, $3, $4, 'text', 'Fixture Hoje', $5, $5)`,
        [tenant, conversationId, externalId, direction, sentAt],
      );
    }

    const opportunities = [
      [
        'c3843000-0000-4000-8000-000000000001',
        tenantA,
        tenantConversations[0][0],
        tenantContacts[0][0],
        'WON',
        seconds(30),
      ],
      [
        'c3843000-0000-4000-8000-000000000002',
        tenantA,
        tenantConversations[2][0],
        tenantContacts[2][0],
        'WON',
        days(10),
      ],
      [
        'c3843000-0000-4000-8000-000000000003',
        tenantA,
        tenantConversations[1][0],
        tenantContacts[1][0],
        null,
        null,
      ],
      [
        'c3843000-0000-4000-8000-000000000004',
        tenantB,
        tenantConversations[4][0],
        tenantContacts[4][0],
        'WON',
        seconds(20),
      ],
    ] as const;
    for (const [id, tenant, conversationId, contactId, result, wonAt] of opportunities) {
      await pool.query(
        `INSERT INTO opportunities (
           id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
           signals, signal_history, classification_reason, next_best_action,
           proposed_action, summary, result, won_at, won_by_auth_subject, started_at
         ) VALUES (
           $1, $2, $3, $4, 'EM_ATENDIMENTO', 'MORNO', '[]'::jsonb, '[]'::jsonb,
           'Fixture Hoje.', 'Continuar.', 'NONE',
           '{"facts":[],"updates":[],"objection":null}'::jsonb,
           $5, $6, $7, now()
         )`,
        [
          id,
          tenant,
          conversationId,
          contactId,
          result,
          wonAt,
          result === 'WON' ? (tenant === tenantA ? ownerA : ownerB) : null,
        ],
      );
    }

    await pool.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES (
         'c3844000-0000-4000-8000-000000000001', $1, $2, $3, $4,
         'a2-in', '{"facts":[],"updates":[]}'::jsonb, 'today-pending', 'PENDING'
       )`,
      [tenantA, tenantContacts[1][0], tenantConversations[1][0], opportunities[2][0]],
    );
    await pool.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES (
         'c3844000-0000-4000-8000-000000000002', $1, $2, $3, $4,
         'a3-in', '{"facts":[],"updates":[]}'::jsonb, 'today-sent', 'SENT'
       )`,
      [tenantA, tenantContacts[2][0], tenantConversations[2][0], opportunities[1][0]],
    );
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, approved_at, send_state, presented_at
       ) VALUES ($1, 'c3844000-0000-4000-8000-000000000002', 1, 'FINAL', 100000, $2, now(), 'SENT', now())`,
      [tenantA, ownerA],
    );
    await pool.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         quote_request_id, quote_version, source_external_message_id,
         status, receipt_received_at
       ) VALUES (
         'c3845000-0000-4000-8000-000000000001', $1, $2, $3, $4,
         'c3844000-0000-4000-8000-000000000002', 1, 'a3-receipt',
         'PENDING_VERIFICATION', $5
       )`,
      [tenantA, tenantContacts[2][0], tenantConversations[2][0], opportunities[1][0], days(9)],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id,
         conversation_id, required_permission, status, opened_at
       ) VALUES (
         'c3846000-0000-4000-8000-000000000001', $1, 'HUMAN_REQUEST',
         'today-human', 'CONVERSATION', $2, $2, 'ASSUMIR_CHAT', 'OPEN', $3
       )`,
      [tenantA, tenantConversations[0][0], seconds(120)],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id,
         conversation_id, required_permission, status, opened_at, closed_at
       ) VALUES (
         'c3846000-0000-4000-8000-000000000002', $1, 'HUMAN_REQUEST',
         'today-resolved', 'CONVERSATION', $2, $3, 'ASSUMIR_CHAT',
         'RESOLVED', $4, $5
       )`,
      [
        tenantA,
        'c3844000-0000-4000-8000-000000000001',
        tenantConversations[1][0],
        days(2),
        days(1),
      ],
    );
    await pool.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES (
         'c3844000-0000-4000-8000-000000000003', $1, $2, $3, $4,
         'b1-in', '{"facts":[],"updates":[]}'::jsonb, 'today-other', 'PENDING'
       )`,
      [tenantB, tenantContacts[4][0], tenantConversations[4][0], opportunities[3][0]],
    );

    auth = await startFakeNeonAuth();
    app = await buildApp({
      crmEnabled: true,
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'today-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      dataLifecycleWorker: false,
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  async function summary(period: string, subject = ownerA) {
    const response = await app.inject({
      url: `/api/today?period=${period}`,
      headers: { cookie: fakeNeonSessionCookie(subject) },
    });
    return { response, body: response.json() as Record<string, number | null> };
  }

  it('conta cada período pelos fatos registrados no banco', async () => {
    const today = await summary('hoje');
    expect(today.response.statusCode, today.response.body).toBe(200);
    expect(today.body).toMatchObject({
      conversations: 1,
      sales: 1,
      conversionRate: 1,
      aiResponseSeconds: 1,
      humanResponseSeconds: null,
      openPendencies: 3,
    });

    const week = await summary('7');
    expect(week.body).toMatchObject({
      conversations: 2,
      sales: 1,
      conversionRate: 0.5,
      aiResponseSeconds: 15.5,
      // A Pendência de humano foi fechada sem uma mensagem de pessoa ao
      // cliente: sem resposta humana, a média fica sem dado.
      humanResponseSeconds: null,
      openPendencies: 3,
    });

    const month = await summary('30');
    expect(month.body).toMatchObject({
      conversations: 3,
      sales: 2,
      humanResponseSeconds: null,
      openPendencies: 3,
    });
    expect(month.body.conversionRate).toBeCloseTo(2 / 3);
    expect(month.body.aiResponseSeconds).toBeCloseTo(40.33, 1);
  });

  it('nunca soma os fatos de outro tenant', async () => {
    const own = await summary('30');
    expect(own.body).toMatchObject({
      conversations: 3,
      sales: 2,
      openPendencies: 3,
    });

    const other = await summary('30', ownerB);
    expect(other.body).toMatchObject({
      conversations: 1,
      sales: 1,
      conversionRate: 1,
      aiResponseSeconds: null,
      humanResponseSeconds: null,
      openPendencies: 1,
    });
  });

  it('exige sessão e período válido', async () => {
    expect((await app.inject({ url: '/api/today?period=7' })).statusCode).toBe(401);
    const invalid = await app.inject({
      url: '/api/today?period=semana',
      headers: { cookie: fakeNeonSessionCookie(ownerA) },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: 'invalid_today_period' });
  });
});
