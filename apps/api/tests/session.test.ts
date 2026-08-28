import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('authenticated tenant shell', () => {
  const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await bootstrapRobinsonOwner(databaseUrl!, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES ('auth-other', 'other@example.test', 'Outro Usuário') ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(`INSERT INTO tenants (id, slug, name)
      VALUES ('22222222-2222-4222-8222-222222222222', 'outro-tenant', 'Outro Tenant') ON CONFLICT (id) DO NOTHING`);
    await pool.query(`INSERT INTO memberships (tenant_id, auth_subject, role)
      VALUES ('22222222-2222-4222-8222-222222222222', 'auth-other', 'OWNER') ON CONFLICT (tenant_id, auth_subject) DO NOTHING`);
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('reports database readiness', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const response = await app.inject({ method: 'GET', url: '/readiness' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ready', database: 'ok' });
    await app.close();
  });

  it('keeps Daniel in Robinson & Robinson even when tenant_id is manipulated', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
      payload: { email: 'daniel@example.test', password: 'segredo-teste' },
    });
    expect(signIn.statusCode).toBe(200);
    const raw = signIn.headers['set-cookie'];
    const cookies = (Array.isArray(raw) ? raw : [raw])
      .filter(Boolean)
      .map((value) => String(value).split(';')[0])
      .join('; ');
    const me = await app.inject({
      method: 'GET',
      url: '/api/me?tenant_id=22222222-2222-4222-8222-222222222222',
      headers: { cookie: cookies, origin: 'http://127.0.0.1:5173' },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({
      user: { id: 'auth-daniel', name: 'Daniel Prado', email: 'daniel@example.test' },
      tenant: {
        id: '11111111-1111-4111-8111-111111111111',
        slug: 'robinson-robinson',
        name: 'Robinson & Robinson Tapeçaria',
        role: 'OWNER',
      },
    });
    await app.close();
  });

  it('rejects an unauthenticated tenant request', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const response = await app.inject({ method: 'GET', url: '/api/me' });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});
