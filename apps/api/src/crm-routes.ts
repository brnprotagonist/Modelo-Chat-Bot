import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  createDatabase,
  crmConfigurationSchema,
  CrmConflictError,
  CrmPermissionError,
  CrmValidationError,
} from '@pulso/database';
import { createTenantRoute, type TenantActor } from './tenant-route.js';

const identifier = z.string().uuid();
const contactInput = z
  .object({
    revision: z.number().int().nonnegative(),
    name: z.string().trim().min(1).max(120).optional(),
    tags: z.array(identifier).max(100),
    fields: z.record(identifier, z.union([z.string().max(1000), z.number().finite(), z.boolean()])),
  })
  .strict();
export function registerCrmRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  enabled: boolean,
) {
  const tenantRoute = createTenantRoute({
    resolveActor: resolve,
    mapError(error) {
      if (error instanceof CrmPermissionError)
        return { status: 403, body: { error: 'crm_forbidden' } };
      if (error instanceof CrmConflictError)
        return {
          status: 409,
          body: {
            error: 'crm_revision_conflict',
            message: 'O registro mudou em outra sessão. Recarregue antes de salvar.',
          },
        };
      if (error instanceof CrmValidationError || error instanceof z.ZodError)
        return { status: 400, body: { error: 'crm_invalid_data' } };
      return null;
    },
  });
  const feature = () => (enabled ? null : { status: 404, body: { error: 'crm_disabled' } });
  const gate = (actor: TenantActor) =>
    actor.scope === 'PLATFORM_SUPPORT'
      ? { status: 403, body: { error: 'crm_requires_membership' } }
      : null;
  app.get(
    '/api/crm',
    tenantRoute({
      feature,
      gate,
      handle: ({ actor }) => database.getCrm(actor.authSubject, actor.tenant.id),
    }),
  );
  app.get(
    '/api/crm/quotes',
    tenantRoute({
      feature,
      gate,
      handle: ({ actor }) => database.listCrmQuotes(actor.authSubject, actor.tenant.id),
    }),
  );
  app.post(
    '/api/crm/automation/retry',
    tenantRoute({
      feature,
      gate,
      handle: ({ actor }) => database.recoverCrmAutomation(actor.authSubject, actor.tenant.id),
    }),
  );
  app.put(
    '/api/crm/configuration',
    tenantRoute({
      feature,
      gate,
      body: crmConfigurationSchema,
      invalid: 'invalid_crm_configuration',
      handle: ({ actor, body }) =>
        database.saveCrmConfiguration(actor.authSubject, actor.tenant.id, body),
    }),
  );
  app.get(
    '/api/crm/contacts',
    tenantRoute({
      feature,
      gate,
      query: z
        .object({ q: z.string().trim().max(120).default(''), cursor: identifier.optional() })
        .strict(),
      invalid: 'invalid_crm_query',
      handle: ({ actor, query }) =>
        database.listCrmContacts(actor.authSubject, actor.tenant.id, query.q, query.cursor ?? null),
    }),
  );
  app.post(
    '/api/crm/contacts',
    tenantRoute({
      feature,
      gate,
      body: z
        .object({
          name: z.string().trim().min(1).max(120),
          phone: z.string().regex(/^\+?[1-9]\d{7,14}$/),
        })
        .strict(),
      invalid: 'invalid_crm_contact',
      handle: ({ actor, body }) =>
        database.createCrmContact(
          actor.authSubject,
          actor.tenant.id,
          body.name,
          body.phone.replace(/^\+/, ''),
        ),
    }),
  );
  app.put(
    '/api/crm/contacts/:id',
    tenantRoute({
      feature,
      gate,
      params: z.object({ id: identifier }).strict(),
      body: contactInput,
      invalid: 'invalid_crm_contact',
      handle: ({ actor, params, body }) =>
        database.saveCrmContact(actor.authSubject, actor.tenant.id, params.id, body),
    }),
  );
  app.get(
    '/api/crm/board',
    tenantRoute({
      feature,
      gate,
      query: z.object({ q: z.string().trim().max(120).default('') }).strict(),
      invalid: 'invalid_crm_query',
      handle: ({ actor, query }) =>
        database.getCrmBoard(actor.authSubject, actor.tenant.id, query.q),
    }),
  );
}
