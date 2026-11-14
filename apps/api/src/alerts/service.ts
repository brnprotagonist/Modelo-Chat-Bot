import type { createDatabase, OperationalAlert } from '@pulso/database';
import {
  ACCOUNT_MESSAGE_ALERT_THRESHOLD,
  AI_PAUSED_MESSAGE,
  BOT_MESSAGE_ALERT_THRESHOLD,
  BOT_MESSAGE_LIMIT_MESSAGE,
  CONNECTION_DOWN_MESSAGE,
  META_BILLING_URL,
  buildAlertEmail,
  connectionDownActionUrl,
  reserveMessage,
  type OperationalAlertEmail,
} from './messages.js';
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
  logger?: OperationalAlertsLogger;
  clock?: () => Date;
}) {
  const {
    database,
    panelPublicUrl,
    platformAlertEmail,
    monthlyMessageLimit,
    emailSender = null,
    logger,
    clock = () => new Date(),
  } = options;
  const reconectarUrl = connectionDownActionUrl(panelPublicUrl);

  async function deliver(alert: OperationalAlert): Promise<boolean> {
    if (!emailSender) return false;
    const owner = alert.tenantId
      ? await database.getTenantOwnerContact(alert.tenantId)
      : null;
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
    const claimed = await database.claimAlertEmail(alert.id);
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

  return {
    /** Roda as regras do mês e envia o que ainda não foi enviado. */
    async run(now: Date = clock()): Promise<{ created: number; emailed: number }> {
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
            actionUrl: new URL('/perfil', panelPublicUrl).toString(),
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

      const emailed = await notifyPendingAlerts();
      return { created, emailed };
    },

    /** Envia os alertas pendentes, respeitando um envio por alerta. */
    async notifyPending(): Promise<number> {
      return notifyPendingAlerts();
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
