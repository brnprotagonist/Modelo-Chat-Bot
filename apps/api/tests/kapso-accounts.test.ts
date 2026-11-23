import { randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createKapsoAccountService } from '../src/kapso/accounts.js';
import { decryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import {
  KapsoApiError,
  type KapsoClient,
  type KapsoPhoneHealth,
  type KapsoPhoneNumber,
  type KapsoProjectWebhookInput,
} from '../src/kapso/client.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'b5000000-0000-4000-8000-000000000001';
const platformCookie = fakeNeonSessionCookie('auth-platform-admin');
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
const keyEncryptionKey = randomBytes(32).toString('base64');
const webhookUrl = 'https://api.pulso.example.test/webhooks/kapso/project';

class FakeKapsoClient implements KapsoClient {
  numbers: KapsoPhoneNumber[] = [
    {
      phoneNumberId: 'sandbox-number',
      name: 'Sandbox WhatsApp',
      status: 'CONNECTED',
      metaAppId: null,
      businessAccountId: null,
      displayPhoneNumber: '+1 555 000 0000',
    },
  ];
  invalidKey: string | null = null;
  listCalls: string[] = [];
  webhookCalls: Array<{ apiKey: string; input: KapsoProjectWebhookInput }> = [];
  deleted: Array<{ apiKey: string; phoneNumberId: string }> = [];

  async listPhoneNumbers(apiKey: string) {
    this.listCalls.push(apiKey);
    if (apiKey === this.invalidKey) throw new KapsoApiError(401, 'invalid api key');
    return this.numbers;
  }

  async createProjectWebhook(apiKey: string, input: KapsoProjectWebhookInput) {
    this.webhookCalls.push({ apiKey, input });
    return { id: `webhook-${this.webhookCalls.length}`, projectId: 'project-kapso-1' };
  }

  async getPhoneNumber(): Promise<KapsoPhoneNumber | null> {
    throw new Error('not used');
  }

  async getPhoneNumberHealth(): Promise<KapsoPhoneHealth> {
    throw new Error('not used');
  }

  async createCustomer(): Promise<{ id: string }> {
    throw new Error('not used');
  }

  async findCustomerByExternalId(): Promise<{ id: string } | null> {
    throw new Error('not used');
  }

  async createSetupLink(): Promise<{ id: string; url: string }> {
    throw new Error('not used');
  }

  async createPhoneNumberWebhook(): Promise<{ id: string }> {
    throw new Error('not used');
  }

  async deletePhoneNumber(apiKey: string, phoneNumberId: string) {
    this.deleted.push({ apiKey, phoneNumberId });
  }
}

describeWithDatabase('Kapso account administration', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const kapso = new FakeKapsoClient();

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
         ('auth-platform-owner-a', 'owner-a@example.test', 'Owner A')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ('auth-platform-admin', true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES ($1, 'kapso-a', 'Empresa Kapso A')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-platform-owner-a', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA],
    );
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      kapsoClient: kapso,
      kapsoKeyEncryptionKey: keyEncryptionKey,
      kapsoWebhookUrl: webhookUrl,
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await authServer.close();
    await pool.end();
  });

  async function createAccount(label: string, apiKey = 'kapso-secret-key-1234') {
    return app.inject({
      method: 'POST',
      url: '/api/platform/kapso-accounts',
      headers: { cookie: platformCookie, 'content-type': 'application/json' },
      payload: { label, apiKey },
    });
  }

  it('creates an account with an encrypted key and a Pulso-generated webhook secret', async () => {
    const response = await createAccount('Conta Um');
    expect(response.statusCode).toBe(201);
    const body = response.json() as {
      id: string;
      label: string;
      status: string;
      apiKeyLast4: string;
      tenantId: string | null;
    };
    expect(body).toMatchObject({
      label: 'Conta Um',
      status: 'available',
      apiKeyLast4: '1234',
      tenantId: null,
    });
    expect(JSON.stringify(body)).not.toContain('kapso-secret-key-1234');
    expect(JSON.stringify(body)).not.toContain('cipher');

    const row = await pool.query<{
      api_key_ciphertext: string;
      webhook_secret_ciphertext: string;
      kapso_project_id: string;
      kapso_webhook_id: string;
    }>(
      `SELECT api_key_ciphertext, webhook_secret_ciphertext, kapso_project_id, kapso_webhook_id
       FROM kapso_accounts WHERE id = $1`,
      [body.id],
    );
    const stored = row.rows[0]!;
    expect(stored.api_key_ciphertext).not.toContain('kapso-secret-key-1234');
    const encryptionKey = parseEncryptionKey(keyEncryptionKey);
    expect(decryptSecret(stored.api_key_ciphertext, encryptionKey)).toBe('kapso-secret-key-1234');
    expect(stored.kapso_project_id).toBe('project-kapso-1');
    expect(stored.kapso_webhook_id).toBeTruthy();

    const webhook = kapso.webhookCalls.at(-1)!;
    expect(webhook.apiKey).toBe('kapso-secret-key-1234');
    expect(webhook.input.url).toBe(webhookUrl);
    expect(webhook.input.events).toEqual([
      'whatsapp.phone_number.created',
      'whatsapp.phone_number.deleted',
      'whatsapp.phone_number.offboarded',
      'whatsapp.phone_number.disconnected',
      'whatsapp.phone_number.reconnected',
      'whatsapp.account.disabled',
      'whatsapp.account.restricted',
      'whatsapp.account.reinstated',
      'whatsapp.account.violation',
    ]);
    expect(webhook.input.secret).toHaveLength(64);
    expect(decryptSecret(stored.webhook_secret_ciphertext, encryptionKey)).toBe(
      webhook.input.secret,
    );
  });

  it('lists only the last four characters, status and tenant name', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/platform/kapso-accounts',
      headers: { cookie: platformCookie },
    });
    expect(response.statusCode).toBe(200);
    const accounts = response.json() as Array<Record<string, unknown>>;
    expect(accounts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'Conta Um',
          status: 'available',
          apiKeyLast4: '1234',
        }),
      ]),
    );
    expect(JSON.stringify(accounts)).not.toContain('kapso-secret-key');
    for (const account of accounts) {
      expect(account).not.toHaveProperty('apiKey');
      expect(account).not.toHaveProperty('apiKeyCiphertext');
      expect(account).not.toHaveProperty('webhookSecretCiphertext');
    }
  });

  it('rejects a key that Kapso does not accept', async () => {
    kapso.invalidKey = 'invalid-key-0000';
    const response = await createAccount('Conta Inválida', 'invalid-key-0000');
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ error: 'kapso_key_invalid' });
    kapso.invalidKey = null;
  });

  it('rejects a project that already has a real connected number but ignores the sandbox', async () => {
    const before = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM kapso_accounts`,
    );
    kapso.numbers = [
      ...kapso.numbers,
      {
        phoneNumberId: 'real-number',
        name: 'Support Line',
        status: 'CONNECTED',
        metaAppId: 'meta-app-1',
        businessAccountId: 'waba-1',
        displayPhoneNumber: '+55 11 99999 0000',
      },
    ];
    const response = await createAccount('Conta Conectada');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'kapso_project_has_number' });
    const after = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM kapso_accounts`,
    );
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);
    kapso.numbers = kapso.numbers.filter((number) => number.phoneNumberId !== 'real-number');
  });

  it('forbids every non-platform-admin operation', async () => {
    const list = await app.inject({
      method: 'GET',
      url: '/api/platform/kapso-accounts',
      headers: { cookie: ownerCookie },
    });
    expect(list.statusCode).toBe(403);

    const create = await app.inject({
      method: 'POST',
      url: '/api/platform/kapso-accounts',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { label: 'Conta Proibida', apiKey: 'kapso-secret-key-9999' },
    });
    expect(create.statusCode).toBe(403);

    const accounts = await pool.query<{ id: string }>(`SELECT id FROM kapso_accounts LIMIT 1`);
    const accountId = accounts.rows[0]!.id;
    const disable = await app.inject({
      method: 'POST',
      url: `/api/platform/kapso-accounts/${accountId}/disable`,
      headers: { cookie: ownerCookie },
    });
    expect(disable.statusCode).toBe(403);

    const release = await app.inject({
      method: 'POST',
      url: `/api/platform/kapso-accounts/${accountId}/release`,
      headers: { cookie: ownerCookie },
    });
    expect(release.statusCode).toBe(403);
  });

  it('releases the tenant link through the cancellation service function', async () => {
    const created = await createAccount('Conta Cancelamento');
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;
    await pool.query(
      `UPDATE kapso_accounts
       SET status = 'in_use', tenant_id = $2, phone_number_id = 'phone-cancel', reserved_at = now()
       WHERE id = $1`,
      [id, tenantA],
    );
    const database = createDatabase(databaseUrl!);
    try {
      const service = createKapsoAccountService({
        database,
        client: kapso,
        encryptionKey: parseEncryptionKey(keyEncryptionKey),
        webhookUrl,
      });
      await expect(service.releaseAccountForTenant('auth-platform-owner-a', tenantA)).resolves.toBe(
        'released',
      );
      expect(kapso.deleted.at(-1)).toEqual({
        apiKey: 'kapso-secret-key-1234',
        phoneNumberId: 'phone-cancel',
      });
      const row = await pool.query<{ status: string; tenant_id: string | null }>(
        `SELECT status, tenant_id FROM kapso_accounts WHERE id = $1`,
        [id],
      );
      expect(row.rows[0]).toEqual({ status: 'available', tenant_id: null });
      await expect(service.releaseAccountForTenant('auth-platform-owner-a', tenantA)).resolves.toBe(
        'not_found',
      );
    } finally {
      await database.close();
    }
    await pool.query(`DELETE FROM kapso_accounts WHERE id = $1`, [id]);
  });

  it('disables only an available account', async () => {
    const created = await createAccount('Conta Desativar');
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;

    const disable = await app.inject({
      method: 'POST',
      url: `/api/platform/kapso-accounts/${id}/disable`,
      headers: { cookie: platformCookie },
    });
    expect(disable.statusCode).toBe(200);
    expect(disable.json()).toEqual({ status: 'disabled' });

    const row = await pool.query<{ status: string }>(
      `SELECT status FROM kapso_accounts WHERE id = $1`,
      [id],
    );
    expect(row.rows[0]!.status).toBe('disabled');

    await pool.query(`UPDATE kapso_accounts SET status = 'available' WHERE id = $1`, [id]);
    await pool.query(
      `UPDATE kapso_accounts
       SET status = 'in_use', tenant_id = $2, phone_number_id = 'phone-disable', reserved_at = now()
       WHERE id = $1`,
      [id, tenantA],
    );
    const conflict = await app.inject({
      method: 'POST',
      url: `/api/platform/kapso-accounts/${id}/disable`,
      headers: { cookie: platformCookie },
    });
    expect(conflict.statusCode).toBe(409);
    await pool.query(`DELETE FROM kapso_accounts WHERE id = $1`, [id]);
  });

  it('disconnects the number at Kapso and returns the account to available', async () => {
    const created = await createAccount('Conta Liberar');
    expect(created.statusCode).toBe(201);
    const id = (created.json() as { id: string }).id;
    await pool.query(
      `UPDATE kapso_accounts
       SET status = 'in_use', tenant_id = $2, phone_number_id = 'phone-release', reserved_at = now()
       WHERE id = $1`,
      [id, tenantA],
    );
    await pool.query(
      `INSERT INTO whatsapp_integrations (
         phone_number_id, tenant_id, provider, kapso_account_id,
         webhook_secret_ciphertext, connected_at
       ) VALUES ('phone-release-integration', $1, 'kapso', $2, 'cipher-number-secret', now())`,
      [tenantA, id],
    );

    const released = await app.inject({
      method: 'POST',
      url: `/api/platform/kapso-accounts/${id}/release`,
      headers: { cookie: platformCookie },
    });
    expect(released.statusCode).toBe(200);
    expect(released.json()).toEqual({ status: 'available' });
    expect(kapso.deleted.at(-1)).toEqual({
      apiKey: 'kapso-secret-key-1234',
      phoneNumberId: 'phone-release',
    });

    const integration = await pool.query<{
      kapso_account_id: string | null;
      disconnected_at: Date | null;
    }>(
      `SELECT kapso_account_id, disconnected_at FROM whatsapp_integrations
       WHERE phone_number_id = 'phone-release-integration'`,
    );
    expect(integration.rows[0]!.kapso_account_id).toBeNull();
    expect(integration.rows[0]!.disconnected_at).not.toBeNull();

    const row = await pool.query<{
      status: string;
      tenant_id: string | null;
      phone_number_id: string | null;
    }>(`SELECT status, tenant_id, phone_number_id FROM kapso_accounts WHERE id = $1`, [id]);
    expect(row.rows[0]).toEqual({
      status: 'available',
      tenant_id: null,
      phone_number_id: null,
    });

    const again = await app.inject({
      method: 'POST',
      url: `/api/platform/kapso-accounts/${id}/release`,
      headers: { cookie: platformCookie },
    });
    expect(again.statusCode).toBe(409);
    await pool.query(`DELETE FROM whatsapp_integrations WHERE phone_number_id = $1`, [
      'phone-release-integration',
    ]);
    await pool.query(`DELETE FROM kapso_accounts WHERE id = $1`, [id]);
  });
});
