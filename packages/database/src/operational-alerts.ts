import type { Pool, PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import {
  closeActionablePendencies,
  ensureActionablePendency,
  hasActionablePendencyByDedupeKey,
} from './notifications.js';
import { createTenantTransaction, readMembershipAccess } from './tenant-transaction.js';

export const OPERATIONAL_ALERT_KINDS = [
  'connection_down',
  'connection_attention',
  'number_message_limit',
  'account_message_limit',
  'account_message_limit_reached',
  'reserve_low',
  'reserve_empty',
  'ai_paused',
  'ai_budget_warn80',
  'ai_budget_limit',
] as const;

export type OperationalAlertKind = (typeof OPERATIONAL_ALERT_KINDS)[number];

/**
 * Aviso ao dono quando o portão de cobrança para a IA (jornada real de
 * 01/12/2026, achado #1). É o mesmo texto no painel e no e-mail.
 */
export const AI_PAUSED_BILLING_MESSAGE = 'IA pausada: a assinatura ou o teste grátis venceu';

/** Faixa do dono quando o gasto do mês atinge o teto de IA da empresa. */
export const AI_BUDGET_LIMIT_MESSAGE =
  'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.';

/** Micro-USD em valor legível para o e-mail da plataforma, ex.: `US$ 8.00`. */
function formatMicroUsd(microUsd: bigint): string {
  return `US$ ${(Number(microUsd) / 1_000_000).toFixed(2)}`;
}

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
  /** Motivo do canal nos alertas de conexão; `null` nos demais. */
  reasonCode: string | null;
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

/**
 * Avisos do crédito do provedor de IA, que é da plataforma e não de uma
 * empresa. Usam os tipos do teto de IA com o alerta sem `tenant_id`:
 * `ai_budget_warn80` é o saldo baixo e `ai_budget_limit` é a recusa do provedor.
 */
export type PlatformAiAlertKind = Extract<
  OperationalAlertKind,
  'ai_budget_warn80' | 'ai_budget_limit'
>;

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
  /** Preenchido só pelas leituras que cruzam a integração da empresa. */
  reason_code?: string | null;
};

const projection = `
  id, kind, scope, tenant_id, kapso_account_id, period, occurrence,
  message, action_url, created_at, emailed_at, resolved_at`;

/**
 * Motivo atual do canal principal da empresa. O alerta de conexão não guarda o
 * motivo na própria linha: o texto sai do último estado conhecido da integração.
 */
