import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';
import { createTenantRoute, TenantRouteError, type TenantActor } from '../tenant-route.js';
import type { OnboardingService } from './connection.js';
import {
  classifyConnectionFailure,
  connectionFailureFingerprint,
  sanitizeConnectionFailureParams,
  whatsAppSupportUrl,
} from './connection-failures.js';

export type OnboardingRouteOptions = {
  database: ReturnType<typeof createDatabase>;
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  requirePlatformAdmin: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<{ id: string } | null>;
  service: OnboardingService | null;
  webhookPath: string | null;
  supportWhatsAppUrl?: string | null;
};

const connectionFailureBodySchema = z.object({
  params: z.record(z.string().min(1), z.string()),
});

const ownerOnly = (actor: TenantActor) =>
  actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER'
    ? { status: 403, body: { error: 'owner_required' } }
    : null;

const webhookStatus = {
  processed: 200,
  duplicate: 200,
  ignored: 200,
  not_linked: 200,
  conflict: 200,
  invalid_signature: 401,
  invalid_payload: 400,
  kapso_error: 502,
} as const;

export function registerOnboardingRoutes(app: FastifyInstance, options: OnboardingRouteOptions) {
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  app.post(
    '/api/onboarding/whatsapp/connection',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor }) => {
        if (!options.service) throw new TenantRouteError(503, { error: 'kapso_not_configured' });
        const result = await options.service.startConnection(
          actor.authSubject,
          { id: actor.tenant.id, name: actor.tenant.name },
          actor.scope,
        );
        if (result.status === 'subscription_required') {
          throw new TenantRouteError(402, { error: 'subscription_required' });
        }
        if (result.status === 'reserve_empty') {
          throw new TenantRouteError(503, { error: 'reserve_empty' });
        }
        if (result.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        if (result.status === 'kapso_error') {
          throw new TenantRouteError(502, { error: 'kapso_unavailable' });
        }
        // Só o link público; credenciais e identificadores ficam no backend.
        return { url: result.url };
      },
    }),
  );

  // Troca de número pelo dono: a Conta Kapso continua da empresa e pronta
  // para o número novo; o número antigo sai do canal.
  app.post(
    '/api/onboarding/whatsapp/disconnect',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor }) => {
        if (!options.service) throw new TenantRouteError(503, { error: 'kapso_not_configured' });
        const result = await options.service.disconnectNumber(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (result.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        if (result.status === 'kapso_error') {
          throw new TenantRouteError(502, { error: 'kapso_error' });
        }
        // Sem número conectado a troca é idempotente e não chama a Kapso.
        return { status: result.status };
      },
    }),
  );

  // A volta com `status=failure` traz parâmetros que a Kapso não documenta.
  // A empresa vem da sessão: qualquer tenant no corpo é ignorado.
  app.post(
    '/api/onboarding/whatsapp/connection-failures',
    tenantRoute({
      gate: ownerOnly,
      body: connectionFailureBodySchema,
      invalid: { error: 'invalid_connection_failure' },
      handle: async ({ actor, body }) => {
        const params = sanitizeConnectionFailureParams(body.params);
        const reason = classifyConnectionFailure(params);
        await options.database.recordWhatsAppConnectionFailure(actor.authSubject, actor.tenant.id, {
          params,
          reason,
          fingerprint: connectionFailureFingerprint(params),
        });
        return { reason, supportUrl: whatsAppSupportUrl(options.supportWhatsAppUrl) };
      },
    }),
  );

  app.get('/api/platform/whatsapp-connection-failures', async (request, reply) => {
    const user = await options.requirePlatformAdmin(request, reply);
    if (!user) return;
    const failures = await options.database.listWhatsAppConnectionFailures(user.id);
    return { failures };
  });

  if (!options.webhookPath) return;

  // O corpo bruto é o que a Kapso assina; o parser de buffer fica isolado
  // neste plugin para não afetar as rotas JSON do painel.
  app.register(async (routes) => {
    routes.removeAllContentTypeParsers();
    routes.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );
    routes.post(options.webhookPath!, async (request, reply) => {
      if (!options.service) return reply.code(503).send({ error: 'kapso_not_configured' });
      const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const signature = request.headers['x-webhook-signature'];
      const event = request.headers['x-webhook-event'];
      const idempotencyKey = request.headers['x-idempotency-key'];
      const result = await options.service.handleProjectWebhook({
        rawBody,
        signature: Array.isArray(signature) ? signature[0] : signature,
        eventHeader: Array.isArray(event) ? event[0] : event,
        idempotencyKey: Array.isArray(idempotencyKey) ? idempotencyKey[0] : idempotencyKey,
      });
      return reply.code(webhookStatus[result.status]).send({ status: result.status });
    });
  });
}
