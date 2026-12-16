import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import {
  applyAgendaServiceSetting,
  preserveDraftOnlyAgendaServices,
  publishedCatalogServices,
  validateAgendaServiceSetting,
  validateAgendaSettings,
} from './integrations/agenda-settings.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

function ownerOnly(actor: TenantActor): { status: number; body: { error: string } } | null {
  return actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER'
    ? { status: 403, body: { error: 'owner_required' } }
    : null;
}

export function registerIntegrationAgendaRoutes(
  app: FastifyInstance,
  options: {
    database: ReturnType<typeof createDatabase>;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  },
) {
  const { database } = options;
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  // Mesma leitura de GET /api/integrations: a conexão é do Proprietário.
  async function requireGoogleCalendarConnected(actor: TenantActor) {
    const result = await database.getGoogleCalendarConnection(
      actor.authSubject,
      actor.tenant.id,
      actor.scope,
    );
    if (result.status === 'forbidden') {
      throw new TenantRouteError(403, { error: 'owner_required' });
    }
    if (!result.connection.hasRefreshToken || result.connection.disconnectedAt !== null) {
      throw new TenantRouteError(409, { error: 'google_not_connected' });
    }
  }

  async function readPublishedCatalogServices(actor: TenantActor) {
    const catalog = await database.getAssistantCatalog(actor.authSubject, actor.tenant.id);
    if (catalog.status === 'forbidden') {
      throw new TenantRouteError(403, { error: 'owner_required' });
    }
    return publishedCatalogServices(catalog.entries);
  }

  app.get(
    '/api/integrations/google-calendar/settings',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor }) => {
        await requireGoogleCalendarConnected(actor);
        const [settings, catalogServices] = await Promise.all([
          database.getAgendaSettings(actor.tenant.id),
          readPublishedCatalogServices(actor),
        ]);
        return { settings, catalogServices };
      },
    }),
  );

  app.put(
    '/api/integrations/google-calendar/settings',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ request, reply, actor }) => {
        await requireGoogleCalendarConnected(actor);
        const catalogServices = await readPublishedCatalogServices(actor);
        const parsed = validateAgendaSettings(request.body, catalogServices);
        if (!parsed.ok) {
          return reply.code(400).send({ error: 'validation', fieldErrors: parsed.fieldErrors });
        }
        const current = await database.getAgendaSettings(actor.tenant.id);
        const settings = preserveDraftOnlyAgendaServices(current, parsed.settings, catalogServices);
        const saved = await database.saveAgendaSettings(
          actor.tenant.id,
          settings,
          actor.authSubject,
          request.id,
          actor.scope,
        );
        if (saved === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        return { settings };
      },
    }),
  );

  // Um serviço só, pelo nome: o pop-up "Adicionar serviço" salva a duração e a
  // capacidade junto do serviço, antes de o catálogo ser publicado. Mesma
  // autorização e conexão exigidas pela rota da configuração completa.
  app.put(
    '/api/integrations/google-calendar/settings/service',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ request, reply, actor }) => {
        await requireGoogleCalendarConnected(actor);
        const parsed = validateAgendaServiceSetting(request.body);
        if (!parsed.ok) {
          return reply.code(400).send({ error: 'validation', fieldErrors: parsed.fieldErrors });
        }
        const current = await database.getAgendaSettings(actor.tenant.id);
        const next = applyAgendaServiceSetting(current, parsed.value);
        const saved = await database.saveAgendaSettings(
          actor.tenant.id,
          next,
          actor.authSubject,
          request.id,
          actor.scope,
        );
        if (saved === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        return { settings: next };
      },
    }),
  );
}
