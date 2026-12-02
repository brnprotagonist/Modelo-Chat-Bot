import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PushSubscriptionForbiddenError, type createDatabase } from '@pulso/database';
import { z } from 'zod';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const subscriptionBody = z
  .object({
    endpoint: z.string().url().max(2_048),
    keys: z
      .object({
        p256dh: z.string().min(1).max(512),
        auth: z.string().min(1).max(256),
      })
      .strict(),
  })
  .strict();

const unsubscribeBody = z.object({ endpoint: z.string().url().max(2_048) }).strict();

const emptyQuery = z.object({}).strict();

const tenantOnly = (actor: TenantActor) =>
  actor.scope === 'TENANT'
    ? null
    : { status: 403, body: { error: 'tenant_actor_required' as const } };

/**
 * Inscrições de Web Push do painel instalado (#464).
 *
 * A autorização é do backend: só integrante ativo com permissão de atender
 * (`ASSUMIR_CHAT`) inscreve aparelho. O Operador Pulso em suporte não inscreve
 * aparelho em nome de outra pessoa.
 */
export function registerPushRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  options: { publicKey: string | null },
) {
  const tenantRoute = createTenantRoute({
    resolveActor: resolve,
    mapError(error) {
      if (error instanceof PushSubscriptionForbiddenError)
        return { status: 403, body: { error: 'push_subscription_forbidden' } };
      return null;
    },
  });

  app.get(
    '/api/push/public-key',
    tenantRoute({
      gate: tenantOnly,
      query: emptyQuery,
      invalid: 'invalid_push_query',
      handle: () => ({
        enabled: options.publicKey !== null,
        publicKey: options.publicKey,
      }),
    }),
  );

  app.post(
    '/api/push/subscriptions',
    tenantRoute({
      gate: tenantOnly,
      body: subscriptionBody,
      invalid: 'invalid_push_subscription',
      handle: async ({ actor, body, request }) => {
        const userAgent = request.headers['user-agent']?.slice(0, 512) ?? null;
        try {
          const subscription = await database.subscribePush(
            actor.authSubject,
            actor.tenant.id,
            {
              endpoint: body.endpoint,
              p256dh: body.keys.p256dh,
              auth: body.keys.auth,
              userAgent,
            },
            actor.scope,
          );
          return { subscribed: true, subscription };
        } catch (error) {
          if (error instanceof PushSubscriptionForbiddenError)
            throw new TenantRouteError(403, { error: 'push_subscription_forbidden' });
          throw error;
        }
      },
    }),
  );

  app.delete(
    '/api/push/subscriptions',
    tenantRoute({
      gate: tenantOnly,
      body: unsubscribeBody,
      invalid: 'invalid_push_subscription',
      handle: async ({ actor, body }) => {
        try {
          return await database.unsubscribePush(
            actor.authSubject,
            actor.tenant.id,
            body.endpoint,
            actor.scope,
          );
        } catch (error) {
          if (error instanceof PushSubscriptionForbiddenError)
            throw new TenantRouteError(403, { error: 'push_subscription_forbidden' });
          throw error;
        }
      },
    }),
  );
}
