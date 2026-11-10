import { backupHealth } from './ops/backup-health.js';
import { registerAiUsageRoutes } from './ai-usage-routes.js';
import { AiUsageLimitError, runMeteredAiCall } from './ai-usage.js';
import { Readable } from 'node:stream';
import cors from '@fastify/cors';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createDatabase, InvalidConversationCursorError } from '@pulso/database';
import { getAuthenticatedUser, proxyNeonAuth } from './auth/neon.js';
import { z } from 'zod';
import { assistantDraftSchema, assistantObjectiveIssue } from './assistant.js';
import { publishCatalogSchema } from './assistant-catalog.js';
import { registerConfiguratorRoutes } from './assistant-configurator-routes.js';
import type { ConfiguratorProvider } from './assistant-configurator.js';
import {
  simulateAssistant,
  simulationSchema,
  type SimulationDecider,
} from './assistant-simulation.js';
import { RejectedDecisionError } from './sales/decision.js';
import { registerCrmRoutes } from './crm-routes.js';
import { startMediaRetentionWorker, type MediaExternalAdapters } from './media.js';
import { createInvitationService, type InvitationEmailAdapter } from './invitations.js';
import {
  startNotificationWorker,
  type NotificationExternalAdapter,
} from './notifications/worker.js';
import type { SalesExternalAdapters, WhatsAppTextSender } from './sales/contracts.js';
import { MetaSendError } from './sales/meta.js';
import { startSalesWorker } from './sales/worker.js';
const BURST_WINDOW_MS = 1_200; // Must track the sales database debounce window.
import { startDataLifecycleWorker } from './privacy/worker.js';
import {
  parseWhatsAppStatuses,
  parseWhatsAppWebhook,
  validMetaSignature,
} from './whatsapp/webhook.js';

function renderQuoteProposal(input: {
  valueType: 'ESTIMATE' | 'FINAL';
  amountCents: number;
  conditions: string | null;
}): string {
  const value = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(input.amountCents / 100);
  const label = input.valueType === 'ESTIMATE' ? 'valor estimado' : 'valor final';
  const parts = [`Consegui confirmar pra você. O ${label} fica em ${value}.`];
  if (input.conditions) parts.push(input.conditions);
  parts.push('Esse valor é válido por 7 dias se o escopo não mudar.');
  if (input.valueType === 'ESTIMATE') {
    parts.push('A estimativa ainda depende da visita e das medidas finais.');
  }
  return parts.join(' ');
}

export type BuildAppOptions = {
  crmEnabled?: boolean;
  databaseUrl: string;
  requireRestrictedDatabaseRole?: boolean;
  backupStatusFile?: string;
  neonAuthBaseUrl: string;
  authCookieSecret: string;
  authCookieSameSite?: 'strict' | 'lax' | 'none';
  webOrigin: string;
  metaAppSecret: string;
  metaWebhookVerifyToken: string;
  salesAdapters?: SalesExternalAdapters;
  salesAllowedWhatsappUserIds?: ReadonlySet<string>;
  salesFirstContactSince?: Date;
  whatsappSender?: WhatsAppTextSender;
  notificationAdapter?: NotificationExternalAdapter;
  mediaAdapters?: MediaExternalAdapters;
  invitationEmailAdapter?: InvitationEmailAdapter;
  logger?: boolean | { write(message: string): void };
  dataLifecycleWorker?: boolean;
  assistantCatalogEnabled?: boolean;
  assistantCatalogTenantSlug?: string;
  assistantDraftEnabled?: boolean;
  assistantSimulationEnabled?: boolean;
  assistantSimulationDecider?: SimulationDecider;
  assistantConfiguratorEnabled?: boolean;
  assistantConfiguratorProvider?: ConfiguratorProvider;
};

