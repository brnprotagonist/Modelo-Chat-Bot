import type { Pool, PoolClient } from 'pg';
import { whatsappConnectedSql, whatsappConnectionStateSql } from './kapso-connection.js';
import type { WhatsAppConnectionState } from './kapso-connection.js';
import type { ActorScope } from './principal.js';
import {
  createTenantTransaction,
  readMembershipAccess,
  type TenantActor,
} from './tenant-transaction.js';
import { DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT, readPaymentSettingsText } from './payment-card.js';

export const TEAM_PERMISSIONS = [
  'APROVAR_PAGAMENTOS',
  'APROVAR_REJEITAR_ORCAMENTOS',
  'ASSUMIR_CHAT',
  'GERENCIAR_EQUIPE',
  'VISUALIZAR_ORCAMENTOS',
] as const;
export type TeamPermission = (typeof TEAM_PERMISSIONS)[number];

export type TeamMemberView = {
  authSubject: string;
  email: string;
  displayName: string | null;
  role: 'OWNER' | 'MEMBER';
  permissions: TeamPermission[];
};

export type PixKeyType = 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';

export type PaymentMethodView = {
  id: string;
  method: 'PIX';
  label: string;
  pixKeyType: PixKeyType;
  pixKey: string;
  recipientName: string;
  isDefault: boolean;
};

export type PaymentMethodInput = Omit<PaymentMethodView, 'id' | 'method'>;

const DEFAULT_RETENTION_POLICY = {
  rawMediaDaysAfterOpportunityClose: 30,
  messagesDaysAfterOpportunityClose: 90,
  commercialMemoryMonthsAfterLastActivity: 12,
  technicalLogsDays: 30,
  criticalAuditMonths: 12,
} as const;

type ActorContext = {
  role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN';
  permissions: TeamPermission[];
  canManageTeam: boolean;
};

async function getActorContext(
  client: PoolClient,
  actor: TenantActor,
): Promise<ActorContext | null> {
  const access = await readMembershipAccess(client, actor);
  if (!access) return null;
  const canManageTeam =
    access.role === 'PLATFORM_ADMIN' ||
    access.role === 'OWNER' ||
    access.permissions.includes('GERENCIAR_EQUIPE');
  if (canManageTeam) await client.query(`SELECT set_config('app.team_manager', 'true', true)`);
  return {
    role: access.role,
    permissions: access.role === 'PLATFORM_ADMIN' ? [...TEAM_PERMISSIONS] : access.permissions,
    canManageTeam,
  };
}

async function readMembers(
  client: PoolClient,
  tenantId: string,
  authSubject: string | null = null,
): Promise<TeamMemberView[]> {
  const result = await client.query<{
    auth_subject: string;
    email: string;
    display_name: string | null;
    role: 'OWNER' | 'MEMBER';
    permissions: TeamPermission[];
  }>(
    `SELECT memberships.auth_subject,
            admin_identities.email,
            admin_identities.display_name,
            memberships.role,
            COALESCE(
              array_agg(membership_permissions.permission ORDER BY membership_permissions.permission)
                FILTER (
                  WHERE membership_permissions.permission IS NOT NULL
                    AND membership_permissions.is_active
                ),
              ARRAY[]::text[]
            ) AS permissions
     FROM memberships
     JOIN admin_identities ON admin_identities.auth_subject = memberships.auth_subject
     LEFT JOIN membership_permissions
       ON membership_permissions.tenant_id = memberships.tenant_id
      AND membership_permissions.auth_subject = memberships.auth_subject
     WHERE memberships.tenant_id = $1
       AND ($2::text IS NULL OR memberships.auth_subject = $2)
       AND memberships.is_active
     GROUP BY memberships.auth_subject, admin_identities.email, admin_identities.display_name, memberships.role, memberships.created_at
     ORDER BY CASE memberships.role WHEN 'OWNER' THEN 0 ELSE 1 END, memberships.created_at, memberships.auth_subject`,
    [tenantId, authSubject],
  );
  return result.rows.map((row) => ({
    authSubject: row.auth_subject,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    permissions: row.permissions,
  }));
}

