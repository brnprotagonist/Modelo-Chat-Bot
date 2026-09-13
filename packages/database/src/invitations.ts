import { Pool, type PoolClient } from 'pg';
import { setPlatformPrincipal, setTenantPrincipal, type ActorScope } from './principal.js';

export type InvitationRole = 'OWNER' | 'MEMBER';
export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED';
export type InvitationDeliveryStatus = 'PENDING' | 'SENT' | 'FAILED';
export type InvitationManager = {
  authSubject: string;
  tenantId: string;
  scope: 'PLATFORM' | ActorScope;
};
export type ManagedInvitation = {
  id: string;
  tenantId: string;
  email: string;
  inviteeName: string | null;
  role: InvitationRole;
  permissions: string[];
  status: InvitationStatus;
  deliveryStatus: InvitationDeliveryStatus;
  expiresAt: Date;
};
export type InspectedInvitation = ManagedInvitation & { tenantName: string };

type InvitationRow = {
  id: string;
  tenant_id: string;
  email: string;
  invitee_name: string | null;
  role: InvitationRole;
  permissions: string[];
  status: InvitationStatus;
  delivery_status: InvitationDeliveryStatus;
  expires_at: Date;
};

type InspectedInvitationRow = InvitationRow & { tenant_name: string };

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

function mapInvitation(row: InvitationRow): ManagedInvitation {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    email: row.email,
    inviteeName: row.invitee_name,
    role: row.role,
    permissions: row.permissions,
    status: row.status,
    deliveryStatus: row.delivery_status,
    expiresAt: row.expires_at,
  };
}

async function authorizeManager(client: PoolClient, manager: InvitationManager): Promise<boolean> {
  if (manager.scope === 'PLATFORM') {
    await setPlatformPrincipal(client, manager.authSubject);
    const platform = await client.query<{ allowed: boolean }>(
      `SELECT app_is_platform_admin() AS allowed`,
    );
    return platform.rows[0]?.allowed === true;
  }

  await setTenantPrincipal(client, manager.authSubject, manager.tenantId, manager.scope);
  if (manager.scope === 'PLATFORM_SUPPORT') {
    const platform = await client.query<{ allowed: boolean }>(
      `SELECT app_is_platform_admin() AS allowed`,
    );
    return platform.rows[0]?.allowed === true;
  }

  const allowed = await client.query(
    `SELECT 1
     FROM memberships
     WHERE tenant_id = $1 AND auth_subject = $2 AND is_active
       AND (
         role = 'OWNER'
         OR EXISTS (
           SELECT 1 FROM membership_permissions
           WHERE tenant_id = $1 AND auth_subject = $2
             AND permission = 'GERENCIAR_EQUIPE' AND is_active
         )
       )`,
    [manager.tenantId, manager.authSubject],
  );
  if (allowed.rowCount !== 1) return false;
  await client.query(`SELECT set_config('app.team_manager', 'true', true)`);
  return true;
}

