import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const metricPeriodSchema = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
});

export function registerMetricsRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  app.get(
    '/api/metrics',
    tenantRoute({
      gate: (actor) =>
        actor.tenant.role === 'MEMBER'
          ? { status: 403, body: { error: 'missing_permission' } }
          : null,
      query: metricPeriodSchema,
      invalid: 'invalid_metric_period',
      handle: ({ actor, query }) => {
        const from = new Date(query.from);
        const to = new Date(query.to);
        if (from >= to) throw new TenantRouteError(400, { error: 'invalid_metric_period' });
        return database.getPilotMetrics(actor.user.id, actor.tenant.id, { from, to }, actor.scope);
      },
    }),
  );
}
