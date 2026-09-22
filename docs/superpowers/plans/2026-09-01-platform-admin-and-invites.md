# Platform Admin and Email Invites Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add one global Pulso `PLATFORM_ADMIN`, audited full-support access to any tenant, email invitations for OWNER/MEMBER onboarding, and tenant suspension without weakening tenant isolation.

**Architecture:** Keep Neon Managed Better Auth as the identity provider and PostgreSQL as the authorization source. Add global platform authority outside `memberships`, capability-style invitation tokens stored only as SHA-256 hashes, and explicit support context guarded by both API authorization and RLS. Reuse the current tenant panel in support mode instead of building a second operational panel.

**Tech Stack:** TypeScript, Fastify 5, React 19 + Vite, PostgreSQL/Neon with forced RLS, Neon Managed Better Auth, native `fetch` for Resend, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-09-01-platform-admin-and-invites-design.md`

## Global Constraints

- `PLATFORM_ADMIN` is global Pulso authority, not a tenant membership.
- The first MVP permits exactly one active `PLATFORM_ADMIN`.
- OWNER and MEMBER never choose their tenant from the browser.
- Support mode never impersonates the OWNER and must preserve the real platform-admin identity in audit events.
- Every support query remains constrained to exactly one selected tenant by RLS.
- Invitation tokens are one-use, expire after 7 days, and only SHA-256 hashes are stored.
- Passwords go only through Neon Managed Better Auth, never through Pulso domain endpoints or database tables.
- Resend is only the invitation transport. Use native `fetch`; do not add the Resend SDK.
- Failed email delivery never activates a membership.
- A user can have at most one active tenant membership in this MVP.
- A tenant can have at most one active OWNER in this MVP.
- A suspended tenant keeps its data but cannot produce new commercial outbound messages.
- `SALES_WORKER_ENABLED=false` remains the default and this plan does not authorize real Robinson traffic, deploy, merge, or go-live.
- Preserve the existing six tenant-panel areas and existing mobile behavior.

---

### Task 1: Add the platform, invitation, suspension, and support security schema

**Files:**
- Create: `packages/database/migrations/0013_platform_admin_invites.sql`
- Create: `packages/database/src/principal.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/src/settings.ts`
- Modify: `packages/database/src/opportunities.ts`
- Modify: `packages/database/src/metrics.ts`
- Modify: `packages/database/src/privacy.ts`
- Test: `packages/database/tests/tenant-isolation.test.ts`

**Interfaces:**
- Produces: `ActorScope = 'TENANT' | 'PLATFORM_SUPPORT'`.
- Produces: `setTenantPrincipal(client, authSubject, tenantId, scope)` which sets `app.auth_subject`, `app.tenant_id`, `app.platform_support`, and clears platform-catalog mode transaction-locally.
- Produces: `setPlatformPrincipal(client, authSubject)` which enables platform-catalog mode without selecting a tenant.
- Produces SQL helpers `app_is_platform_admin()`, `app_platform_catalog()`, and `app_platform_supports_tenant(uuid)` for RLS.
- Existing database methods keep their current parameters and gain an optional final `scope: ActorScope = 'TENANT'` only where called from authenticated tenant-panel routes.

- [ ] **Step 1: Write the failing isolation test for global authority and one-tenant support**

Add cases to `packages/database/tests/tenant-isolation.test.ts` that seed one platform admin and two tenants, then prove normal membership isolation and the support helper separately:

```ts
it('recognizes one platform admin without creating tenant memberships', async () => {
  const db = createDatabase(databaseUrl!);
  await expect(db.isPlatformAdmin('auth-platform-admin')).resolves.toBe(true);
  await expect(db.listVisibleTenants('auth-platform-admin')).resolves.toEqual([]);
  await db.close();
});

it('support context is limited to the selected tenant', async () => {
  const db = createDatabase(databaseUrl!);
  const tenant = await db.getPlatformTenant('auth-platform-admin', '11111111-1111-4111-8111-111111111111');
  expect(tenant?.slug).toBe('robinson-robinson');
  await expect(
    db.listConversations('auth-platform-admin', tenant!.id, 'PLATFORM_SUPPORT'),
  ).resolves.toEqual(expect.any(Array));
  await db.close();
});
```

Seed `auth-platform-admin` into `admin_identities` and `platform_admins`, but do not create a membership for it.

- [ ] **Step 2: Run the database test and confirm the missing schema/API failure**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run packages/database/tests/tenant-isolation.test.ts
```

Expected: FAIL because `platform_admins`, `isPlatformAdmin`, `getPlatformTenant`, and `PLATFORM_SUPPORT` do not exist.

- [ ] **Step 3: Add migration 0013 with hard database constraints**

Create the core tables/columns and unique constraints:

```sql
ALTER TABLE tenants
  ADD COLUMN operational_status text NOT NULL DEFAULT 'ACTIVE'
  CHECK (operational_status IN ('ACTIVE', 'SUSPENDED'));

CREATE TABLE platform_admins (
  auth_subject text PRIMARY KEY REFERENCES admin_identities(auth_subject) ON DELETE CASCADE,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX platform_admins_single_active_idx
  ON platform_admins ((1))
  WHERE is_active;

CREATE UNIQUE INDEX memberships_one_active_tenant_per_identity_idx
  ON memberships (auth_subject)
  WHERE is_active;

CREATE UNIQUE INDEX memberships_one_active_owner_per_tenant_idx
  ON memberships (tenant_id)
  WHERE is_active AND role = 'OWNER';

CREATE TABLE tenant_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email text NOT NULL,
  invitee_name text,
  role text NOT NULL CHECK (role IN ('OWNER', 'MEMBER')),
  permissions text[] NOT NULL DEFAULT ARRAY[]::text[],
  token_sha256 text NOT NULL UNIQUE CHECK (token_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'REVOKED')),
  delivery_status text NOT NULL DEFAULT 'PENDING' CHECK (delivery_status IN ('PENDING', 'SENT', 'FAILED')),
  invited_by_auth_subject text NOT NULL REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  expires_at timestamptz NOT NULL,
  last_sent_at timestamptz,
  accepted_at timestamptz,
  accepted_by_auth_subject text REFERENCES admin_identities(auth_subject) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (role = 'MEMBER' OR cardinality(permissions) = 0),
  CHECK (permissions <@ ARRAY[
    'ASSUMIR_CHAT',
    'APROVAR_PAGAMENTOS',
    'VISUALIZAR_ORCAMENTOS',
    'APROVAR_REJEITAR_ORCAMENTOS',
    'GERENCIAR_EQUIPE'
  ]::text[])
);

CREATE UNIQUE INDEX tenant_invitations_one_pending_email_idx
  ON tenant_invitations (tenant_id, lower(email))
  WHERE status = 'PENDING';

ALTER TABLE audit_events
  ADD COLUMN actor_scope text NOT NULL DEFAULT 'TENANT'
  CHECK (actor_scope IN ('TENANT', 'PLATFORM'));
```

