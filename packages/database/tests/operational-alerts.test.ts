import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `operational_alerts_${randomUUID().replaceAll('-', '')}`;
const tenantA = 'd3540000-0000-4000-8000-000000000001';
const tenantB = 'd3540000-0000-4000-8000-000000000002';
const contactA = 'd3540000-0000-4000-8000-000000000021';
const contactB = 'd3540000-0000-4000-8000-000000000022';
const conversationA = 'd3540000-0000-4000-8000-000000000011';
const conversationB = 'd3540000-0000-4000-8000-000000000012';
const accountA = 'd3540000-0000-4000-8000-000000000031';
const numberA = 'phone-alerts-db-a';
const numberB = 'phone-alerts-db-b';
const ownerA = 'auth-alerts-db-owner-a';
const ownerB = 'auth-alerts-db-owner-b';
const platformAdmin = 'auth-alerts-db-platform';
const password = 'operational-alerts-test';
const displayNumber = '+55 11 98888 4321';

describeWithDatabase('operational alerts store', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let workerPool: Pool;
  let transactions: ReturnType<typeof createTenantTransaction>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    const root = new Pool({ connectionString: databaseUrl });
    await root.query(`CREATE SCHEMA "${schema}"`);
    await root.end();
    const scopedUrl = new URL(databaseUrl);
    scopedUrl.searchParams.set(
      'options',
      `${scopedUrl.searchParams.get('options') ?? ''} -c search_path=${schema}`.trim(),
    );
    await migrate(scopedUrl.toString());
    admin = new Pool({ connectionString: scopedUrl.toString() });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'alerts-db-owner-a@example.test', 'Dono A'),
         ($2, 'alerts-db-owner-b@example.test', 'Dono B'),
         ($3, 'alerts-db-platform@example.test', 'Pulso')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, ownerB, platformAdmin],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'alerts-db-a', 'Empresa Alerta DB A'),
         ($2, 'alerts-db-b', 'Empresa Alerta DB B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $3, 'OWNER', true), ($2, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [tenantA, tenantB, ownerA, ownerB],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id) VALUES
         ($1, $3, '5511900000011'), ($2, $4, '5511900000012')
       ON CONFLICT (id) DO NOTHING`,
      [contactA, contactB, tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id, provider) VALUES
         ($1, $3, 'meta'), ($2, $4, 'meta')
       ON CONFLICT (phone_number_id) DO NOTHING`,
      [numberA, numberB, tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id) VALUES
         ($1, $3, $5, $6), ($2, $4, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, conversationB, tenantA, tenantB, contactA, numberA, contactB, numberB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_operational_alerts_test') THEN
          CREATE ROLE pulso_operational_alerts_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA "${schema}" TO pulso_operational_alerts_test`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_operational_alerts_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO pulso_operational_alerts_test`,
    ]);

    const runtimeUrl = new URL(databaseUrl);
    runtimeUrl.searchParams.set('options', `-c search_path=${schema}`);
    runtimeUrl.username = 'pulso_operational_alerts_test';
    runtimeUrl.password = password;
    database = createDatabase(runtimeUrl.toString());
    workerPool = new Pool({ connectionString: runtimeUrl.toString() });
    transactions = createTenantTransaction(workerPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM operational_alerts`);
    await admin.query(`DELETE FROM payment_verifications`);
    await admin.query(`DELETE FROM quote_versions`);
    await admin.query(`DELETE FROM quote_requests`);
    await admin.query(`DELETE FROM opportunities`);
    await admin.query(`DELETE FROM human_message_attempts`);
    await admin.query(`DELETE FROM messages`);
    await admin.query(`DELETE FROM kapso_accounts`);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await workerPool?.end();
    await database?.close();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function seedMessages(input: {
    tenantId: string;
    conversationId: string;
    direction?: 'INBOUND' | 'OUTBOUND';
    count: number;
    prefix: string;
    from?: number;
  }) {
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       )
       SELECT $1, $2, $3 || ':' || series, $4, 'text', 'mensagem',
         '2026-11-10T12:00:00.000Z'::timestamptz + (series || ' seconds')::interval
       FROM generate_series($6::int, $6::int + $5::int - 1) AS series`,
      [
        input.tenantId,
        input.conversationId,
        input.prefix,
        input.direction ?? 'OUTBOUND',
        input.count,
        input.from ?? 1,
      ],
    );
  }

  async function seedOneMessage(input: {
    tenantId: string;
    conversationId: string;
    externalId: string;
  }) {
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', 'mensagem', '2026-11-10T12:00:00.000Z')`,
      [input.tenantId, input.conversationId, input.externalId],
    );
  }

  async function seedHumanAttempt(input: {
    tenantId: string;
    conversationId: string;
    actor: string;
    externalId: string;
  }) {
    await admin.query(
      `INSERT INTO human_message_attempts (
         tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256,
         status, external_message_id
       ) VALUES ($1, $2, gen_random_uuid(), $3, repeat('a', 64), 'SENT', $4)`,
      [input.tenantId, input.conversationId, input.actor, input.externalId],
    );
  }

  async function seedQuoteAndPayment(input: {
    tenantId: string;
    conversationId: string;
    contactId: string;
    actor: string;
    prefix: string;
  }) {
    const sourceId = `${input.prefix}:source`;
    await seedOneMessage({
      tenantId: input.tenantId,
      conversationId: input.conversationId,
      externalId: sourceId,
    });
    const opportunity = await admin.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, 'Orçamento', 'QUENTE', '[]', '[]', 'Pedido de orçamento',
                 'Enviar orçamento', 'REQUEST_QUOTE', '{}')
       RETURNING id`,
      [input.tenantId, input.conversationId, input.contactId],
    );
    const quote = await admin.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, $3, $4, $5, '{}', $6, 'SENT')
       RETURNING id`,
      [
        input.tenantId,
        input.contactId,
        input.conversationId,
        opportunity.rows[0]!.id,
        sourceId,
        `${input.prefix}-fingerprint`,
      ],
    );
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, external_message_id
       ) VALUES ($1, $2, 1, 'FINAL', 15000, $3, 'SENT', $4)`,
      [input.tenantId, quote.rows[0]!.id, input.actor, `${input.prefix}:quote-sent`],
    );
    await admin.query(
      `INSERT INTO payment_verifications (
         tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
         quote_version, source_external_message_id, receipt_received_at,
         not_identified_message_id
       ) VALUES ($1, $2, $3, $4, $5, 1, $6, now(), $7)`,
      [
        input.tenantId,
        input.contactId,
        input.conversationId,
        opportunity.rows[0]!.id,
        quote.rows[0]!.id,
        sourceId,
        `${input.prefix}:payment-sent`,
      ],
    );
  }

  it('counts only AI replies for the 800 limit and every message for the account limit', async () => {
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      count: 800,
      prefix: 'ai-a',
    });
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      count: 50,
      prefix: 'human-a',
      from: 801,
    });
    await admin.query(
      `INSERT INTO human_message_attempts (
         tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256,
         status, external_message_id
       )
       SELECT $1, $2, gen_random_uuid(), $3, repeat('a', 64), 'SENT', 'human-a:' || series
       FROM generate_series(801, 850) AS series`,
      [tenantA, conversationA, ownerA],
    );
    await seedMessages({
      tenantId: tenantB,
      conversationId: conversationB,
      count: 25,
      prefix: 'ai-b',
    });

    expect(await database.countBotMessages(tenantA, numberA, '2026-11')).toBe(800);
    expect(await database.countAccountMessages(tenantA, numberA, '2026-11')).toBe(850);
    expect(await database.countBotMessages(tenantB, numberB, '2026-11')).toBe(25);
  });

  it('leaves quote and payment refusal sends out of the bot count', async () => {
    await seedOneMessage({
      tenantId: tenantA,
      conversationId: conversationA,
      externalId: 'ai-a:1',
    });
    await seedOneMessage({
      tenantId: tenantA,
      conversationId: conversationA,
      externalId: 'quote-a:1',
    });
    await seedOneMessage({
      tenantId: tenantA,
      conversationId: conversationA,
      externalId: 'payment-a:1',
    });
    const opportunity = await admin.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, 'Orçamento', 'QUENTE', '[]', '[]', 'Pedido de orçamento',
                 'Enviar orçamento', 'REQUEST_QUOTE', '{}')
       RETURNING id`,
      [tenantA, conversationA, contactA],
    );
    const quote = await admin.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, $3, $4, 'ai-a:1', '{}', 'fingerprint', 'SENT')
       RETURNING id`,
      [tenantA, contactA, conversationA, opportunity.rows[0]!.id],
    );
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, external_message_id
       ) VALUES ($1, $2, 1, 'FINAL', 15000, $3, 'SENT', 'quote-a:1')`,
      [tenantA, quote.rows[0]!.id, ownerA],
    );
    await admin.query(
      `INSERT INTO payment_verifications (
         tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
         quote_version, source_external_message_id, receipt_received_at,
         not_identified_message_id
       ) VALUES ($1, $2, $3, $4, $5, 1, 'ai-a:1', now(), 'payment-a:1')`,
      [tenantA, contactA, conversationA, opportunity.rows[0]!.id, quote.rows[0]!.id],
    );

    expect(await database.countBotMessages(tenantA, numberA, '2026-11')).toBe(1);
    expect(await database.countAccountMessages(tenantA, numberA, '2026-11')).toBe(3);
  });

  it('reads the bot count tables only for the alerts tenant fixed in the transaction', async () => {
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      count: 3,
      prefix: 'scope-a',
    });
    await seedMessages({
      tenantId: tenantB,
      conversationId: conversationB,
      count: 6,
      prefix: 'scope-b',
    });
    await seedHumanAttempt({
      tenantId: tenantA,
      conversationId: conversationA,
      actor: ownerA,
      externalId: 'scope-a:1',
    });
    await seedHumanAttempt({
      tenantId: tenantB,
      conversationId: conversationB,
      actor: ownerB,
      externalId: 'scope-b:1',
    });
    await seedHumanAttempt({
      tenantId: tenantB,
      conversationId: conversationB,
      actor: ownerB,
      externalId: 'scope-b:2',
    });
    await seedQuoteAndPayment({
      tenantId: tenantA,
      conversationId: conversationA,
      contactId: contactA,
      actor: ownerA,
      prefix: 'scope-a',
    });
    await seedQuoteAndPayment({
      tenantId: tenantB,
      conversationId: conversationB,
      contactId: contactB,
      actor: ownerB,
      prefix: 'scope-b',
    });

    const visible = await transactions.asWorker('alerts', tenantA, async (client) => {
      const result = await client.query<{
        messages: number;
        message_tenants: string[];
        attempts: number;
        quotes: number;
        payments: number;
      }>(
        `SELECT
           (SELECT count(*)::int FROM messages) AS messages,
           (SELECT array_agg(DISTINCT tenant_id::text ORDER BY tenant_id::text)
              FROM messages) AS message_tenants,
           (SELECT count(*)::int FROM human_message_attempts) AS attempts,
           (SELECT count(*)::int FROM quote_versions) AS quotes,
           (SELECT count(*)::int FROM payment_verifications) AS payments`,
      );
      return result.rows[0]!;
    });

    expect(visible).toEqual({
      messages: 4,
      message_tenants: [tenantA],
      attempts: 1,
      quotes: 1,
      payments: 1,
    });
  });

  it('keeps the 800 bot count on the alerts worker instead of lifecycle', async () => {
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      count: 800,
      prefix: 'policy-a',
    });
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      count: 2,
      prefix: 'policy-human',
      from: 801,
    });
    await admin.query(
      `INSERT INTO human_message_attempts (
         tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256,
         status, external_message_id
       )
       SELECT $1, $2, gen_random_uuid(), $3, repeat('a', 64), 'SENT',
         'policy-human:' || series
       FROM generate_series(801, 802) AS series`,
      [tenantA, conversationA, ownerA],
    );

    await admin.query(
      `ALTER POLICY human_message_attempts_lifecycle_read ON human_message_attempts
       USING (false)`,
    );
    try {
      expect(await database.countBotMessages(tenantA, numberA, '2026-11')).toBe(800);
    } finally {
      await admin.query(
        `ALTER POLICY human_message_attempts_lifecycle_read ON human_message_attempts
         USING (current_setting('app.worker', true) = 'lifecycle')`,
      );
    }
  });

  it('names the company and shows only the phone last four on platform alerts', async () => {
    await admin.query(
      `INSERT INTO kapso_accounts (
         id, label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         status, tenant_id, reserved_at, phone_number_id, created_by_auth_subject
       ) VALUES ($1, 'Conta Kapso A', 'cipher', 'ab12', 'cipher', 'in_use', $2, now(), $3, $4)`,
      [accountA, tenantA, numberA, platformAdmin],
    );
    await admin.query(
      `UPDATE whatsapp_integrations
       SET provider = 'kapso', kapso_account_id = $1, display_phone_number = $3,
           webhook_secret_ciphertext = 'cipher', connected_at = now()
       WHERE phone_number_id = $2`,
      [accountA, numberA, displayNumber],
    );
    await admin.query(
      `INSERT INTO operational_alerts (
         kind, scope, tenant_id, kapso_account_id, period, occurrence, message
       ) VALUES
         ('account_message_limit', 'account:' || $1::text, NULL, $1::uuid, '2026-11', '1600',
          'Conta com 1.600 mensagens'),
         ('reserve_low', 'platform', NULL, NULL, '2026-11', '1', 'Reserva com 1 conta')`,
      [accountA],
    );

    const alerts = await database.listPlatformAlerts(platformAdmin);
    expect(alerts).toHaveLength(2);
    const accountAlert = alerts!.find((alert) => alert.kind === 'account_message_limit');
    expect(accountAlert).toMatchObject({
      tenantName: 'Empresa Alerta DB A',
      phoneLast4: '4321',
      kapsoAccountLabel: 'Conta Kapso A',
    });
    expect(JSON.stringify(accountAlert)).not.toContain('98888');
    expect(alerts!.find((alert) => alert.kind === 'reserve_low')).toMatchObject({
      tenantName: null,
      phoneLast4: null,
      kapsoAccountLabel: null,
    });
    await expect(database.listPlatformAlerts(ownerA)).resolves.toBeNull();
  });
});
