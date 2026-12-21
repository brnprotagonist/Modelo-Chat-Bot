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
/** Identidade comum do e2e de API: existe no servidor falso e não é admin. */
const ownerCookie = fakeNeonSessionCookie('auth-daniel');
const brtMonth =
  "date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";

/** Gasto do mês corrente (bucket de Brasília) de uma empresa. */
async function seedMonthlySpend(pool: Pool, tenantId: string, micros: number) {
  await pool.query(
    `INSERT INTO ai_usage_calls (
       id, tenant_id, period_start, source, model, status,
       started_at, finished_at, cost_micro_usd
     ) VALUES (
       gen_random_uuid(), $1, ${brtMonth},
       'SALES', 'eve-budget-test', 'SUCCEEDED',
       now(), now(), $2
     )`,
    [tenantId, micros],
  );
}

describeWithDatabase('orçamento de IA por empresa da plataforma', () => {
  const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-platform-admin', 'platform@example.test', 'Pulso Platform')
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
    await pool.query('DELETE FROM ai_usage_calls WHERE tenant_id IN ($1,$2)', [tenantA, tenantB]);
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.query('DELETE FROM ai_usage_calls WHERE tenant_id IN ($1,$2)', [tenantA, tenantB]);
    await app.close();
    await authServer.close();
    await pool.end();
  });

  it('lista gasto e teto por empresa ordenado pelo percentual, sem teto por último', async () => {
    await seedMonthlySpend(pool, tenantA, 8_000_000);
    await seedMonthlySpend(pool, tenantB, 5_000_000);
    await pool.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES (
         gen_random_uuid(), $1,
         (${brtMonth} - interval '1 month')::date,
         'SALES', 'eve-budget-last-month', 'SUCCEEDED',
         now(), now(), 500000000
       )`,
      [tenantA],
    );
    const capB = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantB}/ai-cap`,
      headers: { cookie: platformCookie },
      payload: { capMicroUsd: null, revision: 0 },
    });
    expect(capB.statusCode, capB.body).toBe(200);

    const response = await app.inject({
      method: 'GET',
      url: '/api/platform/ai-budgets',
      headers: { cookie: platformCookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    const body = response.json();
    expect(body.month).toMatch(/^\d{4}-\d{2}$/);
    expect(body.defaultCapMicroUsd).toBe(10_000_000);
    expect(body.totalSpentMicroUsd).toBe(
      body.tenants.reduce(
        (total: number, t: { spentMicroUsd: number }) => total + t.spentMicroUsd,
        0,
      ),
    );
    const mine = body.tenants.filter(
      (t: { tenantId: string }) => t.tenantId === tenantA || t.tenantId === tenantB,
    );
    expect(mine).toEqual([
      expect.objectContaining({
        tenantId: tenantA,
        name: 'Orçamento Empresa A',
        spentMicroUsd: 8_000_000,
        capMicroUsd: 10_000_000,
        percent: 80,
      }),
      expect.objectContaining({
        tenantId: tenantB,
        name: 'Orçamento Empresa B',
        spentMicroUsd: 5_000_000,
        capMicroUsd: null,
        percent: null,
      }),
    ]);
  });

  it('edita o teto pela plataforma com revisão otimista e auditoria', async () => {
    const current = (
      await app.inject({
        method: 'GET',
        url: '/api/platform/ai-budgets',
        headers: { cookie: platformCookie },
      })
    )
      .json()
      .tenants.find((t: { tenantId: string }) => t.tenantId === tenantA);
    const saved = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/ai-cap`,
      headers: { cookie: platformCookie },
      payload: { capMicroUsd: 20_000_000, revision: current.capRevision },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({
      tenantId: tenantA,
      capMicroUsd: 20_000_000,
      capRevision: current.capRevision + 1,
    });
    const stale = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/ai-cap`,
      headers: { cookie: platformCookie },
      payload: { capMicroUsd: 1, revision: current.capRevision },
    });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toEqual({ error: 'ai_cap_conflict' });
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action='tenant.ai_cap.changed'",
          [tenantA],
        )
      ).rows[0].n,
    ).toBeGreaterThanOrEqual(1);
  });

  it('valida o teto e recusa empresa inexistente', async () => {
    for (const capMicroUsd of [-1, 1.5, '10']) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/ai-cap`,
        headers: { cookie: platformCookie },
        payload: { capMicroUsd, revision: 1 },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_ai_cap' });
    }
    const missing = await app.inject({
      method: 'POST',
      url: '/api/platform/tenants/d9000000-0000-4000-8000-000000000009/ai-cap',
      headers: { cookie: platformCookie },
      payload: { capMicroUsd: 100, revision: 0 },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'tenant_not_found' });
  });

  it('muda o teto padrão sem alterar empresas existentes e audita', async () => {
    const before = (
      await app.inject({
        method: 'GET',
        url: '/api/platform/ai-budgets',
        headers: { cookie: platformCookie },
      })
    ).json();
    const capA = before.tenants.find(
      (t: { tenantId: string }) => t.tenantId === tenantA,
    ).capMicroUsd;
    const saved = await app.inject({
      method: 'POST',
      url: '/api/platform/ai-default-cap',
      headers: { cookie: platformCookie },
      payload: { capMicroUsd: 15_000_000 },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({ defaultCapMicroUsd: 15_000_000 });
    const after = (
      await app.inject({
        method: 'GET',
        url: '/api/platform/ai-budgets',
        headers: { cookie: platformCookie },
      })
    ).json();
    expect(after.defaultCapMicroUsd).toBe(15_000_000);
    expect(
      after.tenants.find((t: { tenantId: string }) => t.tenantId === tenantA).capMicroUsd,
    ).toBe(capA);
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM audit_events WHERE action='platform.ai_default_cap.changed' AND tenant_id IS NULL",
        )
      ).rows[0].n,
    ).toBeGreaterThanOrEqual(1);
    await app.inject({
      method: 'POST',
      url: '/api/platform/ai-default-cap',
      headers: { cookie: platformCookie },
      payload: { capMicroUsd: before.defaultCapMicroUsd },
    });
  });

  it('recusa quem não é PLATFORM_ADMIN nas três rotas', async () => {
    for (const request of [
      { method: 'GET' as const, url: '/api/platform/ai-budgets' },
      {
        method: 'POST' as const,
        url: `/api/platform/tenants/${tenantA}/ai-cap`,
        payload: { capMicroUsd: 1, revision: 0 },
      },
      { method: 'POST' as const, url: '/api/platform/ai-default-cap', payload: { capMicroUsd: 1 } },
    ]) {
      const owner = await app.inject({ ...request, headers: { cookie: ownerCookie } });
      expect(owner.statusCode).toBe(403);
      expect(owner.json()).toEqual({ error: 'platform_admin_required' });
      const anonymous = await app.inject(request);
      expect(anonymous.statusCode).toBe(401);
    }
    const legacy = await app.inject({
      method: 'GET',
      url: '/api/platform/ai-budget',
      headers: { cookie: platformCookie },
    });
    expect(legacy.statusCode).toBe(404);
  });
});
