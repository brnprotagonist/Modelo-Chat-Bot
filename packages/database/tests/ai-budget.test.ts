import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createAiBudgetStore } from '../src/ai-budget.js';
import { migrate } from '../src/index.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'e1000000-0000-4000-8000-000000000001';
const tenantB = 'e2000000-0000-4000-8000-000000000002';

describeWithDatabase('gasto de IA da plataforma sob RLS', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createAiBudgetStore>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-platform-admin', 'platform@example.test', 'Pulso Platform')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    // A unique index permite um único PLATFORM_ADMIN ativo no banco de teste.
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ('auth-platform-admin', true)
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'budget-rls-a', 'Orçamento RLS A'),
         ($2, 'budget-rls-b', 'Orçamento RLS B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query('DELETE FROM ai_usage_calls WHERE tenant_id IN ($1,$2)', [tenantA, tenantB]);
    await admin.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES
         (gen_random_uuid(), $1,
          date_trunc('month', transaction_timestamp() AT TIME ZONE 'UTC')::date,
          'SALES', 'eve-rls-a', 'SUCCEEDED', now(), now(), 30000000),
         (gen_random_uuid(), $2,
          date_trunc('month', transaction_timestamp() AT TIME ZONE 'UTC')::date,
          'SALES', 'eve-rls-b', 'SUCCEEDED', now(), now(), 19000000),
         (gen_random_uuid(), $1,
          (date_trunc('month', transaction_timestamp() AT TIME ZONE 'UTC')::date - interval '1 month')::date,
          'SALES', 'eve-rls-old', 'SUCCEEDED', now(), now(), 900000000)`,
      [tenantA, tenantB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_rls_test') THEN
          CREATE ROLE pulso_rls_test LOGIN PASSWORD 'pulso-rls-test-password' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_rls_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_rls_test';
    url.password = 'pulso-rls-test-password';
    rlsPool = new Pool({ connectionString: url.toString() });
    store = createAiBudgetStore(rlsPool);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await admin.query('DELETE FROM ai_usage_calls WHERE tenant_id IN ($1,$2)', [tenantA, tenantB]);
    await rlsPool.end();
    await admin.end();
  });

  it('soma o custo de todas as empresas no mês, não o do mês anterior', async () => {
    expect(await store.getPlatformAiMonthlySpendMicroUsd('auth-platform-admin')).toBe(49_000_000);
  });

  it('devolve null para quem não é PLATFORM_ADMIN', async () => {
    expect(await store.getPlatformAiMonthlySpendMicroUsd('auth-daniel')).toBeNull();
  });
});
