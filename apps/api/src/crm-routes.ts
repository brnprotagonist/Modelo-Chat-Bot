import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  createDatabase,
  crmConfigurationSchema,
  CrmConflictError,
  CrmPermissionError,
  CrmValidationError,
} from '@pulso/database';

type Actor = { authSubject: string; tenant: { id: string }; scope: string };
const identifier = z.string().uuid();
const contactInput = z
  .object({
    revision: z.number().int().nonnegative(),
    name: z.string().trim().min(1).max(120).optional(),
    tags: z.array(identifier).max(100),
    fields: z.record(identifier, z.union([z.string().max(1000), z.number().finite(), z.boolean()])),
  })
  .strict();
const opportunityInput = z
  .object({
    revision: z.number().int().nonnegative(),
    pipelineId: identifier.nullable(),
    stageId: identifier.nullable(),
    assignee: z.string().min(1).max(200).nullable(),
    automaticStage: z.boolean().optional(),
  })
  .strict();

export function registerCrmRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<Actor | null>,
  enabled: boolean,
) {
  async function actor(request: FastifyRequest, reply: FastifyReply) {
    if (!enabled) {
      reply.code(404).send({ error: 'crm_disabled' });
      return null;
    }
    reply.header('Cache-Control', 'no-store');
    const value = await resolve(request, reply);
    if (value?.scope === 'PLATFORM_SUPPORT') {
      reply.code(403).send({ error: 'crm_requires_membership' });
      return null;
    }
    return value;
  }
  async function run(reply: FastifyReply, fn: () => Promise<unknown>) {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof CrmPermissionError)
        return reply.code(403).send({ error: 'crm_forbidden' });
      if (error instanceof CrmConflictError)
        return reply.code(409).send({
          error: 'crm_revision_conflict',
          message: 'O registro mudou em outra sessão. Recarregue antes de salvar.',
        });
      if (error instanceof CrmValidationError || error instanceof z.ZodError)
        return reply.code(400).send({ error: 'crm_invalid_data' });
      throw error;
    }
  }
  app.get('/api/crm', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    return run(reply, () => database.getCrm(a.authSubject, a.tenant.id));
  });
  app.post('/api/crm/initialize', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    return run(reply, () => database.initializeCrm(a.authSubject, a.tenant.id));
  });
  app.post('/api/crm/demo-cards', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const input = z.object({ pipelineId: identifier }).strict().safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: 'invalid_demo_pipeline' });
    return run(reply, () =>
      database.createCrmDemoCards(a.authSubject, a.tenant.id, input.data.pipelineId),
    );
  });
  app.delete('/api/crm/demo-cards', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    return run(reply, () => database.removeCrmDemoCards(a.authSubject, a.tenant.id));
  });
  app.put('/api/crm/demo-cards/:id', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const id = identifier.safeParse((request.params as { id: string }).id);
    const input = z
      .object({
        revision: z.number().int().nonnegative(),
        pipelineId: identifier.nullable(),
        stageId: identifier.nullable(),
      })
      .strict()
      .safeParse(request.body);
    if (!id.success || !input.success) return reply.code(400).send({ error: 'invalid_demo_card' });
    return run(reply, () =>
      database.moveCrmDemoCard(a.authSubject, a.tenant.id, id.data, input.data),
    );
  });
  app.post('/api/crm/automation/retry', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    return run(reply, () => database.recoverCrmAutomation(a.authSubject, a.tenant.id));
  });
  app.put('/api/crm/configuration', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const input = crmConfigurationSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: 'invalid_crm_configuration' });
    return run(reply, () => database.saveCrmConfiguration(a.authSubject, a.tenant.id, input.data));
  });
  app.get('/api/crm/contacts', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const q = z
      .object({ q: z.string().trim().max(120).default(''), cursor: identifier.optional() })
      .strict()
      .safeParse(request.query);
    if (!q.success) return reply.code(400).send({ error: 'invalid_crm_query' });
    return run(reply, () =>
      database.listCrmContacts(a.authSubject, a.tenant.id, q.data.q, q.data.cursor ?? null),
    );
  });
  app.post('/api/crm/contacts', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const input = z
      .object({
        name: z.string().trim().min(1).max(120),
        phone: z.string().regex(/^\+?[1-9]\d{7,14}$/),
      })
      .strict()
      .safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: 'invalid_crm_contact' });
    return run(reply, () =>
      database.createCrmContact(
        a.authSubject,
        a.tenant.id,
        input.data.name,
        input.data.phone.replace(/^\+/, ''),
      ),
    );
  });
  app.put('/api/crm/contacts/:id', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const input = contactInput.safeParse(request.body),
      id = identifier.safeParse((request.params as { id: string }).id);
    if (!input.success || !id.success)
      return reply.code(400).send({ error: 'invalid_crm_contact' });
    return run(reply, () =>
      database.saveCrmContact(a.authSubject, a.tenant.id, id.data, input.data),
    );
  });
  app.get('/api/crm/contacts/:id/history', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const id = identifier.safeParse((request.params as { id: string }).id);
    if (!id.success) return reply.code(400).send({ error: 'invalid_crm_contact' });
    return run(reply, () => database.getCrmContactHistory(a.authSubject, a.tenant.id, id.data));
  });
  app.get('/api/crm/board', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const input = z
      .object({
        pipelineId: identifier.optional(),
        cursor: identifier.optional(),
        q: z.string().trim().max(120).optional(),
        temperature: z.enum(['FRIO', 'MORNO', 'QUENTE']).optional(),
        assignee: z.string().min(1).max(200).optional(),
        unassigned: z
          .enum(['true', 'false'])
          .transform((v) => v === 'true')
          .optional(),
      })
      .strict()
      .safeParse(request.query);
    if (!input.success) return reply.code(400).send({ error: 'invalid_crm_pipeline' });
    return run(reply, () =>
      database.getCrmBoard(
        a.authSubject,
        a.tenant.id,
        input.data.pipelineId ?? null,
        input.data.cursor ?? null,
        input.data,
      ),
    );
  });
  app.put('/api/crm/opportunities/:id', async (request, reply) => {
    const a = await actor(request, reply);
    if (!a) return;
    const input = opportunityInput.safeParse(request.body),
      id = identifier.safeParse((request.params as { id: string }).id);
    if (!input.success || !id.success)
      return reply.code(400).send({ error: 'invalid_crm_opportunity' });
    return run(reply, () =>
      database.saveCrmOpportunity(a.authSubject, a.tenant.id, id.data, input.data),
    );
  });
}
