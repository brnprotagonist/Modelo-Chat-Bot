import { Pool, type PoolClient } from 'pg';
import { setPlatformPrincipal, setTenantPrincipal } from './principal.js';

export type PlatformTenantSummary = {
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
  whatsappConnected: boolean;
  owner: { email: string; displayName: string | null } | null;
  pendingOwnerInvite: {
    id: string;
    email: string;
    expiresAt: Date;
    deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  } | null;
  activePlaybookVersion: string | null;
};

type PlatformTenantRow = {
  id: string;
  slug: string;
  name: string;
  operational_status: 'ACTIVE' | 'SUSPENDED';
  whatsapp_connected: boolean;
  owner_email: string | null;
  owner_display_name: string | null;
  invite_id: string | null;
  invite_email: string | null;
  invite_expires_at: Date | null;
  invite_delivery_status: 'PENDING' | 'SENT' | 'FAILED' | null;
  active_playbook_version: string | null;
};

async function transaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function mapTenant(row: PlatformTenantRow): PlatformTenantSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    operationalStatus: row.operational_status,
    whatsappConnected: row.whatsapp_connected,
    owner: row.owner_email ? { email: row.owner_email, displayName: row.owner_display_name } : null,
    pendingOwnerInvite:
      row.invite_id && row.invite_email && row.invite_expires_at && row.invite_delivery_status
        ? {
            id: row.invite_id,
            email: row.invite_email,
            expiresAt: row.invite_expires_at,
            deliveryStatus: row.invite_delivery_status,
          }
        : null,
    activePlaybookVersion: row.active_playbook_version,
  };
}

const platformTenantProjection = `
  tenants.id,
  tenants.slug,
  tenants.name,
  tenants.operational_status,
  EXISTS (
    SELECT 1 FROM whatsapp_integrations
    WHERE whatsapp_integrations.tenant_id = tenants.id
  ) AS whatsapp_connected,
  owner.email AS owner_email,
  owner.display_name AS owner_display_name,
  owner_invite.id AS invite_id,
  owner_invite.email AS invite_email,
  owner_invite.expires_at AS invite_expires_at,
  owner_invite.delivery_status AS invite_delivery_status,
  playbook.version AS active_playbook_version`;

const platformTenantJoins = `
  LEFT JOIN LATERAL (
    SELECT admin_identities.email, admin_identities.display_name
    FROM memberships
    JOIN admin_identities ON admin_identities.auth_subject = memberships.auth_subject
    WHERE memberships.tenant_id = tenants.id
      AND memberships.role = 'OWNER'
      AND memberships.is_active
    LIMIT 1
  ) AS owner ON true
  LEFT JOIN LATERAL (
    SELECT id, email, expires_at, delivery_status
    FROM tenant_invitations
    WHERE tenant_invitations.tenant_id = tenants.id
      AND tenant_invitations.role = 'OWNER'
      AND tenant_invitations.status = 'PENDING'
    ORDER BY tenant_invitations.created_at DESC
    LIMIT 1
  ) AS owner_invite ON true
  LEFT JOIN LATERAL (
    SELECT playbook_versions.version
    FROM active_playbooks
    JOIN playbook_versions
      ON playbook_versions.tenant_id = active_playbooks.tenant_id
     AND playbook_versions.id = active_playbooks.playbook_version_id
    WHERE active_playbooks.tenant_id = tenants.id
    LIMIT 1
  ) AS playbook ON true`;

export function createPlatformStore(pool: Pool) {
  return {
    async isPlatformAdmin(authSubject: string): Promise<boolean> {
      return transaction(pool, async (client) => {
        await setPlatformPrincipal(client, authSubject);
        const result = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        return result.rows[0]?.allowed === true;
      });
    },

    async listPlatformTenants(authSubject: string): Promise<PlatformTenantSummary[]> {
      return transaction(pool, async (client) => {
        await setPlatformPrincipal(client, authSubject);
        const result = await client.query<PlatformTenantRow>(
          `SELECT ${platformTenantProjection}
           FROM tenants
           ${platformTenantJoins}
           ORDER BY tenants.name, tenants.id`,
        );
        return result.rows.map(mapTenant);
      });
    },

    async getPlatformTenant(
      authSubject: string,
      tenantId: string,
    ): Promise<PlatformTenantSummary | null> {
      return transaction(pool, async (client) => {
        await setPlatformPrincipal(client, authSubject);
        const result = await client.query<PlatformTenantRow>(
          `SELECT ${platformTenantProjection}
           FROM tenants
           ${platformTenantJoins}
           WHERE tenants.id = $1`,
          [tenantId],
        );
        return result.rows[0] ? mapTenant(result.rows[0]) : null;
      });
    },

    async setTenantOperationalStatus(
      authSubject: string,
      tenantId: string,
      status: 'ACTIVE' | 'SUSPENDED',
    ): Promise<boolean> {
      return transaction(pool, async (client) => {
        await setPlatformPrincipal(client, authSubject);
        const updated = await client.query(
          `UPDATE tenants SET operational_status = $2 WHERE id = $1`,
          [tenantId, status],
        );
        return updated.rowCount === 1;
      });
    },

    async recordSupportEvent(
      authSubject: string,
      tenantId: string,
      action: 'PLATFORM_SUPPORT_ENTERED' | 'PLATFORM_SUPPORT_EXITED',
    ): Promise<void> {
      await transaction(pool, async (client) => {
        await setTenantPrincipal(client, authSubject, tenantId, 'PLATFORM_SUPPORT');
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id
           ) VALUES ($1, $2, $3, 'TENANT', $1)`,
          [tenantId, authSubject, action],
        );
      });
    },
  };
}
