import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const limitInput = z
  .object({
    monthlyCallLimit: z.number().int().min(0).max(1_000_000).nullable(),
    expectedTenantId: z.string().uuid(),
    revision: z.number().int().min(0).max(2_147_483_646),
  })
  .strict();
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
  const endpoint = '/api/settings/ai-usage';
  app.get(
    endpoint,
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
  app.put(
    endpoint,
    tenantRoute({
      gate: (actor) =>
        actor.scope === 'TENANT' && actor.tenant.role === 'OWNER'
          ? null
          : { status: 403, body: { error: 'ai_usage_forbidden' } },
      query: emptyQuery,
      body: limitInput,
      invalid: 'invalid_ai_usage_limit',
      handle: async ({ actor, body }) => {
        if (body.expectedTenantId.toLowerCase() !== actor.tenant.id.toLowerCase())
          throw new TenantRouteError(409, {
            error: 'ai_usage_context_conflict',
            message: 'A empresa ativa mudou. Atualize os dados antes de salvar.',
          });
        const result = await database.setAiUsageLimit(
          actor.authSubject,
          actor.tenant.id,
          body,
          actor.scope,
        );
        if (result.status === 'ok')
          return {
            tenantId: actor.tenant.id,
            monthlyCallLimit: body.monthlyCallLimit,
            revision: result.revision,
          };
        const status = { invalid: 400, forbidden: 403, conflict: 409 } as const;
        throw new TenantRouteError(status[result.status], {
          error:
            result.status === 'conflict'
              ? 'ai_usage_revision_conflict'
              : 'ai_usage_' + result.status,
          ...(result.status === 'conflict'
            ? { message: 'O limite mudou em outra sessão. Atualize os dados antes de salvar.' }
            : {}),
        });
      },
    }),
  );
}
