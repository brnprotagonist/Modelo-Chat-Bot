import type { Pool } from 'pg';
import { createTenantTransaction } from './tenant-transaction.js';

/** Estados que o produto mostra para o canal WhatsApp. */
export type WhatsAppConnectionState = 'connected' | 'attention' | 'disconnected' | 'never';

/** Estado de saúde que o probe e os eventos gravam; `never` não é persistido. */
export type WhatsAppHealthStatus = Exclude<WhatsAppConnectionState, 'never'>;

function checkedAlias(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error(`Invalid SQL alias: ${alias}`);
  return alias;
}

/**
 * Marca da troca de número feita pelo dono (#407): a conta e o cliente Kapso
 * ficam reservados, mas o número antigo não é canal nem queda.
 */
export const OWNER_NUMBER_SWAP_REASON = 'owner_number_swap';

/** `true` na linha do número antigo trocado pelo dono. */
export function whatsappSwappedSql(alias = 'whatsapp_integrations'): string {
  const table = checkedAlias(alias);
  return `(${table}.health_reason_code = '${OWNER_NUMBER_SWAP_REASON}')`;
}

/** Integração que ainda é o canal da empresa; exclui o número antigo trocado. */
export function whatsappLiveSql(alias = 'whatsapp_integrations'): string {
  const table = checkedAlias(alias);
  return `(${table}.health_reason_code IS DISTINCT FROM '${OWNER_NUMBER_SWAP_REASON}')`;
}

/**
 * Regra única do estado real do canal a partir de uma linha de
 * `whatsapp_integrations`: número trocado pelo dono fica fora do canal
 * (`never`); queda quando `disconnected_at` está marcado ou o último
 * probe/evento diz `disconnected`; atenção quando o último estado diz
 * `attention`; nos demais casos (inclusive ainda não verificado) conectado.
 */
export function whatsappConnectionStateSql(alias = 'whatsapp_integrations'): string {
  const table = checkedAlias(alias);
  return `CASE
    WHEN ${whatsappSwappedSql(table)} THEN 'never'
    WHEN ${table}.disconnected_at IS NOT NULL OR ${table}.health_status = 'disconnected'
      THEN 'disconnected'
    WHEN ${table}.health_status = 'attention' THEN 'attention'
    ELSE 'connected'
  END`;
}

/** `true` para conectado ou em atenção; `false` para queda ou número trocado. */
export function whatsappConnectedSql(alias = 'whatsapp_integrations'): string {
  return `(${whatsappConnectionStateSql(alias)} IN ('connected', 'attention'))`;
}

export type RecordWhatsappHealthInput = {
  tenantId: string;
  /** Chave da integração: `whatsapp_integrations.phone_number_id`. */
  integrationId: string;
  status: WhatsAppHealthStatus;
  checks: unknown;
  checkedAt: Date;
  reasonCode: string | null;
};

export type ApplyWhatsappLifecycleEventInput = {
  tenantId: string;
  /** Chave da integração: `whatsapp_integrations.phone_number_id`. */
  integrationId: string;
  kind: 'down' | 'up';
  reasonCode: string | null;
  sourceEvent: string;
  at: Date;
};

export type RecordAppEchoInput = {
  tenantId: string;
  /** Chave da integração: `whatsapp_integrations.phone_number_id`. */
  integrationId: string;
  at: Date;
};

export type WhatsappHealthProbeTarget = {
  tenantId: string;
  integrationId: string;
  phoneNumberId: string;
  kapsoAccountId: string | null;
  /** Chave do projeto Kapso, usada para limitar a taxa do probe. */
  kapsoProjectId: string | null;
  /** Coexistência ainda não é uma coluna do schema; o probe recebe `null`. */
  coexistence: boolean | null;
  healthCheckedAt: Date | null;
  lastAppEchoAt: Date | null;
  echoReminderSentAt: Date | null;
};

export type WhatsappConnectionStateView = {
  state: WhatsAppConnectionState;
  checkedAt: Date | null;
  reasonCode: string | null;
  sourceEvent: string | null;
  integrationId: string | null;
};

export type KapsoPhoneNumberCreatedInput = {
  projectId: string;
  phoneNumberId: string;
  businessAccountId: string | null;
  displayPhoneNumber: string | null;
  customerId: string | null;
  eventKey: string;
  eventType: string;
  webhookSecretCiphertext: string;
};

export type KapsoPhoneNumberCreatedResult =
  | { status: 'processed'; tenantId: string }
  | { status: 'duplicate' }
  | { status: 'not_linked' }
  | { status: 'conflict' };

/**
 * Conexão do WhatsApp pela Kapso: idempotência do webhook de projeto e elo
 * entre a conta reservada, o número e a integração da empresa. A empresa é
 * resolvida exclusivamente pela conta que recebeu o evento.
 */
