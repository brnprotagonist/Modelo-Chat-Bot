import { expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

it('serves API health with browser isolation and no caching of authenticated API errors', async () => {
  const app = await buildApp({
    databaseUrl: 'postgresql://synthetic@127.0.0.1:1/unused',
    neonAuthBaseUrl: 'http://127.0.0.1:1',
    authCookieSecret: 'security-headers-synthetic-secret-longer-than-32',
    webOrigin: 'http://127.0.0.1:5173',
    metaAppSecret: 'synthetic',
    metaWebhookVerifyToken: 'synthetic',
    authCookieSameSite: 'none',
  });
  try {
    const health = await app.inject({ method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
    expect(health.headers['x-content-type-options']).toBe('nosniff');
    expect(health.headers['x-frame-options']).toBe('DENY');
    expect(health.headers['referrer-policy']).toBe('no-referrer');
    const denied = await app.inject({
      method: 'POST',
      url: '/api/settings/team',
      headers: { origin: 'https://untrusted.example', 'content-type': 'application/json' },
      payload: { email: 'test@example.test' },
    });
    expect(denied.statusCode).toBe(403);
    expect(denied.headers['cache-control']).toBe('no-store');
  } finally {
    await app.close();
  }
});
