import { buildApp } from './app.js';
import {
  parseEnv,
  parseConfiguratorEnv,
  parseInviteEmailEnv,
  parseKapsoEnv,
  parseNotificationEnv,
  parseSalesProviderEnv,
  requireStripeEnv,
  useAgenticSalesRuntime,
} from './config/env.js';
import { createProductionMediaAdapters, createGatewayTranscriber } from './media-providers.js';
import { createConfiguratorProvider } from './assistant-configurator.js';
import { createResendInvitationEmailAdapter } from './invitations/resend.js';
import {
  createAccessEmailService,
  createNeonAuthWebhookVerifier,
  createResendAccessEmailSender,
} from './access-emails/index.js';
import { createMetaNotificationAdapter } from './notifications/meta.js';
import { createWebPushAdapter } from './notifications/push.js';
import { resolvePanelPath } from './panel-url.js';
import { parseWebPushConfig } from './push-config.js';
import { createMetaWhatsAppReplyButtonsSender, createMetaWhatsAppSender } from './sales/meta.js';
import { createEveSalesDecider } from './sales/eve.js';
import { createOpenAISalesDecider } from './sales/openai.js';
import { createStripeClient } from './billing/stripe-client.js';
import { createResendBillingAlertEmail } from './billing/alert-email.js';
import { createResendOperationalAlertEmail } from './alerts/email.js';
import { createResendOwnerNoticeEmail } from './platform/owner-notice-email.js';
import type { WhatsAppTransportResolver } from './whatsapp/transport.js';

const env = parseEnv();
const configuratorEnv = env.ASSISTANT_CONFIGURATOR_ENABLED ? parseConfiguratorEnv() : null;
const configuratorProvider = configuratorEnv
  ? createConfiguratorProvider({
      apiKey: configuratorEnv.ASSISTANT_CONFIGURATOR_API_KEY,
      baseURL: configuratorEnv.ASSISTANT_CONFIGURATOR_BASE_URL,
      transcriptionModel: configuratorEnv.ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL,
      transcribe: createGatewayTranscriber({
        aiGatewayApiKey: configuratorEnv.ASSISTANT_CONFIGURATOR_API_KEY,
        aiGatewayBaseUrl: configuratorEnv.ASSISTANT_CONFIGURATOR_BASE_URL,
        transcriptionModel: configuratorEnv.ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL,
      }),
    })
  : null;
const providerEnv = env.SALES_WORKER_ENABLED ? parseSalesProviderEnv() : null;
const inviteEmailEnv = parseInviteEmailEnv();
const kapsoEnv = parseKapsoEnv();
const googleCalendar =
  env.GOOGLE_CALENDAR_CLIENT_ID && env.GOOGLE_CALENDAR_CLIENT_SECRET
    ? {
        clientId: env.GOOGLE_CALENDAR_CLIENT_ID,
        clientSecret: env.GOOGLE_CALENDAR_CLIENT_SECRET,
      }
    : null;
const stripeEnv = requireStripeEnv(env.BILLING_ENABLED);
const notificationEnv = providerEnv ? parseNotificationEnv() : null;
const agenticSalesRuntime = providerEnv
  ? useAgenticSalesRuntime(providerEnv.SALES_AGENT_RUNTIME, providerEnv.ALLOW_AGENTIC_SALES_RUNTIME)
  : false;
const invitationEmailAdapter = inviteEmailEnv
  ? createResendInvitationEmailAdapter({
      apiKey: inviteEmailEnv.RESEND_API_KEY,
      from: inviteEmailEnv.RESEND_FROM,
    })
  : null;
const ownerNoticeEmailSender = inviteEmailEnv
  ? createResendOwnerNoticeEmail({
      apiKey: inviteEmailEnv.RESEND_API_KEY,
      from: inviteEmailEnv.RESEND_FROM,
    })
  : null;
