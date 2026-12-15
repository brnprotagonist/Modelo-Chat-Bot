import Fastify from 'fastify';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { getAuthenticatedIdentity, getAuthenticatedUser } from '../src/auth/neon.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

type SessionUser = { emailVerified?: boolean | null };

/** Fake mínimo do Neon Auth: cada GET em `/get-session` pode devolver um usuário diferente. */
async function startSessionServer(responder: (call: number) => SessionUser) {
  let calls = 0;
  const server = createServer((request, response) => {
    if (request.url === '/get-session' && request.method === 'GET') {
      calls += 1;
      const extra = responder(calls);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          session: { id: 'session-auth-cache', userId: 'auth-cache' },
          user: {
            id: 'auth-cache',
            name: 'Cache Teste',
            email: 'cache@example.test',
            ...('emailVerified' in extra ? { emailVerified: extra.emailVerified } : {}),
          },
        }),
      );
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not found' }));
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake auth did not bind');
  return {
    baseUrl: `http://localhost:${address.port}`,
    calls: () => calls,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

async function readIdentity(baseUrl: string) {
  const app = Fastify();
  app.get('/identity', async (request, reply) => {
    const identity = await getAuthenticatedIdentity(request, reply, {
      baseUrl,
      cookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
    });
    return identity ?? reply.code(401).send({ error: 'unauthenticated' });
  });
  const response = await app.inject({
    method: 'GET',
    url: '/identity',
    headers: { cookie: fakeNeonSessionCookie('auth-cache') },
  });
  await app.close();
  return response;
}

describe('Neon Auth session validation', () => {
  it('checks the session with GET even when the protected application route is POST', async () => {
    const authServer = await startFakeNeonAuth();
    const app = Fastify();
    const authConfig = {
      baseUrl: authServer.baseUrl,
      cookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
    };
    app.post('/protected', async (request, reply) => {
      const user = await getAuthenticatedUser(request, reply, authConfig);
      return user ?? reply.code(401).send({ error: 'unauthenticated' });
    });

    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: { cookie: fakeNeonSessionCookie('auth-daniel') },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      id: 'auth-daniel',
      name: 'Daniel Prado',
      email: 'daniel@example.test',
    });
    await app.close();
    await authServer.close();
  });

  it('allows the controlled cross-site panel only from its configured origin', async () => {
    const authServer = await startFakeNeonAuth();
    const webOrigin = 'https://pulsoadm.pages.dev';
    const app = await buildApp({
      databaseUrl: 'postgresql://user:password@127.0.0.1:1/unavailable',
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      authCookieSameSite: 'none',
      webOrigin,
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const payload = { email: 'daniel@example.test', password: 'segredo-teste' };

    const missingOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(missingOrigin.statusCode).toBe(403);
    expect(missingOrigin.json()).toEqual({ error: 'invalid_origin' });

    const wrongOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'https://example.invalid', 'content-type': 'application/json' },
      payload,
    });
    expect(wrongOrigin.statusCode).toBe(403);
    expect(wrongOrigin.json()).toEqual({ error: 'invalid_origin' });

    const allowed = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload,
    });
    expect(allowed.statusCode).toBe(200);
    const cookies = (
      Array.isArray(allowed.headers['set-cookie'])
        ? allowed.headers['set-cookie']
        : [allowed.headers['set-cookie']]
    ).filter(Boolean);
    expect(cookies.some((cookie) => /SameSite=None/i.test(String(cookie)))).toBe(true);
    expect(cookies.some((cookie) => /; Secure/i.test(String(cookie)))).toBe(true);

    await app.close();
    await authServer.close();
  });

  it('accepts the legacy panel origin listed as additional during domain migration', async () => {
    const authServer = await startFakeNeonAuth();
    const app = await buildApp({
      databaseUrl: 'postgresql://user:password@127.0.0.1:1/unavailable',
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      authCookieSameSite: 'none',
      webOrigin: 'https://pulsozap.online',
      additionalWebOrigins: ['https://pulsoadm.dashblock.fun'],
      panelPublicUrl: 'https://pulsozap.online/painel',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const payload = { email: 'daniel@example.test', password: 'segredo-teste' };

    for (const origin of ['https://pulsozap.online', 'https://pulsoadm.dashblock.fun']) {
      const allowed = await app.inject({
        method: 'POST',
        url: '/api/auth/sign-in/email',
        headers: { origin, 'content-type': 'application/json' },
        payload,
      });
      expect(allowed.statusCode, origin).toBe(200);
    }

    const rejected = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'https://example.invalid', 'content-type': 'application/json' },
      payload,
    });
    expect(rejected.statusCode).toBe(403);
    expect(rejected.json()).toEqual({ error: 'invalid_origin' });

    await app.close();
    await authServer.close();
  });

  // O proxy consulta o upstream duas vezes ao cunhar o cookie de cache da sessão.
  const omitCachedField = (call: number) => (call <= 2 ? {} : { emailVerified: true });

  it('reads emailVerified from the authoritative session when the cached one omits it', async () => {
    const authServer = await startSessionServer(omitCachedField);

    const response = await readIdentity(authServer.baseUrl);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: 'auth-cache',
      emailVerification: 'verified',
    });
    expect(authServer.calls()).toBeGreaterThan(2);
    await authServer.close();
  });

  it('keeps a missing emailVerified unknown instead of verified', async () => {
    const authServer = await startSessionServer(() => ({}));

    const response = await readIdentity(authServer.baseUrl);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ emailVerification: 'unknown' });
    expect(authServer.calls()).toBeGreaterThan(1);
    await authServer.close();
  });

  it('reports the authoritative unverified state without treating absence as verified', async () => {
    const authServer = await startSessionServer((call) =>
      call <= 2 ? {} : { emailVerified: false },
    );

    const response = await readIdentity(authServer.baseUrl);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ emailVerification: 'unverified' });
    expect(authServer.calls()).toBeGreaterThan(2);
    await authServer.close();
  });

  it('trusts an explicit false from the session', async () => {
    const authServer = await startSessionServer(() => ({ emailVerified: false }));

    const response = await readIdentity(authServer.baseUrl);

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ emailVerification: 'unverified' });
    await authServer.close();
  });
});
