import { buildApp } from './app.js';
import { parseEnv, parseSalesProviderEnv } from './config/env.js';
import { createMetaWhatsAppSender } from './sales/meta.js';
import { createOpenAISalesDecider } from './sales/openai.js';

const env = parseEnv();
const providerEnv = env.SALES_WORKER_ENABLED ? parseSalesProviderEnv() : null;
const salesAdapters = providerEnv
  ? {
      decide: createOpenAISalesDecider({
        apiKey: providerEnv.OPENAI_API_KEY,
        model: providerEnv.OPENAI_MODEL,
      }),
      sendWhatsAppText: createMetaWhatsAppSender({
        accessToken: providerEnv.META_WHATSAPP_ACCESS_TOKEN,
        graphApiVersion: providerEnv.META_GRAPH_API_VERSION,
      }),
    }
  : null;

const app = await buildApp({
  databaseUrl: env.DATABASE_URL,
  neonAuthBaseUrl: env.NEON_AUTH_BASE_URL,
  authCookieSecret: env.NEON_AUTH_COOKIE_SECRET,
  webOrigin: env.WEB_ORIGIN,
  metaAppSecret: env.META_APP_SECRET,
  metaWebhookVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN,
  ...(salesAdapters ? { salesAdapters } : {}),
});

try {
  await app.listen({ host: '0.0.0.0', port: env.PORT });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