const tenantReasonJoin = `
  LEFT JOIN LATERAL (
    SELECT whatsapp_integrations.health_reason_code AS reason_code
    FROM whatsapp_integrations
    WHERE whatsapp_integrations.tenant_id = operational_alerts.tenant_id
    ORDER BY whatsapp_integrations.connected_at DESC NULLS LAST,
             whatsapp_integrations.phone_number_id
    LIMIT 1
  ) health ON true`;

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
    reasonCode: row.reason_code ?? null,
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

    /**
     * Alerta de conexão aberto pelo probe. A empresa tem no máximo um alerta
     * aberto por tipo; o lock por empresa serializa dois probes concorrentes.
     */
    async openConnectionAlert(input: {
      kind: 'connection_down' | 'connection_attention';
      tenantId: string;
      period: string;
      occurrence: string;
      message: string;
      actionUrl: string | null;
      reasonCode: string | null;
      createdAt: Date;
    }): Promise<OperationalAlert | null> {
      return transactions.asWorker('alerts', input.tenantId, async (client) => {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('connection-alert'), hashtext($1))`,
          [input.tenantId],
        );
        const open = await client.query(
          `SELECT 1 FROM operational_alerts
           WHERE tenant_id = $1 AND kind = $2 AND resolved_at IS NULL
           LIMIT 1`,
          [input.tenantId, input.kind],
        );
        if ((open.rowCount ?? 0) > 0) return null;
        const inserted = await client.query<AlertRow>(
          `INSERT INTO operational_alerts (
             kind, scope, tenant_id, kapso_account_id, period, occurrence,
             message, action_url, created_at
           ) VALUES ($1, $2, $3, NULL, $4, $5, $6, $7, $8)
           ON CONFLICT (kind, scope, period, occurrence) DO NOTHING
           RETURNING ${projection}`,
          [
            input.kind,
            alertScope({ tenantId: input.tenantId, kapsoAccountId: null }),
            input.tenantId,
            input.period,
            input.occurrence,
            input.message,
            input.actionUrl,
            input.createdAt,
          ],
        );
        const row = inserted.rows[0];
        return row ? { ...mapAlert(row), reasonCode: input.reasonCode } : null;
      });
    },

    /** Reconectado: queda e atenção abertas terminam juntas. */
    async resolveConnectionAlerts(
      tenantId: string,
      resolvedAt: Date,
      kinds: readonly OperationalAlertKind[] = ['connection_down', 'connection_attention'],
    ): Promise<number> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const result = await client.query(
          `UPDATE operational_alerts SET resolved_at = $2
           WHERE tenant_id = $1
             AND kind = ANY($3::text[])
             AND resolved_at IS NULL`,
          [tenantId, resolvedAt, kinds],
        );
        return result.rowCount ?? 0;
      });
    },

    /** Integrações marcadas como caídas: o probe as ignora até um evento de reconexão. */
    async listDisconnectedWhatsAppIntegrations(): Promise<Set<string>> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<{ phone_number_id: string }>(
          `SELECT phone_number_id FROM whatsapp_integrations
           WHERE disconnected_at IS NOT NULL`,
        );
        return new Set(result.rows.map((row) => row.phone_number_id));
      });
    },

    /** Lembrete de 10 dias sem eco enviado; um por ciclo. */
    async markEchoReminderSent(
      tenantId: string,
      integrationId: string,
      at: Date,
    ): Promise<boolean> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const updated = await client.query(
          `UPDATE whatsapp_integrations SET echo_reminder_sent_at = $3
           WHERE tenant_id = $1 AND phone_number_id = $2 AND echo_reminder_sent_at IS NULL`,
          [tenantId, integrationId, at],
        );
        return (updated.rowCount ?? 0) > 0;
      });
    },

    /**
     * Abre o aviso de crédito de IA do dia de Brasília: um por tipo e por dia.
     * No mesmo dia só atualiza o texto e reabre o que já foi resolvido, sem
     * outro e-mail. O aviso aberto de um dia anterior dá lugar ao de hoje.
     */
    async openPlatformAiAlert(
      kind: PlatformAiAlertKind,
      message: string,
      now: Date = new Date(),
    ): Promise<{ alert: OperationalAlert; created: boolean }> {
      return transactions.asWorker('alerts', null, async (client) => {
        const opened = await client.query<AlertRow & { created: boolean }>(
          `INSERT INTO operational_alerts (
             kind, scope, tenant_id, kapso_account_id, period, occurrence,
             message, action_url, created_at
           ) VALUES (
             $1, $2, NULL, NULL,
             to_char($4::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'),
             to_char($4::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'),
             $3, NULL, $4
           )
           ON CONFLICT (kind, scope, period, occurrence) DO UPDATE
             SET resolved_at = NULL, message = EXCLUDED.message
           RETURNING ${projection}, (xmax = 0) AS created`,
          [kind, alertScope({ tenantId: null, kapsoAccountId: null }), message, now],
        );
        const row = opened.rows[0]!;
        await client.query(
          `UPDATE operational_alerts SET resolved_at = $3
           WHERE kind = $1 AND tenant_id IS NULL AND id <> $2 AND resolved_at IS NULL`,
          [kind, row.id, now],
        );
        return { alert: mapAlert(row), created: row.created };
      });
    },

    async resolvePlatformAiAlert(
      kind: PlatformAiAlertKind,
      resolvedAt: Date = new Date(),
    ): Promise<void> {
      await transactions.asWorker('alerts', null, async (client) => {
        await client.query(
          `UPDATE operational_alerts SET resolved_at = $2
           WHERE kind = $1 AND tenant_id IS NULL AND resolved_at IS NULL`,
          [kind, resolvedAt],
        );
      });
    },

    /**
     * Alertas ainda não enviados, do mais antigo para o mais novo. O
     * `ai_budget_limit` da empresa é só faixa no painel e push único: sem e-mail.
     * O da plataforma vai por e-mail enquanto a IA segue parada.
     */
    async listPendingAlerts(limit = 50): Promise<OperationalAlert[]> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<AlertRow>(
          `SELECT ${projection}, health.reason_code AS reason_code
           FROM operational_alerts
           ${tenantReasonJoin}
           WHERE emailed_at IS NULL
             AND (
               kind <> 'ai_budget_limit'
               OR (operational_alerts.tenant_id IS NULL AND resolved_at IS NULL)
             )
           ORDER BY created_at, id
           LIMIT $1`,
          [limit],
        );
        return result.rows.map(mapAlert);
      });
    },

    /**
     * Alertas de conexão ainda abertos com o lembrete de 24 h vencido. O
     * lembrete preventivo dos 10 dias sem eco fica de fora: é um por ciclo.
     */
    async listConnectionAlertsDue(now: Date, limit = 50): Promise<OperationalAlert[]> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<AlertRow>(
          `SELECT ${projection}, health.reason_code AS reason_code
           FROM operational_alerts
           ${tenantReasonJoin}
           WHERE resolved_at IS NULL
             AND kind IN ('connection_down', 'connection_attention')
             AND (last_notified_at IS NULL OR last_notified_at <= $1::timestamptz - interval '24 hours')
             AND COALESCE(health.reason_code, '') <> 'app_inactivity_reminder'
           ORDER BY created_at, id
           LIMIT $2`,
          [now, limit],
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
          `UPDATE operational_alerts
           SET emailed_at = $2, last_notified_at = $2
           WHERE id = $1 AND emailed_at IS NULL
           RETURNING ${projection}`,
          [alertId, at],
        );
        return result.rows[0] ? mapAlert(result.rows[0]) : null;
      });
    },

    /** Lembrete de 24 h: só um processo envia e nunca antes da janela. */
    async claimAlertReminder(
      alertId: string,
      at: Date = new Date(),
    ): Promise<OperationalAlert | null> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<AlertRow>(
          `UPDATE operational_alerts SET last_notified_at = $2
           WHERE id = $1
             AND resolved_at IS NULL
             AND (last_notified_at IS NULL OR last_notified_at <= $2::timestamptz - interval '24 hours')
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

    /**
     * Espelha o portão da IA de cobrança para o dono (#1).
     *
     * Com o portão fechado existe exatamente um alerta `ai_paused` aberto da
     * empresa — não um por mensagem recebida e não um por mês: uma pausa que
     * atravessa a virada do mês continua sendo a mesma pausa, com um alerta e
     * um e-mail. Quando o portão volta a permitir, os alertas abertos são
     * resolvidos. Não abre Pendência e não fala com o cliente: a pausa segue
     * silenciosa para quem está esperando (decisão de 16/11/2026).
     */
    async syncAiPausedAlert(
      tenantId: string,
      paused: boolean,
      now: Date = new Date(),
    ): Promise<void> {
      await transactions.asWorker('alerts', tenantId, async (client) => {
        if (!paused) {
          await client.query(
            `UPDATE operational_alerts SET resolved_at = $2
             WHERE tenant_id = $1 AND kind = 'ai_paused' AND resolved_at IS NULL`,
            [tenantId, now],
          );
          return;
        }
        // O lock serializa dois workers da mesma empresa olhando o mês virado.
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext('ai-paused-alert'), hashtext($1))`,
          [tenantId],
        );
        const open = await client.query(
          `SELECT 1 FROM operational_alerts
           WHERE tenant_id = $1 AND kind = 'ai_paused' AND resolved_at IS NULL
           LIMIT 1`,
          [tenantId],
        );
        if ((open.rowCount ?? 0) > 0) return;
        await client.query(
          `INSERT INTO operational_alerts (
             kind, scope, tenant_id, kapso_account_id, period, occurrence,
             message, action_url, created_at
           ) VALUES (
             'ai_paused', $1, $2, NULL,
             to_char($3::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM'),
             'ai_paused', $4, NULL, $3
           )
           ON CONFLICT (kind, scope, period, occurrence) DO UPDATE
             SET resolved_at = NULL, message = EXCLUDED.message
             WHERE operational_alerts.resolved_at IS NOT NULL`,
          [
            alertScope({ tenantId, kapsoAccountId: null }),
            tenantId,
            now,
            AI_PAUSED_BILLING_MESSAGE,
          ],
        );
      });
    },

    /**
     * Espelha o teto mensal de IA da empresa nos avisos automáticos.
     *
     * Aos 80% do teto (não nulo) existe um `ai_budget_warn80` por empresa e
     * por mês de Brasília — é o alerta que o worker de alertas e-maila uma
     * única vez à plataforma. No teto existe um `ai_budget_limit` aberto com
     * a faixa do dono; ele resolve quando o teto sobe ou é removido, ou
     * quando o mês vira e o gasto do mês novo fica abaixo do teto. Na
     * primeira abertura do limite nasce a Pendência `AI_BUDGET_LIMIT` do
     * push único (transação própria do worker `notifications`): a chave de
     * deduplicação garante uma por empresa e mês. A leitura do gasto roda
     * sob o worker `alerts` com o tenant fixado, pelas políticas da 0080.
     */
    async syncAiBudgetAlerts(tenantId: string, now: Date = new Date()): Promise<void> {
      const synced: { limitOpened: boolean; period: string | null; resolvedLimit: boolean } =
        await transactions.asWorker('alerts', tenantId, async (client) => {
          // O lock serializa dois syncs da mesma empresa cruzando o teto.
          await client.query(
            `SELECT pg_advisory_xact_lock(hashtext('ai-budget-alerts'), hashtext($1))`,
            [tenantId],
          );
          const facts = await client.query<{
            tenant_name: string;
            has_policy: boolean;
            cap_micro_usd: string | null;
            default_cap_micro_usd: string | null;
            spent_micro_usd: string;
            period: string;
          }>(
            `SELECT tenants.name AS tenant_name,
                    policy.tenant_id IS NOT NULL AS has_policy,
                    policy.monthly_cap_micro_usd::text AS cap_micro_usd,
                    (SELECT value_micro_usd::text FROM platform_settings
                      WHERE key = 'ai_default_cap_micro_usd') AS default_cap_micro_usd,
                    COALESCE((SELECT sum(cost_micro_usd)::text FROM ai_usage_calls
                               WHERE ai_usage_calls.tenant_id = $1
                                 AND ai_usage_calls.period_start =
                                   date_trunc('month', ($2::timestamptz AT TIME ZONE 'America/Sao_Paulo'))::date
                                 AND ai_usage_calls.status <> 'CANCELLED'), '0') AS spent_micro_usd,
                    to_char($2::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM') AS period
             FROM tenants
             LEFT JOIN ai_usage_policies policy ON policy.tenant_id = tenants.id
             WHERE tenants.id = $1`,
            [tenantId, now],
          );
          const row = facts.rows[0];
          if (!row) return { limitOpened: false, period: null, resolvedLimit: false };
          const period = row.period;
          // Sem policy vale o teto padrão, como na lista da plataforma; com
          // policy, o NULL dela é sem teto de verdade.
          const capText = row.has_policy ? row.cap_micro_usd : row.default_cap_micro_usd;
          const cap = capText === null ? null : BigInt(capText);
          const spent = BigInt(row.spent_micro_usd || '0');
          const scope = alertScope({ tenantId, kapsoAccountId: null });

          if (cap !== null && spent * 100n >= cap * 80n) {
            await client.query(
              `INSERT INTO operational_alerts (
                 kind, scope, tenant_id, kapso_account_id, period, occurrence,
                 message, action_url, created_at
               ) VALUES (
                 'ai_budget_warn80', $1, $2, NULL, $3, 'ai_budget_warn80', $4, NULL, $5
               )
               ON CONFLICT (kind, scope, period, occurrence) DO NOTHING`,
              [
                scope,
                tenantId,
                period,
                `${row.tenant_name} atingiu pelo menos 80% do teto de IA neste mês: ` +
                  `gasto de ${formatMicroUsd(spent)} em um teto de ${formatMicroUsd(cap)}.`,
                now,
              ],
            );
          }

          if (cap === null || spent < cap) {
            const resolved = await client.query(
              `UPDATE operational_alerts SET resolved_at = $2
                WHERE tenant_id = $1 AND kind = 'ai_budget_limit' AND resolved_at IS NULL`,
              [tenantId, now],
            );
            return { limitOpened: false, period, resolvedLimit: (resolved.rowCount ?? 0) > 0 };
          }

          // O mês virou: o limite do mês anterior termina antes do novo abrir.
          const resolvedOld = await client.query(
            `UPDATE operational_alerts SET resolved_at = $2
              WHERE tenant_id = $1 AND kind = 'ai_budget_limit'
                AND resolved_at IS NULL AND period <> $3`,
            [tenantId, now, period],
          );
          const open = await client.query(
            `SELECT 1 FROM operational_alerts
              WHERE tenant_id = $1 AND kind = 'ai_budget_limit'
                AND period = $2 AND resolved_at IS NULL
              LIMIT 1`,
            [tenantId, period],
          );
          if ((open.rowCount ?? 0) > 0)
            return { limitOpened: false, period, resolvedLimit: (resolvedOld.rowCount ?? 0) > 0 };
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO operational_alerts (
               kind, scope, tenant_id, kapso_account_id, period, occurrence,
               message, action_url, created_at
             ) VALUES (
               'ai_budget_limit', $1, $2, NULL, $3, 'ai_budget_limit', $4, NULL, $5
             )
             ON CONFLICT (kind, scope, period, occurrence) DO UPDATE
               SET resolved_at = NULL, message = EXCLUDED.message
               WHERE operational_alerts.resolved_at IS NOT NULL
             RETURNING id`,
            [scope, tenantId, period, AI_BUDGET_LIMIT_MESSAGE, now],
          );
          return {
            limitOpened: inserted.rows.length > 0,
            period,
            resolvedLimit: (resolvedOld.rowCount ?? 0) > 0,
          };
        });

      // Limite resolvido (teto subiu/saiu ou o mês virou) fecha a Pendência
      // do push junto; fechamento do sistema, sem janela de silêncio.
      if (synced.resolvedLimit) {
        await transactions.asWorker('notifications', tenantId, async (client) => {
          await closeActionablePendencies(client, {
            tenantId,
            status: 'RESOLVED',
            kind: 'CRITICAL_BLOCK',
            reasonCodes: ['AI_BUDGET_LIMIT'],
            targetId: tenantId,
            startHumanWindow: false,
          });
        });
      }
      if (!synced.limitOpened || !synced.period) return;
      await transactions.asWorker('notifications', tenantId, async (client) => {
        // Push único por empresa e mês: se a Pendência do mês já nasceu e foi
        // resolvida (teto subiu e o gasto bateu de novo), não nasce outra.
        const dedupeKey = `ai-budget-limit:${synced.period}`;
        if (await hasActionablePendencyByDedupeKey(client, tenantId, 'CRITICAL_BLOCK', dedupeKey)) {
          return;
        }
        await ensureActionablePendency(client, {
          tenantId,
          kind: 'CRITICAL_BLOCK',
          dedupeKey: `ai-budget-limit:${synced.period}`,
          targetType: 'TENANT',
          targetId: tenantId,
          conversationId: null,
          requiredPermission: 'ASSUMIR_CHAT',
          reasonCode: 'AI_BUDGET_LIMIT',
          requestText: AI_BUDGET_LIMIT_MESSAGE,
        });
      });
    },

    /**
     * Varredura do ciclo periódico de alertas: resolve os `ai_budget_limit`
     * abertos de meses passados (Brasília) e fecha a Pendência do push deles.
     * Sem ela, a faixa do mês anterior esperaria a primeira chamada do mês
     * novo terminar para sumir do painel.
     */
    async resolveStaleAiBudgetLimitAlerts(now: Date = new Date()): Promise<number> {
      const stale = await transactions.asWorker('alerts', null, async (client) => {
        const rows = await client.query<{ tenant_id: string; period: string }>(
          `SELECT DISTINCT tenant_id, period FROM operational_alerts
           WHERE kind = 'ai_budget_limit' AND resolved_at IS NULL
             AND tenant_id IS NOT NULL
             AND period <> to_char($1::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')`,
          [now],
        );
        for (const row of rows.rows) {
          await client.query(
            `UPDATE operational_alerts SET resolved_at = $3
             WHERE tenant_id = $1 AND kind = 'ai_budget_limit' AND period = $2
               AND resolved_at IS NULL`,
            [row.tenant_id, row.period, now],
          );
        }
        return rows.rows;
      });
      for (const row of stale) {
        await transactions.asWorker('notifications', row.tenant_id, async (client) => {
          const pendencies = await client.query<{ id: string }>(
            `SELECT id FROM actionable_pendencies
             WHERE tenant_id = $1 AND status = 'OPEN'
               AND reason_code = 'AI_BUDGET_LIMIT' AND dedupe_key = $2`,
            [row.tenant_id, `ai-budget-limit:${row.period}`],
          );
          if (pendencies.rows.length === 0) return;
          await closeActionablePendencies(client, {
            tenantId: row.tenant_id,
            status: 'RESOLVED',
            startHumanWindow: false,
            pendencyIds: pendencies.rows.map((pendency) => pendency.id),
          });
        });
      }
      return stale.length;
    },

    /**
     * Alertas ativos da empresa da sessão. O `ai_budget_warn80` fica fora:
     * é e-mail da plataforma, não faixa do dono. O `ai_budget_limit` só
     * aparece no mês dele: mês passado não é mais limite deste mês.
     */
    async listTenantAlerts(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      now: Date = new Date(),
    ): Promise<OperationalAlert[] | null> {
      return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        const access = await readMembershipAccess(client, { authSubject, tenantId, scope });
        if (!access) return null;
        const result = await client.query<AlertRow>(
          `SELECT ${projection}, health.reason_code AS reason_code
           FROM operational_alerts
           ${tenantReasonJoin}
           WHERE operational_alerts.tenant_id = $1 AND resolved_at IS NULL
             AND operational_alerts.kind <> 'ai_budget_warn80'
             AND (
               operational_alerts.kind <> 'ai_budget_limit'
               OR operational_alerts.period =
                 to_char($2::timestamptz AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')
             )
           ORDER BY created_at DESC, id DESC`,
          [tenantId, now],
        );
        return result.rows.map(mapAlert);
      });
    },

    /**
     * Alertas de conta, reserva e as quedas de conexão das empresas para o
     * PLATFORM_ADMIN, com empresa, número (só os 4 últimos dígitos) e motivo.
     * A autorização é checada antes; a leitura cruza empresas e usa o worker
     * de alertas porque a RLS da plataforma só enxerga alertas sem empresa.
     */
    async listPlatformAlerts(authSubject: string): Promise<PlatformOperationalAlert[] | null> {
      const allowed = await transactions.asPulsoOperator(authSubject, async (client) => {
        const result = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        return result.rows[0]?.allowed === true;
      });
      if (!allowed) return null;
      return transactions.asWorker('alerts', null, async (client) => {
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
             COALESCE(tenants.name, kapso_tenants.name) AS tenant_name,
             COALESCE(tenant_number.phone_last4, account_number.phone_last4) AS phone_last4,
             kapso_accounts.label AS kapso_account_label,
             COALESCE(tenant_number.reason_code, account_number.reason_code) AS reason_code
           FROM operational_alerts
           LEFT JOIN kapso_accounts
             ON kapso_accounts.id = operational_alerts.kapso_account_id
           LEFT JOIN tenants ON tenants.id = operational_alerts.tenant_id
           LEFT JOIN tenants kapso_tenants ON kapso_tenants.id = kapso_accounts.tenant_id
           LEFT JOIN LATERAL (
             SELECT NULLIF(right(regexp_replace(display_phone_number, '\\D', '', 'g'), 4), '')
                      AS phone_last4,
                    health_reason_code AS reason_code
             FROM whatsapp_integrations
             WHERE whatsapp_integrations.tenant_id = operational_alerts.tenant_id
             ORDER BY connected_at DESC NULLS LAST, phone_number_id
             LIMIT 1
           ) tenant_number ON true
           LEFT JOIN LATERAL (
             SELECT NULLIF(right(regexp_replace(display_phone_number, '\\D', '', 'g'), 4), '')
                      AS phone_last4,
                    health_reason_code AS reason_code
             FROM whatsapp_integrations
             WHERE whatsapp_integrations.kapso_account_id = kapso_accounts.id
             ORDER BY connected_at DESC NULLS LAST, phone_number_id
             LIMIT 1
           ) account_number ON true
           WHERE operational_alerts.resolved_at IS NULL
             AND (
               operational_alerts.tenant_id IS NULL
               OR operational_alerts.kind IN ('connection_down', 'connection_attention')
             )
           ORDER BY operational_alerts.created_at DESC, operational_alerts.id DESC`,
        );
        return result.rows.map((row) => ({
          ...mapAlert(row),
          tenantName: row.tenant_name,
          phoneLast4: row.phone_last4,
          kapsoAccountLabel: row.kapso_account_label,
          reasonCode: row.reason_code ?? null,
        }));
      });
    },
  };
}

export type OperationalAlertStore = ReturnType<typeof createOperationalAlertStore>;
