import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { TOUR_SCREENS, type createDatabase } from '@pulso/database';
import { createTenantRoute, type TenantActor } from './tenant-route.js';

const screenSchema = z.object({ screen: z.enum(TOUR_SCREENS) }).strict();

const tenantOnly = (actor: TenantActor) =>
  actor.scope !== 'TENANT' ? { status: 403, body: { error: 'tenant_actor_required' } } : null;

export function registerTourRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  options: { alwaysSeen?: boolean } = {},
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  app.get(
    '/api/tour',
    tenantRoute({
      gate: tenantOnly,
      handle: async ({ actor, request }) => ({
        seen:
          options.alwaysSeen === true && (request.query as { real?: string }).real !== '1'
            ? [...TOUR_SCREENS]
            : await database.listTourViews(actor.authSubject, actor.tenant.id),
      }),
    }),
  );

  app.post(
    '/api/tour/:screen',
    tenantRoute({
      gate: tenantOnly,
      params: screenSchema,
      invalid: 'invalid_tour_screen',
      handle: async ({ actor, params }) => ({
        seen: await database.markTourSeen(actor.authSubject, actor.tenant.id, params.screen),
      }),
    }),
  );

  app.delete(
    '/api/tour/:screen',
    tenantRoute({
      gate: tenantOnly,
      params: screenSchema,
      invalid: 'invalid_tour_screen',
      handle: async ({ actor, params }) => ({
        seen: await database.resetTourView(actor.authSubject, actor.tenant.id, params.screen),
      }),
    }),
  );
}