- [ ] **Step 4: Add RLS helper functions that distinguish platform catalog from one-tenant support**

Use transaction settings instead of a database bypass role:

```sql
CREATE FUNCTION app_is_platform_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM platform_admins
    WHERE auth_subject = current_setting('app.auth_subject', true)
      AND is_active
  );
$$;

CREATE FUNCTION app_platform_catalog() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.platform_catalog', true) = 'true'
    AND app_is_platform_admin();
$$;

CREATE FUNCTION app_platform_supports_tenant(target_tenant_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.platform_support', true) = 'true'
    AND NULLIF(current_setting('app.tenant_id', true), '')::uuid = target_tenant_id
    AND app_is_platform_admin();
$$;

CREATE FUNCTION stamp_audit_actor_scope() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.platform_support', true) = 'true'
     OR current_setting('app.platform_catalog', true) = 'true' THEN
    NEW.actor_scope := 'PLATFORM';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER audit_events_actor_scope
BEFORE INSERT ON audit_events
FOR EACH ROW EXECUTE FUNCTION stamp_audit_actor_scope();
```

- [ ] **Step 5: Add explicit platform catalog, support, and invitation RLS policies**

Global platform screens may list tenants only while `app.platform_catalog=true`. Tenant-panel support uses `app.platform_supports_tenant(tenant_id)` and therefore stays pinned to one tenant.

```sql
CREATE POLICY tenants_platform_catalog_read ON tenants FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY tenants_platform_catalog_insert ON tenants FOR INSERT
  WITH CHECK (app_platform_catalog());
CREATE POLICY tenants_platform_catalog_update ON tenants FOR UPDATE
  USING (app_platform_catalog()) WITH CHECK (app_platform_catalog());
CREATE POLICY tenants_platform_support_read ON tenants FOR SELECT
  USING (app_platform_supports_tenant(id));

CREATE POLICY admin_identities_platform_catalog_read ON admin_identities FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY admin_identities_platform_support_read ON admin_identities FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM memberships
      WHERE memberships.auth_subject = admin_identities.auth_subject
        AND app_platform_supports_tenant(memberships.tenant_id)
    )
  );

CREATE POLICY memberships_platform_catalog_read ON memberships FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY memberships_platform_support_read ON memberships FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY memberships_platform_support_insert ON memberships FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY memberships_platform_support_update ON memberships FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY membership_permissions_platform_support_read ON membership_permissions FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY membership_permissions_platform_support_insert ON membership_permissions FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY membership_permissions_platform_support_update ON membership_permissions FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY whatsapp_integrations_platform_catalog_read ON whatsapp_integrations FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY whatsapp_integrations_platform_support_read ON whatsapp_integrations FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));

CREATE POLICY contacts_platform_support_read ON contacts FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY contacts_platform_support_update ON contacts FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY conversations_platform_support_read ON conversations FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY conversations_platform_support_update ON conversations FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY messages_platform_support_read ON messages FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY messages_platform_support_insert ON messages FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY playbook_versions_platform_catalog_read ON playbook_versions FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY playbook_versions_platform_support_read ON playbook_versions FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY active_playbooks_platform_catalog_read ON active_playbooks FOR SELECT
  USING (app_platform_catalog());
CREATE POLICY active_playbooks_platform_support_read ON active_playbooks FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));

CREATE POLICY audit_events_platform_support_read ON audit_events FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY audit_events_platform_support_insert ON audit_events FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY opportunities_platform_support_read ON opportunities FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY opportunities_platform_support_insert ON opportunities FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY opportunities_platform_support_update ON opportunities FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY quote_requests_platform_support_read ON quote_requests FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY quote_requests_platform_support_update ON quote_requests FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY quote_versions_platform_support_read ON quote_versions FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY quote_versions_platform_support_insert ON quote_versions FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY quote_versions_platform_support_update ON quote_versions FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY payment_verifications_platform_support_read ON payment_verifications FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY payment_verifications_platform_support_update ON payment_verifications FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));

CREATE POLICY actionable_pendencies_platform_support_read ON actionable_pendencies FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY notification_attempts_platform_support_read ON notification_attempts FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY message_media_platform_support_read ON message_media FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));

CREATE POLICY privacy_requests_platform_support_read ON privacy_requests FOR SELECT
  USING (app_platform_supports_tenant(tenant_id));
CREATE POLICY privacy_requests_platform_support_insert ON privacy_requests FOR INSERT
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY privacy_requests_platform_support_update ON privacy_requests FOR UPDATE
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));
```

Enable and force RLS on invitations. Platform-catalog authority manages owner invitations globally, support/team-manager authority manages invitations inside one tenant, and raw-token capability can only inspect/update its own invitation row:

