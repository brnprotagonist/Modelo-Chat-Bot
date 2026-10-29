import { randomBytes } from 'node:crypto';
import type { createDatabase } from '@pulso/database';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { initiateCompanySynchronization } from './sync.js';
import {
  createMetaCoexistenceConnector,
  encryptCredential,
  type MetaOnboardingConfig,
} from './meta.js';

type User = { id: string; email: string; name: string | null };
export function registerCompanyOnboardingRoutes(
  app: FastifyInstance,
  input: {
    database: ReturnType<typeof createDatabase>;
    authenticate(request: FastifyRequest, reply: FastifyReply): Promise<User | null>;
    enabled: boolean;
    meta?: MetaOnboardingConfig;
    webOrigin: string;
    runtimeReady: boolean;
  },
) {
  const { database } = input;
  async function user(request: FastifyRequest, reply: FastifyReply) {
    if (!input.enabled) {
      reply.code(404).send({ error: 'onboarding_disabled' });
      return null;
    }
    if (request.headers['x-pulso-support-tenant'] !== undefined) {
      reply.code(403).send({ error: 'owner_session_required' });
      return null;
    }
    if (request.method !== 'GET' && request.headers.origin !== input.webOrigin) {
      reply.code(403).send({ error: 'invalid_origin' });
      return null;
    }
    const actor = await input.authenticate(request, reply);
    if (!actor) {
      reply.code(401).send({ error: 'unauthenticated' });
      return null;
    }
    await database.syncAdminIdentity(actor.id, actor.email, actor.name);
    return actor;
  }
  async function owner(request: FastifyRequest, reply: FastifyReply) {
    const actor = await user(request, reply);
    if (!actor) return null;
    if (await database.isPlatformAdmin(actor.id)) {
      reply.code(403).send({ error: 'owner_session_required' });
      return null;
    }
    const tenant = await database.resolveTenantForAuthSubject(actor.id);
    if (!tenant || tenant.role !== 'OWNER' || tenant.operationalStatus !== 'ACTIVE') {
      reply.code(403).send({ error: 'active_owner_required' });
      return null;
    }
    return { actor, tenant };
  }
  app.get('/api/onboarding/config', async () => ({ enabled: input.enabled }));
  app.post('/api/onboarding/company', async (request, reply) => {
    const actor = await user(request, reply);
    if (!actor) return;
    const parsed = z
      .object({ name: z.string().trim().min(2).max(160) })
      .strict()
      .safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_company' });
    const result = await database.provisionCompany(actor, parsed.data.name);
    if (result.status !== 'created' && result.status !== 'existing')
      return reply.code(409).send({ error: result.status });
    return reply.code(result.status === 'created' ? 201 : 200).send(result);
  });
  app.get('/api/onboarding', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    const status = await database.getCompanyOnboarding(context.actor.id, context.tenant.id);
    return { status, connectionAvailable: Boolean(input.meta), runtimeReady: input.runtimeReady };
  });
  app.post('/api/onboarding/connection/start', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    if (!input.meta) return reply.code(503).send({ error: 'meta_setup_pending' });
    const state = randomBytes(32).toString('base64url');
    if (!(await database.beginCompanyConnection(context.actor.id, context.tenant.id, state)))
      return reply.code(409).send({ error: 'connection_not_available' });
    return {
      state,
      appId: input.meta.appId,
      configId: input.meta.configId,
      graphApiVersion: input.meta.graphApiVersion,
    };
  });
  app.post('/api/onboarding/connection/cancel', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    const parsed = z
      .object({ state: z.string().min(40).max(64) })
      .strict()
      .safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_connection_attempt' });
    const cancelled = await database.cancelCompanyConnection(
      context.actor.id,
      context.tenant.id,
      parsed.data.state,
    );
    if (!cancelled) return reply.code(409).send({ error: 'connection_not_pending' });
    return { cancelled: true };
  });
  app.post('/api/onboarding/connection/complete', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    if (!input.meta) return reply.code(503).send({ error: 'meta_setup_pending' });
    const parsed = z
      .object({
        state: z.string().min(40).max(64),
        code: z.string().min(1).max(4096),
        wabaId: z.string().regex(/^\d{1,32}$/),
        phoneNumberId: z
          .string()
          .regex(/^\d{1,32}$/)
          .optional(),
      })
      .strict()
      .safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_meta_connection' });
    if (
      !(await database.consumeCompanyConnectionNonce(
        context.actor.id,
        context.tenant.id,
        parsed.data.state,
      ))
    )
      return reply.code(409).send({ error: 'connection_expired' });
    try {
      const connection = await createMetaCoexistenceConnector(input.meta).connect(parsed.data);
      const saved = await database.saveCompanyConnection(context.actor.id, context.tenant.id, {
        ...parsed.data,
        phoneNumberId: connection.phoneNumberId,
        displayPhoneNumber: connection.displayPhoneNumber,
        credentialCiphertext: encryptCredential(
          connection.accessToken,
          input.meta.encryptionKey,
          `${context.tenant.id}:${connection.phoneNumberId}`,
        ),
      });
      if (!saved) throw new Error('connection_conflict');
      await initiateCompanySynchronization(
        database,
        input.meta,
        context.actor.id,
        context.tenant.id,
      );
      return { connected: true, coexistence: true };
    } catch (error) {
      await database.failCompanyConnection(context.actor.id, context.tenant.id);
      const reason =
        error instanceof Error && error.message === 'coexistence_required'
          ? 'coexistence_required'
          : 'connection_failed';
      return reply.code(422).send({ error: reason });
    }
  });
  app.post('/api/onboarding/activate', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    if (!input.meta || !input.runtimeReady)
      return reply.code(503).send({ error: 'activation_setup_pending' });
    if (
      !z
        .object({ confirm: z.literal(true) })
        .strict()
        .safeParse(request.body).success
    )
      return reply.code(400).send({ error: 'confirmation_required' });
    if (!(await database.activateCompanyAI(context.actor.id, context.tenant.id)))
      return reply.code(409).send({ error: 'configuration_incomplete' });
    return { activated: true };
  });
  app.post('/api/onboarding/synchronization', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    if (!input.meta) return reply.code(503).send({ error: 'meta_setup_pending' });
    await initiateCompanySynchronization(database, input.meta, context.actor.id, context.tenant.id);
    return { status: await database.getCompanyOnboarding(context.actor.id, context.tenant.id) };
  });
  app.post('/api/onboarding/pause', async (request, reply) => {
    const context = await owner(request, reply);
    if (!context) return;
    if (
      !z
        .object({ confirm: z.literal(true) })
        .strict()
        .safeParse(request.body).success
    )
      return reply.code(400).send({ error: 'confirmation_required' });
    if (!(await database.pauseCompanyAI(context.actor.id, context.tenant.id)))
      return reply.code(409).send({ error: 'company_not_found' });
    return { paused: true };
  });
}
