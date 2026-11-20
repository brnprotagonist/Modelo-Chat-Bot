import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'a8888888-8888-4888-8888-888888888888';
const otherTenantId = 'b9999999-9999-4999-8999-999999999999';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const conversationOne = 'a2000000-0000-4000-8000-000000005801';
const conversationTwo = 'a2000000-0000-4000-8000-000000005802';
const allPermissions = [
  'ASSUMIR_CHAT',
  'APROVAR_PAGAMENTOS',
  'VISUALIZAR_ORCAMENTOS',
  'APROVAR_REJEITAR_ORCAMENTOS',
  'GERENCIAR_EQUIPE',
] as const;

async function signIn(app: Awaited<ReturnType<typeof buildApp>>, email: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
    payload: { email, password: 'segredo-teste' },
  });
  expect(response.statusCode).toBe(200);
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw : [raw])
    .filter(Boolean)
    .map((value) => String(value).split(';')[0])
    .join('; ');
}

describe('team settings browser contract', () => {
  it('allows browser preflight for settings mutations', async () => {
    const app = await buildApp({
      databaseUrl: 'postgresql://unused:unused@127.0.0.1:1/unused',
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
    });
    for (const method of ['PUT', 'DELETE']) {
      const response = await app.inject({
        method: 'OPTIONS',
        url: '/api/settings/team/auth-team-member/permissions',
        headers: {
          origin: 'http://127.0.0.1:5173',
          'access-control-request-method': method,
          'access-control-request-headers': 'content-type',
        },
      });
      expect(response.statusCode).toBe(204);
      expect(response.headers['access-control-allow-methods']).toContain(method);
    }
    await app.close();
  });
});

