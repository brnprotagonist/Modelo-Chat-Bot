import type {
  ActionablePendencyKind,
  createDatabase,
  NotificationDispatch,
  PushNotificationDispatch,
  PushRecipient,
} from '@pulso/database';
import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Janela quente depois de um wake(): 2 s entre consultas. Um dispatch espera no
 * máximo isso, e a janela curta evita manter o Neon acordado com polling de 250 ms.
 */
export const NOTIFICATION_WARM_POLL_MS = 2_000;

export type NotificationExternalAdapter = {
  send(input: Omit<NotificationDispatch, 'attemptId' | 'reasonCode'>): Promise<void>;
};

export type PushPayload = {
  title: string;
  url: string;
  tag: string;
};

export type PushExternalAdapter = {
  /** `expired` quando o serviço respondeu 404/410: a inscrição deve sair. */
  send(input: { subscription: PushRecipient; payload: PushPayload }): Promise<'sent' | 'expired'>;
};

export type NotificationChannels = {
  whatsapp?: NotificationExternalAdapter | null;
  push?: PushExternalAdapter | null;
};

/** Assunto do aviso no celular, sempre derivado do tipo da Pendência. */
export function pushSubjectFor(kind: ActionablePendencyKind, reasonCode: string | null): string {
  switch (kind) {
    case 'QUOTE_REQUEST':
      return 'um orçamento';
    case 'PAYMENT_VERIFICATION':
      return 'um comprovante';
    case 'HUMAN_REQUEST':
      return 'um atendimento';
    case 'UNANSWERED_QUESTION':
      return 'uma resposta';
    case 'CRITICAL_BLOCK':
      if (reasonCode === 'AI_PROVIDER_BUDGET') return 'uma IA sem crédito';
      return reasonCode === 'KNOWLEDGE_GAP' || reasonCode === 'KNOWLEDGE_CONFLICT'
        ? 'uma resposta'
        : 'uma condição';
    default:
      return 'uma condição';
  }
}

/**
 * Aviso de orçamento do provedor esgotado. Vale para todas as empresas ao mesmo
 * tempo: a chave é da plataforma, então o dono precisa agir pelo WhatsApp.
 */
export const AI_PROVIDER_BUDGET_NOTICE =
  'A IA está sem crédito no provedor e parou de responder. Responda os clientes pelo WhatsApp até o crédito voltar.';

export function pushPayloadFor(dispatch: PushNotificationDispatch): PushPayload {
  const url = dispatch.conversationId
    ? `/?conversa=${encodeURIComponent(dispatch.conversationId)}`
    : '/';
  // O aviso padrão diz que um cliente espera; aqui o bloqueio é da plataforma
  // inteira e a ação é responder os clientes pelo WhatsApp.
  if (dispatch.reasonCode === 'AI_PROVIDER_BUDGET') {
    return {
      title: `🔔 ${AI_PROVIDER_BUDGET_NOTICE}`,
      url,
      tag: dispatch.pendencyId,
    };
  }
  const client = dispatch.contactName?.trim() || 'Um cliente';
  return {
    title: `🔔 ${client} aguarda ${pushSubjectFor(dispatch.kind, dispatch.reasonCode)}`,
    url,
    // O lembrete substitui o aviso anterior no aparelho, não vira uma pilha.
    tag: dispatch.pendencyId,
  };
}

export function startNotificationWorker(database: Database, channels: NotificationChannels) {
  let stopped = false;
  let activeTick: Promise<void> | null = null;

  async function sendWhatsApp(dispatch: NotificationDispatch) {
    if (!channels.whatsapp) return;
    try {
      await channels.whatsapp.send({
        recipientAuthSubject: dispatch.recipientAuthSubject,
        tenantId: dispatch.tenantId,
        kind: dispatch.kind,
        pendencyId: dispatch.pendencyId,
        targetId: dispatch.targetId,
        conversationId: dispatch.conversationId,
        attemptNumber: dispatch.attemptNumber,
      });
      await database.completeNotificationAttempt(dispatch.attemptId, 'SENT', null);
    } catch (error) {
      await database.completeNotificationAttempt(
        dispatch.attemptId,
        'FAILED',
        error instanceof Error ? error.message : 'external notification failed',
      );
    }
  }

  async function sendPush(dispatch: PushNotificationDispatch) {
    const payload = pushPayloadFor(dispatch);
    for (const subscription of dispatch.recipients) {
      try {
        const result = await channels.push?.send({ subscription, payload });
        if (result === 'expired') await database.removeExpiredPushSubscription(subscription.id);
        else if (result === 'sent') await database.markPushSubscriptionDelivered(subscription.id);
      } catch (error) {
        // Um aparelho com problema não pode calar os demais nem derrubar o tick.
        console.error(
          'web push send failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      }
    }
  }

  async function tick() {
    if (activeTick || stopped) return;
    activeTick = (async () => {
      if (channels.whatsapp) {
        const dispatches = await database.claimNotificationDispatches();
        for (const dispatch of dispatches) await sendWhatsApp(dispatch);
      }
      if (channels.push) {
        const pushes = await database.claimPushDispatches();
        for (const push of pushes) await sendPush(push);
      }
    })()
      .catch((error: unknown) => {
        console.error(
          'notification worker tick failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      })
      .finally(() => {
        activeTick = null;
      });
    await activeTick;
  }

  let warmUntil = Date.now() + 60_000;
  const scheduler = createIdleWorkerScheduler(
    async () => {
      await tick();
      const next = await database.nextNotificationWakeAt({
        includePush: Boolean(channels.push),
        includeWhatsapp: Boolean(channels.whatsapp),
      });
      const dueIn = next
        ? Math.max(NOTIFICATION_WARM_POLL_MS, next.getTime() - Date.now() + 50)
        : Infinity;
      return Math.min(
        dueIn,
        Date.now() < warmUntil ? NOTIFICATION_WARM_POLL_MS : untilNextRecoverySlot(),
      );
    },
    (error) => {
      console.error(
        'notification worker schedule failed:',
        error instanceof Error ? error.message : 'unknown error',
      );
    },
  );

  return {
    wake(delayMs = 0) {
      warmUntil = Date.now() + 60_000;
      scheduler.wake(delayMs);
    },
    async stop() {
      stopped = true;
      scheduler.stop();
      await activeTick;
    },
  };
}
