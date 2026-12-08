import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'd1000000-0000-4000-8000-000000000001';
const tenantB = 'd2000000-0000-4000-8000-000000000002';
const platformCookie = fakeNeonSessionCookie('auth-platform-admin');
const ownerCookie = fakeNeonSessionCookie('auth-ai-budget-owner');
const budgetUsd = 100;

/** Custo somado de todas as empresas, em micro-USD, no mês corrente em UTC. */
async function seedMonthlySpend(pool: Pool, microUdsPerTenant: number[]) {
  await pool.query('DELETE FROM ai_usage_calls WHERE tenant_id IN ($1,$2)', [tenantA, tenantB]);
  for (const [index, micros] of microUdsPerTenant.entries()) {
    await pool.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES (
         gen_random_uuid(), $1,
         date_trunc('month', transaction_timestamp() AT TIME ZONE 'UTC')::date,
         'SALES', 'eve-budget-test', 'SUCCEEDED',
         now(), now(), $2
       )`,
      [index % 2 === 0 ? tenantA : tenantB, micros],
    );
  }
}

describeWithDatabase('orçamento mensal de IA da plataforma', () => {
  const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let appWithBudget: Awaited<ReturnType<typeof buildApp>>;
  let appWithoutBudget: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
         ('auth-ai-budget-owner', 'ai-budget-owner@example.test', 'Owner Orçamento')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    // A unique index permite um único PLATFORM_ADMIN ativo no banco de teste.
    await pool.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ('auth-platform-admin', true)
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'ai-budget-tenant-a', 'Orçamento Empresa A'),
         ($2, 'ai-budget-tenant-b', 'Orçamento Empresa B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-ai-budget-owner', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [tenantA],
    );
    authServer = await startFakeNeonAuth();
    const shared = {
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    };
    appWithBudget = await buildApp({ ...shared, aiMonthlyBudgetUsd: budgetUsd });
    appWithoutBudget = await buildApp(shared);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.query('DELETE FROM ai_usage_calls WHERE tenant_id IN ($1,$2)', [tenantA, tenantB]);
    await appWithBudget.close();
    await appWithoutBudget.close();
    await authServer.close();
    await pool.end();
  });

  it('soma todas as empresas e fica em ok com 49% do orçamento do mês', async () => {
    // 30 + 19 = 49 US$ de 100: um centavo antes do primeiro aviso.
    await seedMonthlySpend(pool, [30_000_000, 19_000_000]);
    const response = await appWithBudget.inject({
      method: 'GET',
      url: '/api/platform/ai-budget',
      headers: { cookie: platformCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      budgetUsd: 100,
      spentUsd: 49,
      percent: 49,
      level: 'ok',
    });
  });

  it('acende o aviso de 50% e ignora o gasto do mês anterior', async () => {
    await seedMonthlySpend(pool, [30_000_000, 20_000_000]);
    await pool.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES (
         gen_random_uuid(), $1,
         (date_trunc('month', transaction_timestamp() AT TIME ZONE 'UTC')::date - interval '1 month')::date,
         'SALES', 'eve-budget-last-month', 'SUCCEEDED',
         now(), now(), 500000000
       )`,
      [tenantA],
    );
    const response = await appWithBudget.inject({
      method: 'GET',
      url: '/api/platform/ai-budget',
      headers: { cookie: platformCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      budgetUsd: 100,
      spentUsd: 50,
      percent: 50,
      level: 'warn50',
    });
  });

  it('acende o aviso de 80% quando o gasto chega a 80% do orçamento', async () => {
    await seedMonthlySpend(pool, [55_000_000, 25_000_000]);
    const response = await appWithBudget.inject({
      method: 'GET',
      url: '/api/platform/ai-budget',
      headers: { cookie: platformCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ spentUsd: 80, percent: 80, level: 'warn80' });
  });

  it('sem AI_MONTHLY_BUDGET_USD não há nível nem alerta, mas o gasto continua visível', async () => {
    await seedMonthlySpend(pool, [55_000_000, 25_000_000]);
    const response = await appWithoutBudget.inject({
      method: 'GET',
      url: '/api/platform/ai-budget',
      headers: { cookie: platformCookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ budgetUsd: null, spentUsd: 80, percent: null, level: 'ok' });
  });

  it('recusa quem não é PLATFORM_ADMIN', async () => {
    const owner = await appWithBudget.inject({
      method: 'GET',
      url: '/api/platform/ai-budget',
      headers: { cookie: ownerCookie },
    });
    expect(owner.statusCode).toBe(403);
    expect(owner.json()).toEqual({ error: 'platform_admin_required' });

    const anonymous = await appWithBudget.inject({ method: 'GET', url: '/api/platform/ai-budget' });
    expect(anonymous.statusCode).toBe(401);
  });
});