export function createInvitationStore(pool: Pool) {
  return {
    async createInvitation(
      manager: InvitationManager,
      input: {
        email: string;
        inviteeName: string | null;
        role: InvitationRole;
        permissions: string[];
        tokenSha256: string;
        expiresAt: Date;
      },
    ): Promise<ManagedInvitation | null> {
      return transaction(pool, async (client) => {
        if (!(await authorizeManager(client, manager))) return null;
        const inserted = await client.query<InvitationRow>(
          `INSERT INTO tenant_invitations (
             tenant_id, email, invitee_name, role, permissions, token_sha256,
             invited_by_auth_subject, expires_at
           ) VALUES ($1, lower($2), $3, $4, $5::text[], $6, $7, $8)
           RETURNING id, tenant_id, email, invitee_name, role, permissions,
                     status, delivery_status, expires_at`,
          [
            manager.tenantId,
            input.email,
            input.inviteeName,
            input.role,
            input.permissions,
            input.tokenSha256,
            manager.authSubject,
            input.expiresAt,
          ],
        );
        return inserted.rows[0] ? mapInvitation(inserted.rows[0]) : null;
      });
    },

    async getManagedInvitation(
      manager: InvitationManager,
      invitationId: string,
    ): Promise<ManagedInvitation | null> {
      return transaction(pool, async (client) => {
        if (!(await authorizeManager(client, manager))) return null;
        const result = await client.query<InvitationRow>(
          `SELECT id, tenant_id, email, invitee_name, role, permissions,
                  status, delivery_status, expires_at
           FROM tenant_invitations
           WHERE id = $1 AND tenant_id = $2`,
          [invitationId, manager.tenantId],
        );
        return result.rows[0] ? mapInvitation(result.rows[0]) : null;
      });
    },

    async replaceInvitationToken(
      manager: InvitationManager,
      invitationId: string,
      tokenSha256: string,
      expiresAt: Date,
    ): Promise<ManagedInvitation | null> {
      return transaction(pool, async (client) => {
        if (!(await authorizeManager(client, manager))) return null;
        const updated = await client.query<InvitationRow>(
          `UPDATE tenant_invitations
           SET token_sha256 = $3, expires_at = $4, delivery_status = 'PENDING',
               last_sent_at = NULL, updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = 'PENDING'
           RETURNING id, tenant_id, email, invitee_name, role, permissions,
                     status, delivery_status, expires_at`,
          [invitationId, manager.tenantId, tokenSha256, expiresAt],
        );
        return updated.rows[0] ? mapInvitation(updated.rows[0]) : null;
      });
    },

    async markInvitationDelivery(
      manager: InvitationManager,
      invitationId: string,
      status: 'SENT' | 'FAILED',
    ): Promise<boolean> {
      return transaction(pool, async (client) => {
        if (!(await authorizeManager(client, manager))) return false;
        const updated = await client.query(
          `UPDATE tenant_invitations
           SET delivery_status = $3, last_sent_at = CASE WHEN $3 = 'SENT' THEN now() ELSE last_sent_at END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = 'PENDING'`,
          [invitationId, manager.tenantId, status],
        );
        return updated.rowCount === 1;
      });
    },

    async revokeInvitation(manager: InvitationManager, invitationId: string): Promise<boolean> {
      return transaction(pool, async (client) => {
        if (!(await authorizeManager(client, manager))) return false;
        const updated = await client.query(
          `UPDATE tenant_invitations
           SET status = 'REVOKED', updated_at = now()
           WHERE id = $1 AND tenant_id = $2 AND status = 'PENDING'`,
          [invitationId, manager.tenantId],
        );
        return updated.rowCount === 1;
      });
    },

    async listPendingTenantInvitations(manager: InvitationManager): Promise<ManagedInvitation[]> {
      return transaction(pool, async (client) => {
        if (!(await authorizeManager(client, manager))) return [];
        const result = await client.query<InvitationRow>(
          `SELECT id, tenant_id, email, invitee_name, role, permissions,
                  status, delivery_status, expires_at
           FROM tenant_invitations
           WHERE tenant_id = $1 AND status = 'PENDING'
           ORDER BY created_at`,
          [manager.tenantId],
        );
        return result.rows.map(mapInvitation);
      });
    },

    async inspectInvitation(tokenSha256: string): Promise<InspectedInvitation | null> {
      return transaction(pool, async (client) => {
        await client.query(`SELECT set_config('app.invite_token_sha256', $1, true)`, [tokenSha256]);
        const result = await client.query<InspectedInvitationRow>(
          `SELECT tenant_invitations.id, tenant_invitations.tenant_id, tenant_invitations.email,
                  tenant_invitations.invitee_name, tenant_invitations.role,
                  tenant_invitations.permissions, tenant_invitations.status,
                  tenant_invitations.delivery_status, tenant_invitations.expires_at,
                  tenants.name AS tenant_name
           FROM tenant_invitations
           JOIN tenants ON tenants.id = tenant_invitations.tenant_id
           WHERE tenant_invitations.token_sha256 = $1`,
          [tokenSha256],
        );
        const row = result.rows[0];
        return row ? { ...mapInvitation(row), tenantName: row.tenant_name } : null;
      });
    },

    async acceptInvitation(
      tokenSha256: string,
      identity: { authSubject: string; email: string },
    ): Promise<
      | { status: 'accepted'; tenantId: string; role: InvitationRole }
      | {
          status:
            | 'invalid'
            | 'expired'
            | 'revoked'
            | 'already_accepted'
            | 'email_mismatch'
            | 'membership_conflict';
        }
    > {
      return transaction(pool, async (client) => {
        const normalizedEmail = identity.email.trim().toLowerCase();
        await client.query(`SELECT set_config('app.invite_token_sha256', $1, true)`, [tokenSha256]);
        await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [
          identity.authSubject,
        ]);
        await client.query(`SELECT set_config('app.auth_email', $1, true)`, [normalizedEmail]);

        const result = await client.query<InvitationRow>(
          `SELECT id, tenant_id, email, invitee_name, role, permissions,
                  status, delivery_status, expires_at
           FROM tenant_invitations
           WHERE token_sha256 = $1
           FOR UPDATE`,
          [tokenSha256],
        );
        const invitation = result.rows[0];
        if (!invitation) return { status: 'invalid' as const };
        if (invitation.status === 'REVOKED') return { status: 'revoked' as const };
        if (invitation.status === 'ACCEPTED') return { status: 'already_accepted' as const };
        if (invitation.expires_at <= new Date()) return { status: 'expired' as const };
        if (invitation.email.toLowerCase() !== normalizedEmail)
          return { status: 'email_mismatch' as const };

        const existingActive = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM memberships WHERE auth_subject = $1 AND is_active`,
          [identity.authSubject],
        );
        if (existingActive.rowCount) return { status: 'membership_conflict' as const };

        const reactivated = await client.query(
          `UPDATE memberships
           SET is_active = true
           WHERE tenant_id = $1 AND auth_subject = $2 AND role = $3 AND NOT is_active`,
          [invitation.tenant_id, identity.authSubject, invitation.role],
        );
        if (reactivated.rowCount === 0) {
          await client.query(
            `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
             VALUES ($1, $2, $3, true)`,
            [invitation.tenant_id, identity.authSubject, invitation.role],
          );
        }

        if (invitation.role === 'MEMBER') {
          await client.query(
            `UPDATE membership_permissions
             SET is_active = false
             WHERE tenant_id = $1 AND auth_subject = $2 AND is_active`,
            [invitation.tenant_id, identity.authSubject],
          );
          for (const permission of [...new Set(invitation.permissions)].sort()) {
            await client.query(
              `INSERT INTO membership_permissions (tenant_id, auth_subject, permission, is_active)
               VALUES ($1, $2, $3, true)
               ON CONFLICT (tenant_id, auth_subject, permission) DO UPDATE SET is_active = true`,
              [invitation.tenant_id, identity.authSubject, permission],
            );
          }
        }

        await client.query(
          `UPDATE tenant_invitations
           SET status = 'ACCEPTED', accepted_at = now(), accepted_by_auth_subject = $2, updated_at = now()
           WHERE id = $1`,
          [invitation.id, identity.authSubject],
        );
        return {
          status: 'accepted' as const,
          tenantId: invitation.tenant_id,
          role: invitation.role,
        };
      });
    },
  };
}
