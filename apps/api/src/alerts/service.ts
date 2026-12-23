import { randomUUID } from 'node:crypto';
import type {
  createDatabase,
  OperationalAlert,
  OperationalAlertKind,
  WhatsAppHealthStatus,
} from '@pulso/database';
import {
  ACCOUNT_MESSAGE_ALERT_THRESHOLD,
  AI_PAUSED_MESSAGE,
  AI_PROVIDER_BLOCKED_MESSAGE,
  BOT_MESSAGE_ALERT_THRESHOLD,
  BOT_MESSAGE_LIMIT_MESSAGE,
  CONNECTION_ATTENTION_MESSAGE,
  CONNECTION_DOWN_MESSAGE,
  META_BILLING_URL,
  aiCreditLowMessage,
  buildAlertEmail,
  connectionDownActionUrl,
  reserveMessage,
  type OperationalAlertEmail,
} from './messages.js';
import { resolvePanelPath } from '../panel-url.js';
import { readAiCreditBalanceUsd, type AiCreditOptions } from './ai-credit.js';
import { operationalPeriod } from './period.js';

type Database = ReturnType<typeof createDatabase>;

export type OperationalAlertEmailSender = (email: OperationalAlertEmail) => Promise<void>;

export type OperationalAlertsLogger = {
  error(bindings: Record<string, unknown>, message?: string): void;
  warn?(bindings: Record<string, unknown>, message?: string): void;
};

export type OperationalAlertsService = ReturnType<typeof createOperationalAlertsService>;

