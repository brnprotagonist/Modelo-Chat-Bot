import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createAiBudgetStore } from '../src/ai-budget.js';
import { createDatabase, migrate } from '../src/index.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const platformAdmin = 'auth-platform-admin';
const brtMonth =
  "date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";

describeWithDatabase('teto de IA por empresa na plataforma sob RLS', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createAiBudgetStore>;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'platform@example.test', 'Pulso Platform')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [platformAdmin],
    );
    // A unique index permite um único PLATFORM_ADMIN ativo no banco de teste.
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ($1, true)
       ON CONFLICT (auth_subject) DO NOTHING`,
      [platformAdmin],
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
    database = createDatabase(url.toString());
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await rlsPool.end();
    await admin.end();
  });

  async function makeTenant(name: string) {
    const id = randomUUID();
    await admin.query(`INSERT INTO tenants (id, slug, name) VALUES ($1,$2,$3)`, [
      id,
      'cap-' + id,
      name,
    ]);
    return id;
  }

  async function seedSpend(tenantId: string, costMicroUsd: number) {
    await admin.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES (gen_random_uuid(), $1, ${brtMonth}, 'SALES', 'eve-cap-test',
                 'SUCCEEDED', now(), now(), $2)`,
      [tenantId, costMicroUsd],
    );
  }

  async function setCap(tenantId: string, capMicroUsd: number | null) {
    const current = await admin.query<{ revision: number }>(
      'SELECT revision FROM ai_usage_policies WHERE tenant_id=$1',
      [tenantId],
    );
    const result = await store.setPlatformTenantAiCap(platformAdmin, tenantId, {
      capMicroUsd,
      revision: current.rows[0]?.revision ?? 0,
    });
    if (result?.status !== 'ok') throw new Error(`cap fixture failed: ${JSON.stringify(result)}`);
    return result;
  }

  it('lista gasto, teto e percentual por empresa, sem teto por último', async () => {
    const a = await makeTenant('Cap Empresa A');
    const b = await makeTenant('Cap Empresa B');
    await seedSpend(a, 8_000_000);
    await seedSpend(b, 5_000_000);
    await admin.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES (gen_random_uuid(), $1, (${brtMonth} - interval '1 month')::date,
                 'SALES', 'eve-cap-old', 'SUCCEEDED', now(), now(), 900000000)`,
      [a],
    );
    await setCap(b, null);

    const budgets = await store.listPlatformAiBudgets(platformAdmin);
    if (!budgets) throw new Error('platform budgets required');
    const expectedMonth = (await admin.query(`SELECT to_char(${brtMonth},'YYYY-MM') AS month`))
      .rows[0].month;
    expect(budgets.month).toBe(expectedMonth);
    expect(budgets.defaultCapMicroUsd).toBe(10_000_000);
    expect(budgets.totalSpentMicroUsd).toBe(
      budgets.tenants.reduce((total, t) => total + t.spentMicroUsd, 0),
    );
    const mine = budgets.tenants.filter((t) => t.tenantId === a || t.tenantId === b);
    expect(mine).toEqual([
      expect.objectContaining({
        tenantId: a,
        name: 'Cap Empresa A',
        spentMicroUsd: 8_000_000,
        capMicroUsd: 10_000_000,
        percent: 80,
      }),
      expect.objectContaining({
        tenantId: b,
        name: 'Cap Empresa B',
        spentMicroUsd: 5_000_000,
        capMicroUsd: null,
        percent: null,
      }),
    ]);
    const sorted = [...budgets.tenants].sort((x, y) => x.tenantId.localeCompare(y.tenantId));
    expect(budgets.tenants.map((t) => t.percent ?? -1)).toEqual(
      [...budgets.tenants.map((t) => t.percent ?? -1)].sort((x, y) => y - x),
    );
    expect(sorted.length).toBe(budgets.tenants.length);
  });

  it('edita o teto com revisão otimista e recusa quem não é PLATFORM_ADMIN', async () => {
    const a = await makeTenant('Cap Empresa Edição');
    expect(await store.listPlatformAiBudgets('auth-daniel')).toBeNull();
    expect(
      await store.setPlatformTenantAiCap('auth-daniel', a, { capMicroUsd: 1, revision: 0 }),
    ).toBeNull();
    expect(
      await store.setPlatformTenantAiCap(platformAdmin, a, { capMicroUsd: -1, revision: 0 }),
    ).toMatchObject({ status: 'invalid' });
    expect(
      await store.setPlatformTenantAiCap(platformAdmin, a, { capMicroUsd: 1.5, revision: 0 }),
    ).toMatchObject({ status: 'invalid' });
    expect(
      await store.setPlatformTenantAiCap(platformAdmin, a, { capMicroUsd: 100, revision: 3 }),
    ).toMatchObject({ status: 'conflict' });
    expect(
      await store.setPlatformTenantAiCap(platformAdmin, a, { capMicroUsd: 100, revision: 0 }),
    ).toMatchObject({ status: 'ok', tenantId: a, capMicroUsd: 100, capRevision: 1 });
    expect(
      await store.setPlatformTenantAiCap(platformAdmin, a, { capMicroUsd: 200, revision: 0 }),
    ).toMatchObject({ status: 'conflict' });
    expect(
      await store.setPlatformTenantAiCap(platformAdmin, randomUUID(), {
        capMicroUsd: 100,
        revision: 0,
      }),
    ).toMatchObject({ status: 'not_found' });
  });

  it('mudar o teto padrão não altera empresas existentes e vale para empresa nova', async () => {
    const existing = await makeTenant('Cap Empresa Antiga');
    await setCap(existing, 3_000_000);
    const before = (await store.listPlatformAiBudgets(platformAdmin))!.defaultCapMicroUsd;
    try {
      expect(await store.setPlatformDefaultAiCap(platformAdmin, -1)).toMatchObject({
        status: 'invalid',
      });
      expect(await store.setPlatformDefaultAiCap('auth-daniel', 20_000_000)).toBeNull();
      expect(await store.setPlatformDefaultAiCap(platformAdmin, 20_000_000)).toEqual({
        status: 'ok',
        defaultCapMicroUsd: 20_000_000,
      });
      const budgets = await store.listPlatformAiBudgets(platformAdmin);
      if (!budgets) throw new Error('platform budgets required');
      expect(budgets.defaultCapMicroUsd).toBe(20_000_000);
      expect(budgets.tenants.find((t) => t.tenantId === existing)).toMatchObject({
        capMicroUsd: 3_000_000,
      });
      const fresh = await makeTenant('Cap Empresa Nova');
      const reserved = await database.reserveAiCall({
        tenantId: fresh,
        source: 'SALES',
        model: 'eve:test-model',
      });
      expect(reserved.status).toBe('reserved');
      const policy = (
        await admin.query<{ cap: string | null }>(
          'SELECT monthly_cap_micro_usd::text AS cap FROM ai_usage_policies WHERE tenant_id=$1',
          [fresh],
        )
      ).rows[0];
      expect(policy?.cap).toBe('20000000');
      expect(
        (
          await admin.query(
            "SELECT count(*)::int AS n FROM audit_events WHERE action='platform.ai_default_cap.changed' AND tenant_id IS NULL",
          )
        ).rows[0].n,
      ).toBeGreaterThanOrEqual(1);
    } finally {
      await store.setPlatformDefaultAiCap(platformAdmin, before);
    }
  });
});
