import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { getAuthenticatedUser } from '../src/auth/neon.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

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
    const webOrigin = 'https://pulso-panel-controlled.pages.dev';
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
});
