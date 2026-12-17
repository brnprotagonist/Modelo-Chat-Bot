import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type PushRecipient } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { PushExternalAdapter, PushPayload } from '../src/notifications/worker.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const tenantA = '77777777-7777-4777-8777-777777777771';
const tenantB = '77777777-7777-4777-8777-777777777772';
const conversationA = '77777777-0000-4000-8000-000000000011';
const conversationB = '77777777-0000-4000-8000-000000000012';
const ownerA = 'auth-push-owner-a';
const ownerB = 'auth-push-owner-b';
const outsiderA = 'auth-push-outsider-a';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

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

const waitFor = createWaitFor(10_000);

describeWithDatabase('web push notifications', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let app: TestApp;
  let sends: Array<{ recipient: PushRecipient; payload: PushPayload }>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ($1, 'webpush-owner-a@example.test'),
         ($2, 'webpush-owner-b@example.test'),
         ($3, 'webpush-outsider-a@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerA, ownerB, outsiderA],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'webpush-a', 'Web Push A'), ($2, 'webpush-b', 'Web Push B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await pool.query(`DELETE FROM push_subscriptions WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await pool.query(`DELETE FROM actionable_pendencies WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject)
       DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, outsiderA, tenantB, ownerB],
    );
    await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES
         ($1, 'phone-webpush-a'), ($2, 'phone-webpush-b')
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, '551197770001', 'Talita'), ($2, '551197770002', 'Cliente B')
       ON CONFLICT DO NOTHING`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       SELECT $1, $2, contacts.id, 'phone-webpush-a' FROM contacts
         WHERE contacts.tenant_id = $2 AND contacts.whatsapp_user_id = '551197770001'
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, tenantA],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       SELECT $1, $2, contacts.id, 'phone-webpush-b' FROM contacts
         WHERE contacts.tenant_id = $2 AND contacts.whatsapp_user_id = '551197770002'
       ON CONFLICT (id) DO NOTHING`,
      [conversationB, tenantB],
    );
    authServer = await startFakeNeonAuth();
    sends = [];
    const adapter: PushExternalAdapter = {
      async send({ subscription, payload: body }) {
        sends.push({ recipient: subscription, payload: body });
        return subscription.endpoint.endsWith('/gone') ? 'expired' : 'sent';
      },
    };
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'meta-secret-webpush',
      metaWebhookVerifyToken: 'verify-token-webpush',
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

  it('envia o aviso, apaga inscrição 410 e isola quem não atende', async () => {
    const owner = authenticatedSession(ownerA);
    const outsider = authenticatedSession(outsiderA);
    const sessionB = authenticatedSession(ownerB);

    const subscribe = (session: ReturnType<typeof authenticatedSession>, endpoint: string) =>
      session.inject(app, {
        method: 'POST',
        url: '/api/push/subscriptions',
        payload: {
          endpoint,
          keys: { p256dh: 'p256dh-test', auth: 'auth-test' },
        },
        headers: { 'user-agent': 'vitest-browser' },
      });

    expect((await subscribe(owner, 'https://push.test/owner-a')).statusCode).toBe(200);
    expect((await subscribe(owner, 'https://push.test/gone')).statusCode).toBe(200);
    expect((await subscribe(sessionB, 'https://push.test/owner-b')).statusCode).toBe(200);
    expect((await subscribe(outsider, 'https://push.test/outsider')).statusCode).toBe(403);

    const key = await owner.inject(app, { method: 'GET', url: '/api/push/public-key' });
    expect(key.json()).toEqual({ enabled: true, publicKey: 'push-test-public-key' });

    await database.ensureActionablePendency({
      tenantId: tenantA,
      kind: 'QUOTE_REQUEST',
      dedupeKey: 'http-push-quote',
      targetType: 'CONVERSATION',
      targetId: conversationA,
      conversationId: conversationA,
      requiredPermission: 'ASSUMIR_CHAT',
      reasonCode: 'QUOTE_REQUESTED',
    });

    await waitFor(() =>
      sends.some((send) => send.payload.title === 'Talita está esperando você 💬'),
    );
    const immediate = sends.find((send) => send.payload.title === 'Talita está esperando você 💬')!;
    expect(immediate.payload.body).toBe('Quer um orçamento seu. Toque para responder.');
    expect(immediate.payload.url).toBe(`/?conversa=${conversationA}`);
    expect(immediate.payload.tag).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    // Só o dono de A recebeu; a inscrição do dono de B e a de quem não atende ficaram fora.
    expect(sends.filter((send) => send.payload.tag === immediate.payload.tag)).toHaveLength(2);
    expect(sends.some((send) => send.recipient.endpoint === 'https://push.test/owner-b')).toBe(
      false,
    );

    await waitFor(async () => {
      const result = await pool.query(`SELECT count(*)::int AS n FROM push_subscriptions`);
      return result.rows[0].n === 2;
    });
    const remaining = await pool.query<{ endpoint: string; last_success_at: Date | null }>(
      `SELECT endpoint, last_success_at FROM push_subscriptions ORDER BY endpoint`,
    );
    expect(remaining.rows.map((row) => row.endpoint)).toEqual([
      'https://push.test/owner-a',
      'https://push.test/owner-b',
    ]);
    expect(remaining.rows[0]!.last_success_at).not.toBeNull();

    // A rota de B não enxerga nem altera a inscrição de A.
    const removed = await sessionB.inject(app, {
      method: 'DELETE',
      url: '/api/push/subscriptions',
      payload: { endpoint: 'https://push.test/owner-a' },
    });
    expect(removed.json()).toEqual({ removed: false });
  });

  it('faz um único lembrete 15 min depois, e nenhum se a Pendência foi resolvida', async () => {
    const open = await database.ensureActionablePendency({
      tenantId: tenantA,
      kind: 'HUMAN_REQUEST',
      dedupeKey: 'http-push-reminder',
      targetType: 'CONVERSATION',
      targetId: conversationA,
      conversationId: conversationA,
      requiredPermission: 'ASSUMIR_CHAT',
      reasonCode: 'HUMAN_REQUESTED',
    });
    await waitFor(
      () =>
        sends.filter(
          (send) =>
            send.payload.tag === open && send.payload.title === 'Talita quer falar com você 🙋',
        ).length === 1,
    );
    await pool.query(
      `UPDATE actionable_pendencies SET next_push_at = now() - interval '1 second' WHERE id = $1`,
      [open],
    );
    await waitFor(() => sends.filter((send) => send.payload.tag === open).length === 2);
    // O lembrete troca o título, mantém o corpo com o prefixo de 15 minutos e
    // repete a tag: no aparelho ele substitui o aviso.
    expect(
      sends.filter((send) => send.payload.tag === open).map((send) => send.payload.title),
    ).toEqual(['Talita quer falar com você 🙋', 'Talita ainda está esperando você ⏰']);
    expect(
      sends.filter((send) => send.payload.tag === open).map((send) => send.payload.body),
    ).toEqual([
      'A IA segue atendendo o resto. Toque para assumir a conversa.',
      'Já faz 15 minutos. A IA segue atendendo o resto. Toque para assumir a conversa.',
    ]);
    await waitFor(async () => {
      const result = await pool.query<{ is_infinite: boolean }>(
        `SELECT next_push_at = 'infinity'::timestamptz AS is_infinite
         FROM actionable_pendencies WHERE id = $1`,
        [open],
      );
      return result.rows[0]?.is_infinite === true;
    });
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(sends.filter((send) => send.payload.tag === open)).toHaveLength(2);

    // Resolvida antes do lembrete: ele não sai.
    const resolved = await database.ensureActionablePendency({
      tenantId: tenantA,
      kind: 'HUMAN_REQUEST',
      dedupeKey: 'http-push-resolved',
      targetType: 'CONVERSATION',
      targetId: conversationA,
      conversationId: conversationA,
      requiredPermission: 'ASSUMIR_CHAT',
      reasonCode: 'HUMAN_REQUESTED',
    });
    await waitFor(() => sends.some((send) => send.payload.tag === resolved));
    await database.closeActionablePendencies({
      tenantId: tenantA,
      status: 'RESOLVED',
      kind: 'HUMAN_REQUEST',
      targetId: conversationA,
    });
    await pool.query(
      `UPDATE actionable_pendencies SET next_push_at = now() - interval '1 second' WHERE id = $1`,
      [resolved],
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(sends.filter((send) => send.payload.tag === resolved)).toHaveLength(1);
  });
});
