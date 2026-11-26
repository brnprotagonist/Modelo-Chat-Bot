import { createHmac, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createConnectionMonitor } from '../src/alerts/connection-monitor.js';
import { createOperationalAlertsService } from '../src/alerts/service.js';
import {
  AI_PAUSED_MESSAGE,
  BOT_MESSAGE_LIMIT_MESSAGE,
  CONNECTION_DOWN_MESSAGE,
  type OperationalAlertEmail,
} from '../src/alerts/messages.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import type { KapsoClient, KapsoPhoneHealth } from '../src/kapso/client.js';
import { classifyPhoneHealth } from '../src/kapso/health.js';
import { createConnectionCheckRegistry } from '../src/whatsapp-health.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'd3530000-0000-4000-8000-000000000001';
const tenantB = 'd3530000-0000-4000-8000-000000000002';
const conversationA = 'd3530000-0000-4000-8000-000000000011';
const conversationB = 'd3530000-0000-4000-8000-000000000012';
const contactA = 'd3530000-0000-4000-8000-000000000021';
const contactB = 'd3530000-0000-4000-8000-000000000022';
const accountA = 'd3530000-0000-4000-8000-000000000031';
const accountB = 'd3530000-0000-4000-8000-000000000032';
const numberA = 'phone-alerts-a';
const numberB = 'phone-alerts-b';
const ownerA = 'auth-platform-owner-a';
const ownerB = 'auth-platform-owner-b';
const memberA = 'auth-e2e-team-member';
const platformAdmin = 'auth-platform-admin';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const key = randomBytes(32).toString('base64');
const encryptionKey = parseEncryptionKey(key);
const panelPublicUrl = 'https://painel.pulso.example.test';
const kapsoWebhookUrl = 'https://api.pulso.example.test/webhooks/kapso/project';
const platformAlertEmail = 'platform@example.test';
const projectId = 'project-alerts-a';
const november = new Date('2026-11-14T15:00:00.000Z');

/** Limitação da Meta que só atinge conversas iniciadas pela empresa. */
function businessInitiatedLimitedHealth(): KapsoPhoneHealth {
  return {
    status: 'degraded',
    timestamp: null,
    retryAfter: null,
    error: null,
    checks: {
      phone_number_connection: {
        passed: true,
        overallStatus: null,
        details: { status: 'CONNECTED' },
        error: null,
      },
      messaging_health: {
        passed: false,
        overallStatus: 'LIMITED',
        details: {
          can_send_message: 'LIMITED',
          entities: [
            {
              entity_type: 'WABA',
              can_send_message: 'LIMITED',
              blockers: [
                {
                  type: 'meta_payment_eligibility',
                  error_code: '141006',
                  error_description:
                    'There is an error with the payment method. This will block business initiated conversations.',
                },
              ],
              additional_info: [
                'Billing needs attention for this WhatsApp account. Some business-initiated messages may not be delivered until the issue is resolved.',
              ],
            },
            { entity_type: 'APP', can_send_message: 'AVAILABLE' },
          ],
        },
        error: null,
      },
    },
  };
}

class FakeKapsoClient implements KapsoClient {
  async listPhoneNumbers() {
    return [];
  }
  async getPhoneNumber(_apiKey: string, phoneNumberId: string) {
    return {
      phoneNumberId,
      name: 'Linha',
      status: 'CONNECTED',
      metaAppId: null,
      businessAccountId: 'waba-alerts',
      displayPhoneNumber: '+55 11 90000 0000',
    };
  }
  async createCustomer() {
    return { id: 'customer-alerts' };
  }
  async findCustomerByExternalId() {
    return null;
  }
  async getPhoneNumberHealth(): Promise<KapsoPhoneHealth> {
    throw new Error('not used');
  }
  async createSetupLink() {
    return { id: 'link-alerts', url: 'https://example.test/setup' };
  }
  async createProjectWebhook() {
    return { id: 'webhook-alerts', projectId };
  }
  async createPhoneNumberWebhook() {
    return { id: 'number-webhook-alerts' };
  }
  async deletePhoneNumber() {}
}