const accessEmailService = inviteEmailEnv
  ? createAccessEmailService({
      sender: createResendAccessEmailSender({
        apiKey: inviteEmailEnv.RESEND_API_KEY,
        from: inviteEmailEnv.RESEND_FROM,
      }),
      logoUrl: resolvePanelPath(
        env.PANEL_PUBLIC_URL ?? env.WEB_ORIGIN,
        '/pulso-wordmark-dark.svg',
      ).toString(),
    })
  : null;
const neonAuthWebhookVerifier = createNeonAuthWebhookVerifier({
  jwksUrl: `${env.NEON_AUTH_BASE_URL.replace(/\/+$/, '')}/.well-known/jwks.json`,
});
const salesAdapters = providerEnv
  ? {
      model: `${agenticSalesRuntime ? 'eve' : 'direct'}:${providerEnv.AI_GATEWAY_MODEL}`,
      decide: agenticSalesRuntime
        ? createEveSalesDecider({
            host: providerEnv.EVE_AGENT_URL,
            username: providerEnv.EVE_AGENT_BASIC_USERNAME,
            password: providerEnv.EVE_AGENT_BASIC_PASSWORD!,
          })
        : createOpenAISalesDecider({
            apiKey: providerEnv.AI_GATEWAY_API_KEY,
            baseURL: providerEnv.AI_GATEWAY_BASE_URL,
            model: providerEnv.AI_GATEWAY_MODEL,
          }),
      sendWhatsAppText: createMetaWhatsAppSender({
        accessToken: providerEnv.META_WHATSAPP_ACCESS_TOKEN,
        graphApiVersion: providerEnv.META_GRAPH_API_VERSION,
      }),
      sendWhatsAppReplyButtons: createMetaWhatsAppReplyButtonsSender({
        accessToken: providerEnv.META_WHATSAPP_ACCESS_TOKEN,
        graphApiVersion: providerEnv.META_GRAPH_API_VERSION,
      }),
    }
  : null;
const notificationAdapter =
  providerEnv && notificationEnv
    ? (resolveTransport: WhatsAppTransportResolver) =>
        createMetaNotificationAdapter({
          accessToken: providerEnv.META_WHATSAPP_ACCESS_TOKEN,
          graphApiVersion: providerEnv.META_GRAPH_API_VERSION,
          phoneNumberId: providerEnv.META_WHATSAPP_PHONE_NUMBER_ID,
          templateName: notificationEnv.META_NOTIFICATION_TEMPLATE_NAME,
          templateLanguage: notificationEnv.META_NOTIFICATION_TEMPLATE_LANGUAGE,
          recipients: notificationEnv.META_NOTIFICATION_RECIPIENTS_JSON,
          resolveTransport: (phoneNumberId) => resolveTransport.forPhoneNumber(phoneNumberId),
          resolveTenantPhoneNumberId: async (tenantId) =>
            (await resolveTransport.forTenant(tenantId))?.phoneNumberId ?? null,
        })
    : null;
