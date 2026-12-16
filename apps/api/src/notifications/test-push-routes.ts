import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PushSubscriptionForbiddenError, type createDatabase } from '@pulso/database';
import { z } from 'zod';
import { createTenantRoute, TenantRouteError, type TenantActor } from '../tenant-route.js';
import type { PushExternalAdapter } from './worker.js';
import {
  createTestPushLimiter,
  TEST_PUSH_PAYLOAD,
  TEST_PUSH_SEND_TIMEOUT_MS,
} from './test-push.js';

const emptyQuery = z.object({}).strict();

const tenantOnly = (actor: TenantActor) =>
  actor.scope === 'TENANT'
    ? null
    : { status: 403, body: { error: 'tenant_actor_required' as const } };

/**
 * Nenhum send passa do prazo: o serviço de push pode travar sem resposta e o
 * pedido HTTP não pode ficar preso com ele. O adaptador real também tem o
 * timeout de socket do web-push; aqui o prazo vale para qualquer adaptador.
 */
async function sendWithDeadline(
  adapter: PushExternalAdapter,
  subscription: Parameters<PushExternalAdapter['send']>[0]['subscription'],
  timeoutMs: number,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      adapter.send({ subscription, payload: TEST_PUSH_PAYLOAD }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('test push send timed out')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Notificação de teste (#516).
 *
 * A rota só lê as inscrições do próprio integrante e as envia pelo mesmo
 * adaptador do worker. Nenhum aparelho de outro integrante ou de outra empresa
 * entra na lista, e o limite de frequência evita um botão que vira spam.
 */
export function registerNotificationTestRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  options: { adapter: PushExternalAdapter | null; sendTimeoutMs?: number },
) {
  const tenantRoute = createTenantRoute({
    resolveActor: resolve,
    mapError(error) {
      if (error instanceof PushSubscriptionForbiddenError)
        return { status: 403, body: { error: 'push_subscription_forbidden' } };
      return null;
    },
  });
  const limiter = createTestPushLimiter();
  const sendTimeoutMs = options.sendTimeoutMs ?? TEST_PUSH_SEND_TIMEOUT_MS;

  app.post(
    '/api/notifications/push/test',
    tenantRoute({
      gate: tenantOnly,
      query: emptyQuery,
      invalid: 'invalid_push_test',
      handle: async ({ request, actor }) => {
        if (!options.adapter)
          throw new TenantRouteError(503, {
            error: 'push_test_unavailable',
            message: 'O aviso no celular não está ligado nesta instalação da Pulso.',
          });

        const recipients = await database.listOwnPushSubscriptions(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (recipients.length === 0)
          throw new TenantRouteError(409, {
            error: 'push_test_no_device',
            message: 'Ative as notificações neste aparelho antes de testar.',
          });

        // A vaga é reservada antes do envio: cliques simultâneos contam juntos.
        const gate = limiter.begin(`${actor.tenant.id}:${actor.authSubject}`);
        if (!gate.allowed)
          throw new TenantRouteError(
            429,
            {
              error: 'push_test_rate_limited',
              message: 'Aguarde alguns minutos para enviar outro teste.',
            },
            { 'Retry-After': String(gate.retryAfterSeconds) },
          );

        let sent = 0;
        let expired = 0;
        // Todos os aparelhos ao mesmo tempo, cada um com o seu prazo: a demora
        // do pedido é a do aparelho mais lento, nunca a soma dos aparelhos.
        const results = await Promise.allSettled(
          recipients.map((subscription) =>
            sendWithDeadline(options.adapter!, subscription, sendTimeoutMs),
          ),
        );
        for (const [index, result] of results.entries()) {
          const subscription = recipients[index]!;
          if (result.status === 'rejected') {
            // Um aparelho com problema não impede o teste nos demais.
            request.log.warn({ err: result.reason }, 'test push send failed');
            continue;
          }
          try {
            if (result.value === 'expired') {
              expired += 1;
              await database.removeExpiredPushSubscription(subscription.id);
            } else {
              sent += 1;
              await database.markPushSubscriptionDelivered(subscription.id);
            }
          } catch (error) {
            request.log.warn(
              { err: error, subscriptionId: subscription.id },
              'test push send failed',
            );
          }
        }

        if (sent === 0) {
          // Nada foi entregue: a vaga volta, e o erro conta para o teto de falhas.
          gate.reservation.release();
          throw new TenantRouteError(502, {
            error: 'push_test_failed',
            message: 'O envio não saiu. Tente de novo.',
          });
        }
        gate.reservation.commit();
        // Aparelho expirado saiu do banco no envio: devices é o que resta hoje.
        return { sent, devices: recipients.length - expired };
      },
    }),
  );
}
