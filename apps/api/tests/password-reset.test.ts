import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const webOrigin = 'http://127.0.0.1:5173';
const email = 'daniel@example.test';

function sessionCookie(header: string | string[] | undefined): string {
  const values = (Array.isArray(header) ? header : [header]).filter(Boolean) as string[];
  return values
    .map((value) => String(value).split(';')[0] ?? '')
    .filter((value) => value.includes('session_token='))
    .join('; ');
}

describe('password reset by e-mail code', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      // A redefinição só toca o Neon Auth; o banco fica fora desta prova.
      databaseUrl: 'postgresql://user:password@127.0.0.1:1/unavailable',
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin,
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
  });

  afterAll(async () => {
    await app.close();
    await authServer.close();
  });

  function sendResetCode(target = email) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/send-verification-otp',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: { email: target, type: 'forget-password' },
    });
  }

  function resetPassword(otp: string, password: string, target = email) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/reset-password',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: { email: target, otp, password },
    });
  }

  function signIn(password: string) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: { email, password },
    });
  }

  it('resets with the right code, refuses the wrong one and ends earlier sessions', async () => {
    const login = await signIn('segredo-teste');
    expect(login.statusCode).toBe(200);
    const oldCookie = sessionCookie(login.headers['set-cookie']);
    expect(oldCookie).toContain('session_token=');

    const before = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: { cookie: oldCookie },
    });
    expect(before.statusCode).toBe(200);

    expect((await sendResetCode()).statusCode).toBe(200);
    const code = authServer.resetCode(email);
    expect(code).toMatch(/^\d{6}$/);

    const wrong = await resetPassword(code === '000000' ? '111111' : '000000', 'senha-nova-123');
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json()).toMatchObject({ code: 'INVALID_OTP' });
    const stillOpen = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: { cookie: oldCookie },
    });
    expect(stillOpen.statusCode).toBe(200);

    const reset = await resetPassword(code!, 'senha-nova-123');
    expect(reset.statusCode).toBe(200);

    // A sessão aberta antes do reset deixa de valer no backend, não só na tela.
    const afterReset = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: { cookie: oldCookie },
    });
    expect(afterReset.statusCode).toBe(401);
    const protectedRoute = await app.inject({
      method: 'POST',
      url: '/api/companies',
      headers: { cookie: oldCookie, 'content-type': 'application/json' },
      payload: { name: 'Sessão antiga' },
    });
    expect(protectedRoute.statusCode).toBe(401);

    expect((await signIn('segredo-teste')).statusCode).toBe(401);
    const newLogin = await signIn('senha-nova-123');
    expect(newLogin.statusCode).toBe(200);
    const newSession = await app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: { cookie: sessionCookie(newLogin.headers['set-cookie']) },
    });
    expect(newSession.statusCode).toBe(200);
  });

  it('answers a neutral success for an unknown e-mail', async () => {
    const unknown = 'nao-existe-372@example.test';
    const sent = await sendResetCode(unknown);
    expect(sent.statusCode).toBe(200);
    expect(sent.json()).toMatchObject({ success: true });
    expect(authServer.resetCode(unknown)).toBeUndefined();

    const reset = await resetPassword('123456', 'senha-nova-123', unknown);
    expect(reset.statusCode).toBe(400);
    expect(reset.json()).toMatchObject({ code: 'INVALID_OTP' });
  });

  it('refuses a code that was replaced by a newer one', async () => {
    expect((await sendResetCode()).statusCode).toBe(200);
    const expired = authServer.resetCode(email);
    expect(expired).toMatch(/^\d{6}$/);

    expect((await sendResetCode()).statusCode).toBe(200);
    const current = authServer.resetCode(email);
    expect(current).not.toBe(expired);

    const stale = await resetPassword(expired!, 'senha-nova-456');
    expect(stale.statusCode).toBe(400);
    expect(stale.json()).toMatchObject({ code: 'INVALID_OTP' });

    expect((await resetPassword(current!, 'senha-nova-456')).statusCode).toBe(200);
  });
});
