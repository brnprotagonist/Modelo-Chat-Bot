import { z } from 'zod';
import { parseEncryptionKey } from '../kapso/crypto.js';

const envSchema = z.object({
  CRM_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default('0.0.0.0'),
  DATABASE_URL: z.string().min(1),
  // Cinco conexões bastam para o painel e o worker comercial; qualquer conexão
  // ociosa a mais é estado que o Neon precisa manter enquanto está acordado.
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),
  // Below Neon's 5-minute scale to zero: the pool closes an idle connection
  // before the suspended compute drops it.
  DATABASE_POOL_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(240_000),
  BACKUP_STATUS_FILE: z.string().min(1).optional(),
  NEON_AUTH_BASE_URL: z.string().url(),
  NEON_AUTH_COOKIE_SECRET: z.string().min(32),
  AUTH_COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  WEB_ORIGIN: z.string().url(),
  // Origens antigas aceitas durante a migração de domínio (lista separada por
  // vírgulas). O CORS e a checagem de Origin aceitam WEB_ORIGIN mais estas.
  // Só http(s): uma URL de outro esquema (ftp:, file:, ...) tem origem "null"
  // e nunca casaria com um Origin de navegador — melhor falhar na subida.
  ADDITIONAL_WEB_ORIGINS: z.preprocess(
    (value) =>
      typeof value === 'string'
        ? value
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean)
        : value,
    z
      .array(
        z
          .string()
          .url()
          .refine((value) => {
            const protocol = new URL(value).protocol;
            return protocol === 'http:' || protocol === 'https:';
          }, 'ADDITIONAL_WEB_ORIGINS entries must be http(s) URLs'),
      )
      .optional(),
  ),
  META_APP_SECRET: z.string().min(1),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1),
  ASSISTANT_SIMULATION_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  ASSISTANT_CATALOG_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  ASSISTANT_DRAFT_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  ASSISTANT_CONFIGURATOR_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  SALES_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  BILLING_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  // Orçamento mensal de IA da chave da Vercel AI Gateway, em dólares. Sem ele o
  // painel da plataforma não alerta e diz que o orçamento não está configurado.
  AI_MONTHLY_BUDGET_USD: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.coerce.number().positive().optional(),
  ),
  KAPSO_KEY_ENCRYPTION_KEY: z.string().min(1).optional(),
  KAPSO_WEBHOOK_URL: z.string().url().optional(),
  GOOGLE_CALENDAR_CLIENT_ID: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  GOOGLE_CALENDAR_CLIENT_SECRET: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
  KAPSO_MONTHLY_MESSAGE_LIMIT: z.coerce.number().int().positive().default(2000),
  PLATFORM_ALERT_EMAIL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().email().optional(),
  ),
  PANEL_PUBLIC_URL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional(),
  ),
  PULSO_SUPPORT_WHATSAPP_URL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().optional(),
  ),
});

const kapsoEnvSchema = z.object({
  KAPSO_KEY_ENCRYPTION_KEY: z
    .string()
    .min(1)
    .refine((value) => {
      try {
        parseEncryptionKey(value);
        return true;
      } catch {
        return false;
      }
    }, 'KAPSO_KEY_ENCRYPTION_KEY must be 32 bytes encoded as base64 or hex'),
  KAPSO_WEBHOOK_URL: z.string().url(),
  KAPSO_PROXY_BASE_URL: z.string().url().default('https://api.kapso.ai/meta/whatsapp/v24.0'),
});

const inviteEmailEnvSchema = z.object({
  RESEND_API_KEY: z.string().min(1),
  RESEND_FROM: z.string().min(1),
});

const notificationPhoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[1-9]\d{7,14}$/)
  .transform((value) => value.replace(/^\+/, ''));

const notificationRecipientsSchema = z
  .string()
  .min(1)
  .transform((value, context) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      context.addIssue({ code: 'custom', message: 'invalid notification recipients JSON' });
      return z.NEVER;
    }
  })
  .pipe(z.record(z.string().min(1), notificationPhoneSchema))
  .refine(
    (recipients) => Object.keys(recipients).length > 0,
    'at least one notification recipient is required',
  );

const testAllowedWhatsappUserIdsSchema = z
  .string()
  .min(1)
  .transform((value, context) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      context.addIssue({ code: 'custom', message: 'invalid test WhatsApp allowlist JSON' });
      return z.NEVER;
    }
  })
  .pipe(z.array(notificationPhoneSchema).min(1).max(5));

const notificationEnvSchema = z.object({
  META_NOTIFICATION_TEMPLATE_NAME: z.string().min(1),
  META_NOTIFICATION_TEMPLATE_LANGUAGE: z.string().min(1).default('pt_BR'),
  META_NOTIFICATION_RECIPIENTS_JSON: notificationRecipientsSchema,
});

