import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { createTenantRoute, type TenantActor } from './tenant-route.js';
import {
  readWhatsAppConnection,
  type ConnectionCheckRegistry,
  type WhatsAppConnectionView,
} from './whatsapp-health.js';

export type WhatsAppHealthRouteOptions = {
  database: ReturnType<typeof createDatabase>;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  registry: ConnectionCheckRegistry;
  /** Probe com o cache de 3 minutos; a empresa vem sempre da sessão. */
  probeTenant?: (tenantId: string) => Promise<unknown>;
};

/**
 * Probe disparado ao abrir o painel. Qualquer usuário com sessão na empresa
 * pode chamar: o custo da Kapso é limitado pelo cache de 3 minutos da própria
 * sonda e o tenant sai da sessão, nunca do corpo.
 */
export function registerWhatsAppHealthRoutes(
  app: FastifyInstance,
  options: WhatsAppHealthRouteOptions,
) {
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  app.post(
    '/api/whatsapp/health-check',
    tenantRoute<unknown, unknown, unknown>({
      handle: async ({ actor }): Promise<WhatsAppConnectionView> => {
        try {
          await options.probeTenant?.(actor.tenant.id);
        } catch {
          // A falha da sonda já vira attention/probe_error na view; nunca 5xx.
        }
        return readWhatsAppConnection(options.database, options.registry, actor.tenant.id);
      },
    }),
  );
}
