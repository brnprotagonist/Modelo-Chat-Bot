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
      "INSERT INTO platform_admins(auth_subject,is_active) VALUES ('auth-platform-admin',true)",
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
  const put = (payload: Record<string, unknown>, headers = owner) =>
    app.inject({
      method: 'PUT',
      url: endpoint,
      headers: { 'content-type': 'application/json', ...headers },
      payload: JSON.stringify({ expectedTenantId: tenant, ...payload }),
    });

  it('requires an authenticated active company identity before exposing data', async () => {
    expect((await app.inject({ url: endpoint })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: endpoint,
          payload: { monthlyCallLimit: 0, revision: 0 },
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          url: endpoint,
          headers: { cookie: fakeNeonSessionCookie('auth-team-helper') },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('shows an honest empty ledger with member read access and company isolation', async () => {
    const response = await app.inject({ url: endpoint, headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.json()).toMatchObject({
      canEdit: true,
      monthlyCallLimit: null,
      revision: 0,
      usedCalls: 0,
      usage: { costMicroUsd: null, inputTokens: null, unmeasuredCostCalls: 0 },
    });
    expect((await app.inject({ url: endpoint, headers: member })).json()).toMatchObject({
      canEdit: false,
      usedCalls: 0,
    });
    expect((await app.inject({ url: endpoint, headers: foreign })).json()).toMatchObject({
      monthlyCallLimit: null,
      usedCalls: 0,
    });
    expect(
      (await app.inject({ url: endpoint + '?tenantId=' + other, headers: owner })).statusCode,
    ).toBe(400);
  });

  it('rejects a saved company context after the active session changes even at the same revision', async () => {
    const snapshot = (await app.inject({ url: endpoint, headers: owner })).json();
    try {
      const response = await app.inject({
        method: 'PUT',
        url: endpoint,
        headers: foreign,
        payload: {
          monthlyCallLimit: 0,
          revision: snapshot.revision,
          expectedTenantId: snapshot.tenantId,
        },
      });
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json()).toMatchObject({ error: 'ai_usage_context_conflict' });
      expect(
        (await app.inject({ url: endpoint, headers: foreign })).json().monthlyCallLimit,
      ).toBeNull();
    } finally {
      await pool.query('DELETE FROM ai_usage_policies WHERE tenant_id=$1', [other]);
    }
  });

  it('persists only the Owner company limit and rejects member and tenant overrides', async () => {
    const saved = await put({ monthlyCallLimit: 17, revision: 0 });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toMatchObject({ monthlyCallLimit: 17, revision: 1 });
    expect((await app.inject({ url: endpoint, headers: owner })).json()).toMatchObject({
      monthlyCallLimit: 17,
      revision: 1,
    });
    expect((await put({ monthlyCallLimit: 0, revision: 1 }, member)).statusCode).toBe(403);
    expect((await put({ monthlyCallLimit: 0, revision: 1, tenantId: other })).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          url: endpoint,
          headers: { ...foreign, 'x-pulso-support-tenant': tenant },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ url: endpoint, headers: foreign })).json().monthlyCallLimit,
    ).toBeNull();
    expect(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action='AI_USAGE_LIMIT_CHANGED'",
          [tenant],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('rejects stale revisions and invalid numeric values without changing the stored limit', async () => {
    expect((await put({ monthlyCallLimit: 0, revision: 0 })).statusCode).toBe(409);
    for (const monthlyCallLimit of [-1, 1.5, 1_000_001, '10']) {
      expect((await put({ monthlyCallLimit, revision: 1 })).statusCode).toBe(400);
    }
    expect((await put({ revision: 1 })).statusCode).toBe(400);
    expect(
      (await put({ monthlyCallLimit: 10, revision: 1, expectedTenantId: undefined })).statusCode,
    ).toBe(400);
    expect((await put({ monthlyCallLimit: 10, revision: -1 })).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: endpoint + '?tenantId=' + other,
          headers: owner,
          payload: { monthlyCallLimit: 0, revision: 1 },
        })
      ).statusCode,
    ).toBe(400);
    expect((await app.inject({ url: endpoint, headers: owner })).json()).toMatchObject({
      monthlyCallLimit: 17,
      revision: 1,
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
    const response = await app.inject({ url: endpoint, headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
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

  it('allows explicit platform support to read but never to alter the Owner ceiling', async () => {
    const headers = {
      cookie: fakeNeonSessionCookie('auth-platform-admin'),
      'x-pulso-support-tenant': tenant,
    };
    const response = await app.inject({ url: endpoint, headers });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({ canEdit: false, monthlyCallLimit: 17, usedCalls: 2 });
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: endpoint,
          headers,
          payload: { monthlyCallLimit: 0, revision: 1 },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('applies zero before the next consultation and permits an explicit return to no configured ceiling', async () => {
    expect((await put({ monthlyCallLimit: 0, revision: 1 })).json()).toMatchObject({
      monthlyCallLimit: 0,
      revision: 2,
    });
    expect(
      await database.reserveAiCall({ tenantId: tenant, source: 'SALES', model: 'test-only' }),
    ).toMatchObject({ status: 'limit' });
    expect((await put({ monthlyCallLimit: null, revision: 2 })).json()).toMatchObject({
      monthlyCallLimit: null,
      revision: 3,
    });
    expect((await app.inject({ url: endpoint, headers: owner })).json()).toMatchObject({
      monthlyCallLimit: null,
      revision: 3,
      usedCalls: 2,
    });
  });

  it('accepts only one of two concurrent edits carrying the same revision', async () => {
    const responses = await Promise.all([
      put({ monthlyCallLimit: 10, revision: 3 }),
      put({ monthlyCallLimit: 20, revision: 3 }),
    ]);
    expect(responses.map((r) => r.statusCode).sort((a, b) => a - b)).toEqual([200, 409]);
    const winner = responses.find((r) => r.statusCode === 200)!;
    expect((await app.inject({ url: endpoint, headers: owner })).json()).toMatchObject({
      monthlyCallLimit: winner.json().monthlyCallLimit,
      revision: 4,
      usedCalls: 2,
    });
  });
});
