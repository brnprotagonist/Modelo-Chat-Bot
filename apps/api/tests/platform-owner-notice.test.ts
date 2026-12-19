import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { OwnerNoticeEmailMessage } from '../src/platform/owner-notice-email.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantOwnerId = 'd1000000-0000-4000-8000-000000000001';
const tenantInviteId = 'd1000000-0000-4000-8000-000000000002';
const tenantNoRecipientId = 'd1000000-0000-4000-8000-000000000003';
const adminCookie = fakeNeonSessionCookie('auth-platform-admin');
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');

describeWithDatabase('platform owner notice', () => {
  const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const sent: OwnerNoticeEmailMessage[] = [];
  let failSends = false;

  function buildOptions(withSender: boolean) {
    return {
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      ...(withSender
        ? {
            ownerNoticeEmailSender: {
              async send(message: OwnerNoticeEmailMessage) {
                if (failSends) throw new Error('resend_http_500');
                sent.push(message);
              },
            },
          }
        : {}),
    };
  }

  function postNotice(
    target: typeof app,
    tenantId: string,
    message: unknown,
    cookie: string = adminCookie,
    requestId: string = randomUUID(),
  ) {
    return target.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantId}/owner-notice`,
      headers: { cookie, 'content-type': 'application/json' },
      payload: { message, requestId },
    });
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
         ('auth-onotice-owner', 'dono-padaria@example.test', 'Dono Padaria'),
         ('auth-platform-owner-a', 'owner-a@example.test', 'Owner A')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ('auth-platform-admin', true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, operational_status) VALUES
         ($1, 'onotice-padaria', 'Padaria do Bairro', 'ACTIVE'),
         ($2, 'onotice-mercado', 'Mercado Central', 'ACTIVE'),
         ($3, 'onotice-sem-dono', 'Sem Dono', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE
       SET slug = EXCLUDED.slug, name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      [tenantOwnerId, tenantInviteId, tenantNoRecipientId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-onotice-owner', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [tenantOwnerId],
    );
    await pool.query(`DELETE FROM memberships WHERE tenant_id = $1`, [tenantInviteId]);
    await pool.query(
      `INSERT INTO tenant_invitations (
         tenant_id, email, invitee_name, role, token_sha256,
         invited_by_auth_subject, expires_at
       ) VALUES ($1, 'convite-mercado@example.test', 'Dona Mercado', 'OWNER', $2,
         'auth-platform-admin', now() + interval '7 days')
       ON CONFLICT (tenant_id, lower(email)) WHERE status = 'PENDING'
       DO UPDATE SET token_sha256 = EXCLUDED.token_sha256, expires_at = EXCLUDED.expires_at`,
      [tenantInviteId, 'ab'.repeat(32)],
    );
    await pool.query(
      `DELETE FROM tenant_invitations WHERE tenant_id = $1 AND email <> 'convite-mercado@example.test'`,
      [tenantInviteId],
    );
    await pool.query(`DELETE FROM memberships WHERE tenant_id = $1`, [tenantNoRecipientId]);
    await pool.query(`DELETE FROM tenant_invitations WHERE tenant_id = $1`, [tenantNoRecipientId]);
    await pool.query(`DELETE FROM tenant_owner_notices WHERE tenant_id IN ($1, $2, $3)`, [
      tenantOwnerId,
      tenantInviteId,
      tenantNoRecipientId,
    ]);
    await pool.query(
      `DELETE FROM audit_events WHERE tenant_id IN ($1, $2, $3) AND action = 'platform.owner_notice.sent'`,
      [tenantOwnerId, tenantInviteId, tenantNoRecipientId],
    );

    authServer = await startFakeNeonAuth();
    app = await buildApp(buildOptions(true));
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await authServer.close();
    await pool.end();
  });

  it('envia ao dono ativo com assunto do servidor, reply-to do admin e grava aviso + auditoria', async () => {
    const message = 'Precisamos falar sobre o pagamento da fatura. '.repeat(4).trim();
    const response = await postNotice(app, tenantOwnerId, `  ${message}  `);

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ to: 'dono-padaria@example.test' });
    expect(typeof response.json().sentAt).toBe('string');
    expect(sent).toEqual([
      {
        to: 'dono-padaria@example.test',
        subject: 'Aviso da Pulso sobre a Padaria do Bairro',
        text: message,
        replyTo: 'platform@example.test',
        idempotencyKey: expect.stringMatching(/^owner-notice:[0-9a-f-]{36}$/),
      },
    ]);

    const notices = await pool.query<{ recipient_email: string; body_excerpt: string }>(
      `SELECT recipient_email, body_excerpt FROM tenant_owner_notices WHERE tenant_id = $1`,
      [tenantOwnerId],
    );
    expect(notices.rows).toEqual([
      { recipient_email: 'dono-padaria@example.test', body_excerpt: message.slice(0, 120) },
    ]);
    const audits = await pool.query<{
      actor_auth_subject: string;
      actor_scope: string;
      target_type: string;
      target_id: string;
    }>(
      `SELECT actor_auth_subject, actor_scope, target_type, target_id
       FROM audit_events
       WHERE tenant_id = $1 AND action = 'platform.owner_notice.sent'`,
      [tenantOwnerId],
    );
    expect(audits.rows).toEqual([
      {
        actor_auth_subject: 'auth-platform-admin',
        actor_scope: 'PLATFORM',
        target_type: 'TENANT',
        target_id: tenantOwnerId,
      },
    ]);
  });

  it('usa o convite pendente de dono quando não há dono ativo', async () => {
    const response = await postNotice(app, tenantInviteId, 'Seu cadastro está quase pronto.');
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ to: 'convite-mercado@example.test' });
    expect(sent.at(-1)).toEqual({
      to: 'convite-mercado@example.test',
      subject: 'Aviso da Pulso sobre a Mercado Central',
      text: 'Seu cadastro está quase pronto.',
      replyTo: 'platform@example.test',
      idempotencyKey: expect.stringMatching(/^owner-notice:[0-9a-f-]{36}$/),
    });
  });

  it('sem destinatário responde 409 e não envia nada', async () => {
    const before = sent.length;
    const response = await postNotice(app, tenantNoRecipientId, 'Alguém aí?');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'owner_notice_no_recipient' });
    expect(sent.length).toBe(before);
  });

  it('sem sender responde 503', async () => {
    const appWithoutSender = await buildApp(buildOptions(false));
    try {
      const response = await postNotice(appWithoutSender, tenantOwnerId, 'Teste sem envio.');
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'owner_notice_email_unavailable' });
    } finally {
      await appWithoutSender.close();
    }
  });

  it('falha do envio responde 502, não lista nada e não deixa auditoria de envio', async () => {
    const requestId = randomUUID();
    const auditsBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_events
       WHERE tenant_id = $1 AND action = 'platform.owner_notice.sent'`,
      [tenantOwnerId],
    );
    const sentBefore = sent.length;
    failSends = true;
    try {
      const response = await postNotice(
        app,
        tenantOwnerId,
        'Este envio vai falhar.',
        adminCookie,
        requestId,
      );
      expect(response.statusCode).toBe(502);
      expect(response.json()).toEqual({ error: 'owner_notice_send_failed' });
    } finally {
      failSends = false;
    }
    expect(sent.length).toBe(sentBefore);
    // A reserva fica `FAILED`, fora da lista, e a auditoria foi apagada.
    const rows = await pool.query<{ send_status: string }>(
      `SELECT send_status FROM tenant_owner_notices
       WHERE tenant_id = $1 AND request_id = $2`,
      [tenantOwnerId, requestId],
    );
    expect(rows.rows).toEqual([{ send_status: 'FAILED' }]);
    const auditsAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_events
       WHERE tenant_id = $1 AND action = 'platform.owner_notice.sent'`,
      [tenantOwnerId],
    );
    expect(auditsAfter.rows[0]!.count).toBe(auditsBefore.rows[0]!.count);
    const listed = await app.inject({
      method: 'GET',
      url: `/api/platform/tenants/${tenantOwnerId}/owner-notices`,
      headers: { cookie: adminCookie },
    });
    const excerpts = (listed.json() as { notices: Array<{ excerpt: string }> }).notices.map(
      (notice) => notice.excerpt,
    );
    expect(excerpts).not.toContain('Este envio vai falhar.');

    // O mesmo requestId pode tentar de novo — e aí envia uma vez só.
    const retry = await postNotice(
      app,
      tenantOwnerId,
      'Este envio vai falhar.',
      adminCookie,
      requestId,
    );
    expect(retry.statusCode).toBe(201);
    expect(sent.length).toBe(sentBefore + 1);
    expect(sent.at(-1)?.idempotencyKey).toBe(`owner-notice:${requestId}`);
  });

  it('requestId repetido depois do envio responde o mesmo 201 sem reenviar', async () => {
    const requestId = randomUUID();
    const noticesBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM tenant_owner_notices WHERE tenant_id = $1`,
      [tenantOwnerId],
    );
    const sentBefore = sent.length;
    const first = await postNotice(
      app,
      tenantOwnerId,
      'Aviso idempotente.',
      adminCookie,
      requestId,
    );
    const second = await postNotice(
      app,
      tenantOwnerId,
      'Aviso idempotente.',
      adminCookie,
      requestId,
    );
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(second.json()).toEqual(first.json());
    expect(sent.length).toBe(sentBefore + 1);
    expect(sent.at(-1)?.idempotencyKey).toBe(`owner-notice:${requestId}`);
    const noticesAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM tenant_owner_notices WHERE tenant_id = $1`,
      [tenantOwnerId],
    );
    expect(Number(noticesAfter.rows[0]!.count)).toBe(Number(noticesBefore.rows[0]!.count) + 1);
  });

  it('mensagem inválida responde 400', async () => {
    for (const payload of [
      { message: '   ', requestId: randomUUID() },
      { message: 'x'.repeat(2001), requestId: randomUUID() },
      { message: 'ok', extra: 1, requestId: randomUUID() },
      { message: 'ok, sem requestId' },
      { message: 'ok', requestId: 'não-é-uuid' },
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantOwnerId}/owner-notice`,
        headers: { cookie: adminCookie, 'content-type': 'application/json' },
        payload,
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_owner_notice' });
    }
  });

  it('não-admin é negado no envio e na listagem', async () => {
    const post = await postNotice(app, tenantOwnerId, 'Não deveria sair.', ownerCookie);
    expect(post.statusCode).toBe(403);
    const list = await app.inject({
      method: 'GET',
      url: `/api/platform/tenants/${tenantOwnerId}/owner-notices`,
      headers: { cookie: ownerCookie },
    });
    expect(list.statusCode).toBe(403);
  });

  it('lista no máximo 5 avisos, do mais novo ao mais antigo', async () => {
    await pool.query(`DELETE FROM tenant_owner_notices WHERE tenant_id = $1`, [tenantInviteId]);
    for (let index = 1; index <= 6; index += 1) {
      const response = await postNotice(app, tenantInviteId, `Aviso número ${index}`);
      expect(response.statusCode).toBe(201);
    }
    const list = await app.inject({
      method: 'GET',
      url: `/api/platform/tenants/${tenantInviteId}/owner-notices`,
      headers: { cookie: adminCookie },
    });
    expect(list.statusCode).toBe(200);
    const body = list.json() as {
      notices: Array<{ createdAt: string; excerpt: string; to: string }>;
    };
    expect(body.notices).toHaveLength(5);
    expect(body.notices.map((notice) => notice.excerpt)).toEqual([
      'Aviso número 6',
      'Aviso número 5',
      'Aviso número 4',
      'Aviso número 3',
      'Aviso número 2',
    ]);
    expect(body.notices.every((notice) => notice.to === 'convite-mercado@example.test')).toBe(true);
    expect(body.notices.every((notice) => typeof notice.createdAt === 'string')).toBe(true);
  });
});
