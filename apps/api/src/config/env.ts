import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  DATABASE_URL: z.string().min(1),
  NEON_AUTH_BASE_URL: z.string().url(),
  NEON_AUTH_COOKIE_SECRET: z.string().min(32),
  AUTH_COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  WEB_ORIGIN: z.string().url(),
  META_APP_SECRET: z.string().min(1),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1),
  SALES_WORKER_ENABLED: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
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

const salesProviderEnvSchema = z
  .object({
    OPENAI_API_KEY: z.string().min(1),
    OPENAI_MODEL: z.string().min(1).default('gpt-5.6-luna'),
    META_WHATSAPP_ACCESS_TOKEN: z.string().min(1),
    META_GRAPH_API_VERSION: z
      .string()
      .regex(/^v\d+\.\d+$/)
      .default('v26.0'),
    META_WHATSAPP_PHONE_NUMBER_ID: z.string().min(1),
    META_NOTIFICATION_TEMPLATE_NAME: z.string().min(1),
    META_NOTIFICATION_TEMPLATE_LANGUAGE: z.string().min(1).default('pt_BR'),
    META_NOTIFICATION_RECIPIENTS_JSON: notificationRecipientsSchema,
    OPENAI_TRANSCRIPTION_MODEL: z.string().min(1).default('gpt-4o-mini-transcribe'),
    R2_ACCOUNT_ID: z.string().min(1),
    R2_ACCESS_KEY_ID: z.string().min(1),
    R2_SECRET_ACCESS_KEY: z.string().min(1),
    R2_BUCKET: z.string().min(1),
    R2_ENDPOINT: z.string().url(),
  })
  .superRefine((value, context) => {
    const endpoint = new URL(value.R2_ENDPOINT);
    if (
      endpoint.protocol !== 'https:' ||
      endpoint.hostname !== `${value.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`
    ) {
      context.addIssue({
        code: 'custom',
        path: ['R2_ENDPOINT'],
        message: 'R2 endpoint does not match the configured Cloudflare account',
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;
export type InviteEmailEnv = z.infer<typeof inviteEmailEnvSchema>;
export type SalesProviderEnv = z.infer<typeof salesProviderEnvSchema>;

export function parseEnv(input: NodeJS.ProcessEnv = process.env): AppEnv {
  return envSchema.parse(input);
}

export function parseSalesProviderEnv(input: NodeJS.ProcessEnv = process.env): SalesProviderEnv {
  return salesProviderEnvSchema.parse(input);
}

export function parseInviteEmailEnv(input: NodeJS.ProcessEnv = process.env): InviteEmailEnv | null {
  const apiKey = input.RESEND_API_KEY?.trim();
  const from = input.RESEND_FROM?.trim();
  if (!apiKey && !from) return null;
  return inviteEmailEnvSchema.parse({ RESEND_API_KEY: apiKey, RESEND_FROM: from });
}