const salesProviderEnvSchema = z
  .object({
    AI_GATEWAY_API_KEY: z.string().min(1),
    AI_GATEWAY_BASE_URL: z.string().url().default('https://ai-gateway.vercel.sh/v1'),
    AI_GATEWAY_MODEL: z.string().min(1).default('openai/gpt-5.6-luna'),
    AI_GATEWAY_TRANSCRIPTION_MODEL: z.string().min(1).default('google/gemini-3.5-transcribe'),
    SALES_AGENT_RUNTIME: z.enum(['legacy', 'eve']).default('legacy'),
    ALLOW_AGENTIC_SALES_RUNTIME: z.enum(['0', '1']).default('0'),
    EVE_AGENT_URL: z.string().url().default('http://127.0.0.1:3002'),
    EVE_AGENT_BASIC_USERNAME: z.string().min(1).default('pulso-api'),
    EVE_AGENT_BASIC_PASSWORD: z.string().min(16).optional(),
    SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON: testAllowedWhatsappUserIdsSchema.optional(),
    SALES_TEST_FIRST_CONTACT_SINCE: z
      .string()
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .optional(),
    META_WHATSAPP_ACCESS_TOKEN: z.string().min(1),
    META_GRAPH_API_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default('v26.0'),
    META_WHATSAPP_PHONE_NUMBER_ID: z.string().min(1),
    OBJECT_STORAGE_ACCESS_KEY_ID: z.string().min(1),
    OBJECT_STORAGE_SECRET_ACCESS_KEY: z.string().min(1),
    OBJECT_STORAGE_BUCKET: z.string().min(1),
    OBJECT_STORAGE_REGION: z.string().min(1),
    OBJECT_STORAGE_ENDPOINT: z.string().url(),
  })
  .superRefine((value, context) => {
    if (value.SALES_TEST_FIRST_CONTACT_SINCE && !value.SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON) {
      context.addIssue({
        code: 'custom',
        path: ['SALES_TEST_FIRST_CONTACT_SINCE'],
        message: 'first-contact test mode requires the controlled WhatsApp allowlist',
      });
    }
    if (
      value.SALES_AGENT_RUNTIME === 'eve' &&
      value.ALLOW_AGENTIC_SALES_RUNTIME === '1' &&
      !value.EVE_AGENT_BASIC_PASSWORD
    ) {
      context.addIssue({
        code: 'custom',
        path: ['EVE_AGENT_BASIC_PASSWORD'],
        message: 'EVE_AGENT_BASIC_PASSWORD is required when SALES_AGENT_RUNTIME=eve',
      });
    }
    if (new URL(value.OBJECT_STORAGE_ENDPOINT).protocol !== 'https:') {
      context.addIssue({
        code: 'custom',
        path: ['OBJECT_STORAGE_ENDPOINT'],
        message: 'object storage endpoint must use HTTPS',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;
export type KapsoEnv = z.infer<typeof kapsoEnvSchema>;
export type InviteEmailEnv = z.infer<typeof inviteEmailEnvSchema>;
export type SalesProviderEnv = z.infer<typeof salesProviderEnvSchema>;
export type NotificationEnv = z.infer<typeof notificationEnvSchema>;

const amploPayEnvSchema = z.object({
  AMPLOPAY_BASE_URL: z.string().url().default('https://app.amplopay.com/api/v1'),
  AMPLOPAY_PUBLIC_KEY: z.string().min(1),
  AMPLOPAY_SECRET_KEY: z.string().min(1),
  AMPLOPAY_WEBHOOK_TOKEN: z.string().min(8),
  AMPLOPAY_PLAN_ID: z.string().trim().min(1).max(120),
  AMPLOPAY_PLAN_PRICE_CENTS: z.coerce.number().int().positive(),
  AMPLOPAY_CARD_CHECKOUT_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  AMPLOPAY_CALLBACK_URL: z.string().url().optional(),
  PLATFORM_ALERT_EMAIL: z.string().trim().email(),
});
export type AmploPayEnv = z.infer<typeof amploPayEnvSchema>;

export function parseAmploPayEnv(input: NodeJS.ProcessEnv = process.env): AmploPayEnv | null {
  const configured = [
    input.AMPLOPAY_PUBLIC_KEY,
    input.AMPLOPAY_SECRET_KEY,
    input.AMPLOPAY_WEBHOOK_TOKEN,
    input.AMPLOPAY_PLAN_ID,
    input.AMPLOPAY_PLAN_PRICE_CENTS,
    input.PLATFORM_ALERT_EMAIL,
  ].some((value) => value !== undefined && value.trim() !== '');
  if (!configured) return null;
  const callbackUrl = input.AMPLOPAY_CALLBACK_URL?.trim();
  return amploPayEnvSchema.parse({
    ...input,
    ...(callbackUrl
      ? { AMPLOPAY_CALLBACK_URL: callbackUrl }
      : { AMPLOPAY_CALLBACK_URL: undefined }),
  });
}

/** Com a cobrança ligada, todas as variáveis da AmploPay são obrigatórias. */
export function requireAmploPayEnv(
  billingEnabled: boolean,
  input: NodeJS.ProcessEnv = process.env,
): AmploPayEnv | null {
  if (!billingEnabled) return null;
  const env = parseAmploPayEnv(input);
  if (!env) {
    throw new Error(
      'BILLING_ENABLED=true requires AMPLOPAY_PUBLIC_KEY, AMPLOPAY_SECRET_KEY, ' +
        'AMPLOPAY_WEBHOOK_TOKEN, AMPLOPAY_PLAN_ID, AMPLOPAY_PLAN_PRICE_CENTS and ' +
        'PLATFORM_ALERT_EMAIL',
    );
  }
  return env;
}

const configuratorEnvSchema = z.object({
  ASSISTANT_CONFIGURATOR_API_KEY: z.string().min(1),
  ASSISTANT_CONFIGURATOR_BASE_URL: z.string().url().default('https://ai-gateway.vercel.sh/v1'),
  ASSISTANT_CONFIGURATOR_MODEL: z.literal('openai/gpt-6-luna').default('openai/gpt-6-luna'),
  ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL: z
    .literal('google/gemini-3.5-transcribe')
    .default('google/gemini-3.5-transcribe'),
});
export function parseConfiguratorEnv(input: NodeJS.ProcessEnv = process.env) {
  return configuratorEnvSchema.parse(input);
}

export function parseEnv(input: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(input);
}

/**
 * Flag exclusiva de teste para o leitor de site aceitar loopback/rede privada.
 * Em produção é impossível habilitar: fora de NODE_ENV=test, defini-la derruba a
 * inicialização em vez de relaxar o bloqueio de SSRF.
 */
export function siteReaderAllowPrivateNetwork(input: NodeJS.ProcessEnv = process.env): boolean {
  const value = input.ASSISTANT_SITE_READER_ALLOW_PRIVATE_NETWORK?.trim();
  if (!value || value === 'false') return false;
  if (value !== 'true' || input.NODE_ENV !== 'test')
    throw new Error(
      'ASSISTANT_SITE_READER_ALLOW_PRIVATE_NETWORK is a test-only flag and requires NODE_ENV=test',
    );
  return true;
}

export function parseSalesProviderEnv(input: NodeJS.ProcessEnv = process.env): SalesProviderEnv {
  return salesProviderEnvSchema.parse(input);
}

export function parseKapsoEnv(input: NodeJS.ProcessEnv = process.env): KapsoEnv | null {
  const key = input.KAPSO_KEY_ENCRYPTION_KEY?.trim();
  const webhookUrl = input.KAPSO_WEBHOOK_URL?.trim();
  if (!key && !webhookUrl) return null;
  return kapsoEnvSchema.parse({
    KAPSO_KEY_ENCRYPTION_KEY: key,
    KAPSO_WEBHOOK_URL: webhookUrl,
    KAPSO_PROXY_BASE_URL: input.KAPSO_PROXY_BASE_URL?.trim() || undefined,
  });
}

export function useAgenticSalesRuntime(
  requestedRuntime = process.env.SALES_AGENT_RUNTIME,
  explicitOptIn = process.env.ALLOW_AGENTIC_SALES_RUNTIME,
): boolean {
  return requestedRuntime === 'eve' && explicitOptIn === '1';
}

export function parseNotificationEnv(
  input: NodeJS.ProcessEnv = process.env,
): NotificationEnv | null {
  const template = input.META_NOTIFICATION_TEMPLATE_NAME?.trim();
  const recipients = input.META_NOTIFICATION_RECIPIENTS_JSON?.trim();
  if (!template && !recipients) return null;
  return notificationEnvSchema.parse({
    META_NOTIFICATION_TEMPLATE_NAME: template,
    META_NOTIFICATION_TEMPLATE_LANGUAGE:
      input.META_NOTIFICATION_TEMPLATE_LANGUAGE?.trim() || undefined,
    META_NOTIFICATION_RECIPIENTS_JSON: recipients,
  });
}

export function parseInviteEmailEnv(input: NodeJS.ProcessEnv = process.env): InviteEmailEnv | null {
  const apiKey = input.RESEND_API_KEY?.trim();
  const from = input.RESEND_FROM?.trim();
  if (!apiKey && !from) return null;
  return inviteEmailEnvSchema.parse({ RESEND_API_KEY: apiKey, RESEND_FROM: from });
}
