import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type PushRecipient } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { PushExternalAdapter, PushPayload } from '../src/notifications/worker.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const tenantA = '88888888-8888-4888-8888-888888888881';
const tenantB = '88888888-8888-4888-8888-888888888882';
const ownerA = 'auth-test-push-owner-a';
const partnerA = 'auth-test-push-partner-a';
const ownerB = 'auth-test-push-owner-b';
const lonelyA = 'auth-test-push-lonely';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const endpointA = 'https://push.test/test-push-owner-a';
const endpointA2 = 'https://push.test/test-push-owner-a-2';
const endpointPartner = 'https://push.test/test-push-partner-a';
const endpointB = 'https://push.test/test-push-owner-b';
const endpointGone = 'https://push.test/test-push-gone';

type TestApp = Awaited<ReturnType<typeof buildApp>>;

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));

  function absorb(raw: string | string[] | undefined) {
    for (const value of Array.isArray(raw) ? raw : raw ? [raw] : []) {
      const first = value.split(';', 1)[0]!;
      const equals = first.indexOf('=');
      if (equals <= 0) continue;
      const name = first.slice(0, equals);
      const cookieValue = first.slice(equals + 1);
      if (cookieValue) cookies.set(name, cookieValue);
      else cookies.delete(name);
    }
  }

  return {
    async inject(app: TestApp, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      absorb(response.headers['set-cookie']);
      return response;
    },
  };
}

describeWithDatabase('test push (#516)', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let app: TestApp;
  let sends: Array<{ recipient: PushRecipient; payload: PushPayload }>;

  const testPush = (session: ReturnType<typeof authenticatedSession>) =>
    session.inject(app, { method: 'POST', url: '/api/notifications/push/test' });

  const subscribe = (session: ReturnType<typeof authenticatedSession>, endpoint: string) =>
    session.inject(app, {
      method: 'POST',
      url: '/api/push/subscriptions',
      payload: { endpoint, keys: { p256dh: 'p256dh-test', auth: 'auth-test' } },
      headers: { 'user-agent': 'vitest-browser' },
    });

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ($1, 'test-push-owner-a@example.test'),
         ($2, 'test-push-partner-a@example.test'),
         ($3, 'test-push-owner-b@example.test'),
         ($4, 'test-push-lonely@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerA, partnerA, ownerB, lonelyA],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'test-push-a', 'Teste Push A'), ($2, 'test-push-b', 'Teste Push B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await pool.query(`DELETE FROM push_subscriptions WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($1, $4, 'MEMBER', true),
         ($5, $6, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject)
       DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, partnerA, lonelyA, tenantB, ownerB],
    );
    await pool.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission, is_active) VALUES
         ($1, $2, 'ASSUMIR_CHAT', true),
         ($1, $3, 'ASSUMIR_CHAT', true)
       ON CONFLICT (tenant_id, auth_subject, permission) DO UPDATE SET is_active = true`,
      [tenantA, partnerA, lonelyA],
    );
    authServer = await startFakeNeonAuth();
    sends = [];
    const adapter: PushExternalAdapter = {
      async send({ subscription, payload: body }) {
        sends.push({ recipient: subscription, payload: body });
        return subscription.endpoint === endpointGone ? 'expired' : 'sent';
      },
    };
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'meta-secret-test-push',
      metaWebhookVerifyToken: 'verify-token-test-push',
      webPush: { publicKey: 'push-test-public-key', adapter },
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    await authServer?.close();
    await database?.close();
    await pool?.end();
  });

  it('exige sessão: sem cookie a rota responde 401', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/notifications/push/test',
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'unauthenticated' });
    expect(sends).toHaveLength(0);
  });

  it('manda só para os aparelhos de quem chamou, nunca para outro integrante', async () => {
    const owner = authenticatedSession(ownerA);
    const partner = authenticatedSession(partnerA);
    expect((await subscribe(owner, endpointA)).statusCode).toBe(200);
    expect((await subscribe(owner, endpointA2)).statusCode).toBe(200);
    expect((await subscribe(partner, endpointPartner)).statusCode).toBe(200);

    const response = await testPush(owner);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ sent: 2, devices: 2 });
    expect(sends.map((send) => send.recipient.endpoint).sort()).toEqual([endpointA, endpointA2]);
    // O outro integrante da mesma empresa não recebeu o teste de ninguém.
    expect(sends.some((send) => send.recipient.endpoint === endpointPartner)).toBe(false);
    expect(sends[0]!.payload).toEqual({
      title: '🔔 Pulso: o aviso chegou',
      url: '/#notificacoes',
      tag: 'pulso-teste',
    });

    const delivered = await pool.query<{ endpoint: string; last_success_at: Date | null }>(
      `SELECT endpoint, last_success_at FROM push_subscriptions
       WHERE tenant_id = $1 ORDER BY endpoint`,
      [tenantA],
    );
    const byEndpoint = new Map(delivered.rows.map((row) => [row.endpoint, row.last_success_at]));
    expect(byEndpoint.get(endpointA)).not.toBeNull();
    expect(byEndpoint.get(endpointA2)).not.toBeNull();
    expect(byEndpoint.get(endpointPartner)).toBeNull();
  });

  it('isola a outra empresa e apaga a inscrição que o serviço de push deu como morta', async () => {
    const sessionB = authenticatedSession(ownerB);
    expect((await subscribe(sessionB, endpointB)).statusCode).toBe(200);
    expect((await subscribe(sessionB, endpointGone)).statusCode).toBe(200);
    sends = [];

    const response = await testPush(sessionB);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ sent: 1, devices: 2 });
    expect(sends.map((send) => send.recipient.endpoint).sort()).toEqual([endpointGone, endpointB]);
    expect(sends.some((send) => send.recipient.endpoint === endpointA)).toBe(false);

    const remaining = await pool.query<{ endpoint: string }>(
      `SELECT endpoint FROM push_subscriptions WHERE tenant_id = $1 ORDER BY endpoint`,
      [tenantB],
    );
    expect(remaining.rows.map((row) => row.endpoint)).toEqual([endpointB]);
  });

  it('limita a três envios a cada dez minutos por integrante', async () => {
    const partner = authenticatedSession(partnerA);
    for (const attempt of [1, 2, 3]) {
      const response = await testPush(partner);
      expect(response.statusCode, `envio ${attempt}`).toBe(200);
    }
    const blocked = await testPush(partner);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json()).toEqual({
      error: 'push_test_rate_limited',
      message: 'Aguarde alguns minutos para enviar outro teste.',
    });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('recusa o teste sem aparelho inscrito', async () => {
    const lonely = authenticatedSession(lonelyA);
    const response = await testPush(lonely);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      error: 'push_test_no_device',
      message: 'Ative as notificações neste aparelho antes de testar.',
    });
  });
});
