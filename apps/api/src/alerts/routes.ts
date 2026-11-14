import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase, OperationalAlert } from '@pulso/database';
import { createTenantRoute, type TenantActor } from '../tenant-route.js';

export type AlertRouteOptions = {
  database: ReturnType<typeof createDatabase>;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  requirePlatformAdmin: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<{ id: string } | null>;
};

function alertView(alert: OperationalAlert) {
  return {
    id: alert.id,
    kind: alert.kind,
    period: alert.period,
    message: alert.message,
    actionUrl: alert.actionUrl,
    createdAt: alert.createdAt.toISOString(),
  };
}

export function registerAlertRoutes(app: FastifyInstance, options: AlertRouteOptions) {
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  // Só a empresa da sessão: a RLS e o ator fixado impedem outro tenant.
  app.get(
    '/api/alerts',
    tenantRoute({
      handle: async ({ actor }) => {
        const alerts = await options.database.listTenantAlerts(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        return { alerts: (alerts ?? []).map(alertView) };
      },
    }),
  );

  app.get('/api/platform/alerts', async (request, reply) => {
    const user = await options.requirePlatformAdmin(request, reply);
    if (!user) return;
    const alerts = await options.database.listPlatformAlerts(user.id);
    return { alerts: (alerts ?? []).map(alertView) };
  });
}
