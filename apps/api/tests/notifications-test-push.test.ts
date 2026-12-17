import Fastify, { type InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type PushRecipient } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createTestPushLimiter } from '../src/notifications/test-push.js';
import { registerNotificationTestRoutes } from '../src/notifications/test-push-routes.js';
import type { TenantActor } from '../src/tenant-route.js';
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
// Usuário do fake de auth já existente, usado aqui sem a permissão de atender.
const viewerA = 'auth-push-outsider-a';
const platformAdmin = 'auth-platform-admin';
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
         ($4, 'test-push-lonely@example.test'),
         ($5, 'test-push-viewer-a@example.test'),
         ($6, 'test-push-platform@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerA, partnerA, ownerB, lonelyA, viewerA, platformAdmin],
    );
    await pool.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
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
         ($5, $6, 'OWNER', true),
         ($1, $7, 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject)
       DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, partnerA, lonelyA, tenantB, ownerB, viewerA],
    );
    // O integrante de leitura não tem ASSUMIR_CHAT: o 403 dele é o que o teste fixa.
    await pool.query(
      `DELETE FROM membership_permissions WHERE tenant_id = $1 AND auth_subject = $2`,
      [tenantA, viewerA],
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
      title: '🎉 Avisos ligados!',
      body: 'É assim que você vai saber quando um cliente estiver esperando você.',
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
    // O aparelho expirado saiu no envio: devices é o que o dono tem agora.
    expect(response.json()).toEqual({ sent: 1, devices: 1 });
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

  it('responde 403 push_subscription_forbidden para integrante sem ASSUMIR_CHAT', async () => {
    const before = sends.length;
    const viewer = authenticatedSession(viewerA);
    const response = await testPush(viewer);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'push_subscription_forbidden' });
    expect(sends).toHaveLength(before);
  });

  it('responde 403 tenant_actor_required para sessão de operador de suporte', async () => {
    const before = sends.length;
    const support = authenticatedSession(platformAdmin);
    const response = await support.inject(app, {
      method: 'POST',
      url: '/api/notifications/push/test',
      headers: { 'x-pulso-support-tenant': tenantA },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'tenant_actor_required' });
    expect(sends).toHaveLength(before);
  });
});

describe('limitador do teste de push', () => {
  it('poda chaves fora da janela ao verificar outra chave', () => {
    let nowMs = 0;
    const limiter = createTestPushLimiter({ now: () => nowMs, windowMs: 1_000, limit: 2 });
    const first = limiter.begin('a');
    if (!first.allowed) throw new Error('esperava vaga para a');
    first.reservation.commit();
    const second = limiter.begin('b');
    if (!second.allowed) throw new Error('esperava vaga para b');
    second.reservation.release();
    expect(limiter.size()).toBe(2);

    nowMs = 5_000;
    const third = limiter.begin('c');
    expect(third.allowed).toBe(true);
    expect(limiter.size()).toBe(1);
  });

  it('reserva conta enquanto o envio está em andamento e só gasta na entrega', () => {
    const limiter = createTestPushLimiter({ limit: 2, windowMs: 60_000 });
    const first = limiter.begin('k');
    const second = limiter.begin('k');
    if (!first.allowed || !second.allowed) throw new Error('esperava duas vagas em andamento');
    // Dois cliques ao mesmo tempo já ocupam as duas vagas.
    expect(limiter.begin('k').allowed).toBe(false);

    // Falha total libera a vaga para tentar de novo.
    first.reservation.release();
    const retry = limiter.begin('k');
    if (!retry.allowed) throw new Error('esperava vaga liberada após a falha');
    retry.reservation.commit();
    second.reservation.commit();
    expect(limiter.begin('k').allowed).toBe(false);
  });

  it('teto de falhas barra antes de gastar as vagas de entrega', () => {
    const limiter = createTestPushLimiter({ limit: 3, failureLimit: 2, windowMs: 60_000 });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const gate = limiter.begin('k');
      if (!gate.allowed) throw new Error(`esperava tentativa ${attempt + 1}`);
      gate.reservation.release();
    }
    expect(limiter.begin('k')).toMatchObject({ allowed: false });
  });

  it('reservas em andamento contam no teto de falhas: cliques simultâneos não passam dele', () => {
    const limiter = createTestPushLimiter({ limit: 3, failureLimit: 10, windowMs: 60_000 });
    for (let attempt = 0; attempt < 9; attempt += 1) {
      const gate = limiter.begin('k');
      if (!gate.allowed) throw new Error(`esperava falha ${attempt + 1}`);
      gate.reservation.release();
    }
    const gates = [limiter.begin('k'), limiter.begin('k'), limiter.begin('k')];
    expect(gates.map((gate) => gate.allowed)).toEqual([true, false, false]);
    for (const gate of gates) if (gate.allowed) gate.reservation.release();
    expect(limiter.begin('k')).toMatchObject({ allowed: false });
  });

  it('com o teto cheio só de reservas em andamento, a espera é o prazo de envio', () => {
    const limiter = createTestPushLimiter({ limit: 5, failureLimit: 2, windowMs: 60_000 });
    expect(limiter.begin('k').allowed).toBe(true);
    expect(limiter.begin('k').allowed).toBe(true);
    // Nenhuma falha gravada ainda: a janela de 60 s não diz nada; as reservas
    // se resolvem dentro do prazo de envio (10 s).
    expect(limiter.begin('k')).toEqual({ allowed: false, retryAfterSeconds: 10 });
  });
});

