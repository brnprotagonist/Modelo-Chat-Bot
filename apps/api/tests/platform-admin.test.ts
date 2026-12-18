import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'c1000000-0000-4000-8000-000000000001';
const tenantB = 'c2000000-0000-4000-8000-000000000002';
const tenantOwned = 'c2000000-0000-4000-8000-000000000003';
const supportCookie = fakeNeonSessionCookie('auth-platform-admin');
const metricQuery = '?from=2000-01-01T00%3A00%3A00.000Z&to=2100-01-01T00%3A00%3A00.000Z';

describeWithDatabase('platform admin support', () => {
  const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const inviteDeliveries: Array<{ to: string; url: string }> = [];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES
        ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
        ('auth-platform-owner-a', 'owner-a@example.test', 'Owner A'),
        ('auth-platform-owner-b', 'owner-b@example.test', 'Owner B')
      ON CONFLICT (auth_subject) DO UPDATE
      SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`);
    await pool.query(`INSERT INTO platform_admins (auth_subject, is_active)
      VALUES ('auth-platform-admin', true)
      ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
        ($1, 'support-tenant-a', 'Support Tenant A'),
        ($2, 'support-tenant-b', 'Support Tenant B')
       ON CONFLICT (id) DO UPDATE
       SET slug = EXCLUDED.slug, name = EXCLUDED.name, operational_status = 'ACTIVE'`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
        ($1, 'auth-platform-owner-a', 'OWNER', true),
        ($2, 'auth-platform-owner-b', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE
       SET role = 'OWNER', is_active = true`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES
        ($1, 'phone-support-a'),
        ($2, 'phone-support-b-1'),
        ($2, 'phone-support-b-2')
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
        ('c3000000-0000-4000-8000-000000000001', $1, '5513000001001', 'Contato Tenant A'),
        ('c3000000-0000-4000-8000-000000000002', $2, '5513000002001', 'Contato Tenant B Um'),
        ('c3000000-0000-4000-8000-000000000003', $2, '5513000002002', 'Contato Tenant B Dois')
       ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id) VALUES
        ('c4000000-0000-4000-8000-000000000001', $1, 'c3000000-0000-4000-8000-000000000001', 'phone-support-a'),
        ('c4000000-0000-4000-8000-000000000002', $2, 'c3000000-0000-4000-8000-000000000002', 'phone-support-b-1'),
        ('c4000000-0000-4000-8000-000000000003', $2, 'c3000000-0000-4000-8000-000000000003', 'phone-support-b-2')
       ON CONFLICT (id) DO NOTHING`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES
        ($1, 'c4000000-0000-4000-8000-000000000001', 'support-a-message', 'INBOUND', 'text', 'Mensagem A', now()),
        ($2, 'c4000000-0000-4000-8000-000000000002', 'support-b-message-1', 'INBOUND', 'text', 'Mensagem B1', now()),
        ($2, 'c4000000-0000-4000-8000-000000000003', 'support-b-message-2', 'INBOUND', 'text', 'Mensagem B2', now())
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantA, tenantB],
    );

    await pool.query(
      "INSERT INTO tenants (id, slug, name) VALUES ($1, 'support-platform-owned', 'Empresa do fundador') ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, operational_status = 'ACTIVE'",
      [tenantOwned],
    );
    await pool.query(
      "INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES ($1, 'auth-platform-admin', 'OWNER', true) ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true",
      [tenantOwned],
    );
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      assistantDraftEnabled: true,
      assistantCatalogEnabled: true,
      invitationEmailAdapter: {
        async sendInvitation(input) {
          inviteDeliveries.push({ to: input.to, url: input.url });
        },
      },
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await authServer.close();
    await pool.end();
  });

  it('creates a tenant with a pending owner invitation but no owner membership', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/platform/tenants',
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: {
        name: 'Cliente Novo Platform',
        ownerName: 'Maria Silva',
        ownerEmail: 'maria-platform@example.test',
      },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      tenant: { name: 'Cliente Novo Platform', operationalStatus: 'ACTIVE' },
      ownerInvite: { email: 'maria-platform@example.test', status: 'PENDING' },
    });
    expect(inviteDeliveries.at(-1)?.to).toBe('maria-platform@example.test');
    expect(inviteDeliveries.at(-1)?.url).toContain('#invite=');
    const membership = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM memberships
       JOIN admin_identities USING (auth_subject)
       WHERE lower(admin_identities.email) = 'maria-platform@example.test' AND memberships.is_active`,
    );
    expect(Number(membership.rows[0]!.count)).toBe(0);
  });

  it('lists platform tenants and blocks a normal owner from the catalog', async () => {
    const platform = await app.inject({
      method: 'GET',
      url: '/api/platform/tenants',
      headers: { cookie: supportCookie },
    });
    expect(platform.statusCode).toBe(200);
    expect(platform.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: tenantA,
          name: 'Support Tenant A',
          operationalStatus: 'ACTIVE',
          whatsappState: 'connected',
          whatsappConnected: true,
        }),
        expect.objectContaining({
          id: tenantB,
          name: 'Support Tenant B',
          operationalStatus: 'ACTIVE',
          whatsappState: 'connected',
          whatsappConnected: true,
        }),
        // Sem integração, o estado fino é `never` e o booleano antigo segue falso.
        expect.objectContaining({
          id: tenantOwned,
          whatsappState: 'never',
          whatsappConnected: false,
        }),
      ]),
    );

    const owner = await app.inject({
      method: 'GET',
      url: '/api/platform/tenants',
      headers: { cookie: fakeNeonSessionCookie('auth-daniel') },
    });
    expect(owner.statusCode).toBe(403);
    expect(owner.json()).toEqual({ error: 'platform_admin_required' });
  });

  it('returns platform-support session scope only for the selected tenant', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: supportCookie, 'x-pulso-support-tenant': tenantA },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      scope: 'PLATFORM_SUPPORT',
      tenant: { id: tenantA, name: 'Support Tenant A', role: 'PLATFORM_ADMIN' },
    });
  });

  it('gives platform admin OWNER access only in the tenant they own', async () => {
    const ownedHeaders = { cookie: supportCookie, 'x-pulso-support-tenant': tenantOwned };
    const platform = await app.inject({ url: '/api/me', headers: { cookie: supportCookie } });
    expect(platform.json()).toMatchObject({ scope: 'PLATFORM', tenant: null });

    const ownSession = await app.inject({ url: '/api/me', headers: ownedHeaders });
    expect(ownSession.statusCode).toBe(200);
    expect(ownSession.json()).toMatchObject({
      scope: 'TENANT',
      platformAdminAccess: true,
      tenant: { id: tenantOwned, role: 'OWNER' },
    });

    const draft = await app.inject({ url: '/api/settings/assistant', headers: ownedHeaders });
    expect(draft.statusCode).toBe(200);
    expect(draft.json()).toMatchObject({ enabled: true, canEdit: true });

    const catalog = await app.inject({
      url: '/api/settings/assistant/catalog',
      headers: ownedHeaders,
    });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json()).toMatchObject({ version: 0, canEdit: true, entries: [] });

    const published = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant/catalog',
      headers: ownedHeaders,
      payload: {
        expectedVersion: 0,
        confirmed: true,
        entries: [{ kind: 'SERVICE', name: 'depilação a laser', priceCents: 15000, chargedBy: '' }],
      },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json().version).toBe(1);

    const outside = { cookie: supportCookie, 'x-pulso-support-tenant': tenantA };
    const support = await app.inject({ url: '/api/me', headers: outside });
    expect(support.json()).toMatchObject({
      scope: 'PLATFORM_SUPPORT',
      tenant: { id: tenantA, role: 'PLATFORM_ADMIN' },
    });
    const denied = await app.inject({ url: '/api/settings/assistant', headers: outside });
    expect(denied.statusCode).toBe(403);

    const restoredPlatform = await app.inject({
      url: '/api/me',
      headers: { cookie: supportCookie },
    });
    expect(restoredPlatform.json().scope).toBe('PLATFORM');
  });

  it('keeps conversations, settings and metrics pinned to the selected support tenant', async () => {
    const aHeaders = { cookie: supportCookie, 'x-pulso-support-tenant': tenantA };
    const bHeaders = { cookie: supportCookie, 'x-pulso-support-tenant': tenantB };

    const conversationsA = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: aHeaders,
    });
    expect(conversationsA.statusCode).toBe(200);
    expect(JSON.stringify(conversationsA.json())).toContain('Contato Tenant A');
    expect(JSON.stringify(conversationsA.json())).not.toContain('Contato Tenant B');

    const settingsA = await app.inject({ method: 'GET', url: '/api/settings', headers: aHeaders });
    expect(settingsA.statusCode).toBe(200);
    expect(settingsA.json().whatsapp.integrationCount).toBe(1);

    const metricsA = await app.inject({
      method: 'GET',
      url: `/api/metrics${metricQuery}`,
      headers: aHeaders,
    });
    expect(metricsA.statusCode).toBe(200);
    expect(metricsA.json().customersServed).toBe(1);

    const conversationsB = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: bHeaders,
    });
    expect(conversationsB.statusCode).toBe(200);
    expect(JSON.stringify(conversationsB.json())).toContain('Contato Tenant B Um');
    expect(JSON.stringify(conversationsB.json())).not.toContain('Contato Tenant A');

    const settingsB = await app.inject({ method: 'GET', url: '/api/settings', headers: bHeaders });
    expect(settingsB.statusCode).toBe(200);
    expect(settingsB.json().whatsapp.integrationCount).toBe(2);

    const metricsB = await app.inject({
      method: 'GET',
      url: `/api/metrics${metricQuery}`,
      headers: bHeaders,
    });
    expect(metricsB.statusCode).toBe(200);
    expect(metricsB.json().customersServed).toBe(2);
  });

  it('suspends tenant operations while keeping support read access and allows reactivation', async () => {
    const suspend = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/suspend`,
      headers: { cookie: supportCookie },
    });
    expect(suspend.statusCode).toBe(200);
    expect(suspend.json()).toMatchObject({ id: tenantA, operationalStatus: 'SUSPENDED' });

    const ownerSession = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: fakeNeonSessionCookie('auth-platform-owner-a') },
    });
    expect(ownerSession.statusCode).toBe(200);
    expect(ownerSession.json()).toMatchObject({
      scope: 'TENANT',
      tenant: { id: tenantA, operationalStatus: 'SUSPENDED' },
    });

    const ownerConversations = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie: fakeNeonSessionCookie('auth-platform-owner-a') },
    });
    expect(ownerConversations.statusCode).toBe(423);
    expect(ownerConversations.json()).toEqual({ error: 'tenant_suspended' });

    const supportRead = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie: supportCookie, 'x-pulso-support-tenant': tenantA },
    });
    expect(supportRead.statusCode).toBe(200);

    const supportCommercialWrite = await app.inject({
      method: 'POST',
      url: '/api/quote-requests/c4000000-0000-4000-8000-000000000001/approve',
      headers: {
        cookie: supportCookie,
        'x-pulso-support-tenant': tenantA,
        'content-type': 'application/json',
      },
      payload: { valueType: 'FINAL', amountCents: 10000 },
    });
    expect(supportCommercialWrite.statusCode).toBe(423);
    expect(supportCommercialWrite.json()).toEqual({ error: 'tenant_suspended' });

    const reactivate = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/reactivate`,
      headers: { cookie: supportCookie },
    });
    expect(reactivate.statusCode).toBe(200);
    expect(reactivate.json()).toMatchObject({ id: tenantA, operationalStatus: 'ACTIVE' });

    const ownerAfter = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie: fakeNeonSessionCookie('auth-platform-owner-a') },
    });
    expect(ownerAfter.statusCode).toBe(200);

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1
         AND actor_auth_subject = 'auth-platform-admin'
         AND action IN ('TENANT_SUSPENDED', 'TENANT_REACTIVATED')
       ORDER BY created_at`,
      [tenantA],
    );
    expect(audit.rows).toEqual([{ action: 'TENANT_SUSPENDED' }, { action: 'TENANT_REACTIVATED' }]);
  });

  it('audits entering and exiting support with the real platform identity', async () => {
    const enter = await app.inject({
      method: 'POST',
      url: `/api/platform/support/${tenantA}/enter`,
      headers: { cookie: supportCookie },
    });
    expect(enter.statusCode).toBe(204);
    const exit = await app.inject({
      method: 'POST',
      url: `/api/platform/support/${tenantA}/exit`,
      headers: { cookie: supportCookie },
    });
    expect(exit.statusCode).toBe(204);

    const events = await pool.query<{
      action: string;
      actor_scope: string;
      actor_auth_subject: string;
    }>(
      `SELECT action, actor_scope, actor_auth_subject
       FROM audit_events
       WHERE tenant_id = $1
         AND actor_auth_subject = 'auth-platform-admin'
         AND action IN ('PLATFORM_SUPPORT_ENTERED', 'PLATFORM_SUPPORT_EXITED')
       ORDER BY created_at`,
      [tenantA],
    );
    expect(events.rows).toEqual([
      {
        action: 'PLATFORM_SUPPORT_ENTERED',
        actor_scope: 'PLATFORM',
        actor_auth_subject: 'auth-platform-admin',
      },
      {
        action: 'PLATFORM_SUPPORT_EXITED',
        actor_scope: 'PLATFORM',
        actor_auth_subject: 'auth-platform-admin',
      },
    ]);
  });

  it('lets only the platform admin toggle an exemption and audits each real change', async () => {
    const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
    const before = await pool.query(
      `DELETE FROM audit_events
       WHERE tenant_id = $1 AND action LIKE 'tenant.billing_exemption.%'`,
      [tenantA],
    );
    expect(before.rowCount).toBe(0);

    const ownerAttempt = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: { exempt: true },
    });
    expect(ownerAttempt.statusCode).toBe(403);
    expect(ownerAttempt.json()).toEqual({ error: 'platform_admin_required' });

    const anonymous = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { 'content-type': 'application/json' },
      payload: { exempt: true },
    });
    expect(anonymous.statusCode).toBe(401);

    const invalid = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: 'sim' },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: 'invalid_billing_exemption' });

    const missing = await app.inject({
      method: 'POST',
      url: '/api/platform/tenants/c9000000-0000-4000-8000-000000000009/billing-exemption',
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: true },
    });
    expect(missing.statusCode).toBe(404);

    const enabled = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: true },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toMatchObject({ id: tenantA, billingExempt: true });

    // O painel da empresa recebe o fato que sustenta "Teste grátis sem prazo".
    const progress = await app.inject({
      url: '/api/setup-assistant',
      headers: { cookie: ownerCookie },
    });
    expect(progress.statusCode).toBe(200);
    expect(progress.json()).toMatchObject({
      facts: {
        subscriptionAllowsAi: true,
        trial: { exempt: true, active: true, expired: false },
      },
    });

    const repeated = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: true },
    });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toMatchObject({ billingExempt: true });

    const audit = await pool.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 AND action LIKE 'tenant.billing_exemption.%'`,
      [tenantA],
    );
    expect(audit.rows).toEqual([
      { action: 'tenant.billing_exemption.enabled', actor_auth_subject: 'auth-platform-admin' },
    ]);

    const disabled = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(disabled.json()).toMatchObject({ id: tenantA, billingExempt: false });

    const afterDisable = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1 AND action LIKE 'tenant.billing_exemption.%'
       ORDER BY created_at`,
      [tenantA],
    );
    expect(afterDisable.rows.map((row) => row.action)).toEqual([
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled',
    ]);
  });

  it('returns the derived billing state in the platform list and tenant responses', async () => {
    try {
      // Teste em andamento: faltam 5 dias dos 7.
      await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [tenantA]);
      await pool.query(
        `UPDATE tenants
         SET billing_exempt = false, billing_exempt_grace_ends_at = NULL,
             trial_eligible = true, trial_started_at = now() - interval '2 days'
         WHERE id = $1`,
        [tenantA],
      );

      const listed = await app.inject({
        url: '/api/platform/tenants',
        headers: { cookie: supportCookie },
      });
      expect(listed.statusCode).toBe(200);
      const tenants = listed.json() as Array<{
        id: string;
        billingExempt: boolean;
        billing: { state: string; daysLeft: number | null; graceEndsAt: string | null };
      }>;
      expect(tenants.find((tenant) => tenant.id === tenantA)).toMatchObject({
        billingExempt: false,
        billing: { state: 'trial', daysLeft: 5, graceEndsAt: null },
      });

      // O objeto único devolvido pelas ações de empresa carrega o mesmo estado.
      const exempted = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/billing-exemption`,
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { exempt: true },
      });
      expect(exempted.statusCode).toBe(200);
      expect(exempted.json()).toMatchObject({
        id: tenantA,
        billingExempt: true,
        billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
      });

      // Remover a isenção abre a tolerância: pendente com 5 dias e fim datado.
      // O teste já venceu, para a tolerância ser o fato que segura a IA.
      await pool.query(
        `UPDATE tenants SET trial_started_at = now() - interval '30 days' WHERE id = $1`,
        [tenantA],
      );
      const removed = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/billing-exemption`,
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { exempt: false },
      });
      expect(removed.statusCode).toBe(200);
      const removedBody = removed.json() as {
        billing: { state: string; daysLeft: number | null; graceEndsAt: string | null };
      };
      expect(removedBody.billing.state).toBe('pending');
      expect(removedBody.billing.daysLeft).toBe(5);
      expect(removedBody.billing.graceEndsAt).not.toBeNull();
      const stored = await pool.query<{ billing_exempt_grace_ends_at: Date }>(
        `SELECT billing_exempt_grace_ends_at FROM tenants WHERE id = $1`,
        [tenantA],
      );
      expect(removedBody.billing.graceEndsAt).toBe(
        stored.rows[0]!.billing_exempt_grace_ends_at.toISOString(),
      );

      const listedPending = await app.inject({
        url: '/api/platform/tenants',
        headers: { cookie: supportCookie },
      });
      const pendingTenants = listedPending.json() as Array<{
        id: string;
        billing: { state: string; daysLeft: number | null; graceEndsAt: string | null };
      }>;
      expect(pendingTenants.find((tenant) => tenant.id === tenantA)?.billing).toEqual(
        removedBody.billing,
      );
    } finally {
      await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [tenantA]);
      await pool.query(
        `UPDATE tenants
         SET billing_exempt = false, billing_exempt_grace_ends_at = NULL,
             trial_eligible = false, trial_started_at = NULL
         WHERE id = $1`,
        [tenantA],
      );
    }
  });

  it('keeps an exempt company blocked while it is suspended', async () => {
    const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
    const enabled = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: true },
    });
    expect(enabled.statusCode).toBe(200);

    const suspend = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/suspend`,
      headers: { cookie: supportCookie },
    });
    expect(suspend.statusCode).toBe(200);

    const blocked = await app.inject({
      url: '/api/setup-assistant',
      headers: { cookie: ownerCookie },
    });
    expect(blocked.statusCode).toBe(423);
    expect(blocked.json()).toEqual({ error: 'tenant_suspended' });

    const reactivate = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/reactivate`,
      headers: { cookie: supportCookie },
    });
    expect(reactivate.statusCode).toBe(200);

    const removed = await app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenantA}/billing-exemption`,
      headers: { cookie: supportCookie, 'content-type': 'application/json' },
      payload: { exempt: false },
    });
    expect(removed.statusCode).toBe(200);
  });

  it('creates companies with each billing choice, a segment and the owner whatsapp', async () => {
    const headers = { cookie: supportCookie, 'content-type': 'application/json' };
    const create = (payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: '/api/platform/tenants', headers, payload });

    const trial = await create({
      name: 'Empresa F2 Teste',
      ownerName: 'Dona Teste',
      ownerEmail: 'dona-teste-f2@example.test',
      segment: ' Clínica de estética ',
      ownerWhatsapp: '(11) 98765-4321',
      billingChoice: 'trial',
    });
    expect(trial.statusCode).toBe(201);
    expect(trial.json()).toMatchObject({
      tenant: {
        segment: 'Clínica de estética',
        ownerWhatsapp: '+5511987654321',
        billingExempt: false,
        billing: { state: 'trial', daysLeft: 7, graceEndsAt: null },
      },
    });
    const trialRow = await pool.query<{ trial_eligible: boolean; billing_exempt: boolean }>(
      `SELECT trial_eligible, billing_exempt FROM tenants WHERE id = $1`,
      [trial.json().tenant.id],
    );
    expect(trialRow.rows[0]).toEqual({ trial_eligible: true, billing_exempt: false });

    const normal = await create({
      name: 'Empresa F2 Normal',
      ownerName: 'Don Normal',
      ownerEmail: 'don-normal-f2@example.test',
      billingChoice: 'normal',
    });
    expect(normal.statusCode).toBe(201);
    expect(normal.json()).toMatchObject({
      tenant: {
        segment: null,
        ownerWhatsapp: null,
        billingExempt: false,
        billing: { state: 'normal', daysLeft: null, graceEndsAt: null },
      },
    });

    // O corpo antigo, só com os três campos, segue criando cobrança normal.
    const legacy = await create({
      name: 'Empresa F2 Legada',
      ownerName: 'Dona Legada',
      ownerEmail: 'dona-legada-f2@example.test',
    });
    expect(legacy.statusCode).toBe(201);
    expect(legacy.json()).toMatchObject({
      tenant: { billing: { state: 'normal', daysLeft: null, graceEndsAt: null } },
    });

    const exempt = await create({
      name: 'Empresa F2 Isenta',
      ownerName: 'Dona Isenta',
      ownerEmail: 'dona-isenta-f2@example.test',
      ownerWhatsapp: '+55 21 98765-0000',
      billingChoice: 'exempt',
    });
    expect(exempt.statusCode).toBe(201);
    expect(exempt.json()).toMatchObject({
      tenant: {
        ownerWhatsapp: '+5521987650000',
        billingExempt: true,
        billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
      },
    });
    const exemptRow = await pool.query<{
      trial_eligible: boolean;
      billing_exempt: boolean;
      billing_exempt_changed_at: Date | null;
      billing_exempt_changed_by: string | null;
    }>(
      `SELECT trial_eligible, billing_exempt, billing_exempt_changed_at, billing_exempt_changed_by
       FROM tenants WHERE id = $1`,
      [exempt.json().tenant.id],
    );
    expect(exemptRow.rows[0]).toMatchObject({
      trial_eligible: false,
      billing_exempt: true,
      billing_exempt_changed_by: 'auth-platform-admin',
    });
    expect(exemptRow.rows[0]!.billing_exempt_changed_at).not.toBeNull();
    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1`,
      [exempt.json().tenant.id],
    );
    expect(audit.rows).toEqual([{ action: 'tenant.billing_exemption.enabled' }]);

    const listed = await app.inject({
      url: '/api/platform/tenants',
      headers: { cookie: supportCookie },
    });
    const listedTenants = listed.json() as Array<{
      id: string;
      segment: string | null;
      ownerWhatsapp: string | null;
      billing: { state: string };
    }>;
    expect(listedTenants.find((tenant) => tenant.id === trial.json().tenant.id)).toMatchObject({
      segment: 'Clínica de estética',
      ownerWhatsapp: '+5511987654321',
      billing: { state: 'trial' },
    });

    const longSegment = await create({
      name: 'Empresa F2 Segmento Longo',
      ownerName: 'Don Longo',
      ownerEmail: 'don-longo-f2@example.test',
      segment: 'a'.repeat(61),
    });
    expect(longSegment.statusCode).toBe(400);
    expect(longSegment.json()).toEqual({ error: 'invalid_platform_tenant' });

    const badWhatsapp = await create({
      name: 'Empresa F2 WhatsApp Ruim',
      ownerName: 'Dona Ruim',
      ownerEmail: 'dona-ruim-f2@example.test',
      ownerWhatsapp: '(10) 98765-4321',
    });
    expect(badWhatsapp.statusCode).toBe(400);
    expect(badWhatsapp.json()).toEqual({ error: 'invalid_platform_tenant' });

    const badChoice = await create({
      name: 'Empresa F2 Cobrança Ruim',
      ownerName: 'Don Ruim',
      ownerEmail: 'don-ruim-f2@example.test',
      billingChoice: 'gratis',
    });
    expect(badChoice.statusCode).toBe(400);
    expect(badChoice.json()).toEqual({ error: 'invalid_platform_tenant' });
  });

  it('lets the platform admin update and clear the segment, and denies other users', async () => {
    const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
    try {
      const denied = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/segment`,
        headers: { cookie: ownerCookie, 'content-type': 'application/json' },
        payload: { segment: 'Clínica' },
      });
      expect(denied.statusCode).toBe(403);
      expect(denied.json()).toEqual({ error: 'platform_admin_required' });

      const anonymous = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/segment`,
        headers: { 'content-type': 'application/json' },
        payload: { segment: 'Clínica' },
      });
      expect(anonymous.statusCode).toBe(401);

      const set = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/segment`,
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { segment: ' Clínica de estética ' },
      });
      expect(set.statusCode).toBe(200);
      expect(set.json()).toMatchObject({ id: tenantA, segment: 'Clínica de estética' });

      const invalid = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/segment`,
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { segment: 'a'.repeat(61) },
      });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json()).toEqual({ error: 'invalid_segment' });

      const cleared = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/segment`,
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { segment: null },
      });
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json()).toMatchObject({ id: tenantA, segment: null });

      const emptied = await app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenantA}/segment`,
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { segment: '   ' },
      });
      expect(emptied.statusCode).toBe(200);
      expect(emptied.json()).toMatchObject({ id: tenantA, segment: null });

      const missing = await app.inject({
        method: 'POST',
        url: '/api/platform/tenants/c9000000-0000-4000-8000-000000000009/segment',
        headers: { cookie: supportCookie, 'content-type': 'application/json' },
        payload: { segment: 'Clínica' },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: 'tenant_not_found' });
    } finally {
      await pool.query(`UPDATE tenants SET segment = NULL WHERE id = $1`, [tenantA]);
    }
  });
});
