import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { OperationalAlertEmail } from '../src/alerts/messages.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import type { KapsoClient, KapsoPhoneHealth } from '../src/kapso/client.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'ea170000-0000-4000-8000-000000000001';
const tenantB = 'ea170000-0000-4000-8000-000000000002';
const unknownTenant = 'ea170000-0000-4000-8000-000000000099';
const accountA = 'ea170000-0000-4000-8000-000000000031';
const accountB = 'ea170000-0000-4000-8000-000000000032';
const platformAdmin = 'auth-platform-admin';
const ownerA = 'auth-platform-owner-a';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const key = randomBytes(32).toString('base64');
const encryptionKey = parseEncryptionKey(key);
const panelPublicUrl = 'https://painel.pulso.example.test';

function health(status: KapsoPhoneHealth['status']): KapsoPhoneHealth {
  return { status, timestamp: null, retryAfter: null, error: null, checks: {} };
}

class FakeKapsoClient implements KapsoClient {
  health: KapsoPhoneHealth = health('healthy');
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
      businessAccountId: 'waba-check',
      displayPhoneNumber: '+55 13 90000 0000',
    };
  }
  async findCustomerByExternalId() {
    return null;
  }
  async createCustomer() {
    return { id: 'customer-check' };
  }
  async getPhoneNumberHealth(_apiKey: string, phoneNumberId: string): Promise<KapsoPhoneHealth> {
    this.calls.push(phoneNumberId);
    return this.health;
  }
  async createSetupLink() {
    return { id: 'link-check', url: 'https://example.test/setup' };
  }
  async createProjectWebhook() {
    return { id: 'webhook-check', projectId: 'project-check' };
  }
  async createPhoneNumberWebhook() {
    return { id: 'number-webhook-check' };
  }
  async deletePhoneNumber() {}
}

describeWithDatabase('platform whatsapp check', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const kapso = new FakeKapsoClient();
  const emails: OperationalAlertEmail[] = [];
  // Número novo por teste: a memória de checagem do probe (cache de 3 min) é por
  // integração, então reutilizar o número pularia a chamada à Kapso no teste seguinte.
  let numberA = '';
  let numberB = '';
  let seed = 0;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'platform@example.test', 'Pulso Platform'),
         ($2, 'owner-a@example.test', 'Owner A'),
         ($3, 'owner-b@example.test', 'Owner B')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
      [platformAdmin, ownerA, 'auth-platform-owner-b'],
    );
    await pool.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'check-tenant-a', 'Empresa Check A'),
         ($2, 'check-tenant-b', 'Empresa Check B')
       ON CONFLICT (id) DO UPDATE
       SET slug = EXCLUDED.slug, name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $3, 'OWNER', true), ($2, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [tenantA, tenantB, ownerA, 'auth-platform-owner-b'],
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
        platformAlertEmail: 'platform-check@example.test',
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
    seed += 1;
    numberA = `phone-check-a-${seed}`;
    numberB = `phone-check-b-${seed}`;
    await pool.query(`DELETE FROM operational_alerts WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await pool.query(`DELETE FROM kapso_accounts WHERE id IN ($1, $2)`, [accountA, accountB]);
    await pool.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    for (const [accountId, tenantId, number, label] of [
      [accountA, tenantA, numberA, 'Conta Check A'],
      [accountB, tenantB, numberB, 'Conta Check B'],
    ] as const) {
      const projectId = `project-check-${number}`;
      await pool.query(
        `INSERT INTO kapso_accounts (
           id, label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
           kapso_project_id, status, tenant_id, reserved_at, phone_number_id,
           created_by_auth_subject
         ) VALUES ($1, $2, $3, 'ab12', $4, $5, 'in_use', $6, now(), $7, $8)`,
        [
          accountId,
          label,
          encryptSecret(`api-key-${projectId}`, encryptionKey),
          encryptSecret('webhook-secret', encryptionKey),
          projectId,
          tenantId,
          number,
          platformAdmin,
        ],
      );
      await pool.query(
        `INSERT INTO whatsapp_integrations (
           phone_number_id, tenant_id, provider, kapso_account_id,
           webhook_secret_ciphertext, display_phone_number, connected_at
         ) VALUES ($1, $2, 'kapso', $3, $4, '+55 13 90000 0000', now())`,
        [number, tenantId, accountId, encryptSecret('webhook-secret', encryptionKey)],
      );
    }
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    await authServer?.close();
    await pool?.end();
  });

  function check(tenantId: string, headers: Record<string, string> = {}) {
    return app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantId}/whatsapp/check`,
      headers,
    });
  }

  it('probes only the requested tenant once and returns the updated summary', async () => {
    kapso.health = health('unhealthy');

    const response = await check(tenantA, { cookie: fakeNeonSessionCookie(platformAdmin) });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      whatsappState: 'disconnected',
      whatsappConnected: false,
      checkedAt: expect.any(String),
    });
    expect(kapso.calls).toEqual([numberA]);

    // Segunda chamada seguida cai no cache do probe: mesmo resumo, sem nova sonda.
    const repeated = await check(tenantA, { cookie: fakeNeonSessionCookie(platformAdmin) });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual(response.json());
    expect(kapso.calls).toEqual([numberA]);

    const probed = await pool.query<{ status: string | null; checked_at: Date | null }>(
      `SELECT health_status AS status, health_checked_at AS checked_at
       FROM whatsapp_integrations WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(probed.rows[0]!.status).toBe('disconnected');
    expect(probed.rows[0]!.checked_at).not.toBeNull();

    // A outra empresa nem é sondada nem tem a linha tocada.
    const untouched = await pool.query<{ status: string | null; checked_at: Date | null }>(
      `SELECT health_status AS status, health_checked_at AS checked_at
       FROM whatsapp_integrations WHERE tenant_id = $1`,
      [tenantB],
    );
    expect(untouched.rows[0]).toEqual({ status: null, checked_at: null });
  });

  it('reports attention as still connected for the requested tenant', async () => {
    kapso.health = health('degraded');

    const response = await check(tenantB, { cookie: fakeNeonSessionCookie(platformAdmin) });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      whatsappState: 'attention',
      whatsappConnected: true,
      checkedAt: expect.any(String),
    });
    expect(kapso.calls).toEqual([numberB]);
  });

  it('rejects owner, anonymous, unknown tenant and invalid id without probing', async () => {
    const owner = await check(tenantA, { cookie: fakeNeonSessionCookie(ownerA) });
    expect(owner.statusCode).toBe(403);
    expect(owner.json()).toEqual({ error: 'platform_admin_required' });

    const anonymous = await check(tenantA);
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toEqual({ error: 'unauthenticated' });

    const missing = await check(unknownTenant, {
      cookie: fakeNeonSessionCookie(platformAdmin),
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'tenant_not_found' });

    const invalid = await check('nao-e-uuid', { cookie: fakeNeonSessionCookie(platformAdmin) });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: 'invalid_tenant_id' });

    expect(kapso.calls).toEqual([]);
  });
});
