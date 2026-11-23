import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { CONNECTION_DOWN_MESSAGE, type OperationalAlertEmail } from '../src/alerts/messages.js';
import { describeConnectionReason } from '../src/onboarding/connection-reasons.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import type { KapsoClient, KapsoPhoneHealth } from '../src/kapso/client.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'd3540000-0000-4000-8000-000000000001';
const tenantB = 'd3540000-0000-4000-8000-000000000002';
const accountA = 'd3540000-0000-4000-8000-000000000031';
const accountB = 'd3540000-0000-4000-8000-000000000032';
const numberA = 'phone-health-a';
const numberB = 'phone-health-b';
const ownerA = 'auth-platform-owner-a';
const ownerB = 'auth-platform-owner-b';
const platformAdmin = 'auth-platform-admin';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const key = randomBytes(32).toString('base64');
const encryptionKey = parseEncryptionKey(key);
const panelPublicUrl = 'https://painel.pulso.example.test';
const platformAlertEmail = 'platform-health@example.test';

function health(status: KapsoPhoneHealth['status']): KapsoPhoneHealth {
  return { status, timestamp: null, retryAfter: null, error: null, checks: {} };
}

class FakeKapsoClient implements KapsoClient {
  health: KapsoPhoneHealth = health('healthy');
  failure: Error | null = null;
  calls: string[] = [];

  async listPhoneNumbers() {
    return [];
  }
  async getPhoneNumber(_apiKey: string, phoneNumberId: string) {
    return {
      phoneNumberId,
      name: 'Linha',
      status: 'CONNECTED',
      metaAppId: null,
      businessAccountId: 'waba-health',
      displayPhoneNumber: '+55 13 90000 0000',
    };
  }
  async findCustomerByExternalId() {
    return null;
  }
  async createCustomer() {
    return { id: 'customer-health' };
  }
  async findCustomerByExternalId(): Promise<{ id: string } | null> {
    return null;
  }
  async getPhoneNumberHealth(_apiKey: string, phoneNumberId: string): Promise<KapsoPhoneHealth> {
    this.calls.push(phoneNumberId);
    if (this.failure) throw this.failure;
    return this.health;
  }
  async createSetupLink() {
    return { id: 'link-health', url: 'https://example.test/setup' };
  }
  async createProjectWebhook() {
    return { id: 'webhook-health', projectId: 'project-health' };
  }
  async createPhoneNumberWebhook() {
    return { id: 'number-webhook-health' };
  }
  async deletePhoneNumber() {}
}