const stubActor: TenantActor = {
  user: { id: ownerA, name: 'Owner', email: 'owner-a@example.test' },
  authSubject: ownerA,
  tenant: {
    id: tenantA,
    slug: 'test-push-a',
    name: 'Teste Push A',
    role: 'OWNER',
    operationalStatus: 'ACTIVE',
  },
  scope: 'TENANT',
};

async function stubRouteApp(adapter: PushExternalAdapter, endpoints: string[], sendTimeoutMs = 40) {
  const recipients: PushRecipient[] = endpoints.map((endpoint, index) => ({
    id: `stub-sub-${index}`,
    endpoint,
    p256dh: 'p256dh-test',
    auth: 'auth-test',
  }));
  const removed: string[] = [];
  const delivered: string[] = [];
  const database = {
    listOwnPushSubscriptions: async () => recipients,
    removeExpiredPushSubscription: async (id: string) => {
      removed.push(id);
    },
    markPushSubscriptionDelivered: async (id: string) => {
      delivered.push(id);
    },
  } as unknown as ReturnType<typeof createDatabase>;
  const app = Fastify();
  registerNotificationTestRoutes(app, database, async () => stubActor, {
    adapter,
    sendTimeoutMs,
  });
  await app.ready();
  return { app, removed, delivered };
}

describe('rota do teste de push com adaptador falso', () => {
  it('corta envio travado no prazo e responde 502 sem gastar a vaga', async () => {
    let mode: 'hang' | 'sent' = 'hang';
    const adapter: PushExternalAdapter = {
      send() {
        return mode === 'hang'
          ? new Promise<'sent'>(() => undefined)
          : Promise.resolve<'sent'>('sent');
      },
    };
    const { app } = await stubRouteApp(adapter, ['https://push.test/hang']);
    try {
      const startedAt = Date.now();
      const hung = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
      expect(hung.statusCode).toBe(502);
      expect(hung.json()).toEqual({
        error: 'push_test_failed',
        message: 'O envio não saiu. Tente de novo.',
      });
      expect(Date.now() - startedAt).toBeLessThan(1_500);

      mode = 'sent';
      const recovered = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
      expect(recovered.statusCode).toBe(200);
      expect(recovered.json()).toEqual({ sent: 1, devices: 1 });
    } finally {
      await app.close();
    }
  });

  it('manda para os aparelhos ao mesmo tempo, não um depois do outro', async () => {
    let active = 0;
    let maxActive = 0;
    const adapter: PushExternalAdapter = {
      async send() {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 80));
        active -= 1;
        return 'sent';
      },
    };
    const { app } = await stubRouteApp(
      adapter,
      ['https://push.test/p1', 'https://push.test/p2', 'https://push.test/p3'],
      1_000,
    );
    try {
      const startedAt = Date.now();
      const response = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ sent: 3, devices: 3 });
      expect(maxActive).toBe(3);
      expect(Date.now() - startedAt).toBeLessThan(200);
    } finally {
      await app.close();
    }
  });

  it('devices exclui a inscrição expirada removida no envio', async () => {
    const adapter: PushExternalAdapter = {
      async send({ subscription }) {
        return subscription.endpoint.endsWith('/gone') ? 'expired' : 'sent';
      },
    };
    const { app, removed } = await stubRouteApp(adapter, [
      'https://push.test/gone',
      'https://push.test/ok',
    ]);
    try {
      const response = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ sent: 1, devices: 1 });
      expect(removed).toEqual(['stub-sub-0']);
    } finally {
      await app.close();
    }
  });

  it('falha total não gasta as três vagas; o teto passa a valer nas entregas', async () => {
    let mode: 'fail' | 'sent' = 'fail';
    const adapter: PushExternalAdapter = {
      async send() {
        if (mode === 'fail') throw new Error('serviço de push fora');
        return 'sent';
      },
    };
    const { app } = await stubRouteApp(adapter, ['https://push.test/flaky']);
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const failed = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
        expect(failed.statusCode).toBe(502);
      }
      mode = 'sent';
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const ok = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
        expect(ok.statusCode, `entrega ${attempt + 1}`).toBe(200);
      }
      const blocked = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
      expect(blocked.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });

  it('repetir falha total para no teto de falhas, sem gastar vaga de entrega', async () => {
    const adapter: PushExternalAdapter = {
      async send() {
        throw new Error('serviço de push fora');
      },
    };
    const { app } = await stubRouteApp(adapter, ['https://push.test/down']);
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const failed = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
        expect(failed.statusCode, `falha ${attempt + 1}`).toBe(502);
      }
      const blocked = await app.inject({ method: 'POST', url: '/api/notifications/push/test' });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json()).toMatchObject({ error: 'push_test_rate_limited' });
    } finally {
      await app.close();
    }
  });

  it('cliques simultâneos nunca passam das três entregas', async () => {
    const adapter: PushExternalAdapter = {
      async send() {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return 'sent';
      },
    };
    const { app } = await stubRouteApp(adapter, ['https://push.test/double-click']);
    try {
      const responses = await Promise.all(
        Array.from({ length: 6 }, () =>
          app.inject({ method: 'POST', url: '/api/notifications/push/test' }),
        ),
      );
      expect(responses.map((response) => response.statusCode).sort()).toEqual([
        200, 200, 200, 429, 429, 429,
      ]);
    } finally {
      await app.close();
    }
  });
});