```sql
ALTER TABLE tenant_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenant_invitations FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_invitations_platform_catalog_all ON tenant_invitations FOR ALL
  USING (app_platform_catalog()) WITH CHECK (app_platform_catalog());
CREATE POLICY tenant_invitations_platform_support_all ON tenant_invitations FOR ALL
  USING (app_platform_supports_tenant(tenant_id))
  WITH CHECK (app_platform_supports_tenant(tenant_id));
CREATE POLICY tenant_invitations_team_manager_read ON tenant_invitations FOR SELECT
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
  );
CREATE POLICY tenant_invitations_team_manager_insert ON tenant_invitations FOR INSERT
  WITH CHECK (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  );
CREATE POLICY tenant_invitations_team_manager_update ON tenant_invitations FOR UPDATE
  USING (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  )
  WITH CHECK (
    current_setting('app.team_manager', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
    AND role = 'MEMBER'
  );
CREATE POLICY tenant_invitations_token_read ON tenant_invitations FOR SELECT
  USING (token_sha256 = current_setting('app.invite_token_sha256', true));
CREATE POLICY tenant_invitations_token_update ON tenant_invitations FOR UPDATE
  USING (
    token_sha256 = current_setting('app.invite_token_sha256', true)
    AND current_setting('app.auth_subject', true) <> ''
  )
  WITH CHECK (
    token_sha256 = current_setting('app.invite_token_sha256', true)
    AND accepted_by_auth_subject = current_setting('app.auth_subject', true)
  );

CREATE POLICY memberships_invitation_insert ON memberships FOR INSERT
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = memberships.tenant_id
        AND tenant_invitations.role = memberships.role
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  );
CREATE POLICY memberships_invitation_update ON memberships FOR UPDATE
  USING (
    auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = memberships.tenant_id
        AND tenant_invitations.role = memberships.role
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  )
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
  );

CREATE POLICY membership_permissions_invitation_insert ON membership_permissions FOR INSERT
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
    AND is_active
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = membership_permissions.tenant_id
        AND tenant_invitations.role = 'MEMBER'
        AND membership_permissions.permission = ANY(tenant_invitations.permissions)
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  );
CREATE POLICY membership_permissions_invitation_update ON membership_permissions FOR UPDATE
  USING (
    auth_subject = current_setting('app.auth_subject', true)
    AND EXISTS (
      SELECT 1 FROM tenant_invitations
      WHERE token_sha256 = current_setting('app.invite_token_sha256', true)
        AND tenant_invitations.tenant_id = membership_permissions.tenant_id
        AND tenant_invitations.role = 'MEMBER'
        AND lower(tenant_invitations.email) = lower(current_setting('app.auth_email', true))
        AND tenant_invitations.status = 'PENDING'
        AND tenant_invitations.expires_at > now()
    )
  )
  WITH CHECK (
    auth_subject = current_setting('app.auth_subject', true)
  );
```

Do not add `FOR ALL` support policies to worker-only tables such as `conversation_jobs`.

- [ ] **Step 6: Add the shared principal helper and thread optional scope through authenticated DB methods**

Create `packages/database/src/principal.ts`:

```ts
import type { PoolClient } from 'pg';

export type ActorScope = 'TENANT' | 'PLATFORM_SUPPORT';

export async function setTenantPrincipal(
  client: PoolClient,
  authSubject: string,
  tenantId: string,
  scope: ActorScope = 'TENANT',
): Promise<void> {
  await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  await client.query(`SELECT set_config('app.platform_support', $1, true)`, [
    scope === 'PLATFORM_SUPPORT' ? 'true' : 'false',
  ]);
  await client.query(`SELECT set_config('app.platform_catalog', 'false', true)`);
}

export async function setPlatformPrincipal(client: PoolClient, authSubject: string): Promise<void> {
  await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
  await client.query(`SELECT set_config('app.tenant_id', '', true)`);
  await client.query(`SELECT set_config('app.platform_support', 'false', true)`);
  await client.query(`SELECT set_config('app.platform_catalog', 'true', true)`);
}
```

Replace hand-written `app.auth_subject`/`app.tenant_id` setup in authenticated panel code with this helper. Add optional `scope` to panel-facing database methods; leave worker-only methods unchanged.

- [ ] **Step 7: Add platform lookups and platform-aware permission checks**

Expose from `createDatabase()`:

```ts
isPlatformAdmin(authSubject: string): Promise<boolean>
getPlatformTenant(authSubject: string, tenantId: string): Promise<{
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
} | null>
```

When `scope === 'PLATFORM_SUPPORT'`, permission checks must verify active `platform_admins` instead of requiring OWNER/member permission. The RLS helper remains the second enforcement layer.

- [ ] **Step 8: Run database isolation and the existing API suite**

Run:

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run packages/database/tests/tenant-isolation.test.ts
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run --project api
```

Expected: PASS, including existing tenant isolation, quote, payment, takeover, privacy, settings, and metrics tests.

- [ ] **Step 9: Commit the schema/security slice**

```bash
git add packages/database/migrations/0013_platform_admin_invites.sql packages/database/src/principal.ts packages/database/src/index.ts packages/database/src/settings.ts packages/database/src/opportunities.ts packages/database/src/metrics.ts packages/database/src/privacy.ts packages/database/tests/tenant-isolation.test.ts
git commit -m "feat: add platform admin security model"
```

---

### Task 2: Resolve platform sessions and audited support mode in the API

**Files:**
- Create: `packages/database/src/platform.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `apps/api/src/app.ts`
- Test: `apps/api/tests/session.test.ts`
- Create: `apps/api/tests/platform-admin.test.ts`

**Interfaces:**
- Produces `PlatformTenantSummary` for the internal Pulso panel.
- Produces API session scopes `PLATFORM`, `PLATFORM_SUPPORT`, and `TENANT`.
- Support tenant is carried in request header `x-pulso-support-tenant` and accepted only for an active `PLATFORM_ADMIN`.
- Produces `/api/platform/tenants`, `/api/platform/support/:tenantId/enter`, and `/api/platform/support/:tenantId/exit`.

- [ ] **Step 1: Write failing API tests for session scope and forged support headers**

Add to `apps/api/tests/session.test.ts`:

```ts
it('returns platform scope without requiring a membership', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/me', headers: { cookie: platformCookie } });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ scope: 'PLATFORM', tenant: null });
});

it('rejects a support tenant header from a normal owner', async () => {
  const response = await app.inject({
    method: 'GET',
    url: '/api/conversations',
    headers: { cookie: ownerCookie, 'x-pulso-support-tenant': tenantId },
  });
  expect(response.statusCode).toBe(403);
  expect(response.json()).toEqual({ error: 'platform_support_forbidden' });
});
```

Create `apps/api/tests/platform-admin.test.ts` for platform list and support access.

