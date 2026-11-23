import type { Pool, PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import { createTenantTransaction, readMembershipAccess } from './tenant-transaction.js';

export const OPERATIONAL_ALERT_KINDS = [
  'connection_down',
  'connection_attention',
  'number_message_limit',
  'account_message_limit',
  'account_message_limit_reached',
  'reserve_low',
  'reserve_empty',
] as const;

export type OperationalAlertKind = (typeof OPERATIONAL_ALERT_KINDS)[number];

export type OperationalAlert = {
  id: string;
  kind: OperationalAlertKind;
  scope: string;
  tenantId: string | null;
  kapsoAccountId: string | null;
  period: string;
  occurrence: string;
  message: string;
  actionUrl: string | null;
  createdAt: Date;
  emailedAt: Date | null;
  resolvedAt: Date | null;
};

/** Alerta de conta ou reserva com a empresa e o número que o originaram. */
export type PlatformOperationalAlert = OperationalAlert & {
  tenantName: string | null;
  /** Só os 4 últimos dígitos; o número completo nunca sai do banco. */
  phoneLast4: string | null;
  kapsoAccountLabel: string | null;
};

export type NewOperationalAlert = {
  kind: OperationalAlertKind;
  tenantId: string | null;
  kapsoAccountId: string | null;
  period: string;
  occurrence: string;
  message: string;
  actionUrl: string | null;
  createdAt?: Date;
};

export type AlertChannel = {
  tenantId: string;
  phoneNumberId: string;
  kapsoAccountId: string | null;
  kapsoAccountLabel: string | null;
  kapsoAccountStatus: 'available' | 'in_use' | 'disabled' | null;
};

type AlertRow = {
  id: string;
  kind: OperationalAlertKind;
  scope: string;
  tenant_id: string | null;
  kapso_account_id: string | null;
  period: string;
  occurrence: string;
  message: string;
  action_url: string | null;
  created_at: Date;
  emailed_at: Date | null;
  resolved_at: Date | null;
};

const projection = `
  id, kind, scope, tenant_id, kapso_account_id, period, occurrence,
  message, action_url, created_at, emailed_at, resolved_at`;

function mapAlert(row: AlertRow): OperationalAlert {
  return {
    id: row.id,
    kind: row.kind,
    scope: row.scope,
    tenantId: row.tenant_id,
    kapsoAccountId: row.kapso_account_id,
    period: row.period,
    occurrence: row.occurrence,
    message: row.message,
    actionUrl: row.action_url,
    createdAt: row.created_at,
    emailedAt: row.emailed_at,
    resolvedAt: row.resolved_at,
  };
}

/** Scope estável por empresa, conta ou plataforma. */
export function alertScope(input: {
  tenantId: string | null;
  kapsoAccountId: string | null;
}): string {
  if (input.tenantId) return `tenant:${input.tenantId}`;
  if (input.kapsoAccountId) return `account:${input.kapsoAccountId}`;
  return 'platform';
}

const monthRange = `
  m.sent_at >= (($2 || '-01')::date::timestamp AT TIME ZONE 'America/Sao_Paulo')
  AND m.sent_at < ((($2 || '-01')::date + interval '1 month')::timestamp AT TIME ZONE 'America/Sao_Paulo')`;

export function createOperationalAlertStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  async function insertAlert(
    client: PoolClient,
    input: NewOperationalAlert,
  ): Promise<OperationalAlert | null> {
    const inserted = await client.query<AlertRow>(
      `INSERT INTO operational_alerts (
         kind, scope, tenant_id, kapso_account_id, period, occurrence,
         message, action_url, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9, now()))
       ON CONFLICT (kind, scope, period, occurrence) DO NOTHING
       RETURNING ${projection}`,
      [
        input.kind,
        alertScope(input),
        input.tenantId,
        input.kapsoAccountId,
        input.period,
        input.occurrence,
        input.message,
        input.actionUrl,
        input.createdAt ?? null,
      ],
    );
    return inserted.rows[0] ? mapAlert(inserted.rows[0]) : null;
  }

  return {
    /** Cria o alerta uma única vez por (kind, scope, period, occurrence). */
    async createAlert(input: NewOperationalAlert): Promise<OperationalAlert | null> {
      return transactions.asWorker('alerts', null, (client) => insertAlert(client, input));
    },

    /**
     * Evento `whatsapp.phone_number.disconnected`: marca a integração da empresa
     * como desconectada e cria o alerta. O replay do mesmo evento não cria outro.
     */
    async recordPhoneNumberDisconnected(input: {
      accountId: string;
      tenantId: string;
      phoneNumberId: string;
      eventKey: string;
      eventType: string;
      occurredAt: Date;
      alert: Omit<NewOperationalAlert, 'tenantId' | 'kapsoAccountId'>;
    }): Promise<
      | { status: 'recorded'; alert: OperationalAlert | null }
      | { status: 'duplicate' }
      | { status: 'not_linked' }
    > {
      return transactions.asWorker('onboarding', null, async (client) => {
        const account = await client.query<{ tenant_id: string | null; status: string }>(
          `SELECT tenant_id, status FROM kapso_accounts
           WHERE id = $1
           FOR UPDATE`,
          [input.accountId],
        );
        const linkedTenant = account.rows[0]?.tenant_id ?? null;
        if (!linkedTenant || linkedTenant !== input.tenantId) return { status: 'not_linked' };

        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [input.tenantId]);

        const integration = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations
           WHERE phone_number_id = $1 AND tenant_id = $2`,
          [input.phoneNumberId, input.tenantId],
        );
        if (integration.rowCount === 0) return { status: 'not_linked' };

        const claimed = await client.query(
          `INSERT INTO kapso_project_webhook_events (
             kapso_account_id, event_key, event_type, phone_number_id
           ) VALUES ($1, $2, $3, $4)
           ON CONFLICT (kapso_account_id, event_key) DO NOTHING
           RETURNING id`,
          [input.accountId, input.eventKey, input.eventType, input.phoneNumberId],
        );
        if (claimed.rowCount === 0) return { status: 'duplicate' };

        await client.query(
          `UPDATE whatsapp_integrations
           SET disconnected_at = $3
           WHERE phone_number_id = $1 AND tenant_id = $2`,
          [input.phoneNumberId, input.tenantId, input.occurredAt],
        );

        const alert = await insertAlert(client, {
          ...input.alert,
          tenantId: input.tenantId,
          kapsoAccountId: null,
          createdAt: input.occurredAt,
        });
        return { status: 'recorded', alert };
      });
    },

    /** Um `created` novo para a empresa encerra os alertas de conexão caída. */
    async resolveConnectionDownAlerts(client: PoolClient, tenantId: string): Promise<void> {
      await client.query(
        `UPDATE operational_alerts SET resolved_at = now()
         WHERE tenant_id = $1 AND kind = 'connection_down' AND resolved_at IS NULL`,
        [tenantId],
      );
    },

    async resolveConnectionDown(tenantId: string, resolvedAt: Date = new Date()): Promise<number> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const result = await client.query(
          `UPDATE operational_alerts SET resolved_at = $2
           WHERE tenant_id = $1 AND kind = 'connection_down' AND resolved_at IS NULL`,
          [tenantId, resolvedAt],
        );
        return result.rowCount ?? 0;
      });
    },

    /** Alertas ainda não enviados, do mais antigo para o mais novo. */
    async listPendingAlerts(limit = 50): Promise<OperationalAlert[]> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<AlertRow>(
          `SELECT ${projection} FROM operational_alerts
           WHERE emailed_at IS NULL
           ORDER BY created_at, id
           LIMIT $1`,
          [limit],
        );
        return result.rows.map(mapAlert);
      });
    },

    /** Reserva o envio: só uma execução ganha o direito de mandar o e-mail. */
    async claimAlertEmail(
      alertId: string,
      at: Date = new Date(),
    ): Promise<OperationalAlert | null> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<AlertRow>(
          `UPDATE operational_alerts SET emailed_at = $2
           WHERE id = $1 AND emailed_at IS NULL
           RETURNING ${projection}`,
          [alertId, at],
        );
        return result.rows[0] ? mapAlert(result.rows[0]) : null;
      });
    },

    /** Falha de transporte devolve o alerta para a próxima varredura. */
    async releaseAlertEmail(alertId: string): Promise<void> {
      await transactions.asWorker('alerts', null, async (client) => {
        await client.query(
          `UPDATE operational_alerts SET emailed_at = NULL
           WHERE id = $1 AND emailed_at IS NOT NULL`,
          [alertId],
        );
      });
    },

    async getTenantOwnerContact(
      tenantId: string,
    ): Promise<{ email: string; name: string | null; tenantName: string } | null> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const result = await client.query<{
          email: string;
          display_name: string | null;
          tenant_name: string;
        }>(
          `SELECT admin_identities.email, admin_identities.display_name, tenants.name AS tenant_name
           FROM memberships
           JOIN admin_identities ON admin_identities.auth_subject = memberships.auth_subject
           JOIN tenants ON tenants.id = memberships.tenant_id
           WHERE memberships.tenant_id = $1
             AND memberships.role = 'OWNER'
             AND memberships.is_active
           ORDER BY admin_identities.created_at, admin_identities.auth_subject
           LIMIT 1`,
          [tenantId],
        );
        const row = result.rows[0];
        return row
          ? { email: row.email, name: row.display_name, tenantName: row.tenant_name }
          : null;
      });
    },

    /** Canais integrados: número, empresa e conta da reserva. */
    async listChannels(): Promise<AlertChannel[]> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<{
          tenant_id: string;
          phone_number_id: string;
          kapso_account_id: string | null;
          label: string | null;
          status: AlertChannel['kapsoAccountStatus'];
        }>(
          `SELECT whatsapp_integrations.tenant_id, whatsapp_integrations.phone_number_id,
             whatsapp_integrations.kapso_account_id, kapso_accounts.label, kapso_accounts.status
           FROM whatsapp_integrations
           LEFT JOIN kapso_accounts ON kapso_accounts.id = whatsapp_integrations.kapso_account_id
           ORDER BY whatsapp_integrations.tenant_id, whatsapp_integrations.phone_number_id`,
        );
        return result.rows.map((row) => ({
          tenantId: row.tenant_id,
          phoneNumberId: row.phone_number_id,
          kapsoAccountId: row.kapso_account_id,
          kapsoAccountLabel: row.label,
          kapsoAccountStatus: row.status,
        }));
      });
    },

    /**
     * Respostas da IA no número. Envios manuais do painel (mensagem humana,
     * orçamento e recusa de pagamento) também gravam em `messages`, mas não
     * contam para o limite de 800 do bot. O worker de alertas lê as tabelas de
     * envio humano apenas na empresa fixada em `app.tenant_id`, sob a RLS de
     * `alerts`; o tenant continua explícito na consulta.
     */
    async countBotMessages(
      tenantId: string,
      phoneNumberId: string,
      period: string,
    ): Promise<number> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const result = await client.query<{ total: string }>(
          `SELECT count(*)::text AS total
           FROM messages m
           JOIN conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
           WHERE m.tenant_id = $1 AND c.phone_number_id = $3
             AND m.direction = 'OUTBOUND' AND ${monthRange}
             AND NOT EXISTS (
               SELECT 1 FROM human_message_attempts h
               WHERE h.tenant_id = m.tenant_id
                 AND h.external_message_id = m.external_message_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM quote_versions q
               WHERE q.tenant_id = m.tenant_id
                 AND q.external_message_id = m.external_message_id
             )
             AND NOT EXISTS (
               SELECT 1 FROM payment_verifications p
               WHERE p.tenant_id = m.tenant_id
                 AND p.not_identified_message_id = m.external_message_id
             )`,
          [tenantId, period, phoneNumberId],
        );
        return Number(result.rows[0]?.total ?? 0);
      });
    },

    async countAccountMessages(
      tenantId: string,
      phoneNumberId: string,
      period: string,
    ): Promise<number> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const result = await client.query<{ total: string }>(
          `SELECT count(*)::text AS total
           FROM messages m
           JOIN conversations c ON c.tenant_id = m.tenant_id AND c.id = m.conversation_id
           WHERE m.tenant_id = $1 AND c.phone_number_id = $3 AND ${monthRange}`,
          [tenantId, period, phoneNumberId],
        );
        return Number(result.rows[0]?.total ?? 0);
      });
    },

    async countAvailableKapsoAccounts(): Promise<number> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<{ total: string }>(
          `SELECT count(*)::text AS total FROM kapso_accounts WHERE status = 'available'`,
        );
        return Number(result.rows[0]?.total ?? 0);
      });
    },

    /** Portão da IA: bloqueio declarado pelo alerta do mês corrente. */
    async messageLimitReached(tenantId: string, period: string): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query(
          `SELECT 1 FROM operational_alerts
           WHERE kind = 'account_message_limit_reached'
             AND tenant_id = $1
             AND period = $2
             AND resolved_at IS NULL
           LIMIT 1`,
          [tenantId, period],
        );
        return result.rowCount === 1;
      });
    },

    /** Alertas ativos da empresa da sessão. */
    async listTenantAlerts(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<OperationalAlert[] | null> {
      return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const access = await readMembershipAccess(client, { authSubject, tenantId, scope });
        if (!access) return null;
        const result = await client.query<AlertRow>(
          `SELECT ${projection} FROM operational_alerts
           WHERE tenant_id = $1 AND resolved_at IS NULL
           ORDER BY created_at DESC, id DESC`,
          [tenantId],
        );
        return result.rows.map(mapAlert);
      });
    },

    /**
     * Alertas de conta e reserva para o PLATFORM_ADMIN, com a empresa e o
     * número (só os 4 últimos dígitos) quando a conta está em uso.
     */
    async listPlatformAlerts(authSubject: string): Promise<PlatformOperationalAlert[] | null> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return null;
        const result = await client.query<
          AlertRow & {
            tenant_name: string | null;
            phone_last4: string | null;
            kapso_account_label: string | null;
          }
        >(
          `SELECT operational_alerts.id, operational_alerts.kind,
             operational_alerts.scope, operational_alerts.tenant_id,
             operational_alerts.kapso_account_id, operational_alerts.period,
             operational_alerts.occurrence, operational_alerts.message,
             operational_alerts.action_url, operational_alerts.created_at,
             operational_alerts.emailed_at, operational_alerts.resolved_at,
             tenants.name AS tenant_name,
             NULLIF(right(regexp_replace(whatsapp_integrations.display_phone_number,
               '\\D', '', 'g'), 4), '') AS phone_last4,
             kapso_accounts.label AS kapso_account_label
           FROM operational_alerts
           LEFT JOIN kapso_accounts
             ON kapso_accounts.id = operational_alerts.kapso_account_id
           LEFT JOIN tenants ON tenants.id = kapso_accounts.tenant_id
           LEFT JOIN whatsapp_integrations
             ON whatsapp_integrations.kapso_account_id = kapso_accounts.id
           WHERE operational_alerts.tenant_id IS NULL
             AND operational_alerts.resolved_at IS NULL
           ORDER BY operational_alerts.created_at DESC, operational_alerts.id DESC`,
        );
        return result.rows.map((row) => ({
          ...mapAlert(row),
          tenantName: row.tenant_name,
          phoneLast4: row.phone_last4,
          kapsoAccountLabel: row.kapso_account_label,
        }));
      });
    },
  };
}

export type OperationalAlertStore = ReturnType<typeof createOperationalAlertStore>;