describeWithDatabase('whatsapp connection contract', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const kapso = new FakeKapsoClient();
  const emails: OperationalAlertEmail[] = [];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'health-owner-a@example.test', 'Dono A'),
         ($2, 'health-owner-b@example.test', 'Dono B'),
         ($3, $4, 'Pulso')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, ownerB, platformAdmin, platformAlertEmail],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'health-tenant-a', 'Empresa Saúde A'),
         ($2, 'health-tenant-b', 'Empresa Saúde B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $3, 'OWNER', true), ($2, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, tenantB, ownerA, ownerB],
    );
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      kapsoClient: kapso,
      kapsoKeyEncryptionKey: key,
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
    kapso.calls = [];
    kapso.health = health('healthy');
    kapso.failure = null;
    await admin.query(`DELETE FROM operational_alerts`);
    await admin.query(`DELETE FROM kapso_accounts`);
    await admin.query(`DELETE FROM whatsapp_integrations`);
    for (const [accountId, tenantId, number, projectId] of [
      [accountA, tenantA, numberA, 'project-health-a'],
      [accountB, tenantB, numberB, 'project-health-b'],
    ] as const) {
      await admin.query(
        `INSERT INTO kapso_accounts (
           id, label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
           kapso_project_id, status, tenant_id, reserved_at, phone_number_id,
           created_by_auth_subject
         ) VALUES ($1, $2, $3, 'ab12', $4, $5, 'in_use', $6, now(), $7, $8)`,
        [
          accountId,
          `Conta ${tenantId}`,
          encryptSecret(`api-key-${projectId}`, encryptionKey),
          encryptSecret('webhook-secret', encryptionKey),
          projectId,
          tenantId,
          number,
          platformAdmin,
        ],
      );
      await admin.query(
        `INSERT INTO whatsapp_integrations (
           phone_number_id, tenant_id, provider, kapso_account_id,
           webhook_secret_ciphertext, display_phone_number, connected_at
         ) VALUES ($1, $2, 'kapso', $3, $4, $5, now())`,
        [
          number,
          tenantId,
          accountId,
          encryptSecret('webhook-secret', encryptionKey),
          `+55 13 9${tenantId.endsWith('1') ? '1111' : '2222'} 0000`,
        ],
      );
    }
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    await database?.close();
    await authServer?.close();
    await admin?.end();
  });

  async function healthCheck(authSubject: string) {
    return app.inject({
      method: 'POST',
      url: '/api/whatsapp/health-check',
      headers: { cookie: fakeNeonSessionCookie(authSubject) },
    });
  }

  it('serves the contract view, caches Kapso for 3 minutes and lists the drop with reason', async () => {
    kapso.health = health('unhealthy');
    const checked = await healthCheck(ownerA);
    expect(checked.statusCode).toBe(200);
    expect(checked.json()).toMatchObject({
      state: 'disconnected',
      reason: { code: 'unhealthy', ...describeConnectionReason('unhealthy') },
    });
    expect(checked.json().checkedAt).toEqual(expect.any(String));
    expect(kapso.calls).toEqual([numberA]);
    expect(emails).toHaveLength(1);

    const cached = await healthCheck(ownerA);
    expect(cached.statusCode).toBe(200);
    expect(cached.json()).toEqual(checked.json());
    expect(kapso.calls).toEqual([numberA]);

    const profile = await app.inject({
      method: 'GET',
      url: '/api/company-profile',
      headers: { cookie: fakeNeonSessionCookie(ownerA) },
    });
    expect(profile.statusCode).toBe(200);
    expect(profile.json().whatsapp).toMatchObject({
      status: 'disconnected',
      state: 'disconnected',
      checkedAt: expect.any(String),
      reason: { code: 'unhealthy', ...describeConnectionReason('unhealthy') },
    });

    const settings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: fakeNeonSessionCookie(ownerA) },
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().whatsappConnection).toMatchObject({
      state: 'disconnected',
      checkedAt: expect.any(String),
      reason: { code: 'unhealthy' },
    });

    const alerts = await app.inject({
      method: 'GET',
      url: '/api/alerts',
      headers: { cookie: fakeNeonSessionCookie(ownerA) },
    });
    expect(alerts.statusCode).toBe(200);
    const [alert] = alerts.json().alerts;
    expect(alert).toMatchObject({
      kind: 'connection_down',
      message: CONNECTION_DOWN_MESSAGE,
      reason: { code: 'unhealthy', ...describeConnectionReason('unhealthy') },
    });

    const platform = await app.inject({
      method: 'GET',
      url: '/api/platform/alerts',
      headers: { cookie: fakeNeonSessionCookie(platformAdmin) },
    });
    expect(platform.statusCode).toBe(200);
    expect(platform.json().alerts[0]).toMatchObject({
      kind: 'connection_down',
      tenantName: 'Empresa Saúde A',
      phoneLast4: '0000',
      reason: { code: 'unhealthy' },
    });

    expect(emails[0]!.to).toBe('health-owner-a@example.test');
    expect(emails[0]!.subject).toBe('Reconecte o WhatsApp da Empresa Saúde A');
  });

  it('returns attention/probe_error with 200 when Kapso fails, never 5xx', async () => {
    kapso.failure = new Error('kapso_http_500');
    const response = await healthCheck(ownerB);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      state: 'attention',
      reason: { code: 'probe_error', ...describeConnectionReason('probe_error') },
    });
  });

  it('never reads or writes the other tenant on a health check', async () => {
    // Número novo: a memória de checagem do outro teste não vale para ele.
    await admin.query(
      `UPDATE whatsapp_integrations SET phone_number_id = 'phone-health-b2' WHERE tenant_id = $1`,
      [tenantB],
    );
    await admin.query(
      `UPDATE kapso_accounts SET phone_number_id = 'phone-health-b2' WHERE id = $1`,
      [accountB],
    );
    const before = await admin.query<{ checked_at: Date | null }>(
      `SELECT health_checked_at AS checked_at FROM whatsapp_integrations WHERE tenant_id = $1`,
      [tenantA],
    );
    kapso.health = health('degraded');
    const response = await healthCheck(ownerB);
    expect(response.statusCode).toBe(200);
    expect(response.json().state).toBe('attention');
    expect(kapso.calls).toEqual(['phone-health-b2']);

    const after = await admin.query<{ checked_at: Date | null; status: string | null }>(
      `SELECT health_checked_at AS checked_at, health_status AS status
       FROM whatsapp_integrations WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(after.rows[0]!.checked_at).toEqual(before.rows[0]!.checked_at);
    expect(after.rows[0]!.status).toBeNull();
  });
});
