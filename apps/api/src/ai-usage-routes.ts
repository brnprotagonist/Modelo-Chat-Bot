import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';

type Actor = {
  authSubject: string;
  scope: 'TENANT' | 'PLATFORM_SUPPORT';
  tenant: { id: string; role: string };
};
const limitInput = z
  .object({
    monthlyCallLimit: z.number().int().min(0).max(1_000_000).nullable(),
    expectedTenantId: z.string().uuid(),
    revision: z.number().int().min(0).max(2_147_483_646),
  })
  .strict();

export function registerAiUsageRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<Actor | null>,
) {
  const endpoint = '/api/settings/ai-usage';
  async function actor(request: FastifyRequest, reply: FastifyReply) {
    reply.header('Cache-Control', 'no-store');
    return resolve(request, reply);
  }
  async function run(reply: FastifyReply, operation: () => Promise<unknown>) {
    try {
      return await operation();
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '42501')
        return reply.code(403).send({ error: 'ai_usage_forbidden' });
      throw error;
    }
  }
  app.get(endpoint, async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    if (Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_ai_usage_query' });
    return run(reply, async () => {
      const data = await database.getAiUsage(a.authSubject, a.tenant.id, a.scope);
      if (!data) return reply.code(403).send({ error: 'ai_usage_forbidden' });
      return { ...data, tenantId: a.tenant.id };
    });
  });
  app.put(endpoint, async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    if (a.scope !== 'TENANT' || a.tenant.role !== 'OWNER')
      return reply.code(403).send({ error: 'ai_usage_forbidden' });
    const parsed = limitInput.safeParse(request.body);
    if (!parsed.success || Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_ai_usage_limit' });
    if (parsed.data.expectedTenantId.toLowerCase() !== a.tenant.id.toLowerCase())
      return reply.code(409).send({
        error: 'ai_usage_context_conflict',
        message: 'A empresa ativa mudou. Atualize os dados antes de salvar.',
      });
    return run(reply, async () => {
      const result = await database.setAiUsageLimit(
        a.authSubject,
        a.tenant.id,
        parsed.data,
        a.scope,
      );
      if (result.status === 'ok')
        return {
          tenantId: a.tenant.id,
          monthlyCallLimit: parsed.data.monthlyCallLimit,
          revision: result.revision,
        };
      const status = { invalid: 400, forbidden: 403, conflict: 409 } as const;
      return reply.code(status[result.status]).send({
        error:
          result.status === 'conflict' ? 'ai_usage_revision_conflict' : 'ai_usage_' + result.status,
        ...(result.status === 'conflict'
          ? { message: 'O limite mudou em outra sessão. Atualize os dados antes de salvar.' }
          : {}),
      });
    });
  });
}