export function createOperationalAlertsService(options: {
  database: Database;
  panelPublicUrl: string;
  platformAlertEmail: string | null;
  monthlyMessageLimit: number;
  emailSender?: OperationalAlertEmailSender | null;
  /** Conta do provedor de IA; sem ela o saldo não é conferido. */
  aiCredit?: AiCreditOptions | undefined;
  logger?: OperationalAlertsLogger;
  clock?: () => Date;
}) {
  const {
    database,
    panelPublicUrl,
    platformAlertEmail,
    monthlyMessageLimit,
    emailSender = null,
    aiCredit,
    logger,
    clock = () => new Date(),
  } = options;
  const reconectarUrl = connectionDownActionUrl(panelPublicUrl);

  async function deliver(alert: OperationalAlert, at: Date = clock()): Promise<boolean> {
    return send(alert, (id) => database.claimAlertEmail(id, at));
  }

  /** Lembrete de 24 h de um alerta de conexão que continua aberto. */
  async function deliverReminder(alert: OperationalAlert, at: Date): Promise<boolean> {
    return send(alert, (id) => database.claimAlertReminder(id, at));
  }

  async function send(
    alert: OperationalAlert,
    claim: (id: string) => Promise<OperationalAlert | null>,
  ): Promise<boolean> {
    if (!emailSender) return false;
    const owner = alert.tenantId ? await database.getTenantOwnerContact(alert.tenantId) : null;
    const email = buildAlertEmail(alert, {
      platformAlertEmail,
      ownerEmail: owner?.email ?? null,
      tenantName: owner?.tenantName ?? null,
    });
    if (!email) {
      logger?.warn?.(
        { event: 'operational_alert_without_recipient', kind: alert.kind },
        'operational alert has no recipient',
      );
      return false;
    }
    const claimed = await claim(alert.id);
    if (!claimed) return false;
    try {
      await emailSender(email);
      return true;
    } catch (error) {
      await database.releaseAlertEmail(alert.id);
      logger?.error(
        {
          event: 'operational_alert_email_failed',
          kind: alert.kind,
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'operational alert email failed',
      );
      return false;
    }
  }

  async function notifyPendingAlerts(): Promise<number> {
    const pending = await database.listPendingAlerts();
    let emailed = 0;
    for (const alert of pending) {
      if (await deliver(alert)) emailed += 1;
    }
    return emailed;
  }

  /** Lembretes de 24 h enquanto o canal segue caído ou em atenção. */
  async function notifyConnectionReminders(now: Date): Promise<number> {
    const due = await database.listConnectionAlertsDue(now);
    let emailed = 0;
    for (const alert of due) {
      if (await deliverReminder(alert, now)) emailed += 1;
    }
    return emailed;
  }

  return {
    /** Roda as regras do mês e envia o que ainda não foi enviado. */
    async run(now: Date = clock()): Promise<{ created: number; emailed: number }> {
      // A virada do mês fecha a faixa de teto do mês anterior sem esperar a
      // primeira chamada do mês novo.
      await database.resolveStaleAiBudgetLimitAlerts?.(now);
      const period = operationalPeriod(now);
      const channels = await database.listChannels();
      let created = 0;

      const createdAlerts = async (input: Parameters<typeof database.createAlert>[0]) => {
        if (await database.createAlert({ ...input, createdAt: now })) created += 1;
      };

      for (const channel of channels) {
        const botMessages = await database.countBotMessages(
          channel.tenantId,
          channel.phoneNumberId,
          period,
        );
        if (botMessages >= BOT_MESSAGE_ALERT_THRESHOLD) {
          await createdAlerts({
            kind: 'number_message_limit',
            tenantId: channel.tenantId,
            kapsoAccountId: null,
            period,
            occurrence: String(BOT_MESSAGE_ALERT_THRESHOLD),
            message: BOT_MESSAGE_LIMIT_MESSAGE,
            actionUrl: META_BILLING_URL,
          });
        }
      }

      const seenAccounts = new Set<string>();
      for (const channel of channels) {
        if (
          !channel.kapsoAccountId ||
          channel.kapsoAccountStatus !== 'in_use' ||
          seenAccounts.has(channel.kapsoAccountId)
        ) {
          continue;
        }
        seenAccounts.add(channel.kapsoAccountId);
        const total = await database.countAccountMessages(
          channel.tenantId,
          channel.phoneNumberId,
          period,
        );
        if (total >= ACCOUNT_MESSAGE_ALERT_THRESHOLD) {
          await createdAlerts({
            kind: 'account_message_limit',
            tenantId: null,
            kapsoAccountId: channel.kapsoAccountId,
            period,
            occurrence: String(ACCOUNT_MESSAGE_ALERT_THRESHOLD),
            message: `A conta ${channel.kapsoAccountLabel ?? 'sem nome'} chegou a 1.600 mensagens neste mês.`,
            actionUrl: null,
          });
        }
        if (total >= monthlyMessageLimit) {
          await createdAlerts({
            kind: 'account_message_limit_reached',
            tenantId: channel.tenantId,
            kapsoAccountId: null,
            period,
            occurrence: String(monthlyMessageLimit),
            message: AI_PAUSED_MESSAGE,
            actionUrl: resolvePanelPath(panelPublicUrl, '/perfil').toString(),
          });
        }
      }

      const available = await database.countAvailableKapsoAccounts();
      if (available <= 1) {
        await createdAlerts({
          kind: available === 0 ? 'reserve_empty' : 'reserve_low',
          tenantId: null,
          kapsoAccountId: null,
          period,
          occurrence: String(available),
          message: reserveMessage(available),
          actionUrl: null,
        });
      }

      const balanceUsd = aiCredit ? await readAiCreditBalanceUsd(aiCredit, logger) : null;
      if (aiCredit && balanceUsd !== null) {
        if (balanceUsd < aiCredit.alertThresholdUsd) {
          const opened = await database.openPlatformAiAlert(
            'ai_budget_warn80',
            aiCreditLowMessage(balanceUsd, aiCredit.alertThresholdUsd),
            now,
          );
          if (opened.created) created += 1;
        } else {
          await database.resolvePlatformAiAlert('ai_budget_warn80', now);
        }
      }

      const emailed = (await notifyPendingAlerts()) + (await notifyConnectionReminders(now));
      return { created, emailed };
    },

    /** Envia os alertas pendentes, respeitando um envio por alerta. */
    async notifyPending(): Promise<number> {
      return notifyPendingAlerts();
    },

    /**
     * Resultado do probe de conexão. Conectado encerra os alertas; queda abre
     * `connection_down` e substitui a atenção; atenção abre `connection_attention`
     * (exceto uma falha isolada da sonda, que o monitor só escala na terceira).
     */
    async applyConnectionResult(input: {
      tenantId: string;
      state: WhatsAppHealthStatus;
      reasonCode: string | null;
      alert: boolean;
      now: Date;
    }): Promise<{ opened: OperationalAlertKind | null; emailed: boolean }> {
      if (input.state === 'connected') {
        await database.resolveConnectionAlerts(input.tenantId, input.now);
        return { opened: null, emailed: false };
      }
      if (input.state === 'attention' && !input.alert) {
        return { opened: null, emailed: false };
      }
      const kind: OperationalAlertKind =
        input.state === 'disconnected' ? 'connection_down' : 'connection_attention';
      if (kind === 'connection_down') {
        // A queda é o estado mais grave; a atenção anterior não fica pendurada.
        await database.resolveConnectionAlerts(input.tenantId, input.now, ['connection_attention']);
      }
      const opened = await database.openConnectionAlert({
        kind,
        tenantId: input.tenantId,
        period: operationalPeriod(input.now),
        occurrence: `${input.now.toISOString()}:${randomUUID()}`,
        message:
          kind === 'connection_down' ? CONNECTION_DOWN_MESSAGE : CONNECTION_ATTENTION_MESSAGE,
        actionUrl: reconectarUrl,
        reasonCode: input.reasonCode,
        createdAt: input.now,
      });
      const emailed = opened ? await deliver(opened, input.now) : false;
      return { opened: opened ? kind : null, emailed };
    },

    /** O provedor recusou a IA por orçamento: a plataforma é avisada na hora. */
    async reportAiProviderBlocked(now: Date = clock()): Promise<void> {
      const { alert } = await database.openPlatformAiAlert(
        'ai_budget_limit',
        AI_PROVIDER_BLOCKED_MESSAGE,
        now,
      );
      await deliver(alert, now);
    },

    async resolveAiProviderBlocked(now: Date = clock()): Promise<void> {
      await database.resolvePlatformAiAlert('ai_budget_limit', now);
    },

    /** Envio imediato do alerta criado pelo webhook de conexão. */
    async notifyAlert(alert: OperationalAlert): Promise<boolean> {
      return deliver(alert);
    },

    /** Mensagem e URL usadas pelo alerta de conexão caída. */
    connectionDownAlert(now: Date) {
      return {
        period: operationalPeriod(now),
        message: CONNECTION_DOWN_MESSAGE,
        actionUrl: reconectarUrl,
      };
    },
  };
}
