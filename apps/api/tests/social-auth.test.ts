import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const webOrigin = 'http://127.0.0.1:5173';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const chance = () => randomUUID().slice(0, 8);

type InjectedCookies = { cookies: Array<{ name: string; value: string }> };

function cookieJar(response: InjectedCookies): string {
  return response.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
}

function challengeCookie(response: InjectedCookies): string {
  const cookie = response.cookies.find(
    (candidate) => candidate.name === '__Secure-neon-auth.session_challenge',
  );
  if (!cookie) throw new Error('OAuth challenge cookie was not set');
  return `${cookie.name}=${cookie.value}`;
}

describeWithDatabase('Google sign-in through the Neon Auth proxy (#376)', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  function build(overrides: Partial<BuildAppOptions> = {}) {
    return buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin,
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      accessRateLimitIp: false,
      ...overrides,
    });
  }

  function googleAccount(identity: {
    email: string;
    name?: string;
    link?: boolean;
  }): Promise<Response> {
    return fetch(`${authServer.baseUrl}/__e2e/google-account`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(identity),
    });
  }

  /** Clica no "Continuar com Google" e percorre o fake até o callback do painel. */
  async function startGoogleSignIn(app: Awaited<ReturnType<typeof buildApp>>, callbackURL: string) {
    const started = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/social',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: { provider: 'google', callbackURL },
    });
    expect(started.statusCode).toBe(200);
    const authorizationUrl = started.json().url as string;
    expect(authorizationUrl).toContain('/__e2e/google/authorize');

    const consent = await fetch(authorizationUrl, { redirect: 'manual' });
    expect(consent.status).toBe(302);
    return {
      challenge: challengeCookie(started),
      callback: new URL(consent.headers.get('location')!),
    };
  }

  async function exchangeVerifier(
    app: Awaited<ReturnType<typeof buildApp>>,
    verifier: string,
    challenge: string,
  ) {
    const exchanged = await app.inject({
      method: 'GET',
      url: `/api/auth/get-session?neon_auth_session_verifier=${encodeURIComponent(
        verifier,
      )}&disableCookieCache=true`,
      headers: { cookie: challenge },
    });
    expect(exchanged.statusCode).toBe(200);
    expect(exchanged.json().user.emailVerified).toBe(true);
    return cookieJar(exchanged);
  }

  it('keeps Google off by default and on only when the API is configured', async () => {
    const previous = process.env.GOOGLE_AUTH_ENABLED;
    delete process.env.GOOGLE_AUTH_ENABLED;
    const disabled = await build();
    try {
      const response = await disabled.inject({ method: 'GET', url: '/api/auth/capabilities' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ google: false });
    } finally {
      await disabled.close();
      if (previous === undefined) delete process.env.GOOGLE_AUTH_ENABLED;
      else process.env.GOOGLE_AUTH_ENABLED = previous;
    }

    const enabled = await build({ googleAuthEnabled: true });
    const response = await enabled.inject({ method: 'GET', url: '/api/auth/capabilities' });
    expect(response.json()).toEqual({ google: true });
    await enabled.close();
  });

  it('sends a brand-new Google account to company creation without an e-mail code', async () => {
    const email = `google-novo-${chance()}@example.test`;
    expect((await googleAccount({ email, name: 'Conta Google Nova' })).ok).toBe(true);

    const app = await build({ googleAuthEnabled: true });
    try {
      const { challenge, callback } = await startGoogleSignIn(app, `${webOrigin}/cadastro`);
      const verifier = callback.searchParams.get('neon_auth_session_verifier');
      expect(verifier).toBeTruthy();
      const session = await exchangeVerifier(app, verifier!, challenge);

      const me = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: session },
      });
      expect(me.statusCode).toBe(403);
      expect(me.json()).toEqual({ error: 'no_membership' });

      // Conta Google já nasce confirmada no provedor; o backend confere de novo.
      const created = await app.inject({
        method: 'POST',
        url: '/api/companies',
        headers: { cookie: session, 'content-type': 'application/json' },
        payload: { name: 'Padaria Google' },
      });
      expect(created.statusCode).toBe(201);
      expect(created.json()).toMatchObject({ status: 'created', tenant: { role: 'OWNER' } });
    } finally {
      await app.close();
    }
  });

  it('lands an existing password account in its own tenant when Neon links the e-mail', async () => {
    const tenantId = randomUUID();
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-google-link', 'google-link@example.test', 'Conta de Senha Vinculada')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES ($1, $2, 'Empresa Vinculada')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, `google-linked-${chance()}`],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-google-link', 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId],
    );
    expect((await googleAccount({ email: 'google-link@example.test' })).ok).toBe(true);

    const app = await build({ googleAuthEnabled: true });
    try {
      const { challenge, callback } = await startGoogleSignIn(app, `${webOrigin}/`);
      const verifier = callback.searchParams.get('neon_auth_session_verifier');
      const session = await exchangeVerifier(app, verifier!, challenge);

      const me = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: session },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json()).toMatchObject({
        scope: 'TENANT',
        tenant: { id: tenantId, name: 'Empresa Vinculada', role: 'MEMBER' },
      });

      const accounts = await app.inject({
        method: 'GET',
        url: '/api/auth/list-accounts',
        headers: { cookie: session },
      });
      expect(accounts.statusCode).toBe(200);
      expect(accounts.json().map((account: { providerId: string }) => account.providerId)).toEqual(
        expect.arrayContaining(['credential', 'google']),
      );
    } finally {
      await app.close();
    }
  });

  it('tells the panel when an existing account cannot be linked', async () => {
    expect(
      (
        await googleAccount({
          email: 'rate-limit@example.test',
          link: false,
        })
      ).ok,
    ).toBe(true);

    const app = await build({ googleAuthEnabled: true });
    try {
      const { callback } = await startGoogleSignIn(app, `${webOrigin}/`);
      expect(callback.searchParams.get('error')).toBe('account_not_linked');
      expect(callback.searchParams.get('neon_auth_session_verifier')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('reports a Google-only identity without a password account', async () => {
    const app = await build({ googleAuthEnabled: true });
    try {
      const accounts = await app.inject({
        method: 'GET',
        url: '/api/auth/list-accounts',
        headers: { cookie: fakeNeonSessionCookie('auth-google-only') },
      });
      expect(accounts.statusCode).toBe(200);
      expect(accounts.json().map((account: { providerId: string }) => account.providerId)).toEqual([
        'google',
      ]);
    } finally {
      await app.close();
    }
  });

  it('still refuses an unverified session for company creation (#370)', async () => {
    const app = await build({ googleAuthEnabled: true });
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/companies',
        headers: {
          cookie: fakeNeonSessionCookie('auth-setup-unverified'),
          'content-type': 'application/json',
        },
        payload: { name: 'Empresa Sem Confirmar' },
      });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: 'email_not_verified' });
    } finally {
      await app.close();
    }
  });
});