type TenantRequestActor = {
  user: { id: string; name: string | null; email: string };
  authSubject: string;
  tenant: {
    id: string;
    slug: string;
    name: string;
    role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN';
    operationalStatus: 'ACTIVE' | 'SUSPENDED';
  };
  scope: 'TENANT' | 'PLATFORM_SUPPORT';
};

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: options.logger
      ? {
          level: 'info',
          ...(typeof options.logger === 'boolean' ? {} : { stream: options.logger }),
          serializers: {
            req: (request) => ({
              id: request.id,
              method: request.method,
              url: request.url.replace(/\?.*$/, ''),
            }),
            res: (reply) => ({ statusCode: reply.statusCode }),
          },
        }
      : false,
    requestIdHeader: 'x-correlation-id',
    genReqId: (request) => {
      const incoming = request.headers['x-correlation-id'];
      return typeof incoming === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(incoming)
        ? incoming
        : randomUUID();
    },
  });
  const database = createDatabase(options.databaseUrl);
  if (options.requireRestrictedDatabaseRole) {
    try {
      await database.assertRuntimeRole();
    } catch (error) {
      await database.close();
      throw error;
    }
  }
  registerCrmRoutes(app, database, resolveTenantRequestActor, options.crmEnabled ?? false);
  registerAiUsageRoutes(app, database, resolveTenantRequestActor);
  const authCookieSameSite = options.authCookieSameSite ?? 'strict';
  const webOrigin = new URL(options.webOrigin).origin;
  const invitationService = createInvitationService({
    database,
    webOrigin,
    ...(options.invitationEmailAdapter ? { emailAdapter: options.invitationEmailAdapter } : {}),
  });
  const authConfig = {
    baseUrl: options.neonAuthBaseUrl,
    cookieSecret: options.authCookieSecret,
    sameSite: authCookieSameSite,
  };
  const notificationWorker = options.notificationAdapter
    ? startNotificationWorker(database, options.notificationAdapter)
    : null;
  const salesWorker = options.salesAdapters
    ? startSalesWorker(
        database,
        options.salesAdapters,
        options.mediaAdapters,
        options.salesAllowedWhatsappUserIds,
        options.salesFirstContactSince,
        app.log,
        () => notificationWorker?.wake(),
        options.assistantCatalogEnabled ? options.assistantCatalogTenantSlug : undefined,
        options.crmEnabled,
      )
    : null;
  const mediaRetentionWorker = options.mediaAdapters
    ? startMediaRetentionWorker(database, options.mediaAdapters)
    : null;
  const dataLifecycleWorker = options.dataLifecycleWorker
    ? startDataLifecycleWorker(database)
    : null;

  await app.register(cors, {
    origin: webOrigin,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'],
    exposedHeaders: ['x-correlation-id'],
  });

  // Every successful admin mutation may create or resolve a notification.
  // Idle notifications remain on the durable database schedule.
  app.addHook('onResponse', async (request, reply) => {
    if (
      request.method !== 'GET' &&
      !['HEAD', 'OPTIONS'].includes(request.method) &&
      reply.statusCode >= 200 &&
      reply.statusCode < 300 &&
      request.url.startsWith('/api/')
    ) {
      notificationWorker?.wake();
      mediaRetentionWorker?.wake();
    }
  });

  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-correlation-id', request.id);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    if (
      authCookieSameSite === 'none' &&
      request.url.startsWith('/api/') &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      request.headers.origin !== webOrigin
    ) {
      return reply.code(403).send({ error: 'invalid_origin' });
    }
  });

  app.get('/health', async () => ({ status: 'ok' as const }));
  app.get('/readiness', async (_request, reply) => {
    try {
      if (!(await database.ready())) throw new Error('database unavailable');
      reply.header('Cache-Control', 'no-store');
      const backup = options.backupStatusFile ? await backupHealth(options.backupStatusFile) : null;
      if (backup && backup !== 'ok')
        return reply.code(503).send({ status: 'not-ready', database: 'ok', backup });
      return { status: 'ready' as const, database: 'ok' as const, ...(backup ? { backup } : {}) };
    } catch {
      return reply.code(503).send({ status: 'not-ready', database: 'error' });
    }
  });

  app.get('/webhooks/meta/whatsapp', async (request, reply) => {
    const query = request.query as Record<string, string | undefined>;
    if (
      query['hub.mode'] !== 'subscribe' ||
      query['hub.verify_token'] !== options.metaWebhookVerifyToken ||
      !query['hub.challenge']
    ) {
      return reply.code(403).send('Forbidden');
    }
    return reply.type('text/plain').send(query['hub.challenge']);
  });

  await app.register(async (metaRoutes) => {
    metaRoutes.removeAllContentTypeParsers();
    metaRoutes.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );
    metaRoutes.post('/webhooks/meta/whatsapp', async (request, reply) => {
      const rawBody = request.body as Buffer;
      const signature = request.headers['x-hub-signature-256'];
      if (
        !validMetaSignature(
          rawBody,
          Array.isArray(signature) ? signature[0] : signature,
          options.metaAppSecret,
        )
      ) {
        return reply.code(401).send('Invalid signature');
      }

      let batches: ReturnType<typeof parseWhatsAppWebhook>;
      let statuses: ReturnType<typeof parseWhatsAppStatuses>;
      try {
        batches = parseWhatsAppWebhook(rawBody);
        statuses = parseWhatsAppStatuses(rawBody);
      } catch {
        return reply.code(400).send('Invalid payload');
      }

      for (const status of statuses) {
        request.log.info(
          {
            whatsappMessageId: status.externalMessageId,
            whatsappStatus: status.status,
            errorCodes: status.errorCodes,
          },
          'whatsapp delivery status',
        );
      }
      if (!(await database.recordWhatsAppDeliveryStatuses(statuses))) {
        return reply.code(422).send('Unknown phone number integration');
      }

      for (const [phoneNumberId, messages] of batches) {
        if (!(await database.ingestWhatsAppMessages(phoneNumberId, messages))) {
          return reply.code(422).send('Unknown phone number integration');
        }
        // Only wake after commit; PostgreSQL remains the durable source of truth.
        if (messages.length > 0) salesWorker?.wake(BURST_WINDOW_MS + 50);
      }
      return reply.code(200).send('EVENT_RECEIVED');
    });
  });

  await app.register(async (authRoutes) => {
    authRoutes.removeAllContentTypeParsers();
    authRoutes.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );
    authRoutes.all('/api/auth/*', async (request, reply) => {
      const path = request.url.split('?')[0]?.replace(/^\/api\/auth\/?/, '') ?? '';
      return proxyNeonAuth(request, reply, authConfig, path, request.body as Buffer | undefined);
    });
  });

  async function resolveTenantRequestActor(
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<TenantRequestActor | null> {
    const enforceOperationalStatus = (actor: TenantRequestActor): TenantRequestActor | null => {
      if (actor.tenant.operationalStatus === 'ACTIVE') return actor;
      if (actor.scope === 'TENANT') {
        reply.code(423).send({ error: 'tenant_suspended' });
        return null;
      }
      const supportRead = request.method === 'GET' || request.method === 'HEAD';
      const supportAdministration =
        request.url.startsWith('/api/settings/invitations') ||
        request.url.startsWith('/api/settings/team');
      if (!supportRead && !supportAdministration) {
        reply.code(423).send({ error: 'tenant_suspended' });
        return null;
      }
      return actor;
    };

    const user = await getAuthenticatedUser(request, reply, authConfig);
    if (!user) {
      reply.code(401).send({ error: 'unauthenticated' });
      return null;
    }

    const supportTenant = request.headers['x-pulso-support-tenant'];
    if (supportTenant !== undefined) {
      if (Array.isArray(supportTenant) || !(await database.isPlatformAdmin(user.id))) {
        reply.code(403).send({ error: 'platform_support_forbidden' });
        return null;
      }
      const tenant = await database.getPlatformTenant(user.id, supportTenant);
      if (!tenant) {
        reply.code(404).send({ error: 'tenant_not_found' });
        return null;
      }
      // Ownership comes from the selected tenant query without an extra Neon roundtrip.
      if (tenant.ownedByActor) {
        return enforceOperationalStatus({
          user,
          authSubject: user.id,
          tenant: {
            id: tenant.id,
            slug: tenant.slug,
            name: tenant.name,
            role: 'OWNER',
            operationalStatus: tenant.operationalStatus,
          },
          scope: 'TENANT',
        });
      }
      return enforceOperationalStatus({
        user,
        authSubject: user.id,
        tenant: {
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          role: 'PLATFORM_ADMIN',
          operationalStatus: tenant.operationalStatus,
        },
        scope: 'PLATFORM_SUPPORT',
      });
    }

    const tenant = await database.resolveTenantForAuthSubject(user.id);
    if (!tenant) {
      reply.code(403).send({ error: 'no_membership' });
      return null;
    }
    return enforceOperationalStatus({ user, authSubject: user.id, tenant, scope: 'TENANT' });
  }

  async function requirePlatformAdmin(request: FastifyRequest, reply: FastifyReply) {
    const user = await getAuthenticatedUser(request, reply, authConfig);
    if (!user) {
      reply.code(401).send({ error: 'unauthenticated' });
      return null;
    }
    if (!(await database.isPlatformAdmin(user.id))) {
      reply.code(403).send({ error: 'platform_admin_required' });
      return null;
    }
    return user;
  }

  app.get('/api/me', async (request, reply) => {
    const user = await getAuthenticatedUser(request, reply, authConfig);
    if (!user) return reply.code(401).send({ error: 'unauthenticated' });
    await database.syncAdminIdentity(user.id, user.email, user.name);

    const supportTenant = request.headers['x-pulso-support-tenant'];
    if (supportTenant !== undefined) {
      if (Array.isArray(supportTenant) || !(await database.isPlatformAdmin(user.id))) {
        return reply.code(403).send({ error: 'platform_support_forbidden' });
      }
      const tenant = await database.getPlatformTenant(user.id, supportTenant);
      if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
      if (tenant.ownedByActor) {
        return {
          user,
          scope: 'TENANT' as const,
          tenant: {
            id: tenant.id,
            slug: tenant.slug,
            name: tenant.name,
            role: 'OWNER' as const,
            operationalStatus: tenant.operationalStatus,
          },
          platformAdminAccess: true,
          ...(options.crmEnabled ? { crmEnabled: true } : {}),
        };
      }
      return {
        user,
        scope: 'PLATFORM_SUPPORT' as const,
        tenant: {
          id: tenant.id,
          slug: tenant.slug,
          name: tenant.name,
          role: 'PLATFORM_ADMIN' as const,
          operationalStatus: tenant.operationalStatus,
        },
      };
    }

    if (await database.isPlatformAdmin(user.id)) {
      return { user, scope: 'PLATFORM' as const, tenant: null };
    }
    const tenant = await database.resolveTenantForAuthSubject(user.id);
    if (!tenant) return reply.code(403).send({ error: 'no_membership' });
    return {
      user,
      scope: 'TENANT' as const,
      tenant,
      ...(options.crmEnabled ? { crmEnabled: true } : {}),
    };
  });

  const platformTenantCreateSchema = z
    .object({
      name: z.string().trim().min(2).max(160),
      ownerName: z.string().trim().min(2).max(160),
      ownerEmail: z.string().trim().email().max(320),
    })
    .strict();
  const invitationTokenSchema = z.object({ token: z.string().min(20).max(512) }).strict();

  app.post('/api/invitations/inspect', async (request, reply) => {
    const parsed = invitationTokenSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_invitation_token' });
    const invitation = await invitationService.inspect(parsed.data.token);
    if (!('tenantName' in invitation)) {
      const code = invitation.status === 'invalid' ? 404 : 410;
      return reply.code(code).send({ error: `invitation_${invitation.status}` });
    }
    return {
      email: invitation.email,
      inviteeName: invitation.inviteeName,
      tenantName: invitation.tenantName,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  });

  app.post('/api/invitations/accept', async (request, reply) => {
    const parsed = invitationTokenSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_invitation_token' });
    const user = await getAuthenticatedUser(request, reply, authConfig);
    if (!user) return reply.code(401).send({ error: 'unauthenticated' });
    await database.syncAdminIdentity(user.id, user.email, user.name);
    const accepted = await invitationService.accept(parsed.data.token, {
      authSubject: user.id,
      email: user.email,
    });
    if (accepted.status === 'accepted') {
      const tenant = await database.resolveTenantForAuthSubject(user.id);
      return reply.code(201).send({ status: 'accepted', tenant });
    }
    const errors = {
      invalid: [404, 'invitation_invalid'],
      expired: [410, 'invitation_expired'],
      revoked: [410, 'invitation_revoked'],
      already_accepted: [409, 'invitation_already_accepted'],
      email_mismatch: [403, 'invitation_email_mismatch'],
      membership_conflict: [409, 'invitation_membership_conflict'],
    } as const;
    const [statusCode, error] = errors[accepted.status];
    return reply.code(statusCode).send({ error });
  });

  app.post('/api/platform/tenants', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformTenantCreateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_platform_tenant' });
    const created = await invitationService.createPlatformTenant({
      authSubject: user.id,
      ...parsed.data,
    });
    return reply.code(201).send(created);
  });

  app.get('/api/platform/tenants', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    return database.listPlatformTenants(user.id);
  });

  async function setPlatformTenantStatus(
    request: FastifyRequest,
    reply: FastifyReply,
    status: 'ACTIVE' | 'SUSPENDED',
  ) {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const tenantId = (request.params as { tenantId: string }).tenantId;
    if (!(await database.setTenantOperationalStatus(user.id, tenantId, status))) {
      return reply.code(404).send({ error: 'tenant_not_found' });
    }
    const tenant = await database.getPlatformTenant(user.id, tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    return tenant;
  }

  app.post('/api/platform/tenants/:tenantId/suspend', async (request, reply) =>
    setPlatformTenantStatus(request, reply, 'SUSPENDED'),
  );

  app.post('/api/platform/tenants/:tenantId/reactivate', async (request, reply) =>
    setPlatformTenantStatus(request, reply, 'ACTIVE'),
  );

  async function platformInvitationManager(authSubject: string, invitationId: string) {
    const tenants = await database.listPlatformTenants(authSubject);
    const tenant = tenants.find((candidate) => candidate.pendingOwnerInvite?.id === invitationId);
    return tenant
      ? { tenant, manager: { authSubject, tenantId: tenant.id, scope: 'PLATFORM' as const } }
      : null;
  }

  app.post('/api/platform/invitations/:invitationId/resend', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const invitationId = (request.params as { invitationId: string }).invitationId;
    const target = await platformInvitationManager(user.id, invitationId);
    if (!target) return reply.code(404).send({ error: 'invitation_not_found' });
    try {
      const invitation = await invitationService.resendInvitation({
        manager: target.manager,
        invitationId,
        tenantName: target.tenant.name,
      });
      return invitation;
    } catch (error) {
      if (error instanceof Error && error.message === 'invitation_not_pending') {
        return reply.code(409).send({ error: 'invitation_not_pending' });
      }
      throw error;
    }
  });

  app.delete('/api/platform/invitations/:invitationId', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const invitationId = (request.params as { invitationId: string }).invitationId;
    const target = await platformInvitationManager(user.id, invitationId);
    if (!target) return reply.code(404).send({ error: 'invitation_not_found' });
    try {
      await invitationService.revokeInvitation({ manager: target.manager, invitationId });
      return reply.code(204).send();
    } catch {
      return reply.code(409).send({ error: 'invitation_not_pending' });
    }
  });

  async function recordPlatformSupportRoute(
    request: FastifyRequest,
    reply: FastifyReply,
    action: 'PLATFORM_SUPPORT_ENTERED' | 'PLATFORM_SUPPORT_EXITED',
  ) {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const tenantId = (request.params as { tenantId: string }).tenantId;
    const tenant = await database.getPlatformTenant(user.id, tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    await database.recordSupportEvent(user.id, tenantId, action);
    return reply.code(204).send();
  }

  app.post('/api/platform/support/:tenantId/enter', async (request, reply) =>
    recordPlatformSupportRoute(request, reply, 'PLATFORM_SUPPORT_ENTERED'),
  );
  app.post('/api/platform/support/:tenantId/exit', async (request, reply) =>
    recordPlatformSupportRoute(request, reply, 'PLATFORM_SUPPORT_EXITED'),
  );

  app.get('/api/conversations', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    return database.listConversations(user.id, tenant.id, scope);
  });

  app.get('/api/action-center', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    return database.listActionCenter(user.id, tenant.id, scope);
  });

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

  app.post('/api/privacy-requests', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    if (tenant.role === 'MEMBER') return reply.code(403).send({ error: 'missing_permission' });
    const parsed = privacyRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_privacy_request' });
    const result = await database.createPrivacyRequest(
      user.id,
      tenant.id,
      parsed.data.contactId,
      parsed.data.type,
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found') return reply.code(404).send({ error: 'contact_not_found' });
    return reply.code(201).send(result.request);
  });

  app.get('/api/privacy-requests/:requestId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    if (tenant.role === 'MEMBER') return reply.code(403).send({ error: 'missing_permission' });
    const requestId = (request.params as { requestId: string }).requestId;
    const result = await database.getPrivacyRequest(user.id, tenant.id, requestId, scope);
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found')
      return reply.code(404).send({ error: 'privacy_request_not_found' });
    return result.request;
  });

  app.post('/api/privacy-requests/:requestId/resolve', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    if (tenant.role === 'MEMBER') return reply.code(403).send({ error: 'missing_permission' });
    const parsed = privacyResolutionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_privacy_resolution' });
    const requestId = (request.params as { requestId: string }).requestId;
    const result = await database.resolvePrivacyRequest(
      user.id,
      tenant.id,
      requestId,
      {
        resolutionSummary: parsed.data.resolutionSummary,
        correction: parsed.data.correction ?? null,
      },
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found')
      return reply.code(404).send({ error: 'privacy_request_not_found' });
    if (result.status === 'invalid')
      return reply.code(400).send({ error: 'invalid_privacy_resolution' });
    if (result.status === 'conflict')
      return reply.code(409).send({ error: 'privacy_request_conflict' });
    return { ...result.request, idempotent: result.idempotent };
  });

  const teamPermissionSchema = z.enum([
    'ASSUMIR_CHAT',
    'APROVAR_PAGAMENTOS',
    'VISUALIZAR_ORCAMENTOS',
    'APROVAR_REJEITAR_ORCAMENTOS',
    'GERENCIAR_EQUIPE',
  ]);
  const pixKeyTypeSchema = z.enum(['CPF', 'CNPJ', 'EMAIL', 'PHONE', 'RANDOM']);
  const paymentMethodSchema = z
    .object({
      label: z.string().trim().min(1).max(80),
      pixKeyType: pixKeyTypeSchema,
      pixKey: z.string().trim().min(1).max(320),
      recipientName: z.string().trim().min(1).max(160),
      isDefault: z.boolean(),
    })
    .strict();
  const paymentMethodsSchema = z
    .object({ methods: z.array(paymentMethodSchema).max(5) })
    .strict()
    .refine(
      (value) =>
        value.methods.length === 0 ||
        value.methods.filter((method) => method.isDefault).length === 1,
      { message: 'exactly one default payment method is required' },
    );

  function normalizePixKey(type: z.infer<typeof pixKeyTypeSchema>, value: string) {
    const trimmed = value.trim();
    if (type === 'CPF' || type === 'CNPJ') {
      const digits = trimmed.replace(/\D/g, '');
      const expected = type === 'CPF' ? 11 : 14;
      return digits.length === expected ? digits : null;
    }
    if (type === 'EMAIL') {
      return z.string().email().safeParse(trimmed).success ? trimmed.toLowerCase() : null;
    }
    if (type === 'PHONE') {
      const digits = trimmed.replace(/\D/g, '');
      const normalized = trimmed.startsWith('+')
        ? `+${digits}`
        : digits.startsWith('55') && (digits.length === 12 || digits.length === 13)
          ? `+${digits}`
          : `+55${digits}`;
      return /^\+\d{12,15}$/.test(normalized) ? normalized : null;
    }
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      trimmed,
    )
      ? trimmed.toLowerCase()
      : null;
  }

  const addTeamMemberSchema = z.object({ email: z.string().trim().email().max(320) }).strict();
  const teamPermissionsSchema = z
    .object({ permissions: z.array(teamPermissionSchema).max(5) })
    .strict();

  app.get('/api/settings', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const settings = await database.getTenantSettings(user.id, tenant.id, scope);
    const pendingInvites = settings.canManageTeam
      ? await database.listPendingTenantInvitations(invitationManager(actor))
      : [];
    return { ...settings, pendingInvites };
  });

  const teamInvitationSchema = z
    .object({
      email: z.string().trim().email().max(320),
      permissions: z.array(teamPermissionSchema).max(5),
    })
    .strict();

  function invitationManager(actor: TenantRequestActor) {
    return {
      authSubject: actor.authSubject,
      tenantId: actor.tenant.id,
      scope: actor.scope,
    } as const;
  }

  registerConfiguratorRoutes(app, {
    database,
    enabled:
      options.assistantDraftEnabled === true && options.assistantConfiguratorEnabled === true,
    provider: options.assistantConfiguratorProvider,
    resolveActor: resolveTenantRequestActor,
  });

  app.get('/api/settings/assistant', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (!options.assistantDraftEnabled) return { enabled: false, canEdit: false, draft: null };
    if (actor.scope !== 'TENANT') return reply.code(403).send({ error: 'missing_permission' });
    if (Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_assistant_query' });
    const result = await database.getAssistantDraft(actor.authSubject, actor.tenant.id);
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    const profilePublishingEnabled =
      options.assistantCatalogEnabled === true &&
      (options.assistantCatalogTenantSlug === '*' ||
        actor.tenant.slug === options.assistantCatalogTenantSlug);
    const published = profilePublishingEnabled
      ? await database.getPublishedAssistantProfile(actor.authSubject, actor.tenant.id)
      : null;
    return {
      enabled: true,
      canEdit: result.canEdit,
      draft: result.draft,
      publishedProfile: published?.status === 'ok' ? published.profile : null,
      publishedVersion: published?.status === 'ok' ? published.version : 0,
      publishedHistory: published?.status === 'ok' ? published.history : [],
      suggestions: await database.listAssistantSuggestions(actor.authSubject, actor.tenant.id),
      capabilities: {
        ...(options.assistantConfiguratorEnabled ? { configurator: result.canEdit } : {}),
        simulation:
          result.canEdit &&
          options.assistantSimulationEnabled === true &&
          Boolean(options.assistantSimulationDecider),
        publishing: result.canEdit && profilePublishingEnabled,
      },
    };
  });

  const profilePublishSchema = z
    .object({
      expectedVersion: z.number().int().min(0).max(2147483646),
      draftRevision: z.number().int().min(1).max(2147483646),
      confirmed: z.literal(true),
      configuratorRevision: z.number().int().min(0).optional(),
      reviewedMissingFields: z.literal(true).optional(),
    })
    .strict();
  const profileRollbackSchema = z
    .object({
      expectedVersion: z.number().int().min(1).max(2147483646),
      restoreVersion: z.number().int().min(1).max(2147483646),
      confirmed: z.literal(true),
    })
    .strict();
  for (const action of ['publish', 'rollback'] as const) {
    app.post(`/api/settings/assistant/${action}`, async (request, reply) => {
      const actor = await resolveTenantRequestActor(request, reply);
      if (!actor) return;
      reply.header('Cache-Control', 'no-store');
      if (
        !options.assistantDraftEnabled ||
        !options.assistantCatalogEnabled ||
        (options.assistantCatalogTenantSlug !== '*' &&
          actor.tenant.slug !== options.assistantCatalogTenantSlug)
      )
        return reply.code(404).send({ error: 'assistant_profile_disabled' });
      if (actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER')
        return reply.code(403).send({ error: 'missing_permission' });
      const parsed = (
        action === 'publish' ? profilePublishSchema : profileRollbackSchema
      ).safeParse(request.body);
      if (!parsed.success || Object.keys(request.query as object).length)
        return reply.code(400).send({ error: 'invalid_assistant_publication' });
      const data = parsed.data;
      if (action === 'publish' && options.assistantConfiguratorEnabled) {
        const session = await database.getConfiguratorSession(actor.authSubject, actor.tenant.id);
        const review = data as { configuratorRevision?: number; reviewedMissingFields?: boolean };
        if (
          review.configuratorRevision !== session.revision ||
          review.reviewedMissingFields !== true
        ) {
          return reply.code(409).send({
            error: 'configurator_review_required',
            message: 'Revise o resumo e as pendências atuais da configuradora antes de publicar.',
          });
        }
      }
      const result = await database.publishAssistantProfile(
        actor.authSubject,
        actor.tenant.id,
        data.expectedVersion,
        action === 'publish' ? (data as { draftRevision: number }).draftRevision : null,
        action === 'rollback' ? (data as { restoreVersion: number }).restoreVersion : null,
        request.id,
        action === 'publish' && options.assistantConfiguratorEnabled
          ? (data as { configuratorRevision: number }).configuratorRevision
          : undefined,
      );
      if (result.status === 'forbidden')
        return reply.code(403).send({ error: 'missing_permission' });
      if (result.status === 'conflict')
        return reply.code(409).send({ error: 'assistant_publication_conflict' });
      return { version: result.version };
    });
  }

  app.post('/api/settings/assistant/simulations', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (!options.assistantDraftEnabled || !options.assistantSimulationEnabled)
      return reply.code(404).send({ error: 'simulation_disabled' });
    if (actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER')
      return reply.code(403).send({ error: 'missing_permission' });
    if (!options.assistantSimulationDecider)
      return reply.code(503).send({
        error: 'simulation_unavailable',
        message: 'O provedor de IA para testes ainda não está disponível.',
      });
    const parsed = simulationSchema.safeParse(request.body);
    if (!parsed.success || Object.keys(request.query as object).length)
      return reply.code(400).send({
        error: 'invalid_simulation',
        message:
          'Use a revisão salva e até 20 mensagens alternadas, de até 1000 caracteres, terminando com a mensagem do cliente.',
      });
    const reservation = await database.reserveAssistantSimulation(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.revision,
    );
    if (reservation.status === 'forbidden')
      return reply.code(403).send({ error: 'missing_permission' });
    if (reservation.status === 'stale')
      return reply.code(409).send({
        error: 'assistant_draft_conflict',
        message: 'Salve e recarregue o rascunho atual antes de testar.',
      });
    if (reservation.status === 'limited')
      return reply.header('Retry-After', '120').code(429).send({
        error: 'simulation_limit',
        message: 'Aguarde o teste atual ou a renovação do limite de 30 testes por hora.',
      });
    const simulationDecider = options.assistantSimulationDecider;
    let outcome: 'SUCCESS' | 'REJECTED' | 'FAILED' | 'STALE' = 'FAILED';
    let releaseLease = true;
    try {
      const simulationAbort = new AbortController();
      const replyParts = await simulateAssistant({
        onTimeout: () => simulationAbort.abort(),
        tenant: actor.tenant,
        draft: {
          ...reservation.draft,
          companyConfiguration:
            options.assistantCatalogEnabled &&
            (options.assistantCatalogTenantSlug === '*' ||
              actor.tenant.slug === options.assistantCatalogTenantSlug)
              ? reservation.draft.companyConfiguration
              : null,
        },
        playbook: reservation.playbook,
        approvedCatalog:
          options.assistantCatalogEnabled &&
          (options.assistantCatalogTenantSlug === '*' ||
            actor.tenant.slug === options.assistantCatalogTenantSlug)
            ? (reservation.catalog?.entries ?? [])
            : [],
        messages: parsed.data.messages,
        decider: {
          ...simulationDecider,
          decide: (context) =>
            runMeteredAiCall({
              database,
              tenantId: actor.tenant.id,
              source: 'SIMULATION',
              signal: simulationAbort.signal,
              model: simulationDecider.model ?? 'unreported:simulation',
              run: (reportUsage) => simulationDecider.decide(context, { onUsage: reportUsage }),
            }),
        },
      });
      const current = await database.getAssistantDraft(actor.authSubject, actor.tenant.id);
      if (current.status !== 'ok' || !current.canEdit)
        return reply.code(403).send({ error: 'missing_permission' });
      if (current.draft?.revision !== parsed.data.revision) {
        outcome = 'STALE';
        return reply.code(409).send({
          error: 'assistant_draft_conflict',
          message: 'O rascunho mudou durante o teste. Recarregue a revisão e teste novamente.',
        });
      }
      outcome = 'SUCCESS';
      return {
        replyParts,
        revision: parsed.data.revision,
        remaining: reservation.remaining,
        model: options.assistantSimulationDecider.model ?? 'current-sales-model',
      };
    } catch (error) {
      if (error instanceof AiUsageLimitError)
        return reply.code(429).send({
          error: 'ai_usage_limit',
          message:
            'O limite mensal de consultas de IA foi atingido. O proprietário pode revisar o limite nas configurações da empresa.',
        });
      // A timeout cannot cancel every provider adapter. Keep its lease until it
      // expires instead of immediately allowing another expensive inference.
      if (error instanceof Error && error.message === 'simulation_timeout') releaseLease = false;
      request.log.warn(
        {
          event: 'assistant_simulation_failed',
          reason:
            error instanceof RejectedDecisionError
              ? error.message
              : 'provider_or_validation_failed',
        },
        'Assistant simulation failed safely',
      );
      if (
        error instanceof Error &&
        (error.message === 'simulation_external_action_rejected' ||
          error instanceof RejectedDecisionError)
      )
        outcome = 'REJECTED';
      return reply.code(503).send({
        error: 'simulation_failed',
        message:
          'Não foi possível concluir um teste seguro agora. Nenhuma mensagem foi enviada a clientes. Tente novamente mais tarde.',
      });
    } finally {
      if (releaseLease)
        await database.finishAssistantSimulation(
          actor.authSubject,
          actor.tenant.id,
          reservation.runId,
          outcome,
        );
    }
  });

  app.get('/api/settings/assistant/catalog', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (
      !options.assistantCatalogEnabled ||
      !options.assistantCatalogTenantSlug ||
      (options.assistantCatalogTenantSlug !== '*' &&
        actor.tenant.slug !== options.assistantCatalogTenantSlug)
    )
      return reply.code(404).send({ error: 'assistant_catalog_disabled' });
    if (actor.scope !== 'TENANT') return reply.code(403).send({ error: 'missing_permission' });
    if (Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_catalog_query' });
    const catalog = await database.getAssistantCatalog(actor.authSubject, actor.tenant.id);
    if (catalog.status === 'forbidden')
      return reply.code(403).send({ error: 'missing_permission' });
    return {
      version: catalog.version,
      entries: catalog.entries,
      history: catalog.history,
      canEdit: actor.tenant.role === 'OWNER',
    };
  });

  app.post('/api/settings/assistant/catalog/rollback', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (
      !options.assistantCatalogEnabled ||
      (options.assistantCatalogTenantSlug !== '*' &&
        actor.tenant.slug !== options.assistantCatalogTenantSlug)
    )
      return reply.code(404).send({ error: 'assistant_catalog_disabled' });
    if (actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER')
      return reply.code(403).send({ error: 'missing_permission' });
    const parsed = z
      .object({
        expectedVersion: z.number().int().min(1).max(2147483646),
        restoreVersion: z.number().int().min(1).max(2147483646),
        confirmed: z.literal(true),
      })
      .strict()
      .safeParse(request.body);
    if (!parsed.success || Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_catalog_rollback' });
    const saved = await database.restoreAssistantCatalog(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.expectedVersion,
      parsed.data.restoreVersion,
      request.id,
    );
    if (saved.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (saved.status === 'conflict')
      return reply.code(409).send({
        error: 'assistant_catalog_conflict',
        ...('reason' in saved &&
        saved.reason === 'integrated_configuration_requires_joint_publication'
          ? {
              message:
                'Edite os serviços no rascunho e publique a configuração completa junto do perfil.',
            }
          : {}),
      });
    return { version: saved.version, entries: saved.entries };
  });

  app.put('/api/settings/assistant/catalog', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (
      !options.assistantCatalogEnabled ||
      !options.assistantCatalogTenantSlug ||
      (options.assistantCatalogTenantSlug !== '*' &&
        actor.tenant.slug !== options.assistantCatalogTenantSlug)
    )
      return reply.code(404).send({ error: 'assistant_catalog_disabled' });
    if (actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER')
      return reply.code(403).send({ error: 'missing_permission' });
    const parsed = publishCatalogSchema.safeParse(request.body);
    if (!parsed.success || Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_assistant_catalog' });
    // A catalog contains factual names/prices, never free-form instructions.
    if (parsed.data.entries.some((e) => assistantObjectiveIssue(e.name)))
      return reply.code(400).send({ error: 'invalid_assistant_catalog' });
    const saved = await database.publishAssistantCatalog(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.expectedVersion,
      parsed.data.entries,
      request.id,
    );
    if (saved.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (saved.status === 'conflict')
      return reply.code(409).send({
        error: 'assistant_catalog_conflict',
        ...('reason' in saved &&
        saved.reason === 'integrated_configuration_requires_joint_publication'
          ? {
              message:
                'Edite os serviços no rascunho e publique a configuração completa junto do perfil.',
            }
          : {}),
      });
    return { version: saved.version, entries: saved.entries };
  });

  app.put('/api/settings/assistant', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (!options.assistantDraftEnabled)
      return reply.code(404).send({ error: 'assistant_draft_disabled' });
    if (actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER')
      return reply.code(403).send({ error: 'missing_permission' });
    const parsed = assistantDraftSchema.safeParse(request.body);
    if (!parsed.success || Object.keys(request.query as object).length)
      return reply.code(400).send({
        error: 'invalid_assistant_draft',
        message:
          'Informe nome de 1 a 60 caracteres, uma das três personalidades, objetivo de 1 a 2000 caracteres e a revisão atual. Campos extras não são permitidos.',
      });
    if (
      parsed.data.companyConfiguration &&
      (!options.assistantCatalogEnabled ||
        (options.assistantCatalogTenantSlug !== '*' &&
          actor.tenant.slug !== options.assistantCatalogTenantSlug))
    )
      return reply.code(404).send({ error: 'assistant_company_configuration_disabled' });
    const issue = assistantObjectiveIssue(
      `${parsed.data.assistantName}. ${parsed.data.objectiveText}. ${parsed.data.instructionsText ?? ''}. ${parsed.data.companyConfiguration?.handoffRules ?? ''}`,
    );
    if (issue) return reply.code(400).send({ error: 'invalid_assistant_draft', message: issue });
    const result = await database.saveAssistantDraft(
      actor.authSubject,
      actor.tenant.id,
      parsed.data,
      request.id,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'conflict')
      return reply.code(409).send({
        error: 'assistant_draft_conflict',
        message:
          'O rascunho mudou em outra sessão. Recarregue a versão salva antes de tentar novamente.',
      });
    return { draft: result.draft };
  });

  app.post('/api/settings/assistant/suggestions', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    reply.header('Cache-Control', 'no-store');
    if (!options.assistantDraftEnabled)
      return reply.code(404).send({ error: 'assistant_draft_disabled' });
    if (actor.scope !== 'TENANT') return reply.code(403).send({ error: 'missing_permission' });
    const parsed = z
      .object({
        instructionsText: z.string().trim().min(1).max(2000),
      })
      .strict()
      .safeParse(request.body);
    if (!parsed.success || Object.keys(request.query as object).length)
      return reply.code(400).send({ error: 'invalid_assistant_suggestion' });
    const issue = assistantObjectiveIssue(parsed.data.instructionsText);
    if (issue)
      return reply.code(400).send({ error: 'invalid_assistant_suggestion', message: issue });
    const result = await database.suggestAssistantGuidance(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.instructionsText,
      request.id,
    );
    if (result.status === 'limited')
      return reply.code(429).send({ error: 'assistant_suggestion_limit' });
    return reply.code(201).send({ id: result.id, status: 'PENDING_REVIEW' });
  });

  app.put('/api/settings/payment-methods', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const parsed = paymentMethodsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_payment_methods' });
    const methods = parsed.data.methods.map((method) => ({
      ...method,
      pixKey: normalizePixKey(method.pixKeyType, method.pixKey),
    }));
    if (methods.some((method) => method.pixKey === null)) {
      return reply.code(400).send({ error: 'invalid_pix_key' });
    }
    const normalized = methods.map((method) => ({ ...method, pixKey: method.pixKey! }));
    if (new Set(normalized.map((method) => method.pixKey)).size !== normalized.length) {
      return reply.code(400).send({ error: 'duplicate_pix_key' });
    }
    const result = await database.replacePaymentMethods(
      actor.authSubject,
      actor.tenant.id,
      normalized,
      request.id,
      actor.scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    return { paymentMethods: result.paymentMethods };
  });

  app.post('/api/settings/invitations', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const parsed = teamInvitationSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_team_invitation' });
    try {
      const invitation = await invitationService.createInvitation({
        manager: invitationManager(actor),
        tenantName: actor.tenant.name,
        email: parsed.data.email,
        inviteeName: null,
        role: 'MEMBER',
        permissions: parsed.data.permissions,
      });
      return reply.code(201).send(invitation);
    } catch (error) {
      if (error instanceof Error && error.message === 'invitation_forbidden') {
        return reply.code(403).send({ error: 'missing_permission' });
      }
      if (error instanceof Error && /tenant_invitations_one_pending_email/.test(String(error))) {
        return reply.code(409).send({ error: 'invitation_already_pending' });
      }
      throw error;
    }
  });

  app.post('/api/settings/invitations/:invitationId/resend', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const invitationId = (request.params as { invitationId: string }).invitationId;
    try {
      const invitation = await invitationService.resendInvitation({
        manager: invitationManager(actor),
        invitationId,
        tenantName: actor.tenant.name,
      });
      return invitation;
    } catch (error) {
      if (error instanceof Error && error.message === 'invitation_not_pending') {
        return reply.code(409).send({ error: 'invitation_not_pending' });
      }
      throw error;
    }
  });

  app.delete('/api/settings/invitations/:invitationId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const invitationId = (request.params as { invitationId: string }).invitationId;
    try {
      await invitationService.revokeInvitation({
        manager: invitationManager(actor),
        invitationId,
      });
      return reply.code(204).send();
    } catch {
      return reply.code(409).send({ error: 'invitation_not_pending' });
    }
  });

  app.post('/api/settings/team', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = addTeamMemberSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_team_member' });
    const result = await database.addTeamMember(
      user.id,
      tenant.id,
      parsed.data.email,
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'identity_not_found') {
      return reply.code(404).send({ error: 'member_identity_not_found' });
    }
    if (result.status === 'membership_conflict')
      return reply.code(409).send({ error: 'member_membership_conflict' });
    if (result.status === 'already_member')
      return reply.code(409).send({ error: 'already_member' });
    return reply.code(201).send(result.member);
  });

  app.put('/api/settings/team/:authSubject/permissions', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = teamPermissionsSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_team_permissions' });
    const targetAuthSubject = (request.params as { authSubject: string }).authSubject;
    const result = await database.setTeamMemberPermissions(
      user.id,
      tenant.id,
      targetAuthSubject,
      parsed.data.permissions,
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'protected_owner')
      return reply.code(403).send({ error: 'protected_owner' });
    if (result.status === 'not_found')
      return reply.code(404).send({ error: 'team_member_not_found' });
    return result.member;
  });

  app.route({
    method: 'DELETE',
    url: '/api/settings/team/:authSubject',
    handler: async (request, reply) => {
      const actor = await resolveTenantRequestActor(request, reply);
      if (!actor) return;
      const { user, tenant, scope } = actor;
      const targetAuthSubject = (request.params as { authSubject: string }).authSubject;
      const result = await database.revokeTeamMember(
        user.id,
        tenant.id,
        targetAuthSubject,
        request.id,
        scope,
      );
      if (result.status === 'forbidden')
        return reply.code(403).send({ error: 'missing_permission' });
      if (result.status === 'protected_owner')
        return reply.code(403).send({ error: 'protected_owner' });
      if (result.status === 'not_found')
        return reply.code(404).send({ error: 'team_member_not_found' });
      return reply.code(204).send();
    },
  });

  app.post('/api/settings/playbook/change-request', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const result = await database.requestPlaybookChange(user.id, tenant.id, request.id, scope);
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    return reply.code(201).send({ status: 'REQUESTED', requestedAt: result.requestedAt });
  });

  const metricPeriodSchema = z.object({
    from: z.string().datetime({ offset: true }),
    to: z.string().datetime({ offset: true }),
  });
  app.get('/api/metrics', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    if (tenant.role === 'MEMBER') return reply.code(403).send({ error: 'missing_permission' });
    const query = request.query as { from?: string; to?: string };
    const parsed = metricPeriodSchema.safeParse({ from: query.from, to: query.to });
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_metric_period' });
    const from = new Date(parsed.data.from);
    const to = new Date(parsed.data.to);
    if (from >= to) return reply.code(400).send({ error: 'invalid_metric_period' });
    return database.getPilotMetrics(user.id, tenant.id, { from, to }, scope);
  });

  const opportunityFilterSchema = z.enum(['ALL', 'OPEN', 'WON', 'LOST']);
  app.get('/api/opportunities', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const query = request.query as { result?: string };
    const parsed = opportunityFilterSchema.safeParse(query.result ?? 'ALL');
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_opportunity_filter' });
    return database.listOpportunities(user.id, tenant.id, parsed.data, scope);
  });

  app.get('/api/clients', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const query = request.query as { includeLeads?: string };
    return database.listClients(user.id, tenant.id, scope, query.includeLeads === 'true');
  });

  app.get('/api/clients/:contactId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const contactId = z
      .string()
      .uuid()
      .safeParse((request.params as { contactId: string }).contactId);
    if (!contactId.success) return reply.code(400).send({ error: 'invalid_client_id' });
    const [item] = await database.listClients(user.id, tenant.id, scope, true, contactId.data);
    if (!item) return reply.code(404).send({ error: 'client_not_found' });
    return item;
  });

  const clientProfileSchema = z
    .object({
      name: z.string().trim().min(1).max(120).nullable(),
      tags: z.array(z.string().trim().min(1).max(40)).max(20),
    })
    .strict();

  app.put('/api/clients/:contactId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const contactId = z
      .string()
      .uuid()
      .safeParse((request.params as { contactId: string }).contactId);
    const profile = clientProfileSchema.safeParse(request.body);
    if (!contactId.success || !profile.success)
      return reply.code(400).send({ error: 'invalid_client_profile' });
    const { name, tags } = profile.data;
    const result = await database.updateClientProfile(
      user.id,
      tenant.id,
      contactId.data,
      { name, tags: [...new Set(tags)] },
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found') return reply.code(404).send({ error: 'client_not_found' });
    return reply.code(204).send();
  });

  const newOpportunitySchema = z.object({ interest: z.string().trim().min(1).max(500) }).strict();
  app.post('/api/clients/:contactId/opportunities', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = newOpportunitySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_new_opportunity' });
    const contactId = (request.params as { contactId: string }).contactId;
    const result = await database.createOpportunityForClient(
      user.id,
      tenant.id,
      contactId,
      parsed.data.interest,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found') return reply.code(404).send({ error: 'client_not_found' });
    if (result.status === 'conflict') {
      return reply.code(409).send({ error: 'active_opportunity_exists' });
    }
    return reply.code(201).send(result.opportunity);
  });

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
  app.post('/api/opportunities/:opportunityId/lost', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = lostOpportunitySchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_lost_decision' });
    const opportunityId = (request.params as { opportunityId: string }).opportunityId;
    const result = await database.markOpportunityLost(
      user.id,
      tenant.id,
      opportunityId,
      {
        reason: parsed.data.reason,
        note: parsed.data.note ?? null,
      },
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found')
      return reply.code(404).send({ error: 'opportunity_not_found' });
    if (result.status === 'busy') return reply.code(409).send({ error: 'conversation_busy' });
    if (result.status === 'conflict')
      return reply.code(409).send({ error: 'opportunity_already_closed' });
    return { id: opportunityId, ...result };
  });

  app.get('/api/quote-requests/:requestId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const requestId = (request.params as { requestId: string }).requestId;
    const result = await database.getQuoteRequest(user.id, tenant.id, requestId, scope);
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found') return reply.code(404).send({ error: 'quote_not_found' });
    return result.quote;
  });

  const quoteApprovalSchema = z
    .object({
      valueType: z.enum(['ESTIMATE', 'FINAL']),
      amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      conditions: z.string().trim().min(1).max(2_000).nullable().optional(),
    })
    .strict();
  app.post('/api/quote-requests/:requestId/approve', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = quoteApprovalSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_quote_approval' });
    const sender = options.whatsappSender ?? options.salesAdapters?.sendWhatsAppText;
    if (!sender) return reply.code(503).send({ error: 'whatsapp_sender_unavailable' });
    const requestId = (request.params as { requestId: string }).requestId;
    const prepared = await database.prepareQuoteApproval(
      user.id,
      tenant.id,
      requestId,
      {
        ...parsed.data,
        conditions: parsed.data.conditions ?? null,
      },
      request.id,
      scope,
    );
    if (prepared.status === 'forbidden') {
      return reply.code(403).send({ error: 'missing_permission' });
    }
    if (prepared.status === 'not_found') return reply.code(404).send({ error: 'quote_not_found' });
    if (prepared.status === 'stale') {
      return reply.code(409).send({ error: 'quote_revalidation_required' });
    }
    if (prepared.status === 'conflict') return reply.code(409).send({ error: 'quote_not_pending' });

    const body = renderQuoteProposal(prepared);
    try {
      const sent = await sender({
        phoneNumberId: prepared.phoneNumberId,
        to: prepared.to,
        body,
      });
      if (
        !(await database.completeQuoteSend(
          user.id,
          tenant.id,
          requestId,
          prepared.version,
          sent.messageId,
          body,
          request.id,
          scope,
        ))
      ) {
        await database.markQuoteSendUncertain(
          user.id,
          tenant.id,
          requestId,
          prepared.version,
          scope,
        );
        return reply.code(502).send({ error: 'quote_send_uncertain' });
      }
      return reply.code(201).send({
        id: requestId,
        version: prepared.version,
        status: 'SENT',
        messageId: sent.messageId,
      });
    } catch {
      await database.markQuoteSendUncertain(user.id, tenant.id, requestId, prepared.version, scope);
      return reply.code(502).send({ error: 'quote_send_uncertain' });
    }
  });

  app.get('/api/payment-verifications/:verificationId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const verificationId = (request.params as { verificationId: string }).verificationId;
    const result = await database.getPaymentVerification(user.id, tenant.id, verificationId, scope);
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found') {
      return reply.code(404).send({ error: 'payment_verification_not_found' });
    }
    return result.verification;
  });

  const paymentDecisionSchema = z
    .object({
      result: z.enum(['CONFIRMED', 'AMOUNT_MISMATCH', 'NOT_FOUND']),
      amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
      note: z.string().trim().min(1).max(2_000).nullable().optional(),
    })
    .strict()
    .superRefine((value, context) => {
      if (value.result === 'CONFIRMED' && !value.amountCents) {
        context.addIssue({
          code: 'custom',
          path: ['amountCents'],
          message: 'confirmed payment requires amountCents',
        });
      }
    });

  app.post('/api/payment-verifications/:verificationId/decision', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = paymentDecisionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_payment_decision' });
    const verificationId = (request.params as { verificationId: string }).verificationId;
    const result = await database.decidePaymentVerification(
      user.id,
      tenant.id,
      verificationId,
      {
        result: parsed.data.result,
        amountCents: parsed.data.amountCents ?? null,
        note: parsed.data.note ?? null,
      },
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found') {
      return reply.code(404).send({ error: 'payment_verification_not_found' });
    }
    if (result.status === 'invalid')
      return reply.code(400).send({ error: 'invalid_payment_decision' });
    if (result.status === 'busy') return reply.code(409).send({ error: 'conversation_busy' });
    if (result.status === 'conflict')
      return reply.code(409).send({ error: 'payment_already_decided' });
    return { id: verificationId, status: result.result, idempotent: result.idempotent };
  });

  app.get('/api/conversations/:conversationId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const conversationId = (request.params as { conversationId: string }).conversationId;
    const conversation = await database.getConversation(user.id, tenant.id, conversationId, scope);
    if (!conversation) return reply.code(404).send({ error: 'conversation_not_found' });
    return conversation;
  });

  const messagePageQuery = z.object({ before: z.string().min(1).max(512).optional() }).strict();
  app.get('/api/conversations/:conversationId/messages', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const conversationId = z
      .string()
      .uuid()
      .safeParse((request.params as { conversationId: string }).conversationId);
    const query = messagePageQuery.safeParse(request.query);
    if (!conversationId.success || !query.success)
      return reply.code(400).send({ error: 'invalid_conversation_history_request' });
    try {
      const page = await database.getConversationMessages(
        actor.user.id,
        actor.tenant.id,
        conversationId.data,
        query.data.before ?? null,
        actor.scope,
      );
      if (!page) return reply.code(404).send({ error: 'conversation_not_found' });
      return { conversationId: conversationId.data, ...page };
    } catch (cause) {
      if (cause instanceof InvalidConversationCursorError)
        return reply.code(400).send({ error: 'invalid_conversation_history_cursor' });
      throw cause;
    }
  });

  app.get('/api/conversations/:conversationId/media/:mediaId', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const { conversationId, mediaId } = request.params as {
      conversationId: string;
      mediaId: string;
    };
    const media = await database.getConversationMedia(
      user.id,
      tenant.id,
      conversationId,
      mediaId,
      scope,
    );
    if (!media) return reply.code(404).send({ error: 'media_not_found' });
    if (!options.mediaAdapters?.readRawMedia)
      return reply.code(503).send({ error: 'media_unavailable' });

    let raw;
    try {
      raw = await options.mediaAdapters.readRawMedia({
        tenantId: tenant.id,
        key: media.storageKey,
      });
    } catch {
      request.log.error({ mediaId }, 'stored media read failed');
      return reply.code(502).send({ error: 'media_unavailable' });
    }
    const filename = media.filename?.replace(/[\r\n]/g, ' ').trim() || `media-${media.id}`;
    const encodedFilename = encodeURIComponent(filename).replace(
      /['()*]/g,
      (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    reply.header('Cache-Control', 'private, no-store');
    reply.header('Content-Type', media.mimeType || 'application/octet-stream');
    reply.header('Content-Disposition', `inline; filename*=UTF-8''${encodedFilename}`);
    if (raw.contentLength !== null) reply.header('Content-Length', String(raw.contentLength));
    return reply.send(Readable.from(raw.body));
  });

  app.post('/api/conversations/:conversationId/takeover', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const conversationId = (request.params as { conversationId: string }).conversationId;
    const result = await database.takeoverConversation(
      user.id,
      tenant.id,
      conversationId,
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found')
      return reply.code(404).send({ error: 'conversation_not_found' });
    if (result.status === 'conflict') return reply.code(409).send({ error: 'conversation_busy' });
    salesWorker?.scheduleHandoffSweep(conversationId);
    return result;
  });

  app.post('/api/conversations/:conversationId/return-to-ai', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const conversationId = (request.params as { conversationId: string }).conversationId;
    const result = await database.returnConversationToAI(
      user.id,
      tenant.id,
      conversationId,
      request.id,
      scope,
    );
    if (result.status === 'forbidden') return reply.code(403).send({ error: 'missing_permission' });
    if (result.status === 'not_found')
      return reply.code(404).send({ error: 'conversation_not_found' });
    if (result.status === 'closed_won') {
      return reply.code(409).send({ error: 'won_conversation_is_human_only' });
    }
    if (result.status === 'closed_lost') {
      return reply.code(409).send({ error: 'lost_opportunity_requires_new_opportunity' });
    }
    salesWorker?.wake(BURST_WINDOW_MS + 50);
    return result;
  });

  const humanMessageSchema = z
    .object({
      body: z.string().trim().min(1).max(4096),
      idempotencyKey: z.string().uuid(),
    })
    .strict();
  app.post('/api/conversations/:conversationId/messages', async (request, reply) => {
    const actor = await resolveTenantRequestActor(request, reply);
    if (!actor) return;
    const { user, tenant, scope } = actor;
    const parsed = humanMessageSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_message' });
    const sender = options.whatsappSender ?? options.salesAdapters?.sendWhatsAppText;
    if (!sender) return reply.code(503).send({ error: 'whatsapp_sender_unavailable' });
    const conversationId = (request.params as { conversationId: string }).conversationId;
    const prepared = await database.prepareHumanMessage(
      user.id,
      tenant.id,
      conversationId,
      parsed.data.idempotencyKey,
      parsed.data.body,
      scope,
    );
    if (prepared.status === 'forbidden')
      return reply.code(403).send({ error: 'missing_permission' });
    if (prepared.status === 'not_found')
      return reply.code(404).send({ error: 'conversation_not_found' });
    if (prepared.status === 'conflict')
      return reply.code(409).send({ error: 'conversation_not_human_owned' });
    if (prepared.status === 'idempotency_conflict')
      return reply.code(409).send({ error: 'message_idempotency_conflict' });
    if (prepared.status === 'uncertain')
      return reply.code(409).send({ error: 'message_send_uncertain' });
    if (prepared.status === 'sent') {
      return reply.code(200).send({ messageId: prepared.messageId, duplicate: true });
    }

    let sent: { messageId: string };
    try {
      sent = await sender({
        phoneNumberId: prepared.phoneNumberId,
        to: prepared.to,
        body: parsed.data.body,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'WhatsApp send failed';
      if (error instanceof MetaSendError && error.outcome !== 'uncertain') {
        await database.markHumanMessageAttemptFailed(
          user.id,
          tenant.id,
          conversationId,
          parsed.data.idempotencyKey,
          reason,
          scope,
        );
        return reply
          .code(error.outcome === 'retryable' ? 503 : 502)
          .send({ error: 'message_send_failed' });
      }
      await database
        .markHumanMessageAttemptUncertain(
          user.id,
          tenant.id,
          conversationId,
          parsed.data.idempotencyKey,
          reason,
          scope,
        )
        .catch(() => undefined);
      return reply.code(502).send({ error: 'message_send_uncertain' });
    }

    try {
      await database.recordHumanMessage(
        user.id,
        tenant.id,
        conversationId,
        parsed.data.idempotencyKey,
        sent.messageId,
        parsed.data.body,
        scope,
      );
      salesWorker?.scheduleHandoffSweep(conversationId);
    } catch (error) {
      await database
        .markHumanMessageAttemptUncertain(
          user.id,
          tenant.id,
          conversationId,
          parsed.data.idempotencyKey,
          error instanceof Error ? error.message : 'Human message persistence failed',
          scope,
        )
        .catch(() => undefined);
      return reply.code(502).send({ error: 'message_send_uncertain' });
    }
    return reply.code(201).send({ messageId: sent.messageId });
  });

  app.addHook('onClose', async () => {
    await salesWorker?.stop();
    await notificationWorker?.stop();
    await mediaRetentionWorker?.stop();
    await dataLifecycleWorker?.stop();
    await database.close();
  });
  return app;
}
