import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import {
  whatsappConnectedSql,
  whatsappConnectionStateSql,
  whatsappLiveSql,
  type WhatsAppConnectionState,
} from './kapso-connection.js';
import { createTenantTransaction } from './tenant-transaction.js';
import {
  deriveBillingState,
  GRACE_PERIOD_MS,
  type BillingStateSummary,
  type SubscriptionState,
} from './billing.js';

export type PlatformTenantSummary = {
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
  /** Isenção de cobrança: teste grátis sem prazo. */
  billingExempt: boolean;
  billingExemptChangedAt: Date | null;
  /** Estado real da cobrança, derivado no servidor dos fatos guardados. */
  billing: BillingStateSummary;
  whatsappConnected: boolean;
  /** Estado fino do canal WhatsApp; `never` quando não há integração viva. */
  whatsappState: WhatsAppConnectionState;
  owner: { email: string; displayName: string | null } | null;
  pendingOwnerInvite: {
    id: string;
    email: string;
    expiresAt: Date;
    deliveryStatus: 'PENDING' | 'SENT' | 'FAILED';
  } | null;
  activePlaybookVersion: string | null;
  ownedByActor?: boolean;
};

type PlatformTenantRow = {
  id: string;
  slug: string;
  name: string;
  operational_status: 'ACTIVE' | 'SUSPENDED';
  billing_exempt: boolean;
  billing_exempt_changed_at: Date | null;
  trial_eligible: boolean;
  trial_started_at: Date | null;
  billing_exempt_grace_ends_at: Date | null;
  subscription_status: SubscriptionState | null;
  subscription_current_period_end: Date | null;
  subscription_cancel_at_period_end: boolean | null;
  whatsapp_connected: boolean;
  whatsapp_state: WhatsAppConnectionState;
  owner_email: string | null;
  owner_display_name: string | null;
  invite_id: string | null;
  invite_email: string | null;
  invite_expires_at: Date | null;
  invite_delivery_status: 'PENDING' | 'SENT' | 'FAILED' | null;
  active_playbook_version: string | null;
  owned_by_actor?: boolean;
};

function slugBase(name: string) {
  return (
    name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'empresa'
  );
}

function mapTenant(row: PlatformTenantRow, now: Date = new Date()): PlatformTenantSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    operationalStatus: row.operational_status,
    billingExempt: row.billing_exempt,
    billingExemptChangedAt: row.billing_exempt_changed_at,
    billing: deriveBillingState(
      {
        billingExempt: row.billing_exempt,
        trialEligible: row.trial_eligible,
        trialStartedAt: row.trial_started_at,
        billingExemptGraceEndsAt: row.billing_exempt_grace_ends_at,
        status: row.subscription_status,
        currentPeriodEnd: row.subscription_current_period_end,
        cancelAtPeriodEnd: row.subscription_cancel_at_period_end ?? false,
      },
      now,
    ),
    whatsappConnected: row.whatsapp_connected,
    whatsappState: row.whatsapp_state,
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
    ...(row.owned_by_actor ? { ownedByActor: true } : {}),
  };
}

const platformTenantProjection = `
  tenants.id,
  tenants.slug,
  tenants.name,
  tenants.operational_status,
  tenants.billing_exempt,
  tenants.billing_exempt_changed_at,
  (tenants.trial_eligible OR tenants.created_by_auth_subject IS NOT NULL) AS trial_eligible,
  tenants.trial_started_at,
  tenants.billing_exempt_grace_ends_at,
  subscription.status AS subscription_status,
  subscription.current_period_end AS subscription_current_period_end,
  subscription.cancel_at_period_end AS subscription_cancel_at_period_end,
  EXISTS (
    SELECT 1 FROM whatsapp_integrations
    WHERE whatsapp_integrations.tenant_id = tenants.id
      AND ${whatsappConnectedSql('whatsapp_integrations')}
  ) AS whatsapp_connected,
  COALESCE((
    SELECT ${whatsappConnectionStateSql('whatsapp_integrations')}
    FROM whatsapp_integrations
    WHERE whatsapp_integrations.tenant_id = tenants.id
      AND ${whatsappLiveSql('whatsapp_integrations')}
    ORDER BY whatsapp_integrations.connected_at DESC NULLS LAST,
             whatsapp_integrations.phone_number_id
    LIMIT 1
  ), 'never') AS whatsapp_state,
  owner.email AS owner_email,
  owner.display_name AS owner_display_name,
  owner_invite.id AS invite_id,
  owner_invite.email AS invite_email,
  owner_invite.expires_at AS invite_expires_at,
  owner_invite.delivery_status AS invite_delivery_status,
  playbook.version AS active_playbook_version`;