- [ ] **Step 2: Run the focused tests and confirm they fail**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/session.test.ts apps/api/tests/platform-admin.test.ts
```

Expected: FAIL because platform session resolution and routes do not exist.

- [ ] **Step 3: Add the platform store**

Create `packages/database/src/platform.ts` with:

```ts
export type PlatformTenantSummary = {
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
  whatsappConnected: boolean;
  owner: { email: string; displayName: string | null } | null;
  pendingOwnerInvite: { id: string; email: string; expiresAt: Date; deliveryStatus: string } | null;
  activePlaybookVersion: string | null;
};
```

Expose `listPlatformTenants(authSubject)`, `getPlatformTenant(authSubject, tenantId)`, `setTenantOperationalStatus(authSubject, tenantId, status)`, and `recordSupportEvent(authSubject, tenantId, 'PLATFORM_SUPPORT_ENTERED' | 'PLATFORM_SUPPORT_EXITED')`. Every method must set `app.auth_subject`; support event methods also set `app.tenant_id` and `app.platform_support=true` so the audit trigger stamps `PLATFORM`.

- [ ] **Step 4: Add one API helper for actor resolution instead of repeating support logic in every route**

Inside `apps/api/src/app.ts`, add a local helper returning:

```ts
type TenantRequestActor = {
  authSubject: string;
  tenant: { id: string; slug: string; name: string; role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN'; operationalStatus: 'ACTIVE' | 'SUSPENDED' };
  scope: 'TENANT' | 'PLATFORM_SUPPORT';
};
```

Rules:

```ts
const supportTenantId = request.headers['x-pulso-support-tenant'];
if (supportTenantId) {
  if (!(await database.isPlatformAdmin(user.id))) return reply.code(403).send({ error: 'platform_support_forbidden' });
  const tenant = await database.getPlatformTenant(user.id, String(supportTenantId));
  if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
  return { authSubject: user.id, tenant: { ...tenant, role: 'PLATFORM_ADMIN' }, scope: 'PLATFORM_SUPPORT' };
}
const tenant = await database.resolveTenantForAuthSubject(user.id);
```

Use the helper in all tenant-panel routes and pass `actor.scope` to database methods. Do not read `tenant_id` from query/body as authorization.

- [ ] **Step 5: Update `/api/me` for all three session states**

Return:

```ts
{ user, scope: 'PLATFORM', tenant: null }
{ user, scope: 'PLATFORM_SUPPORT', tenant: { ...tenant, role: 'PLATFORM_ADMIN' } }
{ user, scope: 'TENANT', tenant: membershipTenant }
```

An identity with neither active platform authority nor membership still returns `403 { error: 'no_membership' }`.

- [ ] **Step 6: Add platform list and support audit routes**

Implement:

```text
GET  /api/platform/tenants
POST /api/platform/support/:tenantId/enter
POST /api/platform/support/:tenantId/exit
```

Every route authenticates, verifies `database.isPlatformAdmin(user.id)`, and never trusts a tenant membership. Enter/exit return `204` after writing the audit event.

- [ ] **Step 7: Prove support can read one tenant but not leak the second tenant**

In `apps/api/tests/platform-admin.test.ts`, seed two tenants with distinguishable contacts. Send `x-pulso-support-tenant` for tenant A and assert `/api/conversations`, `/api/settings`, and `/api/metrics` contain no tenant-B data. Then select tenant B and assert the inverse.

- [ ] **Step 8: Run focused and regression tests**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/session.test.ts apps/api/tests/platform-admin.test.ts apps/api/tests/team-settings.test.ts apps/api/tests/quote-approval.test.ts apps/api/tests/payment-verification.test.ts apps/api/tests/human-takeover.test.ts
```

Expected: PASS.

- [ ] **Step 9: Commit the API support slice**

```bash
git add packages/database/src/platform.ts packages/database/src/index.ts apps/api/src/app.ts apps/api/tests/session.test.ts apps/api/tests/platform-admin.test.ts
git commit -m "feat: add audited platform support access"
```

---

### Task 3: Implement invitation storage and Resend delivery without a new SDK

**Files:**
- Create: `packages/database/src/invitations.ts`
- Modify: `packages/database/src/index.ts`
- Create: `apps/api/src/invitations.ts`
- Create: `apps/api/src/invitations/resend.ts`
- Modify: `apps/api/src/config/env.ts`
- Modify: `apps/api/src/server.ts`
- Modify: `.env.example`
- Create: `apps/api/tests/invitations.test.ts`
- Modify: `apps/api/tests/provider-readiness.test.ts`

**Interfaces:**
- Produces `InvitationEmailAdapter.sendInvitation(input): Promise<void>`.
- Produces native Resend adapter; no `resend` package dependency.
- Produces invitation service methods for create, resend, revoke, inspect, and accept.
- `parseInviteEmailEnv()` returns configured Resend values or `null`, allowing controlled environments to run before Resend is activated.

- [ ] **Step 1: Write failing tests for hashed tokens, expiration, resend invalidation, delivery failure, and acceptance**

Create `apps/api/tests/invitations.test.ts` with a capture adapter:

```ts
const deliveries: Array<{ to: string; url: string }> = [];
const inviteEmailAdapter = {
  async sendInvitation(input: { to: string; url: string }) {
    deliveries.push({ to: input.to, url: input.url });
  },
};
```

Prove:

```ts
expect(deliveries[0]!.url).toContain('#invite=');
expect(rawToken).not.toBe(storedTokenSha256);
expect(storedTokenSha256).toMatch(/^[a-f0-9]{64}$/);
```

Also test expired, revoked, already accepted, wrong authenticated email, resend invalidates old token, retry does not duplicate membership, and a throwing adapter leaves `delivery_status='FAILED'` with no membership.

- [ ] **Step 2: Run the invitation test and confirm it fails**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/invitations.test.ts
```

Expected: FAIL because invitation service/store do not exist.

- [ ] **Step 3: Implement the invitation store as transactional domain operations**

Create `packages/database/src/invitations.ts` with these exported types and methods:

```ts
export type InvitationRole = 'OWNER' | 'MEMBER';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED';
export type InvitationDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED';

createOwnerInvitation(...)
createMemberInvitation(...)
inspectInvitation(tokenSha256)
replaceInvitationToken(...)
markInvitationDelivery(...)
revokeInvitation(...)
acceptInvitation(...)
listPendingTenantInvitations(...)
```

`acceptInvitation()` must start by setting `app.invite_token_sha256`, `app.auth_subject`, and normalized `app.auth_email`, then lock the invitation row `FOR UPDATE`, recheck status/expiry/email, verify no other active membership for the authenticated subject, create/reactivate exactly one membership, disable stale permissions on a reactivated MEMBER, apply only permissions present in the invite, mark the invitation accepted with `accepted_by_auth_subject`, and commit once.

- [ ] **Step 4: Implement token generation and invitation links in the API service**

In `apps/api/src/invitations.ts` use only Node crypto:

```ts
import { createHash, randomBytes } from 'node:crypto';

export function createInvitationToken() {
  const token = randomBytes(32).toString('base64url');
  const sha256 = createHash('sha256').update(rawInvite).digest('hex');
  return { token: rawInvite, sha256 };
}
```

Create the link by setting a fragment on `WEB_ORIGIN`:

```ts
const url = new URL(webOrigin);
url.hash = `invite=${token}`;
```

Never log the token or put it in a query string.

- [ ] **Step 5: Implement the Resend adapter with native fetch**

Create `apps/api/src/invitations/resend.ts`:

```ts
export function createResendInvitationEmailAdapter(input: { apiKey: string; from: string }) {
  return {
    async sendInvitation(message: InvitationEmailMessage): Promise<void> {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${input.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: input.from,
          to: [message.to],
          subject: `Convite para acessar ${message.tenantName} na Pulso`,
          text: message.text,
        }),
      });
      if (!response.ok) throw new Error(`resend_http_${response.status}`);
    },
  };
}
```

Keep the email free of customer names, quote values, receipts, API keys, and other commercial data.

- [ ] **Step 6: Add optional Resend environment parsing**

Add:

```ts
export type InviteEmailEnv = { RESEND_API_KEY: string; RESEND_FROM: string };
export function parseInviteEmailEnv(input = process.env): InviteEmailEnv | null
```

Return `null` when neither variable is present; reject half-configured state. Add names only to `.env.example`. `server.ts` creates the adapter only when configuration is complete.

- [ ] **Step 7: Run invitation and provider-readiness tests**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/invitations.test.ts apps/api/tests/provider-readiness.test.ts
```

