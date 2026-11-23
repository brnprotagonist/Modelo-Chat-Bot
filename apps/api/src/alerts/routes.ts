import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase, OperationalAlert, PlatformOperationalAlert } from '@pulso/database';
import { createTenantRoute, type TenantActor } from '../tenant-route.js';
import { whatsAppConnectionReason } from '../whatsapp-health.js';

export type AlertRouteOptions = {
  database: ReturnType<typeof createDatabase>;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  requirePlatformAdmin: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<{ id: string } | null>;
};

function alertView(alert: OperationalAlert) {
  const connectionAlert = alert.kind === 'connection_down' || alert.kind === 'connection_attention';
  return {
    id: alert.id,
    kind: alert.kind,
    period: alert.period,
    message: alert.message,
    actionUrl: alert.actionUrl,
    createdAt: alert.createdAt.toISOString(),
    reason: connectionAlert ? whatsAppConnectionReason(alert.reasonCode) : null,
  };
}

function platformAlertView(alert: PlatformOperationalAlert) {
  return {
    ...alertView(alert),
    tenantName: alert.tenantName,
    phoneLast4: alert.phoneLast4,
    kapsoAccountLabel: alert.kapsoAccountLabel,
  };
}

export function registerAlertRoutes(app: FastifyInstance, options: AlertRouteOptions) {
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  // Só o Proprietário vê as faixas do bot; a RLS e o ator fixado impedem outro tenant.
  app.get(
    '/api/alerts',
    tenantRoute({
      gate: (actor) =>
        actor.scope === 'TENANT' && actor.tenant.role === 'OWNER'
          ? null
          : { status: 403, body: { error: 'owner_required' } },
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
    return { alerts: (alerts ?? []).map(platformAlertView) };
  });
}
