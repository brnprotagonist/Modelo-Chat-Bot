import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createKapsoAccountStore } from '../src/kapso-accounts.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'b4000000-0000-4000-8000-000000000001';
const tenantB = 'b4000000-0000-4000-8000-000000000002';
const platformAdmin = 'auth-platform-admin';
const ownerA = 'auth-kapso-owner-a';
const memberA = 'auth-kapso-member-a';
const ownerB = 'auth-kapso-owner-b';
const password = 'kapso-accounts-test';

describeWithDatabase('Kapso account reserve', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createKapsoAccountStore>;
  let transactions: ReturnType<typeof createTenantTransaction>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'platform@example.test', 'Plataforma Pulso'),
         ($2, 'kapso-owner-a@example.test', 'Dono A'),
         ($3, 'kapso-member-a@example.test', 'Membro A'),
         ($4, 'kapso-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin, ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'kapso-tenant-a', 'Empresa Kapso A'),
         ($2, 'kapso-tenant-b', 'Empresa Kapso B')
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
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_kapso_rls_test') THEN
          CREATE ROLE pulso_kapso_rls_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_kapso_rls_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_kapso_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_kapso_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_kapso_rls_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
    store = createKapsoAccountStore(rlsPool);
    transactions = createTenantTransaction(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM kapso_accounts`);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  async function createAvailable(label: string) {
    const account = await store.createKapsoAccount(platformAdmin, {
      label,
      apiKeyCiphertext: `cipher-api-${label}`,
      apiKeyLast4: 'ab12',
      webhookSecretCiphertext: `cipher-webhook-${label}`,
      kapsoProjectId: `project-${label}`,
      kapsoWebhookId: `webhook-${label}`,
    });
    expect(account?.status).toBe('available');
    return account!;
  }

  it('lets only the platform admin create and list accounts', async () => {
    const account = await createAvailable('Conta listagem');
    const list = await store.listKapsoAccounts(platformAdmin);
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: account.id,
          label: 'Conta listagem',
          status: 'available',
          apiKeyLast4: 'ab12',
          tenantId: null,
        }),
      ]),
    );
    await expect(store.listKapsoAccounts(ownerA)).resolves.toBeNull();
  });

  it('reserves atomically between two tenants disputing one available account', async () => {
    const account = await createAvailable('Conta disputa');
    const [resultA, resultB] = await Promise.all([
      store.reserveKapsoAccount(ownerA, tenantA),
      store.reserveKapsoAccount(ownerB, tenantB),
    ]);
    const winners = [resultA, resultB].filter((result) => result.status === 'ok');
    const losers = [resultA, resultB].filter((result) => result.status === 'unavailable');
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    const winner = winners[0];
    if (!winner || winner.status !== 'ok') throw new Error('expected a winner');
    expect(winner.account.id).toBe(account.id);

    const persisted = await admin.query<{ status: string; tenant_id: string }>(
      `SELECT status, tenant_id FROM kapso_accounts WHERE id = $1`,
      [account.id],
    );
    expect(persisted.rows[0]).toEqual({
      status: 'in_use',
      tenant_id: winner.account.tenantId,
    });
    await admin.query(`DELETE FROM kapso_accounts WHERE id = $1`, [account.id]);
  });

  it('returns the same account for simultaneous and repeated requests from one tenant', async () => {
    const account = await createAvailable('Conta repetida');
    const [first, second] = await Promise.all([
      store.reserveKapsoAccount(ownerA, tenantA),
      store.reserveKapsoAccount(ownerA, tenantA),
    ]);
    expect(first.status).toBe('ok');
    expect(second.status).toBe('ok');
    if (first.status !== 'ok' || second.status !== 'ok') throw new Error('expected reservations');
    expect(first.account.id).toBe(account.id);
    expect(second.account.id).toBe(account.id);

    const repeated = await store.reserveKapsoAccount(ownerA, tenantA);
    expect(repeated.status).toBe('ok');
    if (repeated.status === 'ok') expect(repeated.account.id).toBe(account.id);

    const forbidden = await store.reserveKapsoAccount(memberA, tenantA);
    expect(forbidden.status).toBe('forbidden');
    await admin.query(`DELETE FROM kapso_accounts WHERE id = $1`, [account.id]);
  });

  it('never lets a tenant read the account linked to another tenant', async () => {
    const account = await createAvailable('Conta isolada');
    const reserved = await store.reserveKapsoAccount(ownerA, tenantA);
    expect(reserved.status).toBe('ok');

    const own = await store.getTenantKapsoAccount(ownerA, tenantA);
    expect(own).toMatchObject({ id: account.id, status: 'in_use' });
    await expect(store.getTenantKapsoAccount(ownerB, tenantB)).resolves.toBeNull();

    await transactions.asTenantActor({ authSubject: ownerB, tenantId: tenantB }, async (client) => {
      const direct = await client.query(`SELECT id FROM kapso_accounts WHERE id = $1`, [
        account.id,
      ]);
      expect(direct.rowCount).toBe(0);
      const all = await client.query(`SELECT id FROM kapso_accounts`);
      expect(all.rowCount).toBe(0);
    });
    await admin.query(`DELETE FROM kapso_accounts WHERE id = $1`, [account.id]);
  });

  it('releases the account back to available without a tenant link', async () => {
    const account = await createAvailable('Conta liberada');
    const reserved = await store.reserveKapsoAccount(ownerA, tenantA);
    expect(reserved.status).toBe('ok');
    await admin.query(`UPDATE kapso_accounts SET phone_number_id = 'phone-kapso-1' WHERE id = $1`, [
      account.id,
    ]);
    await admin.query(
      `INSERT INTO whatsapp_integrations (
         phone_number_id, tenant_id, provider, kapso_account_id,
         webhook_secret_ciphertext, connected_at
       ) VALUES ('phone-kapso-1', $1, 'kapso', $2, 'cipher-number-secret', now())`,
      [tenantA, account.id],
    );

    const read = await store.readKapsoAccountForTenant(ownerA, tenantA);
    expect(read).toMatchObject({ id: account.id, phoneNumberId: 'phone-kapso-1' });

    await expect(
      store.releaseKapsoAccountForTenant(ownerA, tenantA, 'phone-kapso-1'),
    ).resolves.toBe('released');
    const released = await admin.query<{
      status: string;
      tenant_id: string | null;
      phone_number_id: string | null;
    }>(`SELECT status, tenant_id, phone_number_id FROM kapso_accounts WHERE id = $1`, [account.id]);
    expect(released.rows[0]).toEqual({
      status: 'available',
      tenant_id: null,
      phone_number_id: null,
    });
    const integration = await admin.query<{
      kapso_account_id: string | null;
      disconnected_at: Date | null;
    }>(
      `SELECT kapso_account_id, disconnected_at FROM whatsapp_integrations
       WHERE phone_number_id = 'phone-kapso-1'`,
    );
    expect(integration.rows[0]!.kapso_account_id).toBeNull();
    expect(integration.rows[0]!.disconnected_at).not.toBeNull();

    const reservedAgain = await store.reserveKapsoAccount(ownerB, tenantB);
    expect(reservedAgain.status).toBe('ok');
    if (reservedAgain.status === 'ok') expect(reservedAgain.account.id).toBe(account.id);
    await expect(store.releaseKapsoAccount(platformAdmin, account.id)).resolves.toBe('released');
    await admin.query(`DELETE FROM whatsapp_integrations WHERE phone_number_id = 'phone-kapso-1'`);
    await admin.query(`DELETE FROM kapso_accounts WHERE id = $1`, [account.id]);
  });

  it('disables only available accounts', async () => {
    const account = await createAvailable('Conta desativada');
    await expect(store.disableKapsoAccount(ownerA, account.id)).resolves.toBe('not_found');
    await expect(store.disableKapsoAccount(platformAdmin, account.id)).resolves.toBe('disabled');
    const reserved = await store.reserveKapsoAccount(ownerA, tenantA);
    expect(reserved.status).toBe('unavailable');
    await admin.query(`DELETE FROM kapso_accounts WHERE id = $1`, [account.id]);
  });
});