Expected: PASS without a real Resend key.

- [ ] **Step 8: Commit the invitation engine**

```bash
git add packages/database/src/invitations.ts packages/database/src/index.ts apps/api/src/invitations.ts apps/api/src/invitations/resend.ts apps/api/src/config/env.ts apps/api/src/server.ts apps/api/tests/invitations.test.ts apps/api/tests/provider-readiness.test.ts .env.example
git commit -m "feat: add secure email invitations"
```

---

### Task 4: Add tenant creation, team invitations, and invitation acceptance API contracts

**Files:**
- Modify: `packages/database/src/platform.ts`
- Modify: `packages/database/src/invitations.ts`
- Modify: `packages/database/src/settings.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/api/tests/platform-admin.test.ts`
- Modify: `apps/api/tests/invitations.test.ts`
- Modify: `apps/api/tests/team-settings.test.ts`
- Modify: `apps/api/tests/fake-neon-auth.ts`

**Interfaces:**
- Platform create route: `POST /api/platform/tenants` with `{ name, ownerName, ownerEmail }`.
- Platform invite routes: `POST /api/platform/invitations/:id/resend`, `DELETE /api/platform/invitations/:id`.
- Tenant team invite routes: `POST /api/settings/invitations`, `POST /api/settings/invitations/:id/resend`, `DELETE /api/settings/invitations/:id`.
- Public capability inspection: `POST /api/invitations/inspect` with `{ token }`.
- Authenticated acceptance: `POST /api/invitations/accept` with `{ token }`.

- [ ] **Step 1: Write failing route tests for platform-created OWNER invite and MEMBER invite**

In the platform test:

```ts
const created = await app.inject({
  method: 'POST',
  url: '/api/platform/tenants',
  headers: { cookie: platformCookie, 'content-type': 'application/json' },
  payload: { name: 'Cliente Novo', ownerName: 'Maria Silva', ownerEmail: 'maria@example.test' },
});
expect(created.statusCode).toBe(201);
expect(created.json()).toMatchObject({ tenant: { name: 'Cliente Novo' }, ownerInvite: { email: 'maria@example.test', status: 'PENDING' } });
```

In team settings, replace the old pre-existing-identity add path with an invitation assertion including selected permissions.

- [ ] **Step 2: Run platform, invitation, and team tests and confirm route failures**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/platform-admin.test.ts apps/api/tests/invitations.test.ts apps/api/tests/team-settings.test.ts
```

Expected: FAIL for missing routes and old team-add behavior.

- [ ] **Step 3: Make platform tenant creation atomic at the database boundary**

Add one store operation that inserts the tenant and pending OWNER invitation in one transaction. Generate UUID/slug server-side; normalize email to lowercase. Slug generation can be plain deterministic normalization plus numeric suffix on collision; do not add a slug package.

The operation must not create an OWNER membership yet.

- [ ] **Step 4: Replace direct team-member creation with invitation creation**

Change `POST /api/settings/team` into `POST /api/settings/invitations` and validate:

```ts
{
  email: z.string().email(),
  permissions: z.array(teamPermissionSchema).max(5)
}
```

OWNER or MEMBER with `GERENCIAR_EQUIPE` may send it. It always targets role `MEMBER`. Keep existing permission-update and member-revoke endpoints for active members.

- [ ] **Step 5: Add inspect and accept routes without sending passwords through Pulso**

`POST /api/invitations/inspect` is unauthenticated and returns only:

```ts
{
  email: string;
  inviteeName: string | null;
  tenantName: string;
  role: 'OWNER' | 'MEMBER';
  expiresAt: string;
}
```

`POST /api/invitations/accept` authenticates through the existing Neon session, calls `syncAdminIdentity`, verifies normalized session email equals invite email, then accepts the invitation. It returns the newly accessible tenant so the browser can continue into the panel.

- [ ] **Step 6: Add sign-up behavior to the fake Neon Auth server for browser tests**

Update `apps/api/tests/fake-neon-auth.ts` so each server owns a mutable copy of its users and accepts `/sign-up/email`:

```ts
if (request.url === '/sign-up/email' && request.method === 'POST') {
  const parsed = JSON.parse(body) as { email: string; password: string; name: string };
  if (users.some((user) => user.email === parsed.email)) return conflict(response);
  const user = { subject: `auth-signup-${users.length}`, email: parsed.email, name: parsed.name };
  users.push(user);
  setSessionCookie(response, user.subject);
  return json(response, 200, { user: { id: user.subject, email: user.email, name: user.name } });
}
```

Keep the existing fixed users and sign-in behavior intact.

- [ ] **Step 7: Update `/api/settings` response to include pending invitations for team managers**

Add:

```ts
pendingInvites: Array<{
  id: string;
  email: string;
  permissions: TeamPermission[];
  expiresAt: Date;
  deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
}>
```

Non-team-managers receive an empty array.

- [ ] **Step 8: Run all focused tests**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/platform-admin.test.ts apps/api/tests/invitations.test.ts apps/api/tests/team-settings.test.ts apps/api/tests/session.test.ts
```

