import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createWhatsAppConnectionFailureStore } from '../src/whatsapp-connection-failures.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `whatsapp_failures_${randomUUID().replaceAll('-', '')}`;
const tenantA = 'd5000000-0000-4000-8000-000000000001';
const tenantB = 'd5000000-0000-4000-8000-000000000002';
const platformAdmin = 'auth-whatsapp-failures-platform';
const ownerA = 'auth-whatsapp-failures-owner-a';
const memberA = 'auth-whatsapp-failures-member-a';
const ownerB = 'auth-whatsapp-failures-owner-b';
const password = 'whatsapp-failures-test';

const failure = {
  params: { error_message: 'Limite de portfólio da Meta (#1690114)' },
  reason: 'portfolio_limit' as const,
  fingerprint: 'a'.repeat(64),
};

describeWithDatabase('WhatsApp connection failure store', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let failures: ReturnType<typeof createWhatsAppConnectionFailureStore>;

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
         ($1, 'failures-platform@example.test', 'Plataforma Pulso'),
         ($2, 'failures-owner-a@example.test', 'Dono A'),
         ($3, 'failures-member-a@example.test', 'Membro A'),
         ($4, 'failures-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin, ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'whatsapp-failures-db-a', 'Empresa Falha DB A'),
         ($2, 'whatsapp-failures-db-b', 'Empresa Falha DB B')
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

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_whatsapp_failures_test') THEN
          CREATE ROLE pulso_whatsapp_failures_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA "${schema}" TO pulso_whatsapp_failures_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_whatsapp_failures_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO pulso_whatsapp_failures_test`,
    ]);

    const runtimeUrl = new URL(databaseUrl);
    runtimeUrl.searchParams.set('options', `-c search_path=${schema}`);
    runtimeUrl.username = 'pulso_whatsapp_failures_test';
    runtimeUrl.password = password;
    rlsPool = new Pool({ connectionString: runtimeUrl.toString() });
    failures = createWhatsAppConnectionFailureStore(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM whatsapp_connection_failures`);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await rlsPool?.end();
    await admin?.end();
  });

  it('records as the owner under the restricted role and lists only for the platform admin', async () => {
    const recorded = await failures.recordWhatsAppConnectionFailure(ownerA, tenantA, failure);
    expect(recorded).toEqual({ recorded: true });

    expect(await failures.listWhatsAppConnectionFailures(platformAdmin)).toMatchObject([
      {
        tenantId: tenantA,
        companyName: 'Empresa Falha DB A',
        reason: 'portfolio_limit',
        params: failure.params,
      },
    ]);

    // O dono da empresa não lê a lista: a política de leitura é da plataforma.
    expect(await failures.listWhatsAppConnectionFailures(ownerA)).toEqual([]);
  });

  it('does not duplicate the same fingerprint within 15 minutes', async () => {
    await failures.recordWhatsAppConnectionFailure(ownerA, tenantA, failure);
    const second = await failures.recordWhatsAppConnectionFailure(ownerA, tenantA, failure);

    expect(second).toEqual({ recorded: false });
    expect(await failures.listWhatsAppConnectionFailures(platformAdmin)).toHaveLength(1);
  });

  it('refuses a member at the row policy', async () => {
    await expect(
      failures.recordWhatsAppConnectionFailure(memberA, tenantA, {
        ...failure,
        fingerprint: 'b'.repeat(64),
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);
  });

  it('keeps one tenant from recording for another', async () => {
    await expect(
      failures.recordWhatsAppConnectionFailure(ownerB, tenantA, {
        ...failure,
        fingerprint: 'c'.repeat(64),
      }),
    ).rejects.toThrow(/row-level security|permission denied/i);
  });
});