describeWithDatabase('team and settings tracer', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-team-owner', 'team-owner@example.test', 'Owner Equipe'),
       ('auth-team-cross', 'team-cross@example.test', 'Owner Outro Equipe')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-58-team', 'Tenant Equipe'),
       ($2, 'ticket-58-team-other', 'Outro Tenant Equipe')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-team-owner', 'OWNER'),
       ($2, 'auth-team-cross', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
       VALUES ($1, 'phone-ticket58')
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantId],
    );
    const playbook = await pool.query<{ id: string }>(
      `INSERT INTO playbook_versions (
         tenant_id, version, content_markdown, content_sha256, source_refs, published_by, published_at
       ) VALUES ($1, 'v0.4-test', '# Playbook', 'ticket58hash', '["catalog:approved","owner:validation"]'::jsonb, 'pulso-test', now())
       ON CONFLICT (tenant_id, version) DO UPDATE SET version = EXCLUDED.version
       RETURNING id`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO active_playbooks (tenant_id, playbook_version_id)
       VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET playbook_version_id = EXCLUDED.playbook_version_id`,
      [tenantId, playbook.rows[0]!.id],
    );
    for (const [index, conversationId] of [conversationOne, conversationTwo].entries()) {
      const contactId = `a1000000-0000-4000-8000-00000000580${index + 1}`;
      await pool.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO NOTHING`,
        [contactId, tenantId, `55130000580${index + 1}`, `Contato Equipe ${index + 1}`],
      );
      await pool.query(
        `INSERT INTO conversations (id, tenant_id, contact_id, control_state, phone_number_id)
         VALUES ($1, $2, $3, 'AI_ACTIVE', 'phone-ticket58')
         ON CONFLICT (id) DO UPDATE
         SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL`,
        [conversationId, tenantId, contactId],
      );
    }
    authServer = await startFakeNeonAuth();
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(
      `UPDATE membership_permissions
       SET is_active = false
       WHERE tenant_id = $1
         AND auth_subject IN ('auth-team-member', 'auth-team-helper')`,
      [tenantId],
    );
    await pool.query(
      `UPDATE memberships
       SET is_active = false
       WHERE tenant_id = $1
         AND auth_subject IN ('auth-team-member', 'auth-team-helper')
         AND role = 'MEMBER'`,
      [tenantId],
    );
    await pool.query(
      `UPDATE conversations
       SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL
       WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, [conversationOne, conversationTwo]],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('lets the owner invite a member by email with permissions before account creation', async () => {
    const deliveries: Array<{ to: string; url: string }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
      invitationEmailAdapter: {
        async sendInvitation(input) {
          deliveries.push({ to: input.to, url: input.url });
        },
      },
    });
    const ownerCookie = await signIn(app, 'team-owner@example.test');
    const invited = await app.inject({
      method: 'POST',
      url: '/api/settings/invitations',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: {
        email: 'new-team-member@example.test',
        permissions: ['VISUALIZAR_ORCAMENTOS', 'ASSUMIR_CHAT'],
      },
    });
    expect(invited.statusCode).toBe(201);
    expect(invited.json()).toMatchObject({
      email: 'new-team-member@example.test',
      role: 'MEMBER',
      status: 'PENDING',
      permissions: ['ASSUMIR_CHAT', 'VISUALIZAR_ORCAMENTOS'],
    });
    expect(deliveries[0]?.url).toContain('#invite=');
    const settings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: ownerCookie },
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().pendingInvites).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          email: 'new-team-member@example.test',
          permissions: ['ASSUMIR_CHAT', 'VISUALIZAR_ORCAMENTOS'],
        }),
      ]),
    );
    await app.close();
  });

  it('returns a conflict when the identity already belongs to another company and preserves its access', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
    });
    try {
      const owner = await signIn(app, 'team-owner@example.test');
      const otherOwner = await signIn(app, 'team-cross@example.test');
      const response = await app.inject({
        method: 'POST',
        url: '/api/settings/team',
        headers: { cookie: owner, 'content-type': 'application/json' },
        payload: { email: 'team-cross@example.test' },
      });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: 'member_membership_conflict' });
      const me = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: otherOwner },
      });
      expect(me.statusCode).toBe(200);
      expect(me.json().tenant).toMatchObject({ id: otherTenantId, role: 'OWNER' });
      const memberships = await pool.query(
        'SELECT tenant_id,role FROM memberships WHERE auth_subject=$1 AND is_active',
        ['auth-team-cross'],
      );
      expect(memberships.rows).toEqual([{ tenant_id: otherTenantId, role: 'OWNER' }]);
    } finally {
      await app.close();
    }
  });

  it('lets the owner add members, delegate all five permissions, and revokes immediately', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
    });
    const ownerCookie = await signIn(app, 'team-owner@example.test');
    const memberCookie = await signIn(app, 'team-member@example.test');

    const unattached = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: memberCookie },
    });
    expect(unattached.statusCode).toBe(403);
    expect(unattached.json()).toEqual({ error: 'no_membership' });

    const initial = await app.inject({
      method: 'GET',
      url: `/api/settings?tenant_id=${otherTenantId}`,
      headers: { cookie: ownerCookie },
    });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      canManageTeam: true,
      canRequestPlaybookChange: true,
      whatsapp: { connected: true, integrationCount: 1 },
      retention: {
        rawMediaDaysAfterOpportunityClose: 30,
        messagesDaysAfterOpportunityClose: 90,
        commercialMemoryMonthsAfterLastActivity: 12,
        technicalLogsDays: 30,
        criticalAuditMonths: 12,
      },
      playbook: { version: 'v0.4-test', sources: ['catalog:approved', 'owner:validation'] },
      team: [{ authSubject: 'auth-team-owner', role: 'OWNER', permissions: [] }],
    });

    const added = await app.inject({
      method: 'POST',
      url: '/api/settings/team',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { email: 'TEAM-MEMBER@example.test' },
    });
    expect(added.statusCode).toBe(201);
    expect(added.json()).toMatchObject({
      authSubject: 'auth-team-member',
      email: 'team-member@example.test',
      role: 'MEMBER',
      permissions: [],
    });

    const granted = await app.inject({
      method: 'PUT',
      url: '/api/settings/team/auth-team-member/permissions',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { permissions: allPermissions },
    });
    expect(granted.statusCode).toBe(200);
    expect(granted.json().permissions).toEqual([...allPermissions].sort());

    const memberMe = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: memberCookie },
    });
    expect(memberMe.statusCode).toBe(200);
    expect(memberMe.json().tenant).toMatchObject({ id: tenantId, role: 'MEMBER' });

    await app.close();
  });

  it('lets a delegated team manager manage members but never the owner or another tenant', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
    });
    const ownerCookie = await signIn(app, 'team-owner@example.test');
    const memberCookie = await signIn(app, 'team-member@example.test');
    const helperCookie = await signIn(app, 'team-helper@example.test');
    const crossCookie = await signIn(app, 'team-cross@example.test');

    const memberSync = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: memberCookie },
    });
    expect(memberSync.statusCode).toBe(403);
    expect(memberSync.json()).toEqual({ error: 'no_membership' });
    const ensureMember = await app.inject({
      method: 'POST',
      url: '/api/settings/team',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { email: 'team-member@example.test' },
    });
    expect(ensureMember.statusCode).toBe(201);
    const ensureManager = await app.inject({
      method: 'PUT',
      url: '/api/settings/team/auth-team-member/permissions',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { permissions: ['GERENCIAR_EQUIPE'] },
    });
    expect(ensureManager.statusCode).toBe(200);

    const helperUnattached = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: helperCookie },
    });
    expect(helperUnattached.statusCode).toBe(403);

    const helper = await app.inject({
      method: 'POST',
      url: '/api/settings/team',
      headers: { cookie: memberCookie, 'content-type': 'application/json' },
      payload: { email: 'team-helper@example.test' },
    });
    expect(helper.statusCode).toBe(201);

    const helperPermissions = await app.inject({
      method: 'PUT',
      url: '/api/settings/team/auth-team-helper/permissions',
      headers: { cookie: memberCookie, 'content-type': 'application/json' },
      payload: { permissions: ['VISUALIZAR_ORCAMENTOS'] },
    });
    expect(helperPermissions.statusCode).toBe(200);
    expect(helperPermissions.json().permissions).toEqual(['VISUALIZAR_ORCAMENTOS']);

    const alterOwner = await app.inject({
      method: 'PUT',
      url: '/api/settings/team/auth-team-owner/permissions',
      headers: { cookie: memberCookie, 'content-type': 'application/json' },
      payload: { permissions: [] },
    });
    expect(alterOwner.statusCode).toBe(403);
    expect(alterOwner.json()).toEqual({ error: 'protected_owner' });

    const removeOwner = await app.inject({
      method: 'DELETE',
      url: '/api/settings/team/auth-team-owner',
      headers: { cookie: memberCookie },
    });
    expect(removeOwner.statusCode).toBe(403);
    expect(removeOwner.json()).toEqual({ error: 'protected_owner' });

    const crossTenant = await app.inject({
      method: 'GET',
      url: `/api/settings?tenant_id=${tenantId}`,
      headers: { cookie: crossCookie },
    });
    expect(crossTenant.statusCode).toBe(200);
    expect(crossTenant.json()).toMatchObject({
      whatsapp: { connected: false, integrationCount: 0 },
      playbook: null,
      team: [{ authSubject: 'auth-team-cross', role: 'OWNER' }],
    });
    expect(crossTenant.json().team).not.toContainEqual(
      expect.objectContaining({ authSubject: 'auth-team-owner' }),
    );

    const removeHelper = await app.inject({
      method: 'DELETE',
      url: '/api/settings/team/auth-team-helper',
      headers: { cookie: memberCookie },
    });
    expect(removeHelper.statusCode).toBe(204);

    const helperAfterRevoke = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: helperCookie },
    });
    expect(helperAfterRevoke.statusCode).toBe(403);
    expect(helperAfterRevoke.json()).toEqual({ error: 'no_membership' });
    await app.close();
  });

  it('shows tenant configuration and keeps Playbook change requests owner-only', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
    });
    const ownerCookie = await signIn(app, 'team-owner@example.test');
    const memberCookie = await signIn(app, 'team-member@example.test');
    const helperCookie = await signIn(app, 'team-helper@example.test');

    const memberSync = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: memberCookie },
    });
    expect(memberSync.statusCode).toBe(403);
    const helperSync = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: helperCookie },
    });
    expect(helperSync.statusCode).toBe(403);
    const addedMember = await app.inject({
      method: 'POST',
      url: '/api/settings/team',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { email: 'team-member@example.test' },
    });
    expect(addedMember.statusCode).toBe(201);

    const memberSettings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: memberCookie },
    });
    expect(memberSettings.statusCode).toBe(200);
    expect(memberSettings.json()).toMatchObject({
      canManageTeam: false,
      canRequestPlaybookChange: false,
      whatsapp: { connected: true, integrationCount: 1 },
      playbook: { version: 'v0.4-test' },
      team: [],
    });

    const unauthorizedTeamChange = await app.inject({
      method: 'POST',
      url: '/api/settings/team',
      headers: { cookie: memberCookie, 'content-type': 'application/json' },
      payload: { email: 'team-helper@example.test' },
    });
    expect(unauthorizedTeamChange.statusCode).toBe(403);
    expect(unauthorizedTeamChange.json()).toEqual({ error: 'missing_permission' });

    const requested = await app.inject({
      method: 'POST',
      url: '/api/settings/playbook/change-request',
      headers: { cookie: ownerCookie },
    });
    expect(requested.statusCode).toBe(201);
    expect(requested.json()).toMatchObject({ status: 'REQUESTED' });
    expect(typeof requested.json().requestedAt).toBe('string');

    const settings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: ownerCookie },
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().playbook).toMatchObject({
      version: 'v0.4-test',
      sources: ['catalog:approved', 'owner:validation'],
      lastChangeRequestAt: requested.json().requestedAt,
    });

    const memberRequest = await app.inject({
      method: 'POST',
      url: '/api/settings/playbook/change-request',
      headers: { cookie: memberCookie },
    });
    expect(memberRequest.statusCode).toBe(403);
    expect(memberRequest.json()).toEqual({ error: 'missing_permission' });
    await app.close();
  });

  it('tells every member whether billing is enabled on this environment', async () => {
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, 'auth-team-member', 'MEMBER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'MEMBER', is_active = true`,
      [tenantId],
    );
    const base = {
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'team-app-secret',
      metaWebhookVerifyToken: 'team-verify-token',
    };
    const disabled = await buildApp(base);
    const disabledCookie = await signIn(disabled, 'team-member@example.test');
    const disabledSettings = await disabled.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: disabledCookie },
    });
    expect(disabledSettings.statusCode).toBe(200);
    expect(disabledSettings.json().billingEnabled).toBe(false);
    await disabled.close();

    const enabled = await buildApp({ ...base, billingEnabled: true });
    const enabledCookie = await signIn(enabled, 'team-member@example.test');
    const enabledSettings = await enabled.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: enabledCookie },
    });
    expect(enabledSettings.statusCode).toBe(200);
    expect(enabledSettings.json().billingEnabled).toBe(true);
    await enabled.close();
  });
});
