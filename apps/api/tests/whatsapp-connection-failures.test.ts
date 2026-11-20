import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'd4000000-0000-4000-8000-000000000001';
const tenantB = 'd4000000-0000-4000-8000-000000000002';
const platformAdmin = 'auth-platform-admin';
const ownerA = 'auth-whatsapp-failure-owner-a';
const memberA = 'auth-whatsapp-failure-member-a';
const ownerB = 'auth-whatsapp-failure-owner-b';
const supportUrl = 'https://wa.me/15550000000';

const portfolioParams = {
  status: 'failure',
  code: '1690114',
  state: 'opaque-state',
  access_token: 'secret-token',
  phone_number: '5511999999999',
  email: 'person@example.test',
  error_message: 'Você atingiu o limite do número de negócios que pode criar no momento (#1690114)',
  error_subcode: '1690114',
};

describeWithDatabase('WhatsApp connection failures', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let appWithoutSupport: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
         ($1, 'failure-owner-a@example.test', 'Owner Falha A'),
         ($2, 'failure-member-a@example.test', 'Membro Falha A'),
         ($3, 'failure-owner-b@example.test', 'Owner Falha B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, memberA, ownerB],
    );
    await pool.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'whatsapp-failure-a', 'Empresa Falha A'),
         ($2, 'whatsapp-failure-b', 'Empresa Falha B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, ownerA, memberA, tenantB, ownerB],
    );
    authServer = await startFakeNeonAuth();
    const options = {
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    };
    app = await buildApp({ ...options, supportWhatsAppUrl: supportUrl });
    appWithoutSupport = await buildApp({
      ...options,
      supportWhatsAppUrl: 'https://example.test/support',
    });
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await Promise.all([app.close(), appWithoutSupport.close()]);
    await authServer.close();
    await pool.end();
  });

  function report(
    cookie: string,
    body: unknown,
    target: Awaited<ReturnType<typeof buildApp>> = app,
  ) {
    return target.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection-failures',
      headers: { cookie, 'content-type': 'application/json' },
      payload: body as Record<string, unknown>,
    });
  }

  function list(cookie: string) {
    return app.inject({
      method: 'GET',
      url: '/api/platform/whatsapp-connection-failures',
      headers: { cookie },
    });
  }

  async function rows() {
    const result = await pool.query<{
      tenant_id: string;
      reason: string | null;
      params: Record<string, string>;
      fingerprint: string;
    }>(
      `SELECT tenant_id, reason, params, fingerprint
       FROM whatsapp_connection_failures
       WHERE tenant_id IN ($1, $2)
       ORDER BY created_at, id`,
      [tenantA, tenantB],
    );
    return result.rows;
  }

  it('records a sanitized failure for the session tenant and ignores a body tenant', async () => {
    const response = await report(fakeNeonSessionCookie(ownerA), {
      tenantId: tenantB,
      params: portfolioParams,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reason: 'portfolio_limit', supportUrl });

    const recorded = await rows();
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      tenant_id: tenantA,
      reason: 'portfolio_limit',
      params: {
        error_message:
          'Você atingiu o limite do número de negócios que pode criar no momento (#1690114)',
        error_subcode: '1690114',
      },
    });
    expect(Object.keys(recorded[0]!.params).sort()).toEqual(['error_message', 'error_subcode']);
    expect(recorded[0]!.fingerprint).toMatch(/^[0-9a-f]{64}$/);
  });

  it('does not duplicate the same failure inside 15 minutes', async () => {
    const first = await report(fakeNeonSessionCookie(ownerA), { params: portfolioParams });
    const second = await report(fakeNeonSessionCookie(ownerA), { params: portfolioParams });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ reason: 'portfolio_limit', supportUrl });
    expect(await rows()).toHaveLength(1);
  });

  it('rejects an unauthenticated request like the connection route', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection-failures',
      headers: { 'content-type': 'application/json' },
      payload: { params: portfolioParams },
    });

    expect(response.statusCode).toBe(401);
    expect(await rows()).toHaveLength(0);
  });

  it('rejects a member with the same owner gate as the connection route', async () => {
    const response = await report(fakeNeonSessionCookie(memberA), { params: portfolioParams });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'owner_required' });
    expect(await rows()).toHaveLength(0);
  });

  it('rejects params that are not an object of strings', async () => {
    const notObject = await report(fakeNeonSessionCookie(ownerA), { params: [] });
    const notString = await report(fakeNeonSessionCookie(ownerA), { params: { value: 42 } });
    const notRecord = await report(fakeNeonSessionCookie(ownerA), { params: 'failure' });

    expect(notObject.statusCode).toBe(400);
    expect(notString.statusCode).toBe(400);
    expect(notRecord.statusCode).toBe(400);
    expect(await rows()).toHaveLength(0);
  });

  it('returns a null supportUrl when the configured value is not a WhatsApp URL', async () => {
    const response = await report(
      fakeNeonSessionCookie(ownerA),
      { params: portfolioParams },
      appWithoutSupport,
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ reason: 'portfolio_limit', supportUrl: null });
  });

  it('lists failures with the company name only for the platform admin', async () => {
    await report(fakeNeonSessionCookie(ownerA), { params: portfolioParams });
    await report(fakeNeonSessionCookie(ownerB), {
      params: { error_message: 'This number is already registered on WhatsApp' },
    });

    const platform = await list(fakeNeonSessionCookie(platformAdmin));
    expect(platform.statusCode).toBe(200);
    const failures = platform.json().failures as Array<{
      id: string;
      tenantId: string;
      companyName: string;
      createdAt: string;
      reason: string | null;
      params: Record<string, string>;
    }>;
    expect(failures).toHaveLength(2);
    expect(failures.find((row) => row.tenantId === tenantA)).toMatchObject({
      companyName: 'Empresa Falha A',
      reason: 'portfolio_limit',
      params: { error_subcode: '1690114' },
    });
    expect(failures.find((row) => row.tenantId === tenantB)).toMatchObject({
      companyName: 'Empresa Falha B',
      reason: 'number_registered',
    });
    expect(failures.every((row) => row.id && row.createdAt)).toBe(true);

    for (const cookie of [
      fakeNeonSessionCookie(ownerA),
      fakeNeonSessionCookie(memberA),
      fakeNeonSessionCookie(ownerB),
    ]) {
      const denied = await list(cookie);
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toEqual({ error: 'platform_admin_required' });
      expect(JSON.stringify(denied.body)).not.toContain(tenantB);
    }
  });
});
