import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp, type BuildAppOptions } from '../src/app.js';
import type { AccessEmailRequest } from '../src/access-emails/service.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const webOrigin = 'http://127.0.0.1:5173';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

describeWithDatabase('access guard: limits, Turnstile and neutral signup', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let sentEmails: AccessEmailRequest[];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    authServer = await startFakeNeonAuth();
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query('DELETE FROM access_rate_limits');
    sentEmails = [];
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
      accessEmails: {
        service: {
          async sendAccessEmail(request) {
            sentEmails.push(request);
          },
        },
        verifier: { verify: async () => ({ status: 'unavailable' }) },
      },
      ...overrides,
    });
  }

  function post(
    app: Awaited<ReturnType<typeof buildApp>>,
    url: string,
    payload: Record<string, unknown>,
    ip: string,
  ) {
    return app.inject({
      method: 'POST',
      url,
      headers: {
        origin: webOrigin,
        'content-type': 'application/json',
        'cf-connecting-ip': ip,
      },
      payload,
    });
  }

  function signIn(
    app: Awaited<ReturnType<typeof buildApp>>,
    email: string,
    password: string,
    ip: string,
  ) {
    return post(app, '/api/auth/sign-in/email', { email, password }, ip);
  }

  it('keeps signup working with no Turnstile key and creates a new account', async () => {
    const app = await build({ turnstileVerifier: null });
    const email = `sem-captcha-${randomUUID()}@example.test`;
    const response = await post(
      app,
      '/api/auth/sign-up/email',
      { name: 'Sem Captcha', email, password: 'segredo-teste' },
      '203.0.113.10',
    );
    expect(response.statusCode).toBe(200);
    expect(String(response.headers['set-cookie'])).toContain('session_token=');
    await app.close();
  });

  it('answers an existing e-mail exactly like a new signup and warns the owner', async () => {
    const app = await build({ turnstileVerifier: null });
    const response = await post(
      app,
      '/api/auth/sign-up/email',
      { name: 'Já Tenho Conta', email: 'daniel@example.test', password: 'outra-senha-123' },
      '203.0.113.11',
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { email: 'daniel@example.test' } });
    expect(response.headers['set-cookie']).toBeUndefined();
    expect(sentEmails).toEqual([
      expect.objectContaining({ kind: 'existing-account', to: 'daniel@example.test' }),
    ]);
    await app.close();
  });

  it('refuses signup without a valid Turnstile token when the verifier is configured', async () => {
    const app = await build({
      turnstileVerifier: { verify: async ({ token }) => token === 'token-valido' },
    });

    const email = `captcha-${randomUUID()}@example.test`;
    const invalid = await post(
      app,
      '/api/auth/sign-up/email',
      { name: 'Robô', email, password: 'segredo-teste', turnstileToken: 'invalido' },
      '203.0.113.12',
    );
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ code: 'TURNSTILE_FAILED' });
    expect(sentEmails).toEqual([]);

    const valid = await post(
      app,
      '/api/auth/sign-up/email',
      { name: 'Humano', email, password: 'segredo-teste', turnstileToken: 'token-valido' },
      '203.0.113.12',
    );
    expect(valid.statusCode).toBe(200);
    await app.close();
  });

  it('refuses the reset code without a valid Turnstile token and never reaches Neon', async () => {
    const app = await build({
      turnstileVerifier: { verify: async ({ token }) => token === 'Token-Valido' },
    });
    const email = 'platform-e2e@example.test';
    const ip = '203.0.113.13';
    const send = (payload: Record<string, unknown>) =>
      post(app, '/api/auth/email-otp/send-verification-otp', payload, ip);

    for (const payload of [
      { email, type: 'forget-password' },
      { email, type: 'forget-password', turnstileToken: 'invalido' },
    ]) {
      const refused = await send(payload);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({ code: 'TURNSTILE_FAILED' });
    }
    // Sem token válido o pedido não chega ao Neon Auth: nenhum código nasce.
    expect(authServer.resetCode(email)).toBeUndefined();

    const accepted = await send({
      email,
      type: 'forget-password',
      turnstileToken: 'Token-Valido',
    });
    expect(accepted.statusCode).toBe(200);
    const code = authServer.resetCode(email);
    expect(code).toMatch(/^\d{6}$/);

    const reset = await post(
      app,
      '/api/auth/email-otp/reset-password',
      { email, otp: code, password: 'segredo-turnstile-1' },
      ip,
    );
    expect(reset.statusCode).toBe(200);
    expect((await signIn(app, email, 'segredo-turnstile-1', ip)).statusCode).toBe(200);
    await app.close();
  });

  it('keeps the reset working with no Turnstile key', async () => {
    const app = await build({ turnstileVerifier: null });
    const email = 'owner-a@example.test';
    const ip = '203.0.113.14';
    const sent = await post(
      app,
      '/api/auth/email-otp/send-verification-otp',
      { email, type: 'forget-password' },
      ip,
    );
    expect(sent.statusCode).toBe(200);
    const code = authServer.resetCode(email);
    expect(code).toMatch(/^\d{6}$/);

    const reset = await post(
      app,
      '/api/auth/email-otp/reset-password',
      { email, otp: code, password: 'segredo-sem-captcha' },
      ip,
    );
    expect(reset.statusCode).toBe(200);
    expect((await signIn(app, email, 'segredo-sem-captcha', ip)).statusCode).toBe(200);
    await app.close();
  });

  it('blocks the sixth wrong login with 429, a wait and no e-mail in the table', async () => {
    const app = await build({ turnstileVerifier: null });
    const email = 'rate-limit@example.test';
    const ip = '203.0.113.20';

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await signIn(app, email, 'senha-errada', ip)).statusCode).toBe(401);
    }

    const blocked = await signIn(app, email, 'senha-errada', ip);
    expect(blocked.statusCode).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(blocked.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });
    expect(blocked.json().message).toMatch(/^Muitas tentativas\. Tente de novo em \d+ minutos?\.$/);
    expect(String(blocked.headers['set-cookie'])).toContain('pulso_auth_wait=');

    // O e-mail certo também espera: o bloqueio vem antes de qualquer validação.
    expect((await signIn(app, email, 'segredo-teste', ip)).statusCode).toBe(429);

    const rows = await pool.query<{ key: string }>('SELECT key FROM access_rate_limits');
    expect(rows.rowCount).toBeGreaterThan(0);
    for (const row of rows.rows) expect(row.key).not.toContain('@');
    expect(rows.rows.some((row) => row.key.startsWith('sign-in:email:'))).toBe(true);
    expect(rows.rows.some((row) => row.key.startsWith('sign-in:ip:'))).toBe(true);

    // Janela vencida: o login certo volta a funcionar.
    await pool.query(
      `UPDATE access_rate_limits SET window_start = window_start - interval '16 minutes'
       WHERE key LIKE 'sign-in:%'`,
    );
    expect((await signIn(app, email, 'segredo-teste', ip)).statusCode).toBe(200);
    await app.close();
  });

  it('limits the same e-mail across different IPs and the same IP across e-mails', async () => {
    const app = await build({ turnstileVerifier: null });
    const email = 'crm-owner@example.test';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await signIn(app, email, 'senha-errada', `198.51.100.${attempt}`)).statusCode).toBe(
        401,
      );
    }
    expect((await signIn(app, email, 'segredo-teste', '198.51.100.99')).statusCode).toBe(429);

    const sharedIp = '192.0.2.55';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(
        (await signIn(app, `crm-member${attempt}@example.test`, 'senha-errada', sharedIp))
          .statusCode,
      ).toBe(401);
    }
    expect((await signIn(app, 'crm-other@example.test', 'senha-errada', sharedIp)).statusCode).toBe(
      429,
    );
    await app.close();
  });

  it('normalizes path variants before the limiter and Turnstile', async () => {
    const app = await build({
      turnstileVerifier: { verify: async ({ token }) => token === 'token-valido' },
    });
    const ip = '203.0.113.60';
    const email = 'path-variants@example.test';
    const signInVariants = [
      '/api/auth/sign-in/email/',
      '/api/auth//sign-in/email',
      '/api/auth/sign-in/email?redirect=/painel',
      '/api/auth/SIGN-IN/EMAIL',
    ];

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await post(
        app,
        signInVariants[attempt % signInVariants.length]!,
        { email, password: 'senha-errada' },
        ip,
      );
      expect(response.statusCode).toBe(401);
    }
    const blocked = await post(app, signInVariants[0]!, { email, password: 'segredo-teste' }, ip);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toMatchObject({ code: 'TOO_MANY_ATTEMPTS' });

    const signUpVariants = signInVariants.map((url) => url.replace(/sign-in/gi, 'sign-up'));
    for (const [index, url] of signUpVariants.entries()) {
      const refused = await post(
        app,
        url,
        {
          name: 'Robô',
          email: `path-variant-${index}@example.test`,
          password: 'segredo-teste',
          turnstileToken: 'invalido',
        },
        ip,
      );
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toMatchObject({ code: 'TURNSTILE_FAILED' });
    }

    const accepted = await post(
      app,
      signUpVariants[1]!,
      {
        name: 'Humano',
        email: 'path-variant-human@example.test',
        password: 'segredo-teste',
        turnstileToken: 'token-valido',
      },
      ip,
    );
    expect(accepted.statusCode).toBe(200);
    await app.close();
  });

  it('keeps the limit after an API restart', async () => {
    const first = await build({ turnstileVerifier: null });
    const email = 'rate-limit@example.test';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect((await signIn(first, email, 'senha-errada', '203.0.113.30')).statusCode).toBe(401);
    }
    await first.close();

    const second = await build({ turnstileVerifier: null });
    expect((await signIn(second, email, 'segredo-teste', '203.0.113.30')).statusCode).toBe(429);
    await second.close();
  });

  it('limits password reset and verification resend to five per hour per e-mail', async () => {
    const app = await build({ turnstileVerifier: null });
    const email = 'daniel@example.test';
    const ip = '203.0.113.40';

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(
        (
          await post(
            app,
            '/api/auth/email-otp/send-verification-otp',
            { email, type: 'forget-password' },
            ip,
          )
        ).statusCode,
      ).toBe(200);
    }
    const resetBlocked = await post(
      app,
      '/api/auth/email-otp/send-verification-otp',
      { email, type: 'forget-password' },
      ip,
    );
    expect(resetBlocked.statusCode).toBe(429);

    const resendEmail = 'profile-352-owner@example.test';
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      expect(
        (
          await post(
            app,
            '/api/auth/email-otp/send-verification-otp',
            { email: resendEmail, type: 'email-verification' },
            ip,
          )
        ).statusCode,
      ).toBe(200);
    }
    expect(
      (
        await post(
          app,
          '/api/auth/email-otp/send-verification-otp',
          { email: resendEmail, type: 'email-verification' },
          ip,
        )
      ).statusCode,
    ).toBe(429);
    await app.close();
  });
});
