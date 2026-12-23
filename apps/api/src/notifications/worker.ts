import {
  EMERGENCY_REASON_CODE,
  type createDatabase,
  type NotificationDispatch,
  type PushNotificationDispatch,
  type PushRecipient,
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
  body: string;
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

const PUSH_SUBJECT_MAX_LENGTH = 60;

const NAME_PARTICLES = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);

function pushContactName(contactName: string | null): string {
  const trimmed = contactName?.trim() ?? '';
  if (!trimmed) return 'Um cliente';
  // Nome vindo do cadastro do WhatsApp costuma vir todo em minúsculas.
  if (trimmed === trimmed.toLowerCase()) {
    let wordIndex = -1;
    return trimmed.replace(/(^|\s)(\S[^\s]*)/gu, (_match, separator: string, word: string) => {
      wordIndex += 1;
      if (wordIndex > 0 && NAME_PARTICLES.has(word.toLowerCase())) return separator + word;
      return separator + word.charAt(0).toUpperCase() + word.slice(1);
    });
  }
  return trimmed;
}

function pushSubjectText(subject: string | null | undefined): string | null {
  const collapsed = subject?.replace(/\s+/g, ' ').trim() ?? '';
  if (!collapsed) return null;
  return collapsed.length > PUSH_SUBJECT_MAX_LENGTH
    ? `${collapsed.slice(0, PUSH_SUBJECT_MAX_LENGTH - 1)}…`
    : collapsed;
}

export function pushPayloadFor(dispatch: PushNotificationDispatch): PushPayload {
  const url = dispatch.conversationId
    ? `/?conversa=${encodeURIComponent(dispatch.conversationId)}`
    : '/';
  // O lembrete substitui o aviso anterior no aparelho, não vira uma pilha.
  const tag = dispatch.pendencyId;
  // O bloqueio é da plataforma inteira e a ação é responder os clientes pelo WhatsApp.
  if (dispatch.reasonCode === 'AI_BUDGET_LIMIT') {
    return {
      title: 'A IA atingiu o limite do mês',
      body: 'Fale com a Pulso para liberar o atendimento da IA.',
      url,
      tag,
    };
  }

  if (dispatch.reasonCode === 'AI_PROVIDER_BUDGET') {
    return {
      title: 'A IA parou de responder ⚠️',
      body: 'O crédito do provedor acabou. Responda os clientes pelo WhatsApp até ele voltar.',
      url,
      tag,
    };
  }

  const name = pushContactName(dispatch.contactName);
  const subject = pushSubjectText(dispatch.subject);
  const urgent = dispatch.reasonCode === EMERGENCY_REASON_CODE;
  let title: string;
  let body: string;
  if (urgent) {
    title = `Urgente: ${name} relatou uma emergência 🚨`;
    body = subject
      ? `“${subject}” Fale com o cliente agora.`
      : 'É uma emergência com o pet. Fale com o cliente agora.';
  } else if (dispatch.kind === 'QUOTE_REQUEST') {
    title = `${name} está esperando você 💬`;
    body = subject
      ? `Quer saber o valor de ${subject}. Toque para responder.`
      : 'Quer um orçamento seu. Toque para responder.';
  } else if (dispatch.kind === 'PAYMENT_VERIFICATION') {
    title = `${name} mandou um comprovante 💸`;
    body = 'Confira se o pagamento caiu e confirme no painel.';
  } else if (dispatch.kind === 'HUMAN_REQUEST') {
    title = `${name} quer falar com você 🙋`;
    body = 'A IA segue atendendo o resto. Toque para assumir a conversa.';
  } else if (
    dispatch.kind === 'UNANSWERED_QUESTION' ||
    (dispatch.kind === 'CRITICAL_BLOCK' &&
      (dispatch.reasonCode === 'KNOWLEDGE_GAP' || dispatch.reasonCode === 'KNOWLEDGE_CONFLICT'))
  ) {
    title = `${name} tem uma pergunta para você 🤔`;
    body = subject
      ? `“${subject}” Só você sabe responder.`
      : 'A IA precisa da sua resposta para continuar a venda.';
  } else {
    title = `${name} precisa de você ⚠️`;
    body = 'Tem uma decisão que só você pode tomar. Toque para ver.';
  }

  if (dispatch.sequence === 1) {
    return {
      title: `${urgent ? 'Urgente: ' : ''}${name} ainda está esperando você ⏰`,
      body: `Já faz 15 minutos. ${body}`,
      url,
      tag,
    };
  }
  return { title, body, url, tag };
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