Expected: PASS.

- [ ] **Step 9: Commit the onboarding API**

```bash
git add packages/database/src/platform.ts packages/database/src/invitations.ts packages/database/src/settings.ts packages/database/src/index.ts apps/api/src/app.ts apps/api/tests/platform-admin.test.ts apps/api/tests/invitations.test.ts apps/api/tests/team-settings.test.ts apps/api/tests/fake-neon-auth.ts
git commit -m "feat: expose tenant and team invitation flows"
```

---

### Task 5: Build the internal Pulso panel and reuse the tenant panel in support mode

**Files:**
- Create: `apps/web/src/api.ts`
- Create: `apps/web/src/platform.tsx`
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/settings.tsx`
- Modify: `apps/web/src/styles.css`
- Create: `e2e/platform-admin.spec.ts`
- Modify: `apps/api/tests/prepare-e2e-db.ts`
- Modify: `apps/api/tests/fake-neon-auth.ts`

**Interfaces:**
- `apiFetch()` automatically attaches the selected support tenant to tenant-panel requests.
- `setSupportTenantId(id | null)` stores support selection in `sessionStorage` so reload keeps the selected tenant for the same browser tab.
- `PlatformPage` lists tenants and exposes create, suspend/reactivate, resend/revoke owner invite, and enter support.
- `App` chooses platform home or tenant panel from `/api/me.scope`.

- [ ] **Step 1: Write the failing Playwright platform-admin flow**

Create `e2e/platform-admin.spec.ts`:

```ts
test('platform admin enters one tenant in audited support mode', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click();
  await expect(page.getByText(/Modo suporte Pulso.*Robinson/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await page.getByRole('button', { name: 'Sair do modo suporte' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
});
```

Also assert a second seeded tenant never appears in Robinson conversation content while support is selected.

- [ ] **Step 2: Run the new E2E and confirm the missing platform UI failure**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/platform-admin.spec.ts
```

Expected: FAIL at the platform dashboard heading.

- [ ] **Step 3: Centralize browser fetch enough to attach support context everywhere**

Create `apps/web/src/api.ts`:

```ts
const apiBase = import.meta.env.VITE_API_BASE_URL ?? '';
const supportKey = 'pulso-support-tenant';

export function getSupportTenantId() {
  return window.sessionStorage.getItem(supportKey);
}

export function setSupportTenantId(value: string | null) {
  if (value) window.sessionStorage.setItem(supportKey, value);
  else window.sessionStorage.removeItem(supportKey);
}

export function apiFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const supportTenantId = getSupportTenantId();
  if (supportTenantId) headers.set('x-pulso-support-tenant', supportTenantId);
  return fetch(`${apiBase}${path}`, { ...init, headers, credentials: 'include' });
}
```

Switch current panel fetch calls in `app.tsx` and `settings.tsx` to `apiFetch` without changing endpoint semantics.

- [ ] **Step 4: Add the platform dashboard as a focused component**

`apps/web/src/platform.tsx` renders:

```text
Pulso · Administração
Empresas
[Nome] [Status] [OWNER/convite] [WhatsApp] [Playbook]
Criar empresa
Suspender/Reativar
Reenviar/Revogar convite
Acessar painel
```

Create-company form uses `nome da empresa`, `nome do proprietário`, and `e-mail do proprietário`. Do not add billing, contracts, platform analytics, or client CRM.

- [ ] **Step 5: Route session scope in `App`**

Expand `SessionView` to the discriminated shape from Task 2. If `scope === 'PLATFORM'`, render `PlatformPage`. Enter support calls the audit endpoint, stores tenant ID, reloads `/api/me`, and then renders the existing tenant shell. Exit calls the audit endpoint, clears tenant ID, reloads session, and returns to `PlatformPage`.

- [ ] **Step 6: Add a fixed support banner to the existing tenant panel**

At the top of the shell, render only for `scope === 'PLATFORM_SUPPORT'`:

```tsx
<div className="support-banner" role="status">
  <strong>Modo suporte Pulso</strong>
  <span>{session.tenant.name}</span>
  <button type="button">Sair do modo suporte</button>
</div>
```

Keep it visible on desktop and mobile. It must not cover the bottom mobile navigation.

- [ ] **Step 7: Seed the E2E platform admin and second tenant without memberships**

Update `prepare-e2e-db.ts` to insert `auth-platform-e2e` in `admin_identities`, activate it in `platform_admins`, and create a second tenant with distinguishable data. Add `platform-e2e@example.test` to fake auth. Never add a membership for the platform admin.

- [ ] **Step 8: Run platform E2E plus current tenant E2E**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/platform-admin.spec.ts e2e/login.spec.ts e2e/panel.spec.ts
```

Expected: PASS with no horizontal overflow on the existing mobile widths.

- [ ] **Step 9: Commit the platform UI**

```bash
git add apps/web/src/api.ts apps/web/src/platform.tsx apps/web/src/app.tsx apps/web/src/settings.tsx apps/web/src/styles.css e2e/platform-admin.spec.ts apps/api/tests/prepare-e2e-db.ts apps/api/tests/fake-neon-auth.ts
git commit -m "feat: add platform admin panel and support mode"
```

---

### Task 6: Add invite acceptance UI and invitation-based team management

**Files:**
- Create: `apps/web/src/invite.tsx`
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/settings.tsx`
- Modify: `apps/web/src/styles.css`
- Modify: `e2e/platform-admin.spec.ts`
- Modify: `e2e/login.spec.ts`

**Interfaces:**
- Hash route: `#invite=<token>`.
- Invite page supports new-account sign-up and existing-account sign-in with the invited email locked.
- Settings team form sends invitations with permissions before activation.

- [ ] **Step 1: Write failing E2E for OWNER invite acceptance**

Extend `e2e/platform-admin.spec.ts`:

```ts
await page.getByRole('button', { name: 'Criar empresa' }).click();
// fill company + owner fields and submit
const inviteUrl = await readCapturedInviteUrlFromTestEndpoint(request);
await page.goto(inviteUrl);
await expect(page.getByText('Você foi convidado para acessar Cliente Novo')).toBeVisible();
await page.getByLabel('Nome').fill('Maria Silva');
await page.getByLabel('Criar senha').fill('segredo-teste');
await page.getByLabel('Confirmar senha').fill('segredo-teste');
await page.getByRole('button', { name: 'Criar acesso' }).click();
await expect(page.getByRole('heading', { name: 'Cliente Novo' })).toBeVisible();
```

Expose captured invite messages only from the deterministic E2E adapter in `e2e-server.ts`; never add a production endpoint for reading invite tokens.

- [ ] **Step 2: Write failing E2E for OWNER inviting a MEMBER with permissions**

Change the existing team flow in `e2e/login.spec.ts` to fill email, select `Assumir chat` and `Visualizar orçamentos`, send invitation, open the captured invite URL, sign up/accept, then prove the new member can take over a chat but cannot approve payment.

- [ ] **Step 3: Run the two invite E2E flows and confirm they fail**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/platform-admin.spec.ts e2e/login.spec.ts
```

Expected: FAIL because invite UI and capture route do not exist.

- [ ] **Step 4: Build `InvitePage` from the capability inspection contract**

The page reads the fragment locally, immediately removes the raw token from visible address history after copying it into component state, calls `/api/invitations/inspect`, and renders tenant, email, role, and expiry.

For a new account, post email/name/password to `/api/auth/sign-up/email`, then call `/api/invitations/accept` with the token. For an existing account, show `Já tenho acesso`, sign in with the locked invited email, then call accept. Never send password to `/api/invitations/accept`.

- [ ] **Step 5: Update team settings from direct-add to invitation management**

Replace `E-mail da conta administrativa` direct add with:

```text
E-mail
Permissões
[ ] Assumir chat
[ ] Aprovar pagamentos
[ ] Visualizar orçamentos
[ ] Aprovar/rejeitar orçamentos
[ ] Gerenciar equipe
Enviar convite
```

Render pending invites separately with email, permissions, expiry, delivery status, `Reenviar convite`, and `Revogar convite`. Keep active members and existing permission editing below.

- [ ] **Step 6: Keep OWNER protected in both invitation and active-member UI**

Do not render owner permission checkboxes or revoke action. A delegated team manager must never see a path to invite OWNER or platform admin.

- [ ] **Step 7: Add deterministic invite capture only to the E2E server**

The test server may expose a test-only endpoint such as `GET /__e2e/invites` from its in-memory adapter. Guard it by constructing that route only in `tests/e2e-server.ts`; it must not be registered by production `server.ts`.

- [ ] **Step 8: Run invitation, team, platform, and mobile E2E**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/platform-admin.spec.ts e2e/login.spec.ts e2e/panel.spec.ts
```

Expected: PASS.

- [ ] **Step 9: Commit the invite UI**

```bash
git add apps/web/src/invite.tsx apps/web/src/app.tsx apps/web/src/settings.tsx apps/web/src/styles.css e2e/platform-admin.spec.ts e2e/login.spec.ts apps/api/tests/e2e-server.ts
git commit -m "feat: add invite acceptance and team onboarding"
```

---

### Task 7: Enforce tenant suspension across panel operations and commercial outbound

**Files:**
- Modify: `packages/database/src/platform.ts`
- Modify: `packages/database/src/index.ts`
- Modify: `packages/database/src/sales.ts`
- Modify: `apps/api/src/app.ts`
- Modify: `apps/web/src/app.tsx`
- Modify: `apps/web/src/platform.tsx`
- Create: `apps/api/tests/tenant-suspension.test.ts`
- Modify: `apps/api/tests/sales-worker.test.ts`
- Modify: `apps/api/tests/whatsapp-webhook.test.ts`
- Modify: `e2e/platform-admin.spec.ts`

**Interfaces:**
- Platform routes: `POST /api/platform/tenants/:tenantId/suspend` and `/reactivate`.
- Normal tenant session remains authenticated but `/api/me` reports suspended state; tenant operational endpoints return `423 { error: 'tenant_suspended' }`.
- Platform support may read a suspended tenant and manage suspension, but outbound message endpoints remain blocked until reactivation.

- [ ] **Step 1: Write failing suspension tests before changing behavior**

Create `apps/api/tests/tenant-suspension.test.ts` proving:

```ts
expect((await ownerMe()).json().tenant.operationalStatus).toBe('SUSPENDED');
expect((await ownerConversations()).statusCode).toBe(423);
expect((await supportConversations()).statusCode).toBe(200);
expect((await supportHumanSend()).statusCode).toBe(423);
```

Add a sales-worker test that creates a queued job, suspends the tenant, starts the worker, and asserts the outbound adapter was not called.

- [ ] **Step 2: Run suspension, sales-worker, and webhook tests and confirm failure**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/tenant-suspension.test.ts apps/api/tests/sales-worker.test.ts apps/api/tests/whatsapp-webhook.test.ts
```

Expected: FAIL because status is not enforced.

- [ ] **Step 3: Add suspend/reactivate platform routes and audit them**

Both routes require active platform admin, update `tenants.operational_status`, and insert `TENANT_SUSPENDED` / `TENANT_REACTIVATED` audit events with platform scope.

- [ ] **Step 4: Gate normal tenant operations centrally in the API**

The tenant actor resolver must keep `/api/me` available so the UI can show suspension. For all tenant operational routes, normal OWNER/MEMBER actors with `SUSPENDED` return HTTP 423. Platform support reads remain available.

Explicitly keep these support mutations available while suspended: team/invite administration and reactivation through platform routes. Explicitly block commercial outbound and decisions that send or advance commerce until reactivation.

- [ ] **Step 5: Stop sales jobs for suspended tenants at claim time**

Modify the SQL that claims conversation jobs to join `tenants` and require `operational_status='ACTIVE'`. This protects already-queued jobs after suspension, not only newly ingested messages.

- [ ] **Step 6: Keep webhook ingestion provider-compatible without queuing a commercial response**

When the phone number maps to a suspended tenant, continue persisting the inbound contact/conversation/message so history is not lost, but do not enqueue a sales job. Return the same successful Meta webhook acknowledgment.

- [ ] **Step 7: Show suspended state in both UIs**

Platform panel shows status and `Reativar`. Normal tenant login renders a clear suspended-account state rather than stale operational data. Platform support banner may open the tenant for diagnosis, but the composer/payment/quote send controls must remain blocked while suspended.

- [ ] **Step 8: Run suspension and full API regression tests**

```bash
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec vitest run apps/api/tests/tenant-suspension.test.ts apps/api/tests/sales-worker.test.ts apps/api/tests/whatsapp-webhook.test.ts --project api
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm exec playwright test e2e/platform-admin.spec.ts e2e/login.spec.ts
```

Expected: PASS.

- [ ] **Step 9: Commit suspension behavior**

```bash
git add packages/database/src/platform.ts packages/database/src/index.ts packages/database/src/sales.ts apps/api/src/app.ts apps/web/src/app.tsx apps/web/src/platform.tsx apps/api/tests/tenant-suspension.test.ts apps/api/tests/sales-worker.test.ts apps/api/tests/whatsapp-webhook.test.ts e2e/platform-admin.spec.ts
git commit -m "feat: enforce tenant suspension"
```

---

### Task 8: Add one-time platform-admin bootstrap, operational docs, and full verification

**Files:**
- Create: `packages/database/src/bootstrap-platform-admin.ts`
- Modify: `packages/database/package.json`
- Create: `apps/api/src/bootstrap-platform-admin.ts`
- Modify: `apps/api/package.json`
- Modify: `docs/engineering/PROVIDER-ACCOUNT-ONBOARDING.md`
- Modify: `docs/engineering/CONTROLLED-ENVIRONMENT.md`
- Modify: `docs/GO-LIVE-CHECKLIST.md`
- Modify: `docs/product/ACCESS-CONTROL.md`
- Modify: `docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md`

**Interfaces:**
- CLI `pnpm --filter @pulso/api bootstrap:platform-admin` requires an existing Neon Auth subject, email, and display name from environment variables and activates exactly one platform admin.
- No platform-admin creation endpoint is exposed to the web.

- [ ] **Step 1: Write the bootstrap function with the single-admin constraint as the database authority**

Create:

```ts
export async function bootstrapPlatformAdmin(
  connectionString: string,
  input: { authSubject: string; email: string; displayName: string },
): Promise<void>
```

It runs migrations, upserts `admin_identities`, then inserts/reactivates `platform_admins`. The unique partial index must reject a second different active platform admin.

- [ ] **Step 2: Add the CLI wrapper with no secret output**

Read:

```text
DATABASE_URL
PLATFORM_ADMIN_AUTH_SUBJECT
PLATFORM_ADMIN_EMAIL
PLATFORM_ADMIN_DISPLAY_NAME
```

Do not print the auth subject or database URL. On success print only `platform admin bootstrap: ok`.

- [ ] **Step 3: Add the package script**

```json
"bootstrap:platform-admin": "tsx src/bootstrap-platform-admin.ts"
```

- [ ] **Step 4: Update product and operations docs with the implemented contracts**

Record:

```text
PLATFORM_ADMIN is global and unique in MVP.
OWNER/MEMBER onboarding is invitation-only.
Resend is transport only.
Support mode is explicit and audited.
No impersonation.
Tenant suspension blocks commercial operation without deleting data.
```

Provider onboarding must list `RESEND_API_KEY` and `RESEND_FROM` as pending until a real Resend account/domain is configured. Do not mark real email smoke complete from deterministic tests.

- [ ] **Step 5: Run the full local verification suite**

```bash
pnpm preflight
pnpm typecheck
pnpm lint
pnpm format:check
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm test
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm evals
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm release:migrate-and-check
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm backup:restore:drill
TEST_DATABASE_URL="$TEST_DATABASE_URL" pnpm test:e2e
pnpm audit --audit-level=high
git diff --check
```

Expected: every command succeeds; audit may report already-known issues below the high threshold but must not fail the configured gate.

- [ ] **Step 6: Verify no raw invitation tokens or credentials are versioned**

Run:

```bash
git grep -n -E 're_[A-Za-z0-9]|#invite=[A-Za-z0-9_-]{20,}|RESEND_API_KEY=' -- ':!docs/superpowers/plans/2026-09-01-platform-admin-and-invites.md' || true
git status --short
```

Expected: no real key/token value in tracked files; only intentional variable names or test fixtures if any.

- [ ] **Step 7: Commit the bootstrap/docs slice**

```bash
git add packages/database/src/bootstrap-platform-admin.ts packages/database/package.json apps/api/src/bootstrap-platform-admin.ts apps/api/package.json docs/engineering/PROVIDER-ACCOUNT-ONBOARDING.md docs/engineering/CONTROLLED-ENVIRONMENT.md docs/GO-LIVE-CHECKLIST.md docs/product/ACCESS-CONTROL.md docs/product/ADMIN-PANEL-IMPLEMENTATION-CHECKLIST.md
git commit -m "docs: prepare platform admin operations"
```

- [ ] **Step 8: Push the implementation branch and open a stacked PR without merging**

From a fresh implementation branch based on the approved design branch:

```bash
git push -u origin feat/platform-admin-invites
gh pr create --base feat/platform-admin-design --head feat/platform-admin-invites --title "feat: add platform admin and email invites" --body-file /tmp/platform-admin-pr.md
```

The PR body must summarize the eight tasks, list verification commands, state that Resend real smoke is still pending, and state that no deploy, merge, real Robinson number, or Sales Worker activation was performed.

---

## Execution order and review gates

1. Task 1 establishes database invariants and support RLS before any API grants access.
2. Task 2 exposes platform/support authorization only after the database can enforce it.
3. Task 3 builds invitation primitives and deterministic email delivery.
4. Task 4 exposes onboarding APIs.
5. Task 5 builds the Pulso admin UI and support reuse of the existing panel.
6. Task 6 makes invitation onboarding usable end to end.
7. Task 7 adds suspension only after the platform can administer tenants.
8. Task 8 adds the single-admin bootstrap, docs, and full verification.

Do not combine Tasks 1 and 2 into a single unreviewed security change. Do not start UI tasks if the database/API isolation tests are not green.
