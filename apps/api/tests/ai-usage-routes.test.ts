import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenant = 'a3050000-0000-4000-8000-000000000001';
const other = 'a3050000-0000-4000-8000-000000000002';
const endpoint = '/api/settings/ai-usage';
const owner = { cookie: fakeNeonSessionCookie('auth-assistant-owner') };
const member = { cookie: fakeNeonSessionCookie('auth-assistant-member') };
const foreign = { cookie: fakeNeonSessionCookie('auth-assistant-other') };

withDatabase('AI usage settings API with restricted runtime credentials', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl!);
    await pool.query(
      "INSERT INTO tenants(id,slug,name) VALUES ($1,'usage-api-a','Consumo A'),($2,'usage-api-b','Consumo B')",
      [tenant, other],
    );
    await pool.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('auth-assistant-owner','assistant-owner@example.test'),('auth-assistant-member','assistant-member@example.test'),
      ('auth-assistant-other','assistant-other@example.test'),('auth-platform-admin','platform@example.test')`);
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
      ($1,'auth-assistant-owner','OWNER'),($1,'auth-assistant-member','MEMBER'),($2,'auth-assistant-other','OWNER')`,
      [tenant, other],
    );
    await pool.query(
      "INSERT INTO platform_admins(auth_subject,is_active) VALUES ('auth-platform-admin',true) ON CONFLICT DO NOTHING",
    );
    await pool.query(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pulso_usage_api_test') THEN
      CREATE ROLE pulso_usage_api_test LOGIN PASSWORD 'disposable-usage-api' NOBYPASSRLS;
    END IF; END $$`);
    const schema = (await pool.query<{ name: string }>('SELECT current_schema() AS name')).rows[0]!
      .name;
    expect(schema).toMatch(/^[a-z0-9_]+$/);
    await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO pulso_usage_api_test`);
    await pool.query(
      `GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_usage_api_test`,
    );
    await pool.query('REVOKE INSERT,UPDATE ON schema_migrations FROM pulso_usage_api_test');
    const restricted = new URL(databaseUrl!);
    restricted.username = 'pulso_usage_api_test';
    restricted.password = 'disposable-usage-api';
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: restricted.toString(),
      requireRestrictedDatabaseRole: true,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'usage-test-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test-only',
      metaWebhookVerifyToken: 'test-only',
    });
  });
  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await database?.close();
    await pool?.end();
  });

  async function setCapSql(capMicroUsd: number | null) {
    await pool.query(
      'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,$2) ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd=EXCLUDED.monthly_cap_micro_usd',
      [tenant, capMicroUsd],
    );
  }

  it('requires an authenticated active company identity before exposing data', async () => {
    expect((await app.inject({ url: endpoint })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          url: endpoint,
          headers: { cookie: fakeNeonSessionCookie('auth-team-helper') },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('shows an honest empty ledger read-only, with member read access and company isolation', async () => {
    const response = await app.inject({ url: endpoint, headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.json()).toMatchObject({
      canEdit: false,
      monthlyCapMicroUsd: null,
      spentMicroUsd: 0,
      revision: 0,
      usedCalls: 0,
      usage: { costMicroUsd: null, inputTokens: null, unmeasuredCostCalls: 0 },
    });
    expect(response.json()).not.toHaveProperty('monthlyCallLimit');
    expect((await app.inject({ url: endpoint, headers: member })).json()).toMatchObject({
      canEdit: false,
      usedCalls: 0,
    });
    expect((await app.inject({ url: endpoint, headers: foreign })).json()).toMatchObject({
      monthlyCapMicroUsd: null,
      spentMicroUsd: 0,
      usedCalls: 0,
    });
    expect(
      (await app.inject({ url: endpoint + '?tenantId=' + other, headers: owner })).statusCode,
    ).toBe(400);
  });

  it('no longer accepts edits from the owner route', async () => {
    for (const headers of [owner, member, foreign]) {
      const response = await app.inject({
        method: 'PUT',
        url: endpoint,
        headers,
        payload: { capMicroUsd: 0, revision: 0 },
      });
      expect(response.statusCode).toBe(404);
    }
    expect((await app.inject({ url: endpoint, headers: owner })).json()).toMatchObject({
      monthlyCapMicroUsd: null,
      revision: 0,
    });
  });

  it('exposes recorded cost and unknown consumption without content or identity data', async () => {
    const first = await database.reserveAiCall({
      tenantId: tenant,
      source: 'SALES',
      model: 'test-only',
    });
    const second = await database.reserveAiCall({
      tenantId: tenant,
      source: 'MEDIA_TRANSCRIPTION',
      model: 'test-only',
    });
    if (first.status !== 'reserved' || second.status !== 'reserved')
      throw new Error('fixture reservations required');
    await database.startAiCall(tenant, first.id);
    await database.startAiCall(tenant, second.id);
    await database.finishAiCall(tenant, first.id, 'SUCCEEDED', {
      inputTokens: 20,
      outputTokens: 10,
      costMicroUsd: 400,
      providerCalls: 1,
    });
    await setCapSql(1000);
    const response = await app.inject({ url: endpoint, headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      monthlyCapMicroUsd: 1000,
      spentMicroUsd: 400,
      revision: 0,
      usedCalls: 2,
      succeededCalls: 1,
      startedCalls: 1,
      usage: { costMicroUsd: 400, unmeasuredCostCalls: 1, unmeasuredTokenCalls: 1 },
    });
    expect(response.json().breakdown).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ source: 'SALES', usedCalls: 1 }),
        expect.objectContaining({ source: 'MEDIA_TRANSCRIPTION', usedCalls: 1 }),
      ]),
    );
    expect(response.body).not.toContain('auth-assistant-owner');
    expect(response.body).not.toContain(first.id);
  });

  it('allows explicit platform support to read the ceiling and spend', async () => {
    const headers = {
      cookie: fakeNeonSessionCookie('auth-platform-admin'),
      'x-pulso-support-tenant': tenant,
    };
    const response = await app.inject({ url: endpoint, headers });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      canEdit: false,
      monthlyCapMicroUsd: 1000,
      spentMicroUsd: 400,
      usedCalls: 2,
    });
  });

  it('applies zero before the next consultation and permits an explicit return to no cap', async () => {
    await setCapSql(0);
    expect(
      await database.reserveAiCall({ tenantId: tenant, source: 'SALES', model: 'test-only' }),
    ).toMatchObject({ status: 'limit' });
    await setCapSql(null);
    expect(
      await database.reserveAiCall({ tenantId: tenant, source: 'SALES', model: 'test-only' }),
    ).toMatchObject({ status: 'reserved' });
    expect((await app.inject({ url: endpoint, headers: owner })).json()).toMatchObject({
      monthlyCapMicroUsd: null,
      spentMicroUsd: 400,
      usedCalls: 3,
    });
  });
});