const platformTenantJoins = `
  LEFT JOIN billing_subscriptions subscription ON subscription.tenant_id = tenants.id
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
  const transactions = createTenantTransaction(pool);
  return {
    async isPlatformAdmin(authSubject: string): Promise<boolean> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const result = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        return result.rows[0]?.allowed === true;
      });
    },

    async createPlatformTenantWithOwnerInvitation(
      authSubject: string,
      input: {
        name: string;
        ownerName: string;
        ownerEmail: string;
        tokenSha256: string;
        expiresAt: Date;
      },
    ) {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return null;

        const base = slugBase(input.name);
        let slug = base;
        for (let suffix = 2; ; suffix += 1) {
          const exists = await client.query(`SELECT 1 FROM tenants WHERE slug = $1`, [slug]);
          if (exists.rowCount === 0) break;
          slug = `${base}-${suffix}`;
        }
        const tenantId = randomUUID();
        await client.query(
          `INSERT INTO tenants (id, slug, name, operational_status)
           VALUES ($1, $2, $3, 'ACTIVE')`,
          [tenantId, slug, input.name],
        );
        const invitation = await client.query<{
          id: string;
          email: string;
          status: 'PENDING';
          delivery_status: 'PENDING';
          expires_at: Date;
        }>(
          `INSERT INTO tenant_invitations (
             tenant_id, email, invitee_name, role, permissions, token_sha256,
             invited_by_auth_subject, expires_at
           ) VALUES ($1, lower($2), $3, 'OWNER', ARRAY[]::text[], $4, $5, $6)
           RETURNING id, email, status, delivery_status, expires_at`,
          [
            tenantId,
            input.ownerEmail,
            input.ownerName,
            input.tokenSha256,
            authSubject,
            input.expiresAt,
          ],
        );
        const ownerInvite = invitation.rows[0]!;
        return {
          tenant: { id: tenantId, slug, name: input.name, operationalStatus: 'ACTIVE' as const },
          ownerInvite: {
            id: ownerInvite.id,
            tenantId,
            email: ownerInvite.email,
            inviteeName: input.ownerName,
            role: 'OWNER' as const,
            permissions: [] as string[],
            status: ownerInvite.status,
            deliveryStatus: ownerInvite.delivery_status,
            expiresAt: ownerInvite.expires_at,
          },
        };
      });
    },

    async listPlatformTenants(authSubject: string): Promise<PlatformTenantSummary[]> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const result = await client.query<PlatformTenantRow>(
          `SELECT ${platformTenantProjection}
           FROM tenants
           ${platformTenantJoins}
           ORDER BY tenants.name, tenants.id`,
        );
        const now = new Date();
        return result.rows.map((row) => mapTenant(row, now));
      });
    },

    async getPlatformTenant(
      authSubject: string,
      tenantId: string,
    ): Promise<PlatformTenantSummary | null> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const result = await client.query<PlatformTenantRow>(
          `SELECT ${platformTenantProjection},
             EXISTS (
               SELECT 1 FROM memberships m
               WHERE m.tenant_id = tenants.id
                 AND m.auth_subject = $2
                 AND m.role = 'OWNER'
                 AND m.is_active
             ) AS owned_by_actor
           FROM tenants
           ${platformTenantJoins}
           WHERE tenants.id = $1`,
          [tenantId, authSubject],
        );
        return result.rows[0] ? mapTenant(result.rows[0]) : null;
      });
    },

    async setTenantOperationalStatus(
      authSubject: string,
      tenantId: string,
      status: 'ACTIVE' | 'SUSPENDED',
    ): Promise<boolean> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const updated = await client.query<{ operational_status: 'ACTIVE' | 'SUSPENDED' }>(
          `UPDATE tenants
           SET operational_status = $2
           WHERE id = $1 AND operational_status <> $2
           RETURNING operational_status`,
          [tenantId, status],
        );
        if (updated.rowCount === 0) {
          const existing = await client.query(`SELECT 1 FROM tenants WHERE id = $1`, [tenantId]);
          return existing.rowCount === 1;
        }
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id
           ) VALUES ($1, $2, $3, 'TENANT', $1)`,
          [
            tenantId,
            authSubject,
            status === 'SUSPENDED' ? 'TENANT_SUSPENDED' : 'TENANT_REACTIVATED',
          ],
        );
        return true;
      });
    },

    /**
     * Liga ou desliga o teste grátis sem prazo da empresa. Repetir o valor
     * atual responde sucesso sem gravar segunda linha de auditoria. Ao
     * desligar de verdade, abre a tolerância de 5 dias antes de a IA pausar;
     * ao ligar de novo, ela limpa.
     */
    async setTenantBillingExemption(
      authSubject: string,
      tenantId: string,
      exempt: boolean,
    ): Promise<boolean> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const graceEndsAt = exempt ? null : new Date(Date.now() + GRACE_PERIOD_MS);
        const updated = await client.query<{ billing_exempt: boolean }>(
          `UPDATE tenants
           SET billing_exempt = $2,
               billing_exempt_changed_at = now(),
               billing_exempt_changed_by = $3,
               billing_exempt_grace_ends_at = $4
           WHERE id = $1 AND billing_exempt IS DISTINCT FROM $2
           RETURNING billing_exempt`,
          [tenantId, exempt, authSubject, graceEndsAt],
        );
        if (updated.rowCount === 0) {
          const existing = await client.query(`SELECT 1 FROM tenants WHERE id = $1`, [tenantId]);
          return existing.rowCount === 1;
        }
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id
           ) VALUES ($1, $2, $3, 'TENANT', $1)`,
          [
            tenantId,
            authSubject,
            exempt ? 'tenant.billing_exemption.enabled' : 'tenant.billing_exemption.disabled',
          ],
        );
        return true;
      });
    },

    async recordSupportEvent(
      authSubject: string,
      tenantId: string,
      action: 'PLATFORM_SUPPORT_ENTERED' | 'PLATFORM_SUPPORT_EXITED',
    ): Promise<void> {
      await transactions.asPulsoSupport(authSubject, tenantId, async (client) => {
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