const webPushConfig = parseWebPushConfig();
let webPush: { publicKey: string; adapter: ReturnType<typeof createWebPushAdapter> } | null = null;
if (webPushConfig.status === 'enabled') {
  try {
    webPush = {
      publicKey: webPushConfig.config.publicKey,
      adapter: createWebPushAdapter(webPushConfig.config),
    };
  } catch (error) {
    console.error(
      'web push disabled: invalid VAPID configuration:',
      error instanceof Error ? error.message : 'unknown error',
    );
  }
} else {
  console.info(
    `web push disabled: missing ${webPushConfig.missing.join(', ')} (generate keys with "npx web-push generate-vapid-keys")`,
  );
}
const mediaAdapters = providerEnv
  ? (resolveTransport: WhatsAppTransportResolver) =>
      createProductionMediaAdapters({
        metaAccessToken: providerEnv.META_WHATSAPP_ACCESS_TOKEN,
        metaGraphApiVersion: providerEnv.META_GRAPH_API_VERSION,
        aiGatewayApiKey: providerEnv.AI_GATEWAY_API_KEY,
        aiGatewayBaseUrl: providerEnv.AI_GATEWAY_BASE_URL,
        aiGatewayModel: providerEnv.AI_GATEWAY_MODEL,
        transcriptionModel: providerEnv.AI_GATEWAY_TRANSCRIPTION_MODEL,
        objectStorageEndpoint: providerEnv.OBJECT_STORAGE_ENDPOINT,
        objectStorageRegion: providerEnv.OBJECT_STORAGE_REGION,
        objectStorageAccessKeyId: providerEnv.OBJECT_STORAGE_ACCESS_KEY_ID,
        objectStorageSecretAccessKey: providerEnv.OBJECT_STORAGE_SECRET_ACCESS_KEY,
        objectStorageBucket: providerEnv.OBJECT_STORAGE_BUCKET,
        resolveTransport: (phoneNumberId) => resolveTransport.forPhoneNumber(phoneNumberId),
      })
  : null;
const stripeClient = stripeEnv
  ? createStripeClient({
      secretKey: stripeEnv.STRIPE_SECRET_KEY,
      webhookSecret: stripeEnv.STRIPE_WEBHOOK_SECRET,
    })
  : null;
const billingAlertEmail =
  stripeEnv && inviteEmailEnv
    ? createResendBillingAlertEmail({
        apiKey: inviteEmailEnv.RESEND_API_KEY,
        from: inviteEmailEnv.RESEND_FROM,
      })
    : null;
const billingConfig = stripeEnv
  ? {
      planId: 'plano-mensal-pulso',
      amountCents: stripeEnv.STRIPE_PLAN_PRICE_CENTS,
      priceId: stripeEnv.STRIPE_PRICE_ID,
      intro:
        stripeEnv.STRIPE_INTRO_PRICE_CENTS && stripeEnv.STRIPE_INTRO_COUPON_ID
          ? {
              amountCents: stripeEnv.STRIPE_INTRO_PRICE_CENTS,
              couponId: stripeEnv.STRIPE_INTRO_COUPON_ID,
            }
          : null,
      webOrigin: env.PANEL_PUBLIC_URL ?? env.WEB_ORIGIN,
      alertEmail: stripeEnv.PLATFORM_ALERT_EMAIL,
      webhookSecret: stripeEnv.STRIPE_WEBHOOK_SECRET,
    }
  : null;
const operationalAlertEmail =
  inviteEmailEnv && (stripeEnv?.PLATFORM_ALERT_EMAIL ?? env.PLATFORM_ALERT_EMAIL)
    ? createResendOperationalAlertEmail({
        apiKey: inviteEmailEnv.RESEND_API_KEY,
        from: inviteEmailEnv.RESEND_FROM,
      })
    : null;
const operationalAlerts = {
  panelPublicUrl: env.PANEL_PUBLIC_URL ?? env.WEB_ORIGIN,
  platformAlertEmail: stripeEnv?.PLATFORM_ALERT_EMAIL ?? env.PLATFORM_ALERT_EMAIL ?? null,
  monthlyMessageLimit: env.KAPSO_MONTHLY_MESSAGE_LIMIT,
  ...(operationalAlertEmail ? { emailSender: operationalAlertEmail } : {}),
  ...(providerEnv
    ? {
        aiCredit: {
          apiKey: providerEnv.AI_GATEWAY_API_KEY,
          baseUrl: providerEnv.AI_GATEWAY_BASE_URL,
          alertThresholdUsd: providerEnv.AI_CREDIT_ALERT_THRESHOLD_USD,
        },
      }
    : {}),
};