async function readMember(client: PoolClient, tenantId: string, authSubject: string) {
  return (await readMembers(client, tenantId, authSubject))[0] ?? null;
}

async function readPaymentMethods(
  client: PoolClient,
  tenantId: string,
): Promise<PaymentMethodView[]> {
  const result = await client.query<{
    id: string;
    label: string;
    pix_key_type: PixKeyType;
    pix_key: string;
    recipient_name: string;
    is_default: boolean;
  }>(
    `SELECT id, label, pix_key_type, pix_key, recipient_name, is_default
     FROM tenant_payment_methods
     WHERE tenant_id = $1 AND is_active
     ORDER BY is_default DESC, created_at, id`,
    [tenantId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    method: 'PIX' as const,
    label: row.label,
    pixKeyType: row.pix_key_type,
    pixKey: row.pix_key,
    recipientName: row.recipient_name,
    isDefault: row.is_default,
  }));
}

export function createSettingsStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);
  return {
    async syncAdminIdentity(authSubject: string, email: string, displayName: string | null) {
      await transactions.asIdentity(authSubject, async (client) => {
        await client.query(
          `INSERT INTO admin_identities (auth_subject, email, display_name)
           VALUES ($1, $2, $3)
           ON CONFLICT (auth_subject) DO UPDATE
           SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
          [authSubject, email.toLowerCase(), displayName],
        );
      });
    },

    async getTenantSettings(authSubject: string, tenantId: string, scope: ActorScope = 'TENANT') {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const actorContext = await getActorContext(client, actor);
        if (!actorContext) throw new Error('Settings membership was not found');
        const canManagePaymentMethods =
          actorContext.role === 'OWNER' || actorContext.role === 'PLATFORM_ADMIN';
        const paymentMethods = canManagePaymentMethods
          ? await readPaymentMethods(client, tenantId)
          : [];

        const whatsapp = await client.query<{ count: string }>(
          `SELECT count(*)::text AS count
           FROM whatsapp_integrations
           WHERE tenant_id = $1
             AND ${whatsappConnectedSql('whatsapp_integrations')}`,
          [tenantId],
        );
        const whatsappConnection = await client.query<{
          integration_id: string;
          state: WhatsAppConnectionState;
          health_checked_at: Date | null;
          health_reason_code: string | null;
        }>(
          `SELECT phone_number_id AS integration_id,
                  ${whatsappConnectionStateSql('whatsapp_integrations')} AS state,
                  health_checked_at,
                  health_reason_code
           FROM whatsapp_integrations
           WHERE tenant_id = $1
           ORDER BY connected_at DESC NULLS LAST, phone_number_id
           LIMIT 1`,
          [tenantId],
        );
        const playbook = await client.query<{
          version: string;
          published_at: Date;
          source_refs: unknown;
        }>(
          `SELECT playbook_versions.version,
                  playbook_versions.published_at,
                  playbook_versions.source_refs
           FROM active_playbooks
           JOIN playbook_versions
             ON playbook_versions.tenant_id = active_playbooks.tenant_id
            AND playbook_versions.id = active_playbooks.playbook_version_id
           WHERE active_playbooks.tenant_id = $1`,
          [tenantId],
        );
        const lastRequest = await client.query<{ created_at: Date }>(
          `SELECT created_at
           FROM audit_events
           WHERE tenant_id = $1
             AND action = 'PLAYBOOK_CHANGE_REQUESTED'
             AND target_type = 'TENANT'
             AND target_id = $1
           ORDER BY created_at DESC
           LIMIT 1`,
          [tenantId],
        );

        let team: TeamMemberView[] = [];
        if (actorContext.canManageTeam) {
          team = await readMembers(client, tenantId);
        }

        const activePlaybook = playbook.rows[0];
        const sources = Array.isArray(activePlaybook?.source_refs)
          ? activePlaybook.source_refs.filter(
              (source): source is string => typeof source === 'string',
            )
          : [];
        const integrationCount = Number(whatsapp.rows[0]?.count ?? 0);
        const paymentSettings = await readPaymentSettingsText(client, tenantId);

        return {
          canManageTeam: actorContext.canManageTeam,
          canManagePaymentMethods,
          canEditPaymentNotIdentifiedText:
            actorContext.role === 'OWNER' ||
            actorContext.role === 'PLATFORM_ADMIN' ||
            actorContext.permissions.includes('APROVAR_PAGAMENTOS'),
          canRequestPlaybookChange: actorContext.role !== 'MEMBER',
          viewerPermissions: actorContext.permissions,
          paymentMethods,
          paymentNotIdentifiedText:
            paymentSettings.rows[0]?.not_identified_message ?? DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT,
          whatsapp: {
            connected: integrationCount > 0,
            integrationCount,
            state: whatsappConnection.rows[0]?.state ?? 'never',
            checkedAt: whatsappConnection.rows[0]?.health_checked_at ?? null,
            reasonCode: whatsappConnection.rows[0]?.health_reason_code ?? null,
            integrationId: whatsappConnection.rows[0]?.integration_id ?? null,
          },
          retention: DEFAULT_RETENTION_POLICY,
          playbook: activePlaybook
            ? {
                version: activePlaybook.version,
                publishedAt: activePlaybook.published_at,
                sources,
                lastChangeRequestAt: lastRequest.rows[0]?.created_at ?? null,
              }
            : null,
          team,
        };
      });
    },

    async addTeamMember(
      authSubject: string,
      tenantId: string,
      email: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = { authSubject, tenantId, scope };
      try {
        return await transactions.asTenantActor(actor, async (client) => {
          const actorContext = await getActorContext(client, actor);
          if (!actorContext?.canManageTeam) return { status: 'forbidden' as const };

          const normalizedEmail = email.toLowerCase();
          await client.query(`SELECT set_config('app.target_email', $1, true)`, [normalizedEmail]);
          const identity = await client.query<{ auth_subject: string }>(
            `SELECT auth_subject FROM admin_identities WHERE lower(email) = $1`,
            [normalizedEmail],
          );
          const targetAuthSubject = identity.rows[0]?.auth_subject;
          if (!targetAuthSubject) return { status: 'identity_not_found' as const };

          await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
            tenantId,
            targetAuthSubject,
          ]);
          const existing = await readMember(client, tenantId, targetAuthSubject);
          if (existing) return { status: 'already_member' as const };

          const reactivated = await client.query(
            `UPDATE memberships
           SET is_active = true
           WHERE tenant_id = $1
             AND auth_subject = $2
             AND role = 'MEMBER'
             AND NOT is_active`,
            [tenantId, targetAuthSubject],
          );
          if (reactivated.rowCount === 0) {
            await client.query(
              `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
             VALUES ($1, $2, 'MEMBER', true)`,
              [tenantId, targetAuthSubject],
            );
          }
          await client.query(
            `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'TEAM_MEMBER_ADDED', 'TENANT', $1, $3)`,
            [tenantId, authSubject, correlationId],
          );
          const member = await readMember(client, tenantId, targetAuthSubject);
          if (!member) throw new Error('Added team member could not be read');
          return { status: 'added' as const, member };
        });
      } catch (error) {
        if (
          error instanceof Error &&
          'code' in error &&
          error.code === '23505' &&
          'constraint' in error &&
          error.constraint === 'memberships_one_active_tenant_per_identity_idx'
        ) {
          return { status: 'membership_conflict' as const };
        }
        throw error;
      }
    },

    async setTeamMemberPermissions(
      authSubject: string,
      tenantId: string,
      targetAuthSubject: string,
      permissions: TeamPermission[],
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const actorContext = await getActorContext(client, actor);
        if (!actorContext?.canManageTeam) return { status: 'forbidden' as const };
        const target = await readMember(client, tenantId, targetAuthSubject);
        if (!target) return { status: 'not_found' as const };
        if (target.role === 'OWNER') return { status: 'protected_owner' as const };

        await client.query(
          `UPDATE membership_permissions
           SET is_active = false
           WHERE tenant_id = $1 AND auth_subject = $2 AND is_active`,
          [tenantId, targetAuthSubject],
        );
        for (const permission of [...new Set(permissions)].sort()) {
          await client.query(
            `INSERT INTO membership_permissions (tenant_id, auth_subject, permission, is_active)
             VALUES ($1, $2, $3, true)
             ON CONFLICT (tenant_id, auth_subject, permission) DO UPDATE
             SET is_active = true`,
            [tenantId, targetAuthSubject, permission],
          );
        }
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'TEAM_PERMISSIONS_UPDATED', 'TENANT', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        const member = await readMember(client, tenantId, targetAuthSubject);
        if (!member) throw new Error('Updated team member could not be read');
        return { status: 'updated' as const, member };
      });
    },

    async revokeTeamMember(
      authSubject: string,
      tenantId: string,
      targetAuthSubject: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const actorContext = await getActorContext(client, actor);
        if (!actorContext?.canManageTeam) return { status: 'forbidden' as const };
        const target = await readMember(client, tenantId, targetAuthSubject);
        if (!target) return { status: 'not_found' as const };
        if (target.role === 'OWNER') return { status: 'protected_owner' as const };

        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'TEAM_MEMBER_REVOKED', 'TENANT', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        await client.query(
          `UPDATE membership_permissions
           SET is_active = false
           WHERE tenant_id = $1 AND auth_subject = $2 AND is_active`,
          [tenantId, targetAuthSubject],
        );
        const revoked = await client.query(
          `UPDATE memberships
           SET is_active = false
           WHERE tenant_id = $1
             AND auth_subject = $2
             AND role = 'MEMBER'
             AND is_active
           RETURNING auth_subject`,
          [tenantId, targetAuthSubject],
        );
        return revoked.rowCount === 1
          ? { status: 'revoked' as const }
          : { status: 'not_found' as const };
      });
    },

    async replacePaymentMethods(
      authSubject: string,
      tenantId: string,
      methods: PaymentMethodInput[],
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const actorContext = await getActorContext(client, actor);
        if (
          !actorContext ||
          (actorContext.role !== 'OWNER' && actorContext.role !== 'PLATFORM_ADMIN')
        ) {
          return { status: 'forbidden' as const };
        }
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('payment-methods'), hashtext($1))`,
          [tenantId],
        );
        await client.query(
          `UPDATE tenant_payment_methods
           SET is_active = false, is_default = false, updated_at = now()
           WHERE tenant_id = $1 AND is_active`,
          [tenantId],
        );
        for (const method of methods) {
          await client.query(
            `INSERT INTO tenant_payment_methods (
               tenant_id, method, label, pix_key_type, pix_key, recipient_name, is_default, is_active
             ) VALUES ($1, 'PIX', $2, $3, $4, $5, $6, true)
             ON CONFLICT (tenant_id, pix_key) DO UPDATE
             SET label = EXCLUDED.label,
                 pix_key_type = EXCLUDED.pix_key_type,
                 recipient_name = EXCLUDED.recipient_name,
                 is_default = EXCLUDED.is_default,
                 is_active = true,
                 updated_at = now()`,
            [
              tenantId,
              method.label,
              method.pixKeyType,
              method.pixKey,
              method.recipientName,
              method.isDefault,
            ],
          );
        }
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PAYMENT_METHODS_UPDATED', 'TENANT', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        return {
          status: 'updated' as const,
          paymentMethods: await readPaymentMethods(client, tenantId),
        };
      });
    },

    async requestPlaybookChange(
      authSubject: string,
      tenantId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const actorContext = await getActorContext(client, actor);
        if (!actorContext || actorContext.role === 'MEMBER') {
          return { status: 'forbidden' as const };
        }
        const inserted = await client.query<{ created_at: Date }>(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PLAYBOOK_CHANGE_REQUESTED', 'TENANT', $1, $3)
           RETURNING created_at`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'requested' as const, requestedAt: inserted.rows[0]!.created_at };
      });
    },
  };
}