export function createKapsoConnectionStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    async hasKapsoProjectWebhookEvent(accountId: string, eventKey: string): Promise<boolean> {
      return transactions.asWorker('onboarding', null, async (client) => {
        const result = await client.query(
          `SELECT 1 FROM kapso_project_webhook_events
           WHERE kapso_account_id = $1 AND event_key = $2`,
          [accountId, eventKey],
        );
        return result.rowCount === 1;
      });
    },

    /**
     * Registra a chave de um evento de projeto já tratado. Devolve `false`
     * quando a chave já existia: o evento é replay e não pode mudar o canal.
     */
    async claimKapsoProjectWebhookEvent(input: {
      accountId: string;
      eventKey: string;
      eventType: string;
      phoneNumberId: string | null;
    }): Promise<boolean> {
      return transactions.asWorker('onboarding', null, async (client) => {
        const claimed = await client.query(
          `INSERT INTO kapso_project_webhook_events (
             kapso_account_id, event_key, event_type, phone_number_id
           ) VALUES ($1, $2, $3, $4)
           ON CONFLICT (kapso_account_id, event_key) DO NOTHING
           RETURNING id`,
          [input.accountId, input.eventKey, input.eventType, input.phoneNumberId],
        );
        return claimed.rowCount === 1;
      });
    },

    /** Empresa dona de um número já integrado; usada só para detectar conflito. */
    async getWhatsAppIntegrationOwner(phoneNumberId: string): Promise<string | null> {
      return transactions.asWorker('onboarding', null, async (client) => {
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [phoneNumberId]);
        const result = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [phoneNumberId],
        );
        return result.rows[0]?.tenant_id ?? null;
      });
    },

    /**
     * O número foi trocado pelo dono e não é mais o canal da empresa. Lido
     * antes de agir num evento ou na ingestão, para o número antigo não voltar.
     */
    async isWhatsappNumberSwapped(phoneNumberId: string): Promise<boolean> {
      return transactions.asWorker('onboarding', null, async (client) => {
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [phoneNumberId]);
        const result = await client.query<{ swapped: boolean }>(
          `SELECT ${whatsappSwappedSql('whatsapp_integrations')} AS swapped
           FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [phoneNumberId],
        );
        return result.rows[0]?.swapped === true;
      });
    },

    async recordKapsoPhoneNumberCreated(
      accountId: string,
      input: KapsoPhoneNumberCreatedInput,
    ): Promise<KapsoPhoneNumberCreatedResult> {
      return transactions.asWorker('onboarding', null, async (client) => {
        const account = await client.query<{ tenant_id: string | null }>(
          `SELECT tenant_id FROM kapso_accounts
           WHERE id = $1 AND status = 'in_use'
           FOR UPDATE`,
          [accountId],
        );
        const tenantId = account.rows[0]?.tenant_id ?? null;
        if (!tenantId) return { status: 'not_linked' as const };

        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [
          input.phoneNumberId,
        ]);

        // A leitura por phone_number_id enxerga a linha de qualquer empresa.
        // Se o número já pertence a outra, nada é alterado.
        const existing = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [input.phoneNumberId],
        );
        if (existing.rows[0] && existing.rows[0].tenant_id !== tenantId) {
          return { status: 'conflict' as const };
        }

        const claimed = await client.query(
          `INSERT INTO kapso_project_webhook_events (
             kapso_account_id, event_key, event_type, phone_number_id
           ) VALUES ($1, $2, $3, $4)
           ON CONFLICT (kapso_account_id, event_key) DO NOTHING
           RETURNING id`,
          [accountId, input.eventKey, input.eventType, input.phoneNumberId],
        );
        if (claimed.rowCount === 0) return { status: 'duplicate' as const };

        // Um número novo na mesma conta substitui o anterior da empresa (por
        // exemplo, depois de uma queda por evento sem troca pelo dono). O
        // número antigo sai do vínculo e fica caído; sem isso, o índice único
        // de kapso_account_id recusaria o número novo.
        await client.query(
          `UPDATE whatsapp_integrations
           SET kapso_account_id = NULL,
               disconnected_at = COALESCE(disconnected_at, now())
           WHERE tenant_id = $1 AND kapso_account_id = $2 AND phone_number_id <> $3`,
          [tenantId, accountId, input.phoneNumberId],
        );

        // Um número criado de novo volta a ser canal: a marca de queda ou de
        // troca anterior não pode mantê-lo fora do monitor e da ingestão.
        const integration = await client.query<{ tenant_id: string }>(
          `INSERT INTO whatsapp_integrations (
             phone_number_id, tenant_id, business_account_id, display_phone_number,
             provider, kapso_account_id, webhook_secret_ciphertext, connected_at
           ) VALUES ($1, $2, $3, $4, 'kapso', $5, $6, now())
           ON CONFLICT (phone_number_id) DO UPDATE SET
             business_account_id = EXCLUDED.business_account_id,
             display_phone_number = EXCLUDED.display_phone_number,
             provider = 'kapso',
             kapso_account_id = EXCLUDED.kapso_account_id,
             webhook_secret_ciphertext = EXCLUDED.webhook_secret_ciphertext,
             connected_at = now(),
             disconnected_at = NULL,
             health_status = NULL,
             health_checks = NULL,
             health_checked_at = NULL,
             health_reason_code = NULL,
             health_source_event = NULL
           WHERE whatsapp_integrations.tenant_id = EXCLUDED.tenant_id
           RETURNING tenant_id`,
          [
            input.phoneNumberId,
            tenantId,
            input.businessAccountId,
            input.displayPhoneNumber,
            accountId,
            input.webhookSecretCiphertext,
          ],
        );
        if (integration.rowCount === 0) return { status: 'conflict' as const };

        // Reconectar encerra o alerta de conexão caída da empresa.
        await client.query(
          `UPDATE operational_alerts SET resolved_at = now()
           WHERE tenant_id = $1 AND kind = 'connection_down' AND resolved_at IS NULL`,
          [tenantId],
        );

        // A liberação da conta desconecta o número pela API da Kapso.
        await client.query(
          `UPDATE kapso_accounts
           SET phone_number_id = $2, updated_at = now()
           WHERE id = $1 AND tenant_id = $3`,
          [accountId, input.phoneNumberId, tenantId],
        );

        return { status: 'processed' as const, tenantId };
      });
    },

    /**
     * Grava o resultado do probe de saúde. Um probe saudável limpa o motivo
     * anterior, mas nunca `disconnected_at`: só um evento de reconexão devolve
     * o canal à vida. Enquanto a queda de um evento está aberta, o probe só
     * grava as checagens: o estado e o motivo da queda (por exemplo
     * `PRIMARY_INACTIVITY`) ficam para o painel explicar o que aconteceu.
     */
    async recordWhatsappHealth(input: RecordWhatsappHealthInput): Promise<boolean> {
      return transactions.asWorker('alerts', input.tenantId, async (client) => {
        const updated = await client.query(
          `UPDATE whatsapp_integrations
           SET health_status = CASE WHEN disconnected_at IS NOT NULL
                                    THEN 'disconnected' ELSE $3 END,
               health_checks = $4::jsonb,
               health_checked_at = $5,
               health_reason_code = CASE
                 WHEN disconnected_at IS NOT NULL THEN health_reason_code
                 WHEN $3 = 'connected' THEN NULL
                 ELSE $6
               END
           WHERE tenant_id = $1 AND phone_number_id = $2`,
          [
            input.tenantId,
            input.integrationId,
            input.status,
            input.checks === null || input.checks === undefined
              ? null
              : JSON.stringify(input.checks),
            input.checkedAt,
            input.reasonCode,
          ],
        );
        return (updated.rowCount ?? 0) > 0;
      });
    },

    /**
     * Evento de ciclo de vida da Kapso. `down` marca a queda sem sobrescrever
     * a primeira data; `up` reconecta e encerra o alerta de conexão caída da
     * empresa. Devolve `true` quando o estado efetivo mudou.
     */
    async applyWhatsappLifecycleEvent(input: ApplyWhatsappLifecycleEventInput): Promise<boolean> {
      return transactions.asWorker('alerts', input.tenantId, async (client) => {
        const current = await client.query<{
          disconnected_at: Date | null;
          health_status: WhatsAppHealthStatus | null;
          health_reason_code: string | null;
        }>(
          `SELECT disconnected_at, health_status, health_reason_code
           FROM whatsapp_integrations
           WHERE tenant_id = $1 AND phone_number_id = $2
           FOR UPDATE`,
          [input.tenantId, input.integrationId],
        );
        const row = current.rows[0];
        if (!row) return false;
        // Número trocado pelo dono não volta a ser canal nem vira queda.
        if (row.health_reason_code === OWNER_NUMBER_SWAP_REASON) return false;

        const previousState: WhatsAppConnectionState =
          row.disconnected_at !== null || row.health_status === 'disconnected'
            ? 'disconnected'
            : row.health_status === 'attention'
              ? 'attention'
              : 'connected';
        const nextState: WhatsAppConnectionState =
          input.kind === 'down' ? 'disconnected' : 'connected';

        await client.query(
          `UPDATE whatsapp_integrations
           SET disconnected_at = $3,
               health_status = $4,
               health_checked_at = $5,
               health_reason_code = $6,
               health_source_event = $7
           WHERE tenant_id = $1 AND phone_number_id = $2`,
          [
            input.tenantId,
            input.integrationId,
            input.kind === 'down' ? (row.disconnected_at ?? input.at) : null,
            nextState,
            input.at,
            input.kind === 'down' ? input.reasonCode : null,
            input.sourceEvent,
          ],
        );

        if (input.kind === 'up') {
          await client.query(
            `UPDATE operational_alerts SET resolved_at = $2
             WHERE tenant_id = $1 AND kind = 'connection_down' AND resolved_at IS NULL`,
            [input.tenantId, input.at],
          );
        }

        return previousState !== nextState;
      });
    },

    /**
     * Eco do app do dono no número. Guarda o eco mais recente e abre um novo
     * ciclo de lembrete quando ele chega depois do lembrete anterior.
     */
    async recordAppEcho(input: RecordAppEchoInput): Promise<boolean> {
      return transactions.asWorker('kapso', input.tenantId, async (client) => {
        const updated = await client.query(
          `UPDATE whatsapp_integrations
           SET last_app_echo_at = GREATEST(last_app_echo_at, $3),
               echo_reminder_sent_at = CASE
                 WHEN echo_reminder_sent_at IS NOT NULL AND $3 > echo_reminder_sent_at
                   THEN NULL
                 ELSE echo_reminder_sent_at
               END
           WHERE tenant_id = $1 AND phone_number_id = $2`,
          [input.tenantId, input.integrationId, input.at],
        );
        return (updated.rowCount ?? 0) > 0;
      });
    },

    /**
     * Integrações que o worker de alertas deve sondar a cada 15 min. Inclui as
     * caídas de propósito: é o probe que descobre a reconexão. Linhas sem Conta
     * Kapso (Cloud API direto ou conta já liberada) vêm com as chaves nulas.
     * O número antigo de uma troca do dono fica de fora: ele não é canal.
     */
    async listIntegrationsForHealthProbe(): Promise<WhatsappHealthProbeTarget[]> {
      return transactions.asWorker('alerts', null, async (client) => {
        const result = await client.query<{
          tenant_id: string;
          phone_number_id: string;
          kapso_account_id: string | null;
          kapso_project_id: string | null;
          health_checked_at: Date | null;
          last_app_echo_at: Date | null;
          echo_reminder_sent_at: Date | null;
        }>(
          `SELECT whatsapp_integrations.tenant_id,
                  whatsapp_integrations.phone_number_id,
                  whatsapp_integrations.kapso_account_id,
                  kapso_accounts.kapso_project_id,
                  whatsapp_integrations.health_checked_at,
                  whatsapp_integrations.last_app_echo_at,
                  whatsapp_integrations.echo_reminder_sent_at
           FROM whatsapp_integrations
           LEFT JOIN kapso_accounts
             ON kapso_accounts.id = whatsapp_integrations.kapso_account_id
           WHERE ${whatsappLiveSql('whatsapp_integrations')}
           ORDER BY whatsapp_integrations.tenant_id, whatsapp_integrations.phone_number_id`,
        );
        return result.rows.map((row) => ({
          tenantId: row.tenant_id,
          integrationId: row.phone_number_id,
          phoneNumberId: row.phone_number_id,
          kapsoAccountId: row.kapso_account_id,
          kapsoProjectId: row.kapso_project_id,
          coexistence: null,
          healthCheckedAt: row.health_checked_at,
          lastAppEchoAt: row.last_app_echo_at,
          echoReminderSentAt: row.echo_reminder_sent_at,
        }));
      });
    },

    /** Estado real do canal principal da empresa; `never` quando não há integração viva. */
    async getWhatsappConnectionState(tenantId: string): Promise<WhatsappConnectionStateView> {
      return transactions.asWorker('alerts', tenantId, async (client) => {
        const result = await client.query<{
          phone_number_id: string;
          state: WhatsAppConnectionState;
          health_checked_at: Date | null;
          health_reason_code: string | null;
          health_source_event: string | null;
        }>(
          `SELECT phone_number_id,
                  ${whatsappConnectionStateSql('whatsapp_integrations')} AS state,
                  health_checked_at,
                  health_reason_code,
                  health_source_event
           FROM whatsapp_integrations
           WHERE tenant_id = $1
             AND ${whatsappLiveSql('whatsapp_integrations')}
           ORDER BY connected_at DESC NULLS LAST, phone_number_id
           LIMIT 1`,
          [tenantId],
        );
        const row = result.rows[0];
        return row
          ? {
              state: row.state,
              checkedAt: row.health_checked_at,
              reasonCode: row.health_reason_code,
              sourceEvent: row.health_source_event,
              integrationId: row.phone_number_id,
            }
          : {
              state: 'never' as const,
              checkedAt: null,
              reasonCode: null,
              sourceEvent: null,
              integrationId: null,
            };
      });
    },
  };
}

export type KapsoConnectionStore = ReturnType<typeof createKapsoConnectionStore>;
