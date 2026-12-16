import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PushSubscriptionForbiddenError, type createDatabase } from '@pulso/database';
import { z } from 'zod';
import { createTenantRoute, TenantRouteError, type TenantActor } from '../tenant-route.js';
import type { PushExternalAdapter } from './worker.js';
import { createTestPushLimiter, TEST_PUSH_PAYLOAD } from './test-push.js';

const emptyQuery = z.object({}).strict();

const tenantOnly = (actor: TenantActor) =>
  actor.scope === 'TENANT'
    ? null
    : { status: 403, body: { error: 'tenant_actor_required' as const } };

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
  options: { adapter: PushExternalAdapter | null },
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

        const gate = limiter.take(`${actor.tenant.id}:${actor.authSubject}`);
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
        for (const subscription of recipients) {
          try {
            const result = await options.adapter.send({
              subscription,
              payload: TEST_PUSH_PAYLOAD,
            });
            if (result === 'expired') {
              await database.removeExpiredPushSubscription(subscription.id);
            } else if (result === 'sent') {
              sent += 1;
              await database.markPushSubscriptionDelivered(subscription.id);
            }
          } catch (error) {
            // Um aparelho com problema não impede o teste nos demais.
            request.log.warn({ err: error }, 'test push send failed');
          }
        }

        if (sent === 0)
          throw new TenantRouteError(502, {
            error: 'push_test_failed',
            message: 'O envio não saiu. Tente de novo.',
          });
        return { sent, devices: recipients.length };
      },
    }),
  );
}
