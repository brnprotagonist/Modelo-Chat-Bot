import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createKapsoConnectionStore } from '../src/kapso-connection.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `kapso_connection_${randomUUID().replaceAll('-', '')}`;
const tenantA = 'b6000000-0000-4000-8000-000000000001';
const tenantB = 'b6000000-0000-4000-8000-000000000002';
const platformAdmin = 'auth-platform-admin';
const ownerA = 'auth-kapso-connection-owner-a';
const memberA = 'auth-kapso-connection-member-a';
const ownerB = 'auth-kapso-connection-owner-b';
const password = 'kapso-connection-test';

describeWithDatabase('Kapso connection store', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let connections: ReturnType<typeof createKapsoConnectionStore>;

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
         ($1, 'platform-connection@example.test', 'Plataforma Pulso'),
         ($2, 'connection-owner-a@example.test', 'Dono A'),
         ($3, 'connection-member-a@example.test', 'Membro A'),
         ($4, 'connection-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin, ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'kapso-connection-db-a', 'Empresa Conexão DB A'),
         ($2, 'kapso-connection-db-b', 'Empresa Conexão DB B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, ownerA, memberA, tenantB, ownerB],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_kapso_connection_test') THEN
          CREATE ROLE pulso_kapso_connection_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA "${schema}" TO pulso_kapso_connection_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_kapso_connection_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO pulso_kapso_connection_test`,
    ]);

    const url = new URL(databaseUrl);
    url.searchParams.set('options', `-c search_path=${schema}`);
    url.username = 'pulso_kapso_connection_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
    connections = createKapsoConnectionStore(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    // Outros arquivos usam o mesmo schema; só as linhas destas empresas são
    // limpas. A FK de conversations restringe a remoção da integração.
    await admin.query(`DELETE FROM conversations WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await admin.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(`DELETE FROM kapso_accounts WHERE kapso_project_id LIKE 'project-db-%'`);
    await admin.query(`UPDATE tenants SET ai_enabled = false WHERE id = $1`, [tenantA]);
    await admin.query(`UPDATE tenants SET ai_enabled = true WHERE id = $1`, [tenantB]);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function createAccount(input: { projectId: string; tenantId: string; apiKey: string }) {
    const created = await admin.query<{ id: string }>(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, kapso_webhook_id, status, tenant_id, reserved_at,
         created_by_auth_subject
       ) VALUES ($1, $2, 'ab12', $3, $4, $5, 'in_use', $6, now(), $7)
       RETURNING id`,
      [
        `Conta ${input.projectId}`,
        `cipher-${input.apiKey}`,
        `cipher-secret-${input.projectId}`,
        input.projectId,
        `webhook-${input.projectId}`,
        input.tenantId,
        platformAdmin,
      ],
    );
    return created.rows[0]!.id;
  }

  it('records the event once and links it only to the account owner', async () => {
    const accountA = await createAccount({
      projectId: 'project-db-a',
      tenantId: tenantA,
      apiKey: 'key-a',
    });
    const input = {
      projectId: 'project-db-a',
      phoneNumberId: 'phone-db-a',
      businessAccountId: 'waba-db-a',
      displayPhoneNumber: '+55 11 90000 0001',
      customerId: 'customer-a',
      eventKey: 'event-db-a',
      eventType: 'whatsapp.phone_number.created',
      webhookSecretCiphertext: 'cipher-number-secret-a',
    };
    await expect(connections.recordKapsoPhoneNumberCreated(accountA, input)).resolves.toEqual({
      status: 'processed',
      tenantId: tenantA,
    });
    await expect(connections.recordKapsoPhoneNumberCreated(accountA, input)).resolves.toEqual({
      status: 'duplicate',
    });

    const integration = await admin.query<{
      tenant_id: string;
      provider: string;
      business_account_id: string;
      display_phone_number: string;
      kapso_account_id: string;
    }>(
      `SELECT tenant_id, provider, business_account_id, display_phone_number, kapso_account_id
       FROM whatsapp_integrations WHERE phone_number_id = 'phone-db-a'`,
    );
    expect(integration.rows[0]).toEqual({
      tenant_id: tenantA,
      provider: 'kapso',
      business_account_id: 'waba-db-a',
      display_phone_number: '+55 11 90000 0001',
      kapso_account_id: accountA,
    });
    const ai = await admin.query<{ ai_enabled: boolean }>(
      `SELECT ai_enabled FROM tenants WHERE id = $1`,
      [tenantA],
    );
    expect(ai.rows[0]!.ai_enabled).toBe(false);

    const account = await admin.query<{ phone_number_id: string }>(
      `SELECT phone_number_id FROM kapso_accounts WHERE id = $1`,
      [accountA],
    );
    expect(account.rows[0]!.phone_number_id).toBe('phone-db-a');
  });

  it('never writes through an account whose number belongs to another company', async () => {
    const accountA = await createAccount({
      projectId: 'project-db-a',
      tenantId: tenantA,
      apiKey: 'key-a',
    });
    const accountB = await createAccount({
      projectId: 'project-db-b',
      tenantId: tenantB,
      apiKey: 'key-b',
    });
    await connections.recordKapsoPhoneNumberCreated(accountA, {
      projectId: 'project-db-a',
      phoneNumberId: 'phone-db-shared',
      businessAccountId: 'waba-db-a',
      displayPhoneNumber: '+55 11 90000 0001',
      customerId: 'customer-a',
      eventKey: 'event-db-a',
      eventType: 'whatsapp.phone_number.created',
      webhookSecretCiphertext: 'cipher-number-secret-a',
    });
    const before = await admin.query(
      `SELECT tenant_id, webhook_secret_ciphertext FROM whatsapp_integrations
       WHERE phone_number_id = 'phone-db-shared'`,
    );

    await expect(
      connections.recordKapsoPhoneNumberCreated(accountB, {
        projectId: 'project-db-b',
        phoneNumberId: 'phone-db-shared',
        businessAccountId: 'waba-db-b',
        displayPhoneNumber: '+55 11 90000 0002',
        customerId: 'customer-b',
        eventKey: 'event-db-b',
        eventType: 'whatsapp.phone_number.created',
        webhookSecretCiphertext: 'cipher-number-secret-b',
      }),
    ).resolves.toEqual({ status: 'conflict' });
    const after = await admin.query(
      `SELECT tenant_id, webhook_secret_ciphertext FROM whatsapp_integrations
       WHERE phone_number_id = 'phone-db-shared'`,
    );
    expect(after.rows).toEqual(before.rows);
    const tenantBIntegration = await admin.query(
      `SELECT 1 FROM whatsapp_integrations WHERE tenant_id = $1`,
      [tenantB],
    );
    expect(tenantBIntegration.rowCount).toBe(0);
  });
});
