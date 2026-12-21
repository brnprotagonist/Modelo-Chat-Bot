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

export type PlatformTenantBillingChoice = 'trial' | 'normal' | 'exempt';

/** Aviso ao proprietário já enviado; `excerpt` é o começo do texto enviado. */
export type PlatformOwnerNotice = {
  createdAt: Date;
  excerpt: string;
  to: string;
};

export type PlatformTenantSummary = {
  id: string;
  slug: string;
  name: string;
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
  /** Segmento livre da empresa, só informativo; `null` quando não informado. */
  segment: string | null;
  /** WhatsApp do dono para contato manual; a Pulso nunca envia mensagem para ele. */
  ownerWhatsapp: string | null;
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
  /** Teto de IA da empresa no mês (Brasília); `capMicroUsd: null` é sem teto. */
  ai: { spentMicroUsd: number; capMicroUsd: number | null; capRevision: number };
};

type PlatformTenantRow = {
  id: string;
  slug: string;
  name: string;
  operational_status: 'ACTIVE' | 'SUSPENDED';
  segment: string | null;
  owner_whatsapp: string | null;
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
  ai_spent_micro_usd: string;
  ai_cap_micro_usd: string | null;
  ai_cap_revision: number;
};

/**
 * Normaliza o WhatsApp do dono para `+<dígitos>` ou devolve `null` quando o
 * número não é válido. Aceita `+` internacional (7–15 dígitos, primeiro
 * diferente de zero) ou brasileiro sem `+` (DDD + número de 10/11 dígitos,
 * DDD 11–99 e 9 como terceiro dígito nos de 11; ou 12/13 dígitos com o `55`
 * na frente, com as mesmas regras do número nacional). Espaços, pontos,
 * traços e parênteses são ignorados.
 */
export function normalizeOwnerWhatsapp(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.replace(/[\s.()-]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1);
    if (
      !/^\d+$/.test(digits) ||
      digits.length < 7 ||
      digits.length > 15 ||
      digits.startsWith('0')
    ) {
      return null;
    }
    return `+${digits}`;
  }
  if (!/^\d+$/.test(cleaned)) return null;
  let national: string | null = null;
  if (cleaned.length === 10 || cleaned.length === 11) {
    national = cleaned;
  } else if ((cleaned.length === 12 || cleaned.length === 13) && cleaned.startsWith('55')) {
    national = cleaned.slice(2);
  }
  if (!national) return null;
  const ddd = Number(national.slice(0, 2));
  if (ddd < 11 || ddd > 99) return null;
  if (national.length === 11 && national[2] !== '9') return null;
  return `+55${national}`;
}

/** Segmento aparado, com vazio virando `null`; mais de 60 caracteres é erro. */
function normalizeTenantSegment(value: string | null | undefined): string | null {
  if (value == null) return null;
  const segment = value.trim();
  if (segment.length > 60) throw new Error('invalid_tenant_segment');
  return segment === '' ? null : segment;
}

function normalizeTenantOwnerWhatsapp(value: string | null | undefined): string | null {
  if (value == null || value.trim() === '') return null;
  const normalized = normalizeOwnerWhatsapp(value);
  if (!normalized) throw new Error('invalid_owner_whatsapp');
  return normalized;
}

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

function toSafeMicroUsd(value: string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function mapTenant(row: PlatformTenantRow, now: Date = new Date()): PlatformTenantSummary {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    operationalStatus: row.operational_status,
    segment: row.segment,
    ownerWhatsapp: row.owner_whatsapp,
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
    ai: {
      spentMicroUsd: toSafeMicroUsd(row.ai_spent_micro_usd) ?? 0,
      capMicroUsd: toSafeMicroUsd(row.ai_cap_micro_usd),
      capRevision: row.ai_cap_revision,
    },
  };
}

