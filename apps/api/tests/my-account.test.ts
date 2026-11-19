import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const webOrigin = 'http://127.0.0.1:5173';
const email = 'daniel@example.test';
const originalPassword = 'segredo-teste';

function sessionCookie(header: string | string[] | undefined): string {
  const values = (Array.isArray(header) ? header : [header]).filter(Boolean) as string[];
  return values
    .map((value) => String(value).split(';')[0] ?? '')
    .filter((value) => value.includes('session_token='))
    .join('; ');
}

describe('minha conta (nome e senha)', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      // Nome e senha vivem no Neon Auth; o banco fica fora desta prova.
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

  function signIn(password = originalPassword) {
    return app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: { email, password },
    });
  }

  function accountRequest(
    path: 'update-user' | 'change-password',
    cookie: string,
    payload: Record<string, unknown>,
  ) {
    return app.inject({
      method: 'POST',
      url: `/api/auth/${path}`,
      headers: { cookie, origin: webOrigin, 'content-type': 'application/json' },
      payload,
    });
  }

  function readSession(cookie: string) {
    return app.inject({
      method: 'GET',
      url: '/api/auth/get-session',
      headers: { cookie },
    });
  }

  it('atualiza o nome que a sessão devolve ao painel', async () => {
    const login = await signIn();
    expect(login.statusCode).toBe(200);
    const cookie = sessionCookie(login.headers['set-cookie']);

    const updated = await accountRequest('update-user', cookie, { name: 'Daniel Renomeado' });
    expect(updated.statusCode).toBe(200);

    const session = await readSession(cookie);
    expect(session.statusCode).toBe(200);
    expect(session.json()).toMatchObject({ user: { name: 'Daniel Renomeado', email } });
  });

  it('recusa a senha atual errada no provedor e mantém a senha antiga', async () => {
    const login = await signIn();
    const cookie = sessionCookie(login.headers['set-cookie']);

    const refused = await accountRequest('change-password', cookie, {
      currentPassword: 'senha-atual-errada',
      newPassword: 'senha-nova-375',
      revokeOtherSessions: true,
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ code: 'INVALID_PASSWORD' });

    // A recusa é do provedor: a senha antiga continua valendo fora da interface.
    expect((await signIn(originalPassword)).statusCode).toBe(200);
    expect((await signIn('senha-nova-375')).statusCode).toBe(401);
  });

  it('recusa nome e senha sem sessão', async () => {
    const updated = await accountRequest('update-user', '', { name: 'Sem Sessão' });
    expect(updated.statusCode).toBe(401);
    const changed = await accountRequest('change-password', '', {
      currentPassword: originalPassword,
      newPassword: 'senha-nova-375',
      revokeOtherSessions: true,
    });
    expect(changed.statusCode).toBe(401);
  });

  it('troca a senha, mantém a sessão atual e encerra as outras', async () => {
    const first = await signIn();
    const second = await signIn();
    const firstCookie = sessionCookie(first.headers['set-cookie']);
    const secondCookie = sessionCookie(second.headers['set-cookie']);
    expect((await readSession(secondCookie)).statusCode).toBe(200);

    const changed = await accountRequest('change-password', firstCookie, {
      currentPassword: originalPassword,
      newPassword: 'senha-nova-375',
      revokeOtherSessions: true,
    });
    expect(changed.statusCode).toBe(200);

    expect((await readSession(firstCookie)).statusCode).toBe(200);
    expect((await readSession(secondCookie)).statusCode).toBe(401);
    expect((await signIn(originalPassword)).statusCode).toBe(401);
    expect((await signIn('senha-nova-375')).statusCode).toBe(200);

    const restored = await accountRequest('change-password', firstCookie, {
      currentPassword: 'senha-nova-375',
      newPassword: originalPassword,
      revokeOtherSessions: true,
    });
    expect(restored.statusCode).toBe(200);
  });
});
