import { backupHealth } from './ops/backup-health.js';
import { registerAiUsageRoutes } from './ai-usage-routes.js';
import cors from '@fastify/cors';
import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createDatabase, normalizeOwnerWhatsapp, type DatabasePoolOptions } from '@pulso/database';
import { getAuthenticatedIdentity, proxyNeonAuth } from './auth/neon.js';
import { createAccessGuard } from './auth/access-guard.js';
import { createTurnstileVerifier, turnstileSecretFromEnv } from './auth/turnstile.js';
import { z } from 'zod';
import { registerAssistantCatalogRoutes } from './assistant-catalog-routes.js';
import { registerAssistantSettingsRoutes } from './assistant-settings-routes.js';
import { registerConfiguratorRoutes } from './assistant-configurator-routes.js';
import { registerAssistantSiteRoutes } from './assistant-site-routes.js';
import type { ConfiguratorProvider } from './assistant-configurator.js';
import type { SiteReader } from './site-reader/index.js';
import { siteReaderAllowPrivateNetwork } from './config/env.js';
import type { SimulationDecider } from './assistant-simulation.js';
import { registerConversationRoutes } from './conversation-routes.js';
import { registerConversationControlRoutes } from './conversation-control-routes.js';
import { registerCrmRoutes } from './crm-routes.js';
import { registerMetricsRoutes } from './metrics-routes.js';
import { registerTodayRoutes } from './today-routes.js';
import { registerTourRoutes } from './tour-routes.js';
import { registerPushRoutes } from './push-routes.js';
import { registerNotificationTestRoutes } from './notifications/test-push-routes.js';
import { registerPrivacyRoutes } from './privacy-routes.js';
import { registerQuotePaymentRoutes } from './quote-payment-routes.js';
import { registerPaymentCardRoutes } from './payment-card-routes.js';
import { registerWaitingCustomerRoutes } from './waiting-customers-routes.js';
import { registerSettingsRoutes } from './settings-routes.js';
import { registerCompanyProfileRoutes } from './company-profile-routes.js';
import {
  registerIntegrationRoutes,
  type GoogleCalendarIntegrationOptions,
} from './integrations-routes.js';
import { registerIntegrationAgendaRoutes } from './integrations-agenda-routes.js';
import {
  createGoogleCalendarFetch,
  createGoogleCalendarOAuth,
} from './integrations/google-calendar.js';
import { createCalendarReservations } from './integrations/calendar-reservations.js';
import {
  startReservationExpiryWorker,
  wakeExpiryOnReservationChange,
} from './integrations/reservation-expiry.js';
import { createSalesAgendaDeps } from './sales/agenda.js';
import { registerKapsoAccountRoutes } from './kapso/routes.js';
import { createKapsoClient, type KapsoClient } from './kapso/client.js';
import { createKapsoAccountService } from './kapso/accounts.js';
import { createHealthProbeLimiter, type HealthProbeLimiter } from './kapso/health.js';
import {
  decryptSecret as decryptKapsoSecret,
  parseEncryptionKey as parseKapsoEncryptionKey,
} from './kapso/crypto.js';
import { validKapsoSignature } from './onboarding/kapso-webhook.js';
import { createOnboardingService } from './onboarding/connection.js';
import {
  createOperationalAlertsService,
  type OperationalAlertEmailSender,
} from './alerts/service.js';
import { startOperationalAlertsWorker } from './alerts/worker.js';
import { withAiProviderBlockAlert, type AiCreditOptions } from './alerts/ai-credit.js';
import { createConnectionMonitor, createKapsoHealthProbe } from './alerts/connection-monitor.js';
import { registerAlertRoutes } from './alerts/routes.js';
import { registerWhatsAppHealthRoutes } from './whatsapp-health-routes.js';
import { createConnectionCheckRegistry, readWhatsAppConnection } from './whatsapp-health.js';
import { registerOnboardingRoutes } from './onboarding/routes.js';
import { registerSetupAssistantRoutes } from './setup-assistant-routes.js';
import { registerBillingRoutes } from './billing/routes.js';
import {
  createBillingService,
  type BillingAlertEmailSender,
  type BillingConfig,
  type KapsoReleaseResult,
} from './billing/service.js';
import { startBillingLifecycleWorker } from './billing/worker.js';
import type { StripeBillingClient } from './billing/stripe-client.js';
import { startMediaRetentionWorker, type MediaExternalAdapters } from './media.js';
import { createInvitationService, type InvitationEmailAdapter } from './invitations.js';
import type { OwnerNoticeEmailSender } from './platform/owner-notice-email.js';
import { registerAccessEmailWebhook } from './access-emails/routes.js';
import type { NeonAuthWebhookVerifier } from './access-emails/neon-webhook.js';
import type { AccessEmailService } from './access-emails/service.js';
import {
  startNotificationWorker,
  type NotificationExternalAdapter,
  type PushExternalAdapter,
} from './notifications/worker.js';
import type { SalesExternalAdapters, WhatsAppTextSender } from './sales/contracts.js';
import { createWhatsAppReplyButtonsSender, createWhatsAppTextSender } from './sales/meta.js';
import { startSalesWorker } from './sales/worker.js';
const BURST_WINDOW_MS = 1_200; // Must track the sales database debounce window.
import { startDataLifecycleWorker } from './privacy/worker.js';
import {
  extractPhoneNumberIds,
  parseWhatsAppEchoes,
  parseWhatsAppHistoryContacts,
  parseWhatsAppStatuses,
  parseWhatsAppWebhook,
  validMetaSignature,
} from './whatsapp/webhook.js';
import {
  createWhatsAppTransportResolver,
  type WhatsAppTransportResolver,
} from './whatsapp/transport.js';