const platformTenantProjection = `
  tenants.id,
  tenants.slug,
  tenants.name,
  tenants.operational_status,
  tenants.segment,
  tenants.owner_whatsapp,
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
  playbook.version AS active_playbook_version,
  COALESCE((
    SELECT sum(ai_calls.cost_micro_usd)::text FROM ai_usage_calls ai_calls
    WHERE ai_calls.tenant_id = tenants.id
      AND ai_calls.period_start =
        date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date
      AND ai_calls.status <> 'CANCELLED'
  ), '0') AS ai_spent_micro_usd,
  CASE WHEN ai_policy.tenant_id IS NULL THEN (
    SELECT platform_settings.value_micro_usd::text FROM platform_settings
    WHERE platform_settings.key = 'ai_default_cap_micro_usd'
  ) ELSE ai_policy.monthly_cap_micro_usd::text END AS ai_cap_micro_usd,
  COALESCE(ai_policy.revision, 0) AS ai_cap_revision`;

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
  ) AS playbook ON true
  LEFT JOIN ai_usage_policies ai_policy ON ai_policy.tenant_id = tenants.id`;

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
        segment?: string | null;
        ownerWhatsapp?: string | null;
        billingChoice?: PlatformTenantBillingChoice;
      },
    ) {
      const billingChoice = input.billingChoice ?? 'normal';
      const segment = normalizeTenantSegment(input.segment);
      const ownerWhatsapp = normalizeTenantOwnerWhatsapp(input.ownerWhatsapp);
      const exempt = billingChoice === 'exempt';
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
          `INSERT INTO tenants (
             id, slug, name, operational_status, segment, owner_whatsapp,
             trial_eligible, billing_exempt, billing_exempt_changed_at, billing_exempt_changed_by
           ) VALUES ($1, $2, $3, 'ACTIVE', $4, $5, $6, $7, $8, $9)`,
          [
            tenantId,
            slug,
            input.name,
            segment,
            ownerWhatsapp,
            billingChoice === 'trial',
            exempt,
            exempt ? new Date() : null,
            exempt ? authSubject : null,
          ],
        );
        if (exempt) {
          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id
             ) VALUES ($1, $2, 'tenant.billing_exemption.enabled', 'TENANT', $1)`,
            [tenantId, authSubject],
          );
        }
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
        const created = await client.query<PlatformTenantRow>(
          `SELECT ${platformTenantProjection}
           FROM tenants
           ${platformTenantJoins}
           WHERE tenants.id = $1`,
          [tenantId],
        );
        return {
          tenant: mapTenant(created.rows[0]!),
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

    /** Segmento é só informativo: atualizar ou limpar (`null`) não audita. */
    async setTenantSegment(
      authSubject: string,
      tenantId: string,
      segment: string | null,
    ): Promise<boolean> {
      const normalized = normalizeTenantSegment(segment);
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const updated = await client.query(
          `UPDATE tenants
           SET segment = $2
           WHERE id = $1 AND segment IS DISTINCT FROM $2
           RETURNING segment`,
          [tenantId, normalized],
        );
        if (updated.rowCount === 0) {
          const existing = await client.query(`SELECT 1 FROM tenants WHERE id = $1`, [tenantId]);
          return existing.rowCount === 1;
        }
        return true;
      });
    },

    /**
     * Reserva o aviso antes do envio, com a auditoria na mesma transação: o
     * `requestId` (gerado pelo painel ao abrir o modal) é único por empresa,
     * então repetir o mesmo pedido não grava nem envia de novo. Nasce
     * `PENDING`; `completeOwnerNotice` marca `SENT` depois que o e-mail sai e
     * `failOwnerNotice` apaga a auditoria e marca `FAILED` quando ele falha.
     * Devolve `null` quando quem chama não é a administração da plataforma.
     */
    async claimOwnerNotice(
      authSubject: string,
      tenantId: string,
      input: { recipientEmail: string; body: string; requestId: string },
    ): Promise<
      ({ outcome: 'claimed' | 'already_sent' | 'in_progress' } & PlatformOwnerNotice) | null
    > {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return null;
        const excerpt = input.body.slice(0, 120);
        const inserted = await client.query<{
          created_at: Date;
          body_excerpt: string;
          recipient_email: string;
        }>(
          `INSERT INTO tenant_owner_notices (
             tenant_id, sent_by, recipient_email, body_excerpt, request_id
           ) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tenant_id, request_id) DO NOTHING
           RETURNING created_at, body_excerpt, recipient_email`,
          [tenantId, authSubject, input.recipientEmail, excerpt, input.requestId],
        );
        if (inserted.rows[0]) {
          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
             ) VALUES ($1, $2, 'platform.owner_notice.sent', 'TENANT', $1, $3)`,
            [tenantId, authSubject, input.requestId],
          );
          return {
            outcome: 'claimed' as const,
            createdAt: inserted.rows[0].created_at,
            excerpt: inserted.rows[0].body_excerpt,
            to: inserted.rows[0].recipient_email,
          };
        }
        const existing = await client.query<{
          created_at: Date;
          body_excerpt: string;
          recipient_email: string;
          send_status: 'PENDING' | 'SENT' | 'FAILED';
        }>(
          `SELECT created_at, body_excerpt, recipient_email, send_status
           FROM tenant_owner_notices
           WHERE tenant_id = $1 AND request_id = $2
           FOR UPDATE`,
          [tenantId, input.requestId],
        );
        const row = existing.rows[0];
        if (!row) throw new Error('owner_notice_claim_missing');
        if (row.send_status === 'SENT') {
          return {
            outcome: 'already_sent' as const,
            createdAt: row.created_at,
            excerpt: row.body_excerpt,
            to: row.recipient_email,
          };
        }
        if (row.send_status === 'PENDING') {
          return {
            outcome: 'in_progress' as const,
            createdAt: row.created_at,
            excerpt: row.body_excerpt,
            to: row.recipient_email,
          };
        }
        // Falhou antes: o mesmo pedido pode tentar de novo, com auditoria nova.
        const reclaimed = await client.query<{
          created_at: Date;
          body_excerpt: string;
          recipient_email: string;
        }>(
          `UPDATE tenant_owner_notices
           SET send_status = 'PENDING', recipient_email = $3, body_excerpt = $4,
               created_at = now()
           WHERE tenant_id = $1 AND request_id = $2 AND send_status = 'FAILED'
           RETURNING created_at, body_excerpt, recipient_email`,
          [tenantId, input.requestId, input.recipientEmail, excerpt],
        );
        if (!reclaimed.rows[0]) {
          return {
            outcome: 'in_progress' as const,
            createdAt: row.created_at,
            excerpt: row.body_excerpt,
            to: row.recipient_email,
          };
        }
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'platform.owner_notice.sent', 'TENANT', $1, $3)`,
          [tenantId, authSubject, input.requestId],
        );
        return {
          outcome: 'claimed' as const,
          createdAt: reclaimed.rows[0].created_at,
          excerpt: reclaimed.rows[0].body_excerpt,
          to: reclaimed.rows[0].recipient_email,
        };
      });
    },

    /** O e-mail saiu: a reserva `PENDING` vira `SENT` e entra na lista. */
    async completeOwnerNotice(
      authSubject: string,
      tenantId: string,
      requestId: string,
    ): Promise<boolean> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return false;
        const updated = await client.query(
          `UPDATE tenant_owner_notices SET send_status = 'SENT'
           WHERE tenant_id = $1 AND request_id = $2 AND send_status = 'PENDING'`,
          [tenantId, requestId],
        );
        return updated.rowCount === 1;
      });
    },

    /**
     * O envio falhou: apaga a auditoria da reserva e marca `FAILED`, fora da
     * lista do painel. A linha fica para o mesmo `requestId` poder tentar de
     * novo; um aviso já `SENT` nunca é rebaixado.
     */
    async failOwnerNotice(
      authSubject: string,
      tenantId: string,
      requestId: string,
    ): Promise<boolean> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return false;
        const notice = await client.query<{ created_at: Date; sent_by: string }>(
          `SELECT created_at, sent_by FROM tenant_owner_notices
           WHERE tenant_id = $1 AND request_id = $2 AND send_status = 'PENDING'
           FOR UPDATE`,
          [tenantId, requestId],
        );
        const row = notice.rows[0];
        if (!row) return false;
        // A auditoria da reserva carrega o requestId em correlation_id: é a
        // linha exata deste envio (o created_at perderia microssegundos no
        // Date do JS e não identificaria a linha).
        await client.query(
          `DELETE FROM audit_events
           WHERE tenant_id = $1 AND action = 'platform.owner_notice.sent'
             AND actor_auth_subject = $2 AND target_type = 'TENANT' AND target_id = $1
             AND correlation_id = $3`,
          [tenantId, row.sent_by, requestId],
        );
        const updated = await client.query(
          `UPDATE tenant_owner_notices SET send_status = 'FAILED'
           WHERE tenant_id = $1 AND request_id = $2 AND send_status = 'PENDING'`,
          [tenantId, requestId],
        );
        return updated.rowCount === 1;
      });
    },

    /** Últimos avisos ao proprietário da empresa, do mais novo ao mais antigo. */
    async listOwnerNotices(authSubject: string, tenantId: string): Promise<PlatformOwnerNotice[]> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return [];
        const result = await client.query<{
          created_at: Date;
          body_excerpt: string;
          recipient_email: string;
        }>(
          `SELECT recipient_email, body_excerpt, created_at
           FROM tenant_owner_notices
           WHERE tenant_id = $1 AND send_status = 'SENT'
           ORDER BY created_at DESC
           LIMIT 5`,
          [tenantId],
        );
        return result.rows.map((row) => ({
          createdAt: row.created_at,
          excerpt: row.body_excerpt,
          to: row.recipient_email,
        }));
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