const app = await buildApp({
  crmEnabled: env.CRM_ENABLED,
  databaseUrl: env.DATABASE_URL,
  databasePool: {
    max: env.DATABASE_POOL_MAX,
    idleTimeoutMillis: env.DATABASE_POOL_IDLE_TIMEOUT_MS,
  },
  ...(env.BACKUP_STATUS_FILE ? { backupStatusFile: env.BACKUP_STATUS_FILE } : {}),
  requireRestrictedDatabaseRole: env.NODE_ENV === 'production',
  assistantCatalogEnabled: env.ASSISTANT_CATALOG_ENABLED,
  assistantDraftEnabled: env.ASSISTANT_DRAFT_ENABLED,
  assistantConfiguratorEnabled: env.ASSISTANT_CONFIGURATOR_ENABLED,
  ...(configuratorProvider ? { assistantConfiguratorProvider: configuratorProvider } : {}),
  assistantSimulationEnabled: env.ASSISTANT_SIMULATION_ENABLED,
  ...(salesAdapters && env.ASSISTANT_SIMULATION_ENABLED
    ? { assistantSimulationDecider: { decide: salesAdapters.decide, model: salesAdapters.model } }
    : {}),
  neonAuthBaseUrl: env.NEON_AUTH_BASE_URL,
  authCookieSecret: env.NEON_AUTH_COOKIE_SECRET,
  authCookieSameSite: env.AUTH_COOKIE_SAME_SITE,
  webOrigin: env.WEB_ORIGIN,
  ...(env.ADDITIONAL_WEB_ORIGINS?.length
    ? { additionalWebOrigins: env.ADDITIONAL_WEB_ORIGINS }
    : {}),
  metaAppSecret: env.META_APP_SECRET,
  metaWebhookVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN,
  logger: true,
  dataLifecycleWorker: true,
  ...(env.PANEL_PUBLIC_URL ? { panelPublicUrl: env.PANEL_PUBLIC_URL } : {}),
  ...(env.PULSO_SUPPORT_WHATSAPP_URL ? { supportWhatsAppUrl: env.PULSO_SUPPORT_WHATSAPP_URL } : {}),
  ...(salesAdapters ? { salesAdapters } : {}),
  ...(providerEnv?.SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON
    ? {
        salesAllowedWhatsappUserIds: new Set(providerEnv.SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON),
      }
    : {}),
  ...(providerEnv?.SALES_TEST_FIRST_CONTACT_SINCE
    ? { salesFirstContactSince: providerEnv.SALES_TEST_FIRST_CONTACT_SINCE }
    : {}),
  ...(mediaAdapters ? { createMediaAdapters: mediaAdapters } : {}),
  ...(notificationAdapter ? { createNotificationAdapter: notificationAdapter } : {}),
  ...(webPush ? { webPush } : {}),
  ...(providerEnv
    ? {
        whatsappChannel: {
          metaAccessToken: providerEnv.META_WHATSAPP_ACCESS_TOKEN,
          graphApiVersion: providerEnv.META_GRAPH_API_VERSION,
          ...(kapsoEnv ? { kapsoProxyBaseUrl: kapsoEnv.KAPSO_PROXY_BASE_URL } : {}),
        },
      }
    : {}),
  ...(invitationEmailAdapter ? { invitationEmailAdapter } : {}),
  ...(ownerNoticeEmailSender ? { ownerNoticeEmailSender } : {}),
  ...(accessEmailService
    ? { accessEmails: { service: accessEmailService, verifier: neonAuthWebhookVerifier } }
    : {}),
  ...(kapsoEnv
    ? {
        kapsoKeyEncryptionKey: kapsoEnv.KAPSO_KEY_ENCRYPTION_KEY,
        kapsoWebhookUrl: kapsoEnv.KAPSO_WEBHOOK_URL,
      }
    : {}),
  ...(googleCalendar ? { googleCalendar } : {}),
  ...(billingConfig && stripeClient ? { billingConfig, stripeClient, billingAlertEmail } : {}),
  billingEnabled: env.BILLING_ENABLED,
  operationalAlerts,
});

try {
  await app.listen({ host: env.HOST, port: env.PORT });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
