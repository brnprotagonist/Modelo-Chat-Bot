import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createInvitationService } from '../src/invitations.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'd1000000-0000-4000-8000-000000000001';

describeWithDatabase('secure email invitations', () => {
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
      ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
      ('auth-invite-owner', 'invite-owner@example.test', 'Owner Invite'),
      ('auth-invite-member', 'invite-member@example.test', 'Member Invite')
      ON CONFLICT (auth_subject) DO UPDATE
      SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`);
    await pool.query(`INSERT INTO platform_admins (auth_subject, is_active)
      VALUES ('auth-platform-admin', true)
      ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, operational_status)
       VALUES ($1, 'invitation-engine', 'Invitation Engine', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      [tenantId],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
  });

  function manager() {
    return { authSubject: 'auth-platform-admin', tenantId, scope: 'PLATFORM' as const };
  }

  it('stores only the token hash and accepts exactly once for the invited email', async () => {
    const deliveries: Array<{ to: string; url: string }> = [];
    const database = createDatabase(databaseUrl!);
    const service = createInvitationService({
      database,
      webOrigin: 'https://panel.example.test',
      emailAdapter: {
        async sendInvitation(input) {
          deliveries.push({ to: input.to, url: input.url });
        },
      },
    });

    const created = await service.createInvitation({
      manager: manager(),
      tenantName: 'Invitation Engine',
      email: 'invite-owner@example.test',
      inviteeName: 'Owner Invite',
      role: 'OWNER',
      permissions: [],
    });
    expect(created.status).toBe('PENDING');
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0]!.url).toContain('#invite=');
    const rawToken = new URL(deliveries[0]!.url).hash.replace(/^#invite=/, '');
    expect(rawToken.length).toBeGreaterThan(30);

    const stored = await pool.query<{ token_sha256: string }>(
      `SELECT token_sha256 FROM tenant_invitations WHERE id = $1`,
      [created.id],
    );
    expect(stored.rows[0]!.token_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.rows[0]!.token_sha256).not.toBe(rawToken);

    await expect(service.inspect(rawToken)).resolves.toMatchObject({
      email: 'invite-owner@example.test',
      tenantName: 'Invitation Engine',
      role: 'OWNER',
    });
    await expect(
      service.accept(rawToken, {
        authSubject: 'auth-invite-owner',
        email: 'invite-owner@example.test',
      }),
    ).resolves.toMatchObject({ status: 'accepted', tenantId, role: 'OWNER' });
    await expect(
      service.accept(rawToken, {
        authSubject: 'auth-invite-owner',
        email: 'invite-owner@example.test',
      }),
    ).resolves.toEqual({ status: 'already_accepted' });

    const memberships = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM memberships
       WHERE tenant_id = $1 AND auth_subject = 'auth-invite-owner' AND is_active`,
      [tenantId],
    );
    expect(Number(memberships.rows[0]!.count)).toBe(1);
    await database.close();
  });

  it('returns a one-time manual link when no email provider is configured', async () => {
    const database = createDatabase(databaseUrl!);
    const service = createInvitationService({
      database,
      webOrigin: 'https://panel.example.test',
    });

    const created = await service.createInvitation({
      manager: manager(),
      tenantName: 'Invitation Engine',
      email: 'manual-invite@example.test',
      inviteeName: 'Manual Invite',
      role: 'MEMBER',
      permissions: ['ASSUMIR_CHAT'],
    });

    expect(created.delivery.mode).toBe('manual');
    if (created.delivery.mode !== 'manual') throw new Error('expected manual delivery');
    expect(created.delivery.url).toContain('https://panel.example.test/#invite=');
    const rawToken = new URL(created.delivery.url).hash.replace(/^#invite=/, '');
    const stored = await pool.query<{ token_sha256: string; delivery_status: string }>(
      `SELECT token_sha256, delivery_status FROM tenant_invitations WHERE id = $1`,
      [created.id],
    );
    expect(stored.rows[0]!.token_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.rows[0]!.token_sha256).not.toBe(rawToken);
    expect(stored.rows[0]!.delivery_status).toBe('PENDING');
    await expect(service.inspect(rawToken)).resolves.toMatchObject({
      email: 'manual-invite@example.test',
      role: 'MEMBER',
    });
    await database.close();
  });

  it('rejects a different authenticated email and invalidates the old token on resend', async () => {
    const deliveries: string[] = [];
    const database = createDatabase(databaseUrl!);
    const service = createInvitationService({
      database,
      webOrigin: 'https://panel.example.test',
      emailAdapter: {
        async sendInvitation(input) {
          deliveries.push(input.url);
        },
      },
    });
    const created = await service.createInvitation({
      manager: manager(),
      tenantName: 'Invitation Engine',
      email: 'invite-member@example.test',
      inviteeName: 'Member Invite',
      role: 'MEMBER',
      permissions: ['VISUALIZAR_ORCAMENTOS'],
    });
    const firstToken = new URL(deliveries[0]!).hash.replace(/^#invite=/, '');
    await expect(
      service.accept(firstToken, {
        authSubject: 'auth-invite-member',
        email: 'wrong@example.test',
      }),
    ).resolves.toEqual({ status: 'email_mismatch' });

    await service.resendInvitation({
      manager: manager(),
      invitationId: created.id,
      tenantName: 'Invitation Engine',
    });
    const secondToken = new URL(deliveries[1]!).hash.replace(/^#invite=/, '');
    expect(secondToken).not.toBe(firstToken);
    await expect(service.inspect(firstToken)).resolves.toEqual({ status: 'invalid' });
    await expect(service.inspect(secondToken)).resolves.toMatchObject({
      email: 'invite-member@example.test',
      role: 'MEMBER',
    });
    await database.close();
  });

  it('reports revoked and expired invitations without activating membership', async () => {
    const deliveries: string[] = [];
    const database = createDatabase(databaseUrl!);
    const service = createInvitationService({
      database,
      webOrigin: 'https://panel.example.test',
      emailAdapter: {
        async sendInvitation(input) {
          deliveries.push(input.url);
        },
      },
    });
    const revoked = await service.createInvitation({
      manager: manager(),
      tenantName: 'Invitation Engine',
      email: 'revoked@example.test',
      inviteeName: null,
      role: 'MEMBER',
      permissions: [],
    });
    const revokedToken = new URL(deliveries.at(-1)!).hash.replace(/^#invite=/, '');
    await service.revokeInvitation({ manager: manager(), invitationId: revoked.id });
    await expect(service.inspect(revokedToken)).resolves.toEqual({ status: 'revoked' });

    const expired = await service.createInvitation({
      manager: manager(),
      tenantName: 'Invitation Engine',
      email: 'expired@example.test',
      inviteeName: null,
      role: 'MEMBER',
      permissions: [],
    });
    const expiredToken = new URL(deliveries.at(-1)!).hash.replace(/^#invite=/, '');
    await pool.query(
      `UPDATE tenant_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1`,
      [expired.id],
    );
    await expect(service.inspect(expiredToken)).resolves.toEqual({ status: 'expired' });
    await database.close();
  });

  it('inspects and accepts an invitation through the HTTP contract after Neon sign-up', async () => {
    const deliveries: string[] = [];
    const database = createDatabase(databaseUrl!);
    const service = createInvitationService({
      database,
      webOrigin: 'http://127.0.0.1:5173',
      emailAdapter: {
        async sendInvitation(input) {
          deliveries.push(input.url);
        },
      },
    });
    const invitedEmail = 'route-member-accept@example.test';
    await service.createInvitation({
      manager: manager(),
      tenantName: 'Invitation Engine',
      email: invitedEmail,
      inviteeName: 'Route Member',
      role: 'MEMBER',
      permissions: ['ASSUMIR_CHAT'],
    });
    const token = new URL(deliveries.at(-1)!).hash.replace(/^#invite=/, '');

    const authServer = await startFakeNeonAuth();
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const inspected = await app.inject({
      method: 'POST',
      url: '/api/invitations/inspect',
      headers: { 'content-type': 'application/json' },
      payload: { token },
    });
    expect(inspected.statusCode).toBe(200);
    expect(inspected.json()).toEqual({
      email: invitedEmail,
      inviteeName: 'Route Member',
      tenantName: 'Invitation Engine',
      role: 'MEMBER',
      expiresAt: expect.any(String),
    });

    const signedUp = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
      payload: {
        email: invitedEmail,
        password: 'segredo-teste',
        name: 'Route Member',
      },
    });
    expect(signedUp.statusCode).toBe(200);
    const rawCookie = signedUp.headers['set-cookie'];
    const cookie = (Array.isArray(rawCookie) ? rawCookie : [rawCookie])
      .filter(Boolean)
      .map((value) => String(value).split(';')[0])
      .join('; ');

    // Sem o código, o backend recusa mesmo que a tela de convite seja contornada.
    const refused = await app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { token },
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: 'email_not_verified' });
    const beforeCode = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM memberships
       JOIN admin_identities USING (auth_subject)
       WHERE memberships.tenant_id = $1
         AND lower(admin_identities.email) = lower($2)
         AND memberships.is_active`,
      [tenantId, invitedEmail],
    );
    expect(Number(beforeCode.rows[0]!.count)).toBe(0);

    const sent = await app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/send-verification-otp',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { email: invitedEmail, type: 'email-verification' },
    });
    expect(sent.statusCode).toBe(200);
    const code = authServer.verificationCode(invitedEmail);
    expect(code).toMatch(/^\d{6}$/);
    const verified = await app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/verify-email',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { email: invitedEmail, otp: code },
    });
    expect(verified.statusCode).toBe(200);

    const accepted = await app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { token },
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json()).toMatchObject({
      status: 'accepted',
      tenant: { id: tenantId, role: 'MEMBER' },
    });
    await app.close();
    await authServer.close();
    await database.close();
  });

  it('refuses the panel for an unverified account even with a membership', async () => {
    const email = 'invite-unverified@example.test';
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-invite-unverified', $1, 'Convite Sem Confirmar')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
      [email],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-invite-unverified', 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId],
    );

    const authServer = await startFakeNeonAuth();
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
    const cookie = fakeNeonSessionCookie('auth-invite-unverified');

    const me = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(me.statusCode).toBe(403);
    expect(me.json()).toEqual({ error: 'email_not_verified' });
    const panel = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } });
    expect(panel.statusCode).toBe(403);
    expect(panel.json()).toEqual({ error: 'email_not_verified' });

    const sent = await app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/send-verification-otp',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { email, type: 'email-verification' },
    });
    expect(sent.statusCode).toBe(200);
    const verified = await app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/verify-email',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { email, otp: authServer.verificationCode(email) },
    });
    expect(verified.statusCode).toBe(200);

    const after = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } });
    expect(after.statusCode).toBe(200);
    expect(after.json()).toMatchObject({
      scope: 'TENANT',
      tenant: { id: tenantId, role: 'MEMBER' },
    });

    await app.close();
    await authServer.close();
    await pool.query(`DELETE FROM memberships WHERE auth_subject = 'auth-invite-unverified'`);
  });

  it('marks delivery failure and never creates a membership', async () => {
    const database = createDatabase(databaseUrl!);
    const service = createInvitationService({
      database,
      webOrigin: 'https://panel.example.test',
      emailAdapter: {
        async sendInvitation() {
          throw new Error('delivery failed');
        },
      },
    });
    await expect(
      service.createInvitation({
        manager: manager(),
        tenantName: 'Invitation Engine',
        email: 'failed@example.test',
        inviteeName: null,
        role: 'MEMBER',
        permissions: [],
      }),
    ).rejects.toThrow('delivery failed');
    const invitation = await pool.query<{ delivery_status: string }>(
      `SELECT delivery_status FROM tenant_invitations
       WHERE tenant_id = $1 AND lower(email) = 'failed@example.test'`,
      [tenantId],
    );
    expect(invitation.rows[0]?.delivery_status).toBe('FAILED');
    const membership = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM memberships
       JOIN admin_identities USING (auth_subject)
       WHERE memberships.tenant_id = $1 AND lower(admin_identities.email) = 'failed@example.test' AND memberships.is_active`,
      [tenantId],
    );
    expect(Number(membership.rows[0]!.count)).toBe(0);
    await database.close();
  });
});
