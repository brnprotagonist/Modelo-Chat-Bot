import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';

const env = parseEnv();
const app = await buildApp({
  databaseUrl: env.DATABASE_URL,
  neonAuthBaseUrl: env.NEON_AUTH_BASE_URL,
  authCookieSecret: env.NEON_AUTH_COOKIE_SECRET,
  webOrigin: env.WEB_ORIGIN,
  metaAppSecret: env.META_APP_SECRET,
  metaWebhookVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN,
});

try {
  await app.listen({ host: '0.0.0.0', port: env.PORT });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
