import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import type { EmailVerification } from './auth/neon.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

export type SetupAssistantRouteOptions = {
  database: ReturnType<typeof createDatabase>;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  authenticate: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<{
    id: string;
    name: string | null;
    email: string;
    emailVerification: EmailVerification;
  } | null>;
};

const companySchema = z.object({ name: z.string().trim().min(2).max(160) }).strict();

const ownerOnly = (actor: TenantActor) =>
  actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER'
    ? { status: 403, body: { error: 'owner_required' } }
    : null;

export function registerSetupAssistantRoutes(
  app: FastifyInstance,
  options: SetupAssistantRouteOptions,
) {
  const { database } = options;
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  app.post('/api/companies', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const user = await options.authenticate(request, reply);
    if (!user) return reply.code(401).send({ error: 'unauthenticated' });
    const parsed = companySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_company' });
    if (user.emailVerification === 'unverified') {
      return reply.code(403).send({ error: 'email_not_verified' });
    }
    if (user.emailVerification === 'unknown') {
      return reply.code(503).send({ error: 'email_verification_unavailable' });
    }
    if (await database.isPlatformAdmin(user.id)) {
      return reply.code(409).send({ error: 'company_not_allowed' });
    }
    await database.syncAdminIdentity(user.id, user.email, user.name);
    const result = await database.createCompanyForIdentity(user.id, parsed.data.name);
    if (result.status === 'conflict') {
      return reply.code(409).send({ error: 'company_already_created' });
    }
    const tenant = await database.resolveTenantForAuthSubject(user.id);
    return reply
      .code(result.status === 'created' ? 201 : 200)
      .send({ status: result.status, tenant });
  });

  app.get(
    '/api/setup-assistant',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor }) => {
        const result = await database.getSetupProgress(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (result.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        return result.progress;
      },
    }),
  );

  app.post(
    '/api/setup-assistant/enable-ai',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor }) => {
        const result = await database.enableTenantAi(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (result.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        if (result.status === 'refused') {
          throw new TenantRouteError(409, {
            error: result.reason,
            ...(result.missing ? { missing: result.missing } : {}),
          });
        }
        return { aiEnabled: true };
      },
    }),
  );
}