export type BuildAppOptions = {
  crmEnabled?: boolean;
  databaseUrl: string;
  databasePool?: DatabasePoolOptions;
  requireRestrictedDatabaseRole?: boolean;
  backupStatusFile?: string;
  neonAuthBaseUrl: string;
  authCookieSecret: string;
  authCookieSameSite?: 'strict' | 'lax' | 'none';
  webOrigin: string;
  /** Origens além de webOrigin aceitas no CORS durante a migração de domínio. */
  additionalWebOrigins?: string[];
  metaAppSecret: string;
  metaWebhookVerifyToken: string;
  salesAdapters?: SalesExternalAdapters;
  salesAllowedWhatsappUserIds?: ReadonlySet<string>;
  salesFirstContactSince?: Date;
  whatsappSender?: WhatsAppTextSender;
  notificationAdapter?: NotificationExternalAdapter;
  /** Web Push do painel instalado; `null`/ausente mantém o canal desligado. */
  webPush?: { publicKey: string; adapter: PushExternalAdapter } | null;
  mediaAdapters?: MediaExternalAdapters;
  createNotificationAdapter?: (resolver: WhatsAppTransportResolver) => NotificationExternalAdapter;
  createMediaAdapters?: (resolver: WhatsAppTransportResolver) => MediaExternalAdapters;
  whatsappChannel?: {
    metaAccessToken: string;
    graphApiVersion: string;
    kapsoProxyBaseUrl?: string;
  };
  invitationEmailAdapter?: InvitationEmailAdapter;
  /** Envio do aviso ao proprietário pela Administração; `null`/ausente mantém o canal desligado. */
  ownerNoticeEmailSender?: OwnerNoticeEmailSender | null;
  accessEmails?: {
    service: AccessEmailService;
    verifier: NeonAuthWebhookVerifier;
  };
  /** `undefined` lê TURNSTILE_SECRET_KEY; `null` desliga o captcha. */
  turnstileVerifier?: import('./auth/turnstile.js').TurnstileVerifier | null;
  /** Só o e2e desliga o eixo de IP; em produção o padrão é ligado. */
  accessRateLimitIp?: boolean;
  logger?: boolean | { write(message: string): void };
  dataLifecycleWorker?: boolean;
  assistantCatalogEnabled?: boolean;
  assistantDraftEnabled?: boolean;
  assistantSimulationEnabled?: boolean;
  assistantSimulationDecider?: SimulationDecider;
  assistantConfiguratorEnabled?: boolean;
  assistantConfiguratorProvider?: ConfiguratorProvider;
  assistantSiteReader?: SiteReader;
  /** Só a fixture e2e usa: leitor de site contra um servidor local (ver config/env.ts). */
  assistantSiteAllowPrivateNetwork?: boolean;
  /** Só a fixture e2e usa: o GET do tour responde "visto" para todas as telas. */
  tourAlwaysSeen?: boolean;
  kapsoClient?: KapsoClient;
  kapsoKeyEncryptionKey?: string;
  kapsoWebhookUrl?: string;
  /** Integração do Google Agenda; sem as credenciais o card fica indisponível. */
  googleCalendar?: GoogleCalendarIntegrationOptions | null;
  /** Limitador único das sondas de saúde da Kapso; o teste pode injetar um. */
  kapsoHealthProbeLimiter?: HealthProbeLimiter;
  /** Recebe a sonda disparada por um evento para o teste poder esperá-la. */
  onKapsoEventProbe?: (task: Promise<void>) => void;
  panelPublicUrl?: string;
  /** Link "Falar com a Pulso" da volta com falha; só `wa.me` e `api.whatsapp.com` valem. */
  supportWhatsAppUrl?: string | null;
  billingConfig?: BillingConfig;
  billingEnabled?: boolean;
  stripeClient?: StripeBillingClient;
  billingAlertEmail?: BillingAlertEmailSender | null;
  releaseKapsoAccount?: (tenantId: string) => Promise<KapsoReleaseResult>;
  operationalAlerts?: {
    panelPublicUrl: string;
    platformAlertEmail: string | null;
    monthlyMessageLimit: number;
    emailSender?: OperationalAlertEmailSender | null;
    aiCredit?: AiCreditOptions;
    autoStart?: boolean;
  };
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
  const database = createDatabase(options.databaseUrl, {
    billingEnabled:
      options.billingEnabled ?? Boolean(options.billingConfig && options.stripeClient),
    ...(options.databasePool ? { pool: options.databasePool } : {}),
  });
  if (options.requireRestrictedDatabaseRole) {
    try {
      await database.assertRuntimeRole();
    } catch (error) {
      await database.close();
      throw error;
    }
  }
  const kapsoEncryptionKey = options.kapsoKeyEncryptionKey
    ? parseKapsoEncryptionKey(options.kapsoKeyEncryptionKey)
    : null;
  const whatsappTransportResolver = options.whatsappChannel
    ? createWhatsAppTransportResolver({
        database,
        encryptionKey: kapsoEncryptionKey,
        metaAccessToken: options.whatsappChannel.metaAccessToken,
        graphApiVersion: options.whatsappChannel.graphApiVersion,
        ...(options.whatsappChannel.kapsoProxyBaseUrl
          ? { kapsoProxyBaseUrl: options.whatsappChannel.kapsoProxyBaseUrl }
          : {}),
      })
    : null;
  const kapsoAccountService =
    options.kapsoClient && options.kapsoKeyEncryptionKey && options.kapsoWebhookUrl
      ? createKapsoAccountService({
          database,
          client: options.kapsoClient,
          encryptionKey: kapsoEncryptionKey!,
          webhookUrl: options.kapsoWebhookUrl,
        })
      : null;
  const releaseKapsoAccountForBilling =
    options.releaseKapsoAccount ??
    (async (tenantId: string): Promise<KapsoReleaseResult> => {
      const owner = await database.getBillingTenantOwner(tenantId);
      if (!owner) return 'not_found';
      if (!kapsoAccountService) return 'not_configured';
      return kapsoAccountService.releaseAccountForTenant(owner, tenantId);
    });
  const billingEnabled =
    options.billingEnabled ?? Boolean(options.billingConfig && options.stripeClient);
  const billingService =
    options.billingConfig || options.billingEnabled !== undefined
      ? createBillingService({
          database,
          client: options.stripeClient ?? null,
          config: options.billingConfig ?? null,
          billingEnabled,
          alertEmail: options.billingAlertEmail ?? null,
          releaseKapsoAccount: releaseKapsoAccountForBilling,
          logger: app.log,
        })
      : null;
  const billingWorker =
    billingService && billingEnabled ? startBillingLifecycleWorker(billingService, app.log) : null;
  const operationalAlertsService = options.operationalAlerts
    ? createOperationalAlertsService({
        database,
        panelPublicUrl: options.operationalAlerts.panelPublicUrl,
        platformAlertEmail: options.operationalAlerts.platformAlertEmail,
        monthlyMessageLimit: options.operationalAlerts.monthlyMessageLimit,
        emailSender: options.operationalAlerts.emailSender ?? null,
        aiCredit: options.operationalAlerts.aiCredit,
        logger: app.log,
      })
    : null;
  const kapsoClient = options.kapsoClient ?? createKapsoClient();
  // Um limitador por processo: todo probe da Kapso passa por ele.
  const kapsoHealthProbeLimiter =
    options.kapsoHealthProbeLimiter ?? createHealthProbeLimiter({ now: () => Date.now() });
  const connectionCheckRegistry = createConnectionCheckRegistry();
  // O probe de 15 min mantém alvos e última checagem em memória: o Neon só é
  // acordado quando o estado muda ou uma vez por hora.
  const connectionMonitor =
    operationalAlertsService && kapsoEncryptionKey
      ? createConnectionMonitor({
          listTargets: () => database.listIntegrationsForHealthProbe(),
          listDisconnectedIntegrationIds: () => database.listDisconnectedWhatsAppIntegrations(),
          resolveApiKey: async (projectId) => {
            const account = await database.getKapsoAccountByProjectId(projectId);
            return account
              ? decryptKapsoSecret(account.apiKeyCiphertext, kapsoEncryptionKey)
              : null;
          },
          probe: createKapsoHealthProbe({ client: kapsoClient, limiter: kapsoHealthProbeLimiter }),
          recordWhatsappHealth: (input) => database.recordWhatsappHealth(input),
          markEchoReminderSent: (tenantId, integrationId, at) =>
            database.markEchoReminderSent(tenantId, integrationId, at),
          applyConnectionResult: (input) => operationalAlertsService.applyConnectionResult(input),
          getConnectionState: (tenantId) => database.getWhatsappConnectionState(tenantId),
          registry: connectionCheckRegistry,
          logger: app.log,
        })
      : null;
  if (connectionMonitor && options.operationalAlerts?.autoStart !== false) {
    void connectionMonitor.start().catch((error: unknown) => {
      app.log.error({ err: error }, 'connection monitor failed to start');
    });
  }
  const operationalAlertsWorker =
    operationalAlertsService && options.operationalAlerts?.autoStart !== false
      ? startOperationalAlertsWorker(operationalAlertsService, app.log)
      : null;
  registerCrmRoutes(app, database, resolveTenantRequestActor, options.crmEnabled ?? false);
  registerAiUsageRoutes(app, database, resolveTenantRequestActor);
  registerAssistantCatalogRoutes(app, database, resolveTenantRequestActor, options);
  const authCookieSameSite = options.authCookieSameSite ?? 'strict';
  const webOrigin = new URL(options.webOrigin).origin;
  const allowedWebOrigins = [
    ...new Set([
      webOrigin,
      ...(options.panelPublicUrl ? [new URL(options.panelPublicUrl).origin] : []),
      ...(options.additionalWebOrigins ?? []).map((origin) => new URL(origin).origin),
    ]),
  ];
  // Links para o painel preservam o caminho de panelPublicUrl (ex.: /painel);
  // webOrigin continua sendo a origem confiável para CORS e cookies.
  const panelPublicUrl = options.panelPublicUrl ?? options.webOrigin;
  const invitationService = createInvitationService({
    database,
    webOrigin: panelPublicUrl,
    ...(options.invitationEmailAdapter ? { emailAdapter: options.invitationEmailAdapter } : {}),
  });
  const authConfig = {
    baseUrl: options.neonAuthBaseUrl,
    cookieSecret: options.authCookieSecret,
    sameSite: authCookieSameSite,
  };
  const turnstileSecret = turnstileSecretFromEnv();
  const turnstileVerifier =
    options.turnstileVerifier === undefined
      ? turnstileSecret
        ? createTurnstileVerifier({ secretKey: turnstileSecret })
        : null
      : options.turnstileVerifier;
  const accessGuard = createAccessGuard({
    neonAuth: authConfig,
    limiter: database,
    emailHmacSecret: options.authCookieSecret,
    turnstile: turnstileVerifier,
    accessEmails: options.accessEmails?.service ?? null,
    webOrigin: panelPublicUrl,
    logger: app.log,
    ipLimitsEnabled: options.accessRateLimitIp ?? true,
  });
  const notificationWorkerAdapter =
    options.notificationAdapter ??
    (whatsappTransportResolver && options.createNotificationAdapter
      ? options.createNotificationAdapter(whatsappTransportResolver)
      : null);
  const mediaWorkerAdapters =
    options.mediaAdapters ??
    (whatsappTransportResolver && options.createMediaAdapters
      ? options.createMediaAdapters(whatsappTransportResolver)
      : null);
  const salesAdapters =
    options.salesAdapters && whatsappTransportResolver
      ? {
          ...options.salesAdapters,
          sendWhatsAppText: createWhatsAppTextSender({
            resolveTransport: (phoneNumberId) =>
              whatsappTransportResolver.forPhoneNumber(phoneNumberId),
          }),
          sendWhatsAppReplyButtons: createWhatsAppReplyButtonsSender({
            resolveTransport: (phoneNumberId) =>
              whatsappTransportResolver.forPhoneNumber(phoneNumberId),
          }),
        }
      : options.salesAdapters;
  const notificationWorker =
    notificationWorkerAdapter || options.webPush
      ? startNotificationWorker(database, {
          whatsapp: notificationWorkerAdapter,
          push: options.webPush?.adapter ?? null,
        })
      : null;
  let salesWorker: ReturnType<typeof startSalesWorker> | null = null;
  // Nasce antes dos consumidores para receber wake() assim que uma reserva muda.
  const reservationExpiryWorker =
    options.googleCalendar && kapsoEncryptionKey
      ? startReservationExpiryWorker({
          database,
          google: createGoogleCalendarOAuth(options.googleCalendar),
          encryptionKey: kapsoEncryptionKey,
          request: options.googleCalendar.fetch ?? createGoogleCalendarFetch(),
          onExpired: () => salesWorker?.wake(),
          onError: (error) => app.log.error({ err: error }, 'reservation expiry sweep failed'),
        })
      : null;
  const salesAgenda =
    options.googleCalendar && kapsoEncryptionKey
      ? (() => {
          const deps = createSalesAgendaDeps({
            database,
            googleCalendar: options.googleCalendar,
            encryptionKey: kapsoEncryptionKey,
            logger: app.log,
          });
          if (!reservationExpiryWorker) return deps;
          return {
            ...deps,
            reservations: wakeExpiryOnReservationChange(deps.reservations, () =>
              reservationExpiryWorker.wake(),
            ),
          };
        })()
      : null;
  salesWorker = salesAdapters
    ? startSalesWorker(
        database,
        operationalAlertsService
          ? {
              ...salesAdapters,
              decide: withAiProviderBlockAlert(
                salesAdapters.decide,
                operationalAlertsService,
                app.log,
              ),
            }
          : salesAdapters,
        mediaWorkerAdapters ?? undefined,
        options.salesAllowedWhatsappUserIds,
        options.salesFirstContactSince,
        app.log,
        () => notificationWorker?.wake(),
        // Catálogo publicado vale para toda empresa; o job já carrega só o tenant dele.
        options.assistantCatalogEnabled ? '*' : undefined,
        options.crmEnabled,
        salesAgenda,
      )
    : null;
  const paymentReservationConfirmation =
    options.googleCalendar && kapsoEncryptionKey
      ? (() => {
          const calendar = createCalendarReservations({
            database,
            google: createGoogleCalendarOAuth(options.googleCalendar),
            encryptionKey: kapsoEncryptionKey,
            request: options.googleCalendar.fetch ?? createGoogleCalendarFetch(),
            logger: app.log,
          });
          if (!reservationExpiryWorker) return calendar;
          return wakeExpiryOnReservationChange(calendar, () => reservationExpiryWorker.wake());
        })()
      : null;

  const mediaRetentionWorker = mediaWorkerAdapters
    ? startMediaRetentionWorker(database, mediaWorkerAdapters)
    : null;
  const dataLifecycleWorker = options.dataLifecycleWorker
    ? startDataLifecycleWorker(database)
    : null;
  const whatsappSender = options.whatsappSender ?? salesAdapters?.sendWhatsAppText;
  registerConversationRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    mediaAdapters: mediaWorkerAdapters ?? undefined,
  });
  registerConversationControlRoutes(app, database, resolveTenantRequestActor);
  registerMetricsRoutes(app, database, resolveTenantRequestActor);
  registerTodayRoutes(app, database, resolveTenantRequestActor);
  registerTourRoutes(app, database, resolveTenantRequestActor, {
    alwaysSeen: options.tourAlwaysSeen === true,
  });
  registerPushRoutes(app, database, resolveTenantRequestActor, {
    publicKey: options.webPush?.publicKey ?? null,
  });
  registerNotificationTestRoutes(app, database, resolveTenantRequestActor, {
    adapter: options.webPush?.adapter ?? null,
  });
  registerQuotePaymentRoutes(
    app,
    database,
    resolveTenantRequestActor,
    whatsappSender,
    paymentReservationConfirmation,
  );
  registerPaymentCardRoutes(
    app,
    database,
    resolveTenantRequestActor,
    whatsappSender,
    options.crmEnabled ?? false,
  );
  registerWaitingCustomerRoutes(app, database, resolveTenantRequestActor, whatsappSender);
  registerPrivacyRoutes(app, database, resolveTenantRequestActor);
  registerSettingsRoutes(app, database, resolveTenantRequestActor, invitationService, {
    billingEnabled,
    registry: connectionCheckRegistry,
  });
  registerCompanyProfileRoutes(app, database, resolveTenantRequestActor, {
    registry: connectionCheckRegistry,
  });
  registerIntegrationRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    googleCalendar: options.googleCalendar ?? null,
    encryptionKey: kapsoEncryptionKey,
    panelPublicUrl: options.panelPublicUrl ?? options.webOrigin,
    stateSecret: options.authCookieSecret,
  });
  registerIntegrationAgendaRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
  });
  registerWhatsAppHealthRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    registry: connectionCheckRegistry,
    ...(connectionMonitor
      ? { probeTenant: (tenantId: string) => connectionMonitor.probeForTenant(tenantId) }
      : {}),
  });
  registerAssistantSettingsRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    draftEnabled: options.assistantDraftEnabled === true,
    catalogEnabled: options.assistantCatalogEnabled === true,
    configuratorEnabled: options.assistantConfiguratorEnabled === true,
    simulationEnabled: options.assistantSimulationEnabled === true,
    simulationDecider: options.assistantSimulationDecider,
  });
  registerConfiguratorRoutes(app, {
    database,
    enabled:
      options.assistantDraftEnabled === true && options.assistantConfiguratorEnabled === true,
    provider: options.assistantConfiguratorProvider,
    resolveActor: resolveTenantRequestActor,
  });
  registerAssistantSiteRoutes(app, {
    database,
    enabled:
      options.assistantDraftEnabled === true && options.assistantConfiguratorEnabled === true,
    provider: options.assistantConfiguratorProvider,
    resolveActor: resolveTenantRequestActor,
    ...(options.assistantSiteReader ? { reader: options.assistantSiteReader } : {}),
    allowPrivateNetwork:
      options.assistantSiteAllowPrivateNetwork === true || siteReaderAllowPrivateNetwork(),
  });

  await app.register(cors, {
    origin: allowedWebOrigins,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'],
    exposedHeaders: ['x-correlation-id'],
  });

  // Every successful admin mutation may create or resolve a notification or
  // restart a handoff window.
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
      salesWorker?.refreshHandoffs();
      // Uma mutação do painel pode pausar, retomar ou cancelar uma reserva.
      reservationExpiryWorker?.wake();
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
      !allowedWebOrigins.includes(request.headers.origin ?? '')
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
      const metaSignature = request.headers['x-hub-signature-256'];
      const kapsoSignatureHeader = request.headers['x-webhook-signature'];
      const kapsoSignature = Array.isArray(kapsoSignatureHeader)
        ? kapsoSignatureHeader[0]
        : kapsoSignatureHeader;

      if (kapsoSignature !== undefined) {
        // A Kapso assina o corpo bruto com o segredo do n�mero. Antes de
        // qualquer efeito, cada n�mero citado precisa ser uma integra��o Kapso.
        if (!kapsoEncryptionKey) return reply.code(401).send('Invalid signature');
        let phoneNumberIds: string[];
        try {
          phoneNumberIds = extractPhoneNumberIds(rawBody);
        } catch {
          return reply.code(400).send('Invalid payload');
        }
        if (phoneNumberIds.length === 0) return reply.code(401).send('Invalid signature');
        for (const phoneNumberId of phoneNumberIds) {
          const channel = await database.getWhatsAppChannelByPhoneNumber(phoneNumberId);
          if (!channel || channel.provider !== 'kapso' || !channel.webhookSecretCiphertext) {
            return reply.code(401).send('Invalid signature');
          }
          let webhookSecret: string;
          try {
            webhookSecret = decryptKapsoSecret(channel.webhookSecretCiphertext, kapsoEncryptionKey);
          } catch {
            return reply.code(401).send('Invalid signature');
          }
          if (!validKapsoSignature(rawBody, kapsoSignature, webhookSecret)) {
            return reply.code(401).send('Invalid signature');
          }
        }
      } else if (
        !validMetaSignature(
          rawBody,
          Array.isArray(metaSignature) ? metaSignature[0] : metaSignature,
          options.metaAppSecret,
        )
      ) {
        return reply.code(401).send('Invalid signature');
      }

      let batches: ReturnType<typeof parseWhatsAppWebhook>;
      let statuses: ReturnType<typeof parseWhatsAppStatuses>;
      let historyContacts: ReturnType<typeof parseWhatsAppHistoryContacts>;
      let echoes: ReturnType<typeof parseWhatsAppEchoes>;
      try {
        batches = parseWhatsAppWebhook(rawBody);
        statuses = parseWhatsAppStatuses(rawBody);
        historyContacts = parseWhatsAppHistoryContacts(rawBody);
        echoes = parseWhatsAppEchoes(rawBody);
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

      for (const [phoneNumberId, contacts] of historyContacts) {
        if (!(await database.ingestWhatsAppHistoryContacts(phoneNumberId, contacts))) {
          return reply.code(422).send('Unknown phone number integration');
        }
      }

      const echoesByPhone = new Map<string, typeof echoes>();
      for (const echo of echoes) {
        const items = echoesByPhone.get(echo.phoneNumberId) ?? [];
        items.push(echo);
        echoesByPhone.set(echo.phoneNumberId, items);
      }
      let echoIngestionFailed = false;
      for (const [phoneNumberId, items] of echoesByPhone) {
        try {
          if (!(await database.ingestWhatsAppAppEchoes(phoneNumberId, items))) {
            return reply.code(422).send('Unknown phone number integration');
          }
          // O eco do app do dono alimenta o lembrete de inatividade do canal.
          const tenantId = await database.getWhatsAppIntegrationOwner(phoneNumberId);
          if (tenantId) {
            for (const echo of items) {
              await database.recordAppEcho({
                tenantId,
                integrationId: phoneNumberId,
                at: echo.sentAt,
              });
              // O eco reinicia o ciclo do lembrete de 10 dias sem tocar no banco.
              connectionMonitor?.noteAppEcho(tenantId, phoneNumberId, echo.sentAt);
            }
          }
        } catch (error) {
          // Um eco falho não pode travar o inbound do mesmo payload: o resto é
          // processado e o 500 no fim faz a Meta reentregar (tudo é idempotente).
          echoIngestionFailed = true;
          // Só campos seguros do erro: o objeto inteiro carrega `detail`/`where`
          // do pg, que trazem a linha que falhou — inclusive o `text_body` do dono.
          const pgError = error as { code?: unknown; constraint?: unknown; table?: unknown } | null;
          request.log.error(
            {
              phoneNumberId,
              errCode: typeof pgError?.code === 'string' ? pgError.code : undefined,
              errMessage: error instanceof Error ? error.message : undefined,
              constraint: typeof pgError?.constraint === 'string' ? pgError.constraint : undefined,
              table: typeof pgError?.table === 'string' ? pgError.table : undefined,
            },
            'failed to ingest WhatsApp app echoes',
          );
        }
      }
      if (echoes.length > 0) {
        // A resposta pelo app pode ter resolvido uma Pendência: o lembrete para e
        // a volta da IA em 15 minutos entra na agenda do worker.
        notificationWorker?.wake();
        salesWorker?.refreshHandoffs();
      }

      for (const [phoneNumberId, messages] of batches) {
        if (!(await database.ingestWhatsAppMessages(phoneNumberId, messages))) {
          return reply.code(422).send('Unknown phone number integration');
        }
        // Only wake after commit; PostgreSQL remains the durable source of truth.
        if (messages.length > 0) salesWorker?.wake(BURST_WINDOW_MS + 50);
      }
      if (echoIngestionFailed) {
        return reply.code(500).send('Echo ingestion failed');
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
      const guarded = await accessGuard.handle(
        request,
        reply,
        path,
        request.body as Buffer | undefined,
      );
      if (guarded) return reply;
      return proxyNeonAuth(request, reply, authConfig, path, request.body as Buffer | undefined);
    });
  });

  if (options.accessEmails) {
    await registerAccessEmailWebhook(app, options.accessEmails);
  }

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

    const identity = await getAuthenticatedIdentity(request, reply, authConfig);
    if (!identity) {
      reply.code(401).send({ error: 'unauthenticated' });
      return null;
    }
    if (identity.emailVerification === 'unverified') {
      reply.code(403).send({ error: 'email_not_verified' });
      return null;
    }
    const user = { id: identity.id, name: identity.name, email: identity.email };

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
    const identity = await getAuthenticatedIdentity(request, reply, authConfig);
    if (!identity) {
      reply.code(401).send({ error: 'unauthenticated' });
      return null;
    }
    if (identity.emailVerification === 'unverified') {
      reply.code(403).send({ error: 'email_not_verified' });
      return null;
    }
    const user = { id: identity.id, name: identity.name, email: identity.email };
    if (!(await database.isPlatformAdmin(user.id))) {
      reply.code(403).send({ error: 'platform_admin_required' });
      return null;
    }
    return user;
  }

  registerKapsoAccountRoutes(app, {
    database,
    requirePlatformAdmin,
    client: options.kapsoClient ?? createKapsoClient(),
    ...(options.kapsoKeyEncryptionKey ? { keyEncryptionKey: options.kapsoKeyEncryptionKey } : {}),
    ...(options.kapsoWebhookUrl ? { webhookUrl: options.kapsoWebhookUrl } : {}),
  });

  registerSetupAssistantRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    authenticate: (request, reply) => getAuthenticatedIdentity(request, reply, authConfig),
  });

  registerAlertRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    requirePlatformAdmin,
  });

  const kapsoOnboardingService =
    options.kapsoKeyEncryptionKey && options.kapsoWebhookUrl
      ? createOnboardingService({
          database,
          client: kapsoClient,
          encryptionKey: parseKapsoEncryptionKey(options.kapsoKeyEncryptionKey),
          panelPublicUrl: options.panelPublicUrl ?? options.webOrigin,
          kapsoWebhookUrl: options.kapsoWebhookUrl,
          alerts: operationalAlertsService,
          limiter: kapsoHealthProbeLimiter,
          onEventProbe: (task) => {
            // O evento pode mudar a elegibilidade do número; a lista em memória
            // é renovada antes do próximo palpite do probe de 15 min.
            void connectionMonitor?.refreshTargets().catch(() => undefined);
            options.onKapsoEventProbe?.(task);
          },
          logProbeError: (error, context) => {
            app.log.error({ err: error, ...context }, 'kapso health probe failed');
          },
        })
      : null;
  registerOnboardingRoutes(app, {
    database,
    resolveActor: resolveTenantRequestActor,
    requirePlatformAdmin,
    service: kapsoOnboardingService,
    webhookPath: options.kapsoWebhookUrl ? new URL(options.kapsoWebhookUrl).pathname : null,
    supportWhatsAppUrl: options.supportWhatsAppUrl ?? null,
  });

  if (billingService) {
    registerBillingRoutes(app, {
      service: billingService,
      webhookSecret: options.billingConfig?.webhookSecret ?? null,
      resolveActor: resolveTenantRequestActor,
    });
  }

  app.get('/api/me', async (request, reply) => {
    const identity = await getAuthenticatedIdentity(request, reply, authConfig);
    if (!identity) return reply.code(401).send({ error: 'unauthenticated' });
    if (identity.emailVerification === 'unverified') {
      return reply.code(403).send({ error: 'email_not_verified' });
    }
    const user = { id: identity.id, name: identity.name, email: identity.email };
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
      segment: z.string().nullable().optional(),
      ownerWhatsapp: z.string().nullable().optional(),
      billingChoice: z.enum(['trial', 'normal', 'exempt']).optional(),
    })
    .strict();
  /** `undefined` sinaliza segmento inválido (mais de 60 caracteres aparados). */
  function parsePlatformSegment(value: string | null | undefined): string | null | undefined {
    if (value == null) return null;
    const segment = value.trim();
    if (segment.length > 60) return undefined;
    return segment === '' ? null : segment;
  }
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
    const identity = await getAuthenticatedIdentity(request, reply, authConfig);
    if (!identity) return reply.code(401).send({ error: 'unauthenticated' });
    if (identity.emailVerification === 'unverified') {
      return reply.code(403).send({ error: 'email_not_verified' });
    }
    const user = { id: identity.id, name: identity.name, email: identity.email };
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
    const segment = parsePlatformSegment(parsed.data.segment);
    if (segment === undefined) return reply.code(400).send({ error: 'invalid_platform_tenant' });
    let ownerWhatsapp: string | null = null;
    if (parsed.data.ownerWhatsapp != null && parsed.data.ownerWhatsapp.trim() !== '') {
      ownerWhatsapp = normalizeOwnerWhatsapp(parsed.data.ownerWhatsapp);
      if (!ownerWhatsapp) return reply.code(400).send({ error: 'invalid_platform_tenant' });
    }
    const created = await invitationService.createPlatformTenant({
      authSubject: user.id,
      name: parsed.data.name,
      ownerName: parsed.data.ownerName,
      ownerEmail: parsed.data.ownerEmail,
      segment,
      ownerWhatsapp,
      billingChoice: parsed.data.billingChoice ?? 'normal',
    });
    return reply.code(201).send(created);
  });

  app.get('/api/platform/tenants', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    return database.listPlatformTenants(user.id);
  });

  app.get('/api/platform/ai-budgets', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const budgets = await database.listPlatformAiBudgets(user.id);
    if (!budgets) {
      return reply.code(403).send({ error: 'platform_admin_required' });
    }
    return budgets;
  });

  const platformAiCapSchema = z
    .object({
      capMicroUsd: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
      revision: z.number().int().min(0).max(2_147_483_646),
    })
    .strict();

  app.post('/api/platform/tenants/:tenantId/ai-cap', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformAiCapSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_ai_cap' });
    const tenantId = (request.params as { tenantId: string }).tenantId;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
      return reply.code(404).send({ error: 'tenant_not_found' });
    }
    const result = await database.setPlatformTenantAiCap(user.id, tenantId, parsed.data);
    if (result === null) {
      return reply.code(403).send({ error: 'platform_admin_required' });
    }
    if (result.status === 'invalid') return reply.code(400).send({ error: 'invalid_ai_cap' });
    if (result.status === 'conflict') return reply.code(409).send({ error: 'ai_cap_conflict' });
    if (result.status === 'not_found') return reply.code(404).send({ error: 'tenant_not_found' });
    return {
      tenantId: result.tenantId,
      capMicroUsd: result.capMicroUsd,
      capRevision: result.capRevision,
    };
  });

  const platformAiDefaultCapSchema = z
    .object({ capMicroUsd: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) })
    .strict();

  app.post('/api/platform/ai-default-cap', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformAiDefaultCapSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_ai_cap' });
    const result = await database.setPlatformDefaultAiCap(user.id, parsed.data.capMicroUsd);
    if (result === null) {
      return reply.code(403).send({ error: 'platform_admin_required' });
    }
    if (result.status === 'invalid') return reply.code(400).send({ error: 'invalid_ai_cap' });
    return { defaultCapMicroUsd: result.defaultCapMicroUsd };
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

  const platformBillingExemptionSchema = z.object({ exempt: z.boolean() }).strict();

  app.post('/api/platform/tenants/:tenantId/billing-exemption', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformBillingExemptionSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_billing_exemption' });
    const tenantId = (request.params as { tenantId: string }).tenantId;
    if (!(await database.setTenantBillingExemption(user.id, tenantId, parsed.data.exempt))) {
      return reply.code(404).send({ error: 'tenant_not_found' });
    }
    const tenant = await database.getPlatformTenant(user.id, tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    return tenant;
  });

  const platformSegmentSchema = z.object({ segment: z.string().nullable() }).strict();

  app.post('/api/platform/tenants/:tenantId/segment', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformSegmentSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_segment' });
    const segment = parsePlatformSegment(parsed.data.segment);
    if (segment === undefined) return reply.code(400).send({ error: 'invalid_segment' });
    const tenantId = (request.params as { tenantId: string }).tenantId;
    if (!(await database.setTenantSegment(user.id, tenantId, segment))) {
      return reply.code(404).send({ error: 'tenant_not_found' });
    }
    const tenant = await database.getPlatformTenant(user.id, tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    return tenant;
  });

  const platformTenantIdSchema = z.object({ tenantId: z.string().uuid() }).strict();

  app.post('/api/platform/tenants/:tenantId/whatsapp/check', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformTenantIdSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_tenant_id' });
    const tenant = await database.getPlatformTenant(user.id, parsed.data.tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    try {
      await connectionMonitor?.probeForTenant(parsed.data.tenantId);
    } catch {
      // A falha da sonda já se reflete no estado lido abaixo; nunca 5xx.
    }
    const connection = await readWhatsAppConnection(
      database,
      connectionCheckRegistry,
      parsed.data.tenantId,
    );
    return {
      whatsappState: connection.state,
      whatsappConnected: connection.state === 'connected' || connection.state === 'attention',
      checkedAt: connection.checkedAt,
    };
  });

  const platformOwnerNoticeSchema = z
    .object({
      message: z.string().trim().min(1).max(2000),
      requestId: z.string().uuid(),
    })
    .strict();

  app.post('/api/platform/tenants/:tenantId/owner-notice', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = platformOwnerNoticeSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_owner_notice' });
    const params = platformTenantIdSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'invalid_tenant_id' });
    const tenantId = params.data.tenantId;
    const tenant = await database.getPlatformTenant(user.id, tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    const recipient = tenant.owner?.email ?? tenant.pendingOwnerInvite?.email ?? null;
    if (!recipient) return reply.code(409).send({ error: 'owner_notice_no_recipient' });
    const sender = options.ownerNoticeEmailSender ?? null;
    if (!sender) return reply.code(503).send({ error: 'owner_notice_email_unavailable' });
    const message = parsed.data.message;
    const requestId = parsed.data.requestId;
    // A reserva (aviso + auditoria) nasce antes do envio, com o requestId do
    // painel: repetir o mesmo pedido depois do sucesso responde o mesmo
    // resultado sem mandar o e-mail de novo.
    const claimed = await database.claimOwnerNotice(user.id, tenantId, {
      recipientEmail: recipient,
      body: message,
      requestId,
    });
    if (!claimed) return reply.code(403).send({ error: 'platform_admin_required' });
    if (claimed.outcome === 'already_sent') {
      return reply.code(201).send({ sentAt: claimed.createdAt.toISOString(), to: claimed.to });
    }
    if (claimed.outcome === 'in_progress') {
      return reply.code(409).send({ error: 'owner_notice_in_progress' });
    }
    try {
      await sender.send({
        to: recipient,
        subject: `Aviso da Pulso sobre a ${tenant.name}`,
        text: message,
        replyTo: user.email,
        idempotencyKey: `owner-notice:${requestId}`,
      });
    } catch {
      await database.failOwnerNotice(user.id, tenantId, requestId).catch(() => false);
      return reply.code(502).send({ error: 'owner_notice_send_failed' });
    }
    try {
      await database.completeOwnerNotice(user.id, tenantId, requestId);
    } catch (error) {
      // O e-mail já saiu; a chave de idempotência do Resend cobre a nova
      // tentativa com o mesmo requestId.
      app.log.error(
        { err: error instanceof Error ? error.message : 'unknown error' },
        'owner notice completion failed after send',
      );
    }
    return reply.code(201).send({ sentAt: claimed.createdAt.toISOString(), to: recipient });
  });

  app.get('/api/platform/tenants/:tenantId/owner-notices', async (request, reply) => {
    const user = await requirePlatformAdmin(request, reply);
    if (!user) return;
    const params = platformTenantIdSchema.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: 'invalid_tenant_id' });
    const tenant = await database.getPlatformTenant(user.id, params.data.tenantId);
    if (!tenant) return reply.code(404).send({ error: 'tenant_not_found' });
    const notices = await database.listOwnerNotices(user.id, params.data.tenantId);
    return {
      notices: notices.map((notice) => ({
        createdAt: notice.createdAt.toISOString(),
        excerpt: notice.excerpt,
        to: notice.to,
      })),
    };
  });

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

  app.addHook('onClose', async () => {
    await reservationExpiryWorker?.stop();
    await salesWorker?.stop();
    await notificationWorker?.stop();
    await mediaRetentionWorker?.stop();
    await billingWorker?.stop();
    await operationalAlertsWorker?.stop();
    await connectionMonitor?.stop();
    await dataLifecycleWorker?.stop();
    await database.close();
  });
  return app;
}
