import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const privacyRequestSchema = z
  .object({ contactId: z.string().uuid(), type: z.enum(['ACCESS', 'CORRECTION', 'DELETION']) })
  .strict();
const privacyResolutionSchema = z
  .object({
    resolutionSummary: z.string().trim().min(5).max(1_000),
    correction: z
      .object({ displayName: z.string().trim().min(1).max(200) })
      .strict()
      .nullable()
      .optional(),
  })
  .strict();

export function registerPrivacyRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });
  const gate = (actor: TenantActor) =>
    actor.tenant.role === 'MEMBER' ? { status: 403, body: { error: 'missing_permission' } } : null;

  app.post(
    '/api/privacy-requests',
    tenantRoute({
      gate,
      body: privacyRequestSchema,
      invalid: 'invalid_privacy_request',
      handle: async ({ request, reply, actor, body }) => {
        const result = await database.createPrivacyRequest(
          actor.user.id,
          actor.tenant.id,
          body.contactId,
          body.type,
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'contact_not_found' });
        return reply.code(201).send(result.request);
      },
    }),
  );
  app.get(
    '/api/privacy-requests/:requestId',
    tenantRoute({
      gate,
      handle: async ({ actor, params }) => {
        const requestId = (params as { requestId: string }).requestId;
        const result = await database.getPrivacyRequest(
          actor.user.id,
          actor.tenant.id,
          requestId,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'privacy_request_not_found' });
        return result.request;
      },
    }),
  );
  app.post(
    '/api/privacy-requests/:requestId/resolve',
    tenantRoute({
      gate,
      body: privacyResolutionSchema,
      invalid: 'invalid_privacy_resolution',
      handle: async ({ request, actor, params, body }) => {
        const requestId = (params as { requestId: string }).requestId;
        const result = await database.resolvePrivacyRequest(
          actor.user.id,
          actor.tenant.id,
          requestId,
          {
            resolutionSummary: body.resolutionSummary,
            correction: body.correction ?? null,
          },
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'privacy_request_not_found' });
        if (result.status === 'invalid')
          throw new TenantRouteError(400, { error: 'invalid_privacy_resolution' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'privacy_request_conflict' });
        return { ...result.request, idempotent: result.idempotent };
      },
    }),
  );
}
