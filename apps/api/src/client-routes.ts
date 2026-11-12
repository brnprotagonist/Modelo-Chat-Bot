import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const opportunityFilterSchema = z.enum(['ALL', 'OPEN', 'WON', 'LOST']);
const clientProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(120).nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20),
  })
  .strict();
const newOpportunitySchema = z.object({ interest: z.string().trim().min(1).max(500) }).strict();
const lostReasonSchema = z.enum([
  'PRICE',
  'TIMING_POSTPONED',
  'COMPETITOR',
  'TRUST',
  'FINANCIAL_CONSTRAINT',
  'NO_FIT',
  'NO_RESPONSE',
  'OTHER',
]);
const lostOpportunitySchema = z
  .object({
    reason: lostReasonSchema,
    note: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.reason === 'OTHER' && !value.note) {
      context.addIssue({
        code: 'custom',
        path: ['note'],
        message: 'OTHER requires a note',
      });
    }
  });

export function registerClientRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  app.get(
    '/api/opportunities',
    tenantRoute({
      query: z.object({ result: opportunityFilterSchema.optional() }),
      invalid: 'invalid_opportunity_filter',
      handle: ({ actor, query }) =>
        database.listOpportunities(
          actor.user.id,
          actor.tenant.id,
          query.result ?? 'ALL',
          actor.scope,
        ),
    }),
  );
  app.get(
    '/api/clients',
    tenantRoute({
      handle: ({ actor, query }) =>
        database.listClients(
          actor.user.id,
          actor.tenant.id,
          actor.scope,
          (query as { includeLeads?: string }).includeLeads === 'true',
        ),
    }),
  );
  app.get(
    '/api/clients/:contactId',
    tenantRoute({
      params: z.object({ contactId: z.string().uuid() }).strict(),
      invalid: 'invalid_client_id',
      handle: async ({ actor, params }) => {
        const [item] = await database.listClients(
          actor.user.id,
          actor.tenant.id,
          actor.scope,
          true,
          params.contactId,
        );
        if (!item) throw new TenantRouteError(404, { error: 'client_not_found' });
        return item;
      },
    }),
  );
  app.put(
    '/api/clients/:contactId',
    tenantRoute({
      params: z.object({ contactId: z.string().uuid() }).strict(),
      body: clientProfileSchema,
      invalid: 'invalid_client_profile',
      handle: async ({ reply, actor, params, body }) => {
        const result = await database.updateClientProfile(
          actor.user.id,
          actor.tenant.id,
          params.contactId,
          { name: body.name, tags: [...new Set(body.tags)] },
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'client_not_found' });
        return reply.code(204).send();
      },
    }),
  );
  app.post(
    '/api/clients/:contactId/opportunities',
    tenantRoute({
      body: newOpportunitySchema,
      invalid: 'invalid_new_opportunity',
      handle: async ({ reply, actor, params, body }) => {
        const result = await database.createOpportunityForClient(
          actor.user.id,
          actor.tenant.id,
          (params as { contactId: string }).contactId,
          body.interest,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'client_not_found' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'active_opportunity_exists' });
        return reply.code(201).send(result.opportunity);
      },
    }),
  );
  app.post(
    '/api/opportunities/:opportunityId/lost',
    tenantRoute({
      body: lostOpportunitySchema,
      invalid: 'invalid_lost_decision',
      handle: async ({ actor, params, body }) => {
        const opportunityId = (params as { opportunityId: string }).opportunityId;
        const result = await database.markOpportunityLost(
          actor.user.id,
          actor.tenant.id,
          opportunityId,
          { reason: body.reason, note: body.note ?? null },
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'opportunity_not_found' });
        if (result.status === 'busy')
          throw new TenantRouteError(409, { error: 'conversation_busy' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'opportunity_already_closed' });
        return { id: opportunityId, ...result };
      },
    }),
  );
}
