import { sendNotification, setVapidDetails } from 'web-push';
import type { WebPushConfig } from '../push-config.js';
import type { PushExternalAdapter } from './worker.js';

type SendNotification = typeof sendNotification;

function statusCodeOf(error: unknown): number | null {
  if (error && typeof error === 'object' && 'statusCode' in error) {
    const value = (error as { statusCode?: unknown }).statusCode;
    if (typeof value === 'number') return value;
  }
  return null;
}

/**
 * Envia o aviso pelo serviço de push do navegador (VAPID).
 *
 * 404/410 significam que a inscrição morreu no aparelho; o worker apaga a
 * linha. Os demais erros sobem para o worker registrar e seguir com os outros
 * aparelhos.
 */
/** Teto do socket com o serviço de push: nenhum envio fica pendurado para sempre. */
export const WEB_PUSH_TIMEOUT_MS = 10_000;

export function createWebPushAdapter(
  config: WebPushConfig,
  options: { sendNotification?: SendNotification; timeoutMs?: number } = {},
): PushExternalAdapter {
  setVapidDetails(config.subject, config.publicKey, config.privateKey);
  const dispatch = options.sendNotification ?? sendNotification;
  const timeoutMs = options.timeoutMs ?? WEB_PUSH_TIMEOUT_MS;

  return {
    async send({ subscription, payload }) {
      try {
        await dispatch(
          {
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth },
          },
          JSON.stringify(payload),
          // O lembrete de 15 min é o último uso; guardar mais tempo no serviço
          // de push só faria um aviso velho aparecer depois.
          { TTL: 15 * 60, timeout: timeoutMs },
        );
        return 'sent';
      } catch (error) {
        const statusCode = statusCodeOf(error);
        if (statusCode === 404 || statusCode === 410) return 'expired';
        throw error;
      }
    },
  };
}
