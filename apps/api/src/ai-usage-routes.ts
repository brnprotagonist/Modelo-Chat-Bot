import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const emptyQuery = z.object({}).strict();

export function registerAiUsageRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
) {
  const tenantRoute = createTenantRoute({
    resolveActor: resolve,
    mapError(error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '42501')
        return { status: 403, body: { error: 'ai_usage_forbidden' } };
      return null;
    },
  });
  // Somente leitura: o teto de IA é editável só pela plataforma.
  app.get(
    '/api/settings/ai-usage',
    tenantRoute({
      query: emptyQuery,
      invalid: 'invalid_ai_usage_query',
      handle: async ({ actor }) => {
        const data = await database.getAiUsage(actor.authSubject, actor.tenant.id, actor.scope);
        if (!data) throw new TenantRouteError(403, { error: 'ai_usage_forbidden' });
        return { ...data, tenantId: actor.tenant.id };
      },
    }),
  );
}
