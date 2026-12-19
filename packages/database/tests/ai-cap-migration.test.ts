import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const spentWithoutPolicy = 'd7900000-0000-4000-8000-000000000001';
const spentWithPolicy = 'd7900000-0000-4000-8000-000000000002';
const idle = 'd7900000-0000-4000-8000-000000000003';
const currentMonth =
  "date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";
const lastMonth = `(${currentMonth} - interval '1 month')::date`;

describeWithDatabase('backfill da 0079 (teto de IA por empresa)', () => {
  it('empresa que já gastou ganha gasto do mês + padrão; nova e sem gasto ficam no padrão', async () => {
    const scratchName = `pulso_f2_fix_mig79_${Math.floor(Math.random() * 1_000_000)}`;
    const maintenanceUrl = new URL(databaseUrl!);
    maintenanceUrl.pathname = '/postgres';
    const scratchUrl = new URL(databaseUrl!);
    scratchUrl.pathname = `/${scratchName}`;
    const maintenance = new Pool({ connectionString: maintenanceUrl.toString() });
    let database: ReturnType<typeof createDatabase> | null = null;
    try {
      await maintenance.query(`CREATE DATABASE ${scratchName}`);
      await migrate(scratchUrl.toString());
      const scratch = new Pool({ connectionString: scratchUrl.toString() });
      try {
        // Volta ao estado pré-0079 (sem a coluna nova, sem platform_settings,
        // com monthly_call_limit e as políticas antigas), já com empresas e
        // gasto do mês corrente.
        await scratch.query(
          `DROP POLICY IF EXISTS platform_settings_alerts_read ON platform_settings`,
        );
        await scratch.query(
          `DROP POLICY IF EXISTS ai_usage_policies_initialize ON ai_usage_policies`,
        );
        await scratch.query(
          `DROP POLICY IF EXISTS ai_usage_policies_platform_catalog ON ai_usage_policies`,
        );
        await scratch.query(
          `DROP POLICY IF EXISTS audit_events_platform_catalog_ai_cap_insert ON audit_events`,
        );
        await scratch.query(
          `DROP POLICY IF EXISTS audit_events_platform_catalog_ai_default_cap_insert ON audit_events`,
        );
        await scratch.query(`DROP TABLE platform_settings`);
        await scratch.query(`ALTER TABLE ai_usage_policies DROP COLUMN monthly_cap_micro_usd`);
        await scratch.query(
          `ALTER TABLE ai_usage_policies ADD COLUMN monthly_call_limit integer
             CHECK (monthly_call_limit BETWEEN 0 AND 1000000)`,
        );
        await scratch.query(`
          CREATE POLICY ai_usage_policies_initialize ON ai_usage_policies
            FOR INSERT WITH CHECK (
              current_setting('app.worker', true) = 'ai_usage'
              AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
              AND monthly_call_limit IS NULL AND revision = 0
            )`);
        await scratch.query(`
          CREATE POLICY ai_usage_policies_owner ON ai_usage_policies FOR ALL USING (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id = m.tenant_id
              WHERE m.tenant_id = ai_usage_policies.tenant_id
                AND m.auth_subject = current_setting('app.auth_subject', true)
                AND m.role = 'OWNER' AND m.is_active AND t.operational_status = 'ACTIVE')
          ) WITH CHECK (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            AND EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id = m.tenant_id
              WHERE m.tenant_id = ai_usage_policies.tenant_id
                AND m.auth_subject = current_setting('app.auth_subject', true)
                AND m.role = 'OWNER' AND m.is_active AND t.operational_status = 'ACTIVE')
          )`);
        await scratch.query(`ALTER TABLE audit_events ALTER COLUMN tenant_id SET NOT NULL`);

        await scratch.query(
          `INSERT INTO tenants (id, slug, name) VALUES
             ($1, 'mig79-gastou-sem-policy', 'Gastou Sem Policy'),
             ($2, 'mig79-gastou-com-policy', 'Gastou Com Policy'),
             ($3, 'mig79-parada', 'Parada')`,
          [spentWithoutPolicy, spentWithPolicy, idle],
        );
        await scratch.query(
          `INSERT INTO ai_usage_policies (tenant_id, monthly_call_limit) VALUES ($1, NULL)`,
          [spentWithPolicy],
        );
        // Gasto do mês corrente que entra na conta, mais o que fica de fora:
        // chamada cancelada e gasto do mês passado não contam.
        await scratch.query(
          `INSERT INTO ai_usage_calls (
             id, tenant_id, period_start, source, model, status,
             started_at, finished_at, cost_micro_usd
           ) VALUES
             (gen_random_uuid(), $1, ${currentMonth}, 'SALES', 'mig79-test', 'SUCCEEDED', now(), now(), 12000000),
             (gen_random_uuid(), $1, ${currentMonth}, 'SALES', 'mig79-test', 'CANCELLED', NULL, now(), 5000000),
             (gen_random_uuid(), $1, ${lastMonth}, 'SALES', 'mig79-test', 'SUCCEEDED', now(), now(), 7000000),
             (gen_random_uuid(), $2, ${currentMonth}, 'SALES', 'mig79-test', 'SUCCEEDED', now(), now(), 15000000)`,
          [spentWithoutPolicy, spentWithPolicy],
        );

        const migration = await readFile(
          new URL('../migrations/0079_ai_cap_per_tenant.sql', import.meta.url),
          'utf8',
        );
        await scratch.query(migration);

        const rows = await scratch.query<{
          tenant_id: string;
          monthly_cap_micro_usd: string;
        }>(
          `SELECT tenant_id, monthly_cap_micro_usd::text FROM ai_usage_policies
           WHERE tenant_id IN ($1, $2, $3) ORDER BY tenant_id`,
          [spentWithoutPolicy, spentWithPolicy, idle],
        );
        expect(rows.rows).toEqual([
          { tenant_id: spentWithoutPolicy, monthly_cap_micro_usd: '22000000' },
          { tenant_id: spentWithPolicy, monthly_cap_micro_usd: '25000000' },
          { tenant_id: idle, monthly_cap_micro_usd: '10000000' },
        ]);
        const callLimit = await scratch.query(
          `SELECT 1 FROM information_schema.columns
           WHERE table_name = 'ai_usage_policies' AND column_name = 'monthly_call_limit'`,
        );
        expect(callLimit.rowCount).toBe(0);

        // Quem já tinha gastado mais que o padrão não pausa no deploy.
        database = createDatabase(scratchUrl.toString());
        await database.syncAiBudgetAlerts(spentWithoutPolicy);
        const limitAlerts = await scratch.query(
          `SELECT 1 FROM operational_alerts
           WHERE tenant_id = $1 AND kind = 'ai_budget_limit'`,
          [spentWithoutPolicy],
        );
        expect(limitAlerts.rowCount).toBe(0);
      } finally {
        await database?.close();
        await scratch.end();
      }
    } finally {
      await maintenance.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
      await maintenance.end();
    }
  });
});