describeWithDatabase('operational alerts', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const emails: OperationalAlertEmail[] = [];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'owner-a@example.test', 'Dono A'),
         ($2, 'owner-b@example.test', 'Dono B'),
         ($3, 'member-a@example.test', 'Membro A'),
         ($4, $5, 'Pulso')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, ownerB, memberA, platformAdmin, platformAlertEmail],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'alert-tenant-a', 'Empresa Alerta A'),
         ($2, 'alert-tenant-b', 'Empresa Alerta B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $3, 'OWNER', true), ($2, $4, 'OWNER', true), ($1, $5, 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, tenantB, ownerA, ownerB, memberA],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, $3, '5511900000001', 'Contato A'),
         ($2, $4, '5511900000002', 'Contato B')
       ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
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
       ON CONFLICT (id) DO UPDATE SET phone_number_id = EXCLUDED.phone_number_id`,
      [conversationA, conversationB, tenantA, tenantB, contactA, numberA, contactB, numberB],
    );
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      kapsoClient: new FakeKapsoClient(),
      kapsoKeyEncryptionKey: key,
      kapsoWebhookUrl,
      panelPublicUrl,
      operationalAlerts: {
        panelPublicUrl,
        platformAlertEmail,
        monthlyMessageLimit: 2000,
        autoStart: false,
        emailSender: async (email) => {
          emails.push(email);
        },
      },
    });
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    emails.length = 0;
    await admin.query(`DELETE FROM operational_alerts`);
    await admin.query(`DELETE FROM kapso_project_webhook_events`);
    await admin.query(`DELETE FROM kapso_accounts`);
    await admin.query(`DELETE FROM human_message_attempts`);
    await admin.query(`DELETE FROM messages`);
    await admin.query(`DELETE FROM billing_subscriptions`);
    await admin.query(`UPDATE tenants SET ai_enabled = true`);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    await database?.close();
    await authServer?.close();
    await admin?.end();
  });

  function service(clock: () => Date) {
    return createOperationalAlertsService({
      database,
      panelPublicUrl,
      platformAlertEmail,
      monthlyMessageLimit: 2000,
      clock,
      emailSender: async (email) => {
        emails.push(email);
      },
    });
  }

  async function seedChannel(input: {
    tenantId: string;
    number: string;
    accountId: string;
    accountLabel: string;
    accountStatus?: 'available' | 'in_use';
    status?: 'in_use' | 'available';
  }) {
    await admin.query(
      `INSERT INTO kapso_accounts (
         id, label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, status, tenant_id, reserved_at, phone_number_id, created_by_auth_subject
       ) VALUES ($1, $2, $9, 'ab12', $6, $7, $3, $4,
         CASE WHEN $3 = 'in_use' THEN now() ELSE NULL END, $5, $8)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status, tenant_id = EXCLUDED.tenant_id,
         phone_number_id = EXCLUDED.phone_number_id, label = EXCLUDED.label`,
      [
        input.accountId,
        input.accountLabel,
        input.status ?? 'in_use',
        input.tenantId,
        input.number,
        encryptSecret(`secret-${input.accountId}`, encryptionKey),
        projectId,
        platformAdmin,
        encryptSecret(`api-key-${input.accountId}`, encryptionKey),
      ],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (
         phone_number_id, tenant_id, provider, kapso_account_id,
         webhook_secret_ciphertext, connected_at
       ) VALUES ($1, $2, 'kapso', $3, $4, now())
       ON CONFLICT (phone_number_id) DO UPDATE SET
         tenant_id = EXCLUDED.tenant_id, kapso_account_id = EXCLUDED.kapso_account_id,
         webhook_secret_ciphertext = EXCLUDED.webhook_secret_ciphertext`,
      [
        input.number,
        input.tenantId,
        input.accountId,
        encryptSecret('webhook-secret', encryptionKey),
      ],
    );
  }

  async function seedAvailableAccounts(count: number) {
    for (let index = 0; index < count; index += 1) {
      await admin.query(
        `INSERT INTO kapso_accounts (
           id, label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
           status, created_by_auth_subject
         ) VALUES ($1, $2, 'cipher', 'ab12', 'cipher', 'available', $3)
         ON CONFLICT (id) DO NOTHING`,
        [`d3530000-0000-4000-8000-00000000004${index}`, `Reserva ${index}`, platformAdmin],
      );
    }
  }

  async function seedMessages(input: {
    tenantId: string;
    conversationId: string;
    direction: 'INBOUND' | 'OUTBOUND';
    count: number;
    prefix: string;
  }) {
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       )
       SELECT $1, $2, $3 || ':' || series, $4, 'text', 'mensagem',
         '2026-11-10T12:00:00.000Z'::timestamptz + (series || ' seconds')::interval
       FROM generate_series(1, $5) AS series`,
      [input.tenantId, input.conversationId, input.prefix, input.direction, input.count],
    );
  }

  /** Envios manuais do painel: a mensagem existe em `messages` e no attempt. */
  async function recordHumanAttempts(input: {
    tenantId: string;
    conversationId: string;
    prefix: string;
    count: number;
  }) {
    await admin.query(
      `INSERT INTO human_message_attempts (
         tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256,
         status, external_message_id
       )
       SELECT $1, $2, gen_random_uuid(), $3, repeat('a', 64), 'SENT', $4 || ':' || series
       FROM generate_series(1, $5::int) AS series`,
      [input.tenantId, input.conversationId, ownerA, input.prefix, input.count],
    );
  }

  function sendProjectEvent(input: {
    body: string;
    event: string;
    idempotencyKey: string;
    secret?: string;
  }) {
    const secret = input.secret ?? 'secret-d3530000-0000-4000-8000-000000000031';
    return app.inject({
      method: 'POST',
      url: '/webhooks/kapso/project',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': createHmac('sha256', secret).update(input.body).digest('hex'),
        'x-webhook-event': input.event,
        'x-idempotency-key': input.idempotencyKey,
      },
      payload: input.body,
    });
  }

  function disconnectBody() {
    return JSON.stringify({
      id: 'wae-alerts-1',
      event: 'whatsapp.phone_number.disconnected',
      occurred_at: '2026-11-14T13:00:00.000000Z',
      phone_number_id: numberA,
      project: { id: projectId },
      customer: { id: 'customer-alerts' },
      disconnection: { reason: 'primary_inactivity', initiated_by: 'system' },
    });
  }

  it('alerts the owner once on disconnect, with Reconectar, and resolves on reconnect', async () => {
    await seedChannel({
      tenantId: tenantA,
      number: numberA,
      accountId: accountA,
      accountLabel: 'A',
    });

    const first = await sendProjectEvent({
      body: disconnectBody(),
      event: 'whatsapp.phone_number.disconnected',
      idempotencyKey: 'disconnect-1',
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ status: 'processed' });

    const alert = await admin.query<{
      kind: string;
      message: string;
      action_url: string;
      emailed_at: Date | null;
      resolved_at: Date | null;
      period: string;
    }>(`SELECT kind, message, action_url, emailed_at, resolved_at, period FROM operational_alerts`);
    expect(alert.rows).toHaveLength(1);
    expect(alert.rows[0]).toMatchObject({
      kind: 'connection_down',
      message: CONNECTION_DOWN_MESSAGE,
      action_url: `${panelPublicUrl}/conectar`,
      period: '2026-11',
    });
    expect(alert.rows[0]!.emailed_at).not.toBeNull();

    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe('owner-a@example.test');
    expect(emails[0]!.text).toContain(`${panelPublicUrl}/conectar`);
    expect(emails[0]!.text).not.toContain('Kapso');

    const replay = await sendProjectEvent({
      body: disconnectBody(),
      event: 'whatsapp.phone_number.disconnected',
      idempotencyKey: 'disconnect-1',
    });
    expect(replay.json()).toEqual({ status: 'duplicate' });
    expect(emails).toHaveLength(1);

    const reconnected = await sendProjectEvent({
      body: JSON.stringify({
        phone_number_id: numberA,
        project: { id: projectId },
        customer: { id: 'customer-alerts' },
      }),
      event: 'whatsapp.phone_number.created',
      idempotencyKey: 'created-1',
    });
    expect(reconnected.statusCode).toBe(200);
    expect(reconnected.json()).toEqual({ status: 'processed' });
    const resolved = await admin.query<{ resolved_at: Date | null; disconnected_at: Date | null }>(
      `SELECT operational_alerts.resolved_at, whatsapp_integrations.disconnected_at
       FROM operational_alerts, whatsapp_integrations`,
    );
    expect(resolved.rows[0]!.resolved_at).not.toBeNull();
    expect(resolved.rows[0]!.disconnected_at).toBeNull();
  });

  it('alerts 800 bot messages once and only in the same month', async () => {
    await seedChannel({
      tenantId: tenantA,
      number: numberA,
      accountId: accountA,
      accountLabel: 'A',
    });
    await seedAvailableAccounts(2);
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      direction: 'OUTBOUND',
      count: 800,
      prefix: 'bot-a',
    });

    const alerts = service(() => november);
    expect(await alerts.run()).toEqual({ created: 1, emailed: 1 });
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe('owner-a@example.test');
    expect(emails[0]!.text).toContain('cartão');
    expect(emails[0]!.text).not.toContain('Kapso');

    expect(await alerts.run()).toEqual({ created: 0, emailed: 0 });
    const rows = await admin.query<{ message: string }>(
      `SELECT message FROM operational_alerts WHERE kind = 'number_message_limit'`,
    );
    expect(rows.rows).toEqual([{ message: BOT_MESSAGE_LIMIT_MESSAGE }]);
    expect(emails).toHaveLength(1);
  });

  it('counts only AI replies toward the 800 limit while the account limit counts every message', async () => {
    await seedChannel({
      tenantId: tenantA,
      number: numberA,
      accountId: accountA,
      accountLabel: 'A',
    });
    await seedAvailableAccounts(2);
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      direction: 'OUTBOUND',
      count: 750,
      prefix: 'bot-mix',
    });
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      direction: 'OUTBOUND',
      count: 50,
      prefix: 'manual-mix',
    });
    await recordHumanAttempts({
      tenantId: tenantA,
      conversationId: conversationA,
      prefix: 'manual-mix',
      count: 50,
    });

    const alerts = service(() => november);
    expect(await alerts.run()).toEqual({ created: 0, emailed: 0 });
    expect(
      (await admin.query(`SELECT 1 FROM operational_alerts WHERE kind = 'number_message_limit'`))
        .rowCount,
    ).toBe(0);

    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      direction: 'OUTBOUND',
      count: 50,
      prefix: 'bot-mix-extra',
    });
    expect(await alerts.run()).toEqual({ created: 1, emailed: 1 });
    expect(
      (await admin.query(`SELECT 1 FROM operational_alerts WHERE kind = 'number_message_limit'`))
        .rowCount,
    ).toBe(1);
    expect(emails).toHaveLength(1);
  });

  it('shows company, phone last four and Kapso label on platform account alerts', async () => {
    await seedChannel({
      tenantId: tenantA,
      number: numberA,
      accountId: accountA,
      accountLabel: 'Conta Alerta A',
    });
    await admin.query(
      `UPDATE whatsapp_integrations SET display_phone_number = $2 WHERE phone_number_id = $1`,
      [numberA, '+55 11 98888 4321'],
    );
    await admin.query(
      `INSERT INTO operational_alerts (
         kind, scope, tenant_id, kapso_account_id, period, occurrence, message
       ) VALUES ('account_message_limit', 'account:' || $1::text, NULL, $1::uuid,
         '2026-11', '1600', 'Conta com 1.600 mensagens')`,
      [accountA],
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/platform/alerts',
      headers: { cookie: fakeNeonSessionCookie(platformAdmin) },
    });
    expect(response.statusCode).toBe(200);
    const [alert] = response.json().alerts;
    expect(alert).toMatchObject({
      kind: 'account_message_limit',
      tenantName: 'Empresa Alerta A',
      phoneLast4: '4321',
      kapsoAccountLabel: 'Conta Alerta A',
    });
    expect(JSON.stringify(alert)).not.toContain('98888');
  });

  it('alerts 1.600 to the platform and pauses the AI at 2.000 until the next month', async () => {
    await seedChannel({
      tenantId: tenantA,
      number: numberA,
      accountId: accountA,
      accountLabel: 'A',
    });
    await seedAvailableAccounts(2);
    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      direction: 'INBOUND',
      count: 1600,
      prefix: 'in-a',
    });

    const alerts = service(() => november);
    await alerts.run();
    const platformAlert = await admin.query<{ kind: string }>(
      `SELECT kind FROM operational_alerts WHERE kind = 'account_message_limit'`,
    );
    expect(platformAlert.rows).toHaveLength(1);
    expect(emails.map((email) => email.to)).toContain(platformAlertEmail);
    expect(await database.messageLimitReached(tenantA, '2026-11')).toBe(false);

    await seedMessages({
      tenantId: tenantA,
      conversationId: conversationA,
      direction: 'INBOUND',
      count: 400,
      prefix: 'in-a-extra',
    });
    await alerts.run();
    const paused = await admin.query<{ message: string }>(
      `SELECT message FROM operational_alerts WHERE kind = 'account_message_limit_reached'`,
    );
    expect(paused.rows).toEqual([{ message: AI_PAUSED_MESSAGE }]);
    expect(await database.messageLimitReached(tenantA, '2026-11')).toBe(true);
    expect(await database.messageLimitReached(tenantA, '2026-12')).toBe(false);
    const ownerPauseEmail = emails.find(
      (email) =>
        email.to === 'owner-a@example.test' && email.subject === 'Atendimento automático pausado',
    );
    expect(ownerPauseEmail?.text).toContain(AI_PAUSED_MESSAGE);
    expect(ownerPauseEmail?.text).not.toContain('Kapso');
  });

  it('alerts the platform once per month at 1 and at 0 available accounts', async () => {
    const alerts = service(() => november);
    expect(await alerts.run()).toEqual({ created: 1, emailed: 1 });
    expect((await admin.query(`SELECT kind FROM operational_alerts`)).rows).toEqual([
      { kind: 'reserve_empty' },
    ]);

    await seedChannel({
      tenantId: tenantB,
      number: numberB,
      accountId: accountB,
      accountLabel: 'B',
    });
    await admin.query(
      `UPDATE kapso_accounts SET status = 'available', tenant_id = NULL, phone_number_id = NULL`,
    );
    expect(await alerts.run()).toEqual({ created: 1, emailed: 1 });
    expect(
      (await admin.query(`SELECT kind FROM operational_alerts ORDER BY kind`)).rows.map(
        (row: { kind: string }) => row.kind,
      ),
    ).toEqual(['reserve_empty', 'reserve_low']);
    expect(emails.map((email) => email.to)).toEqual([platformAlertEmail, platformAlertEmail]);
    expect(await alerts.run()).toEqual({ created: 0, emailed: 0 });
    expect(emails).toHaveLength(2);
  });

  it('keeps the business-initiated payment limit connected and resolves an open attention', async () => {
    await seedChannel({
      tenantId: tenantA,
      number: numberA,
      accountId: accountA,
      accountLabel: 'A',
    });
    await admin.query(
      `INSERT INTO operational_alerts (
         kind, scope, tenant_id, period, occurrence, message
       ) VALUES (
         'connection_attention', 'tenant:' || $1::text, $1::uuid, '2026-11', 'limited-before', 'Atenção'
       )`,
      [tenantA],
    );
    const health = businessInitiatedLimitedHealth();
    expect(classifyPhoneHealth(health)).toEqual({
      status: 'connected',
      reasonCode: 'business_initiated_limited',
    });
    const monitor = createConnectionMonitor({
      listTargets: () => database.listIntegrationsForHealthProbe(),
      listDisconnectedIntegrationIds: () => database.listDisconnectedWhatsAppIntegrations(),
      resolveApiKey: async () => 'api-key',
      probe: async () => ({ classification: classifyPhoneHealth(health), checks: health }),
      recordWhatsappHealth: (input) => database.recordWhatsappHealth(input),
      markEchoReminderSent: async () => true,
      applyConnectionResult: (input) => service(() => november).applyConnectionResult(input),
      getConnectionState: (tenantId) => database.getWhatsappConnectionState(tenantId),
      registry: createConnectionCheckRegistry(),
      clock: () => november,
    });

    await monitor.tick(november);

    const alerts = await admin.query<{ kind: string; resolved_at: Date | null }>(
      `SELECT kind, resolved_at FROM operational_alerts WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(alerts.rows).toEqual([
      { kind: 'connection_attention', resolved_at: expect.any(Date) as Date },
    ]);
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
    });
    expect(emails).toHaveLength(0);
  });

  it('serves only the session company alerts and protects the platform route', async () => {
    await admin.query(
      `INSERT INTO operational_alerts (
         kind, scope, tenant_id, period, occurrence, message, action_url
       ) VALUES
         ('number_message_limit', 'tenant:' || $1::text, $1::uuid, '2026-11', '800',
          'Aviso da empresa A', 'https://painel.pulso.example.test/perfil'),
         ('connection_down', 'tenant:' || $2::text, $2::uuid, '2026-11', 'evento',
          'Aviso da empresa B', 'https://painel.pulso.example.test/conectar'),
         ('reserve_low', 'platform', NULL, '2026-11', '1',
          'Reserva com 1 conta', NULL)`,
      [tenantA, tenantB],
    );

    const own = await app.inject({
      method: 'GET',
      url: '/api/alerts',
      headers: { cookie: fakeNeonSessionCookie(ownerA) },
    });
    expect(own.statusCode).toBe(200);
    expect(own.json().alerts).toEqual([
      expect.objectContaining({ kind: 'number_message_limit', message: 'Aviso da empresa A' }),
    ]);

    const member = await app.inject({
      method: 'GET',
      url: '/api/alerts',
      headers: { cookie: fakeNeonSessionCookie(memberA) },
    });
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'owner_required' });

    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/platform/alerts',
      headers: { cookie: fakeNeonSessionCookie(ownerA) },
    });
    expect(forbidden.statusCode).toBe(403);

    const platform = await app.inject({
      method: 'GET',
      url: '/api/platform/alerts',
      headers: { cookie: fakeNeonSessionCookie(platformAdmin) },
    });
    expect(platform.statusCode).toBe(200);
    expect(platform.json().alerts).toHaveLength(2);
    expect(platform.json().alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'reserve_low', message: 'Reserva com 1 conta' }),
        expect.objectContaining({
          kind: 'connection_down',
          tenantName: 'Empresa Alerta B',
          reason: null,
        }),
      ]),
    );
  });
});
