import { buildApp } from '../src/app.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL or DATABASE_URL is required');

let messageSequence = 0;
const app = await buildApp({
  databaseUrl,
  neonAuthBaseUrl: process.env.NEON_AUTH_BASE_URL ?? 'http://localhost:4010',
  authCookieSecret:
    process.env.NEON_AUTH_COOKIE_SECRET ?? 'e2e-cookie-secret-that-is-longer-than-32-bytes',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  metaAppSecret: process.env.META_APP_SECRET ?? 'e2e-meta-app-secret',
  metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? 'e2e-meta-verify-token',
  whatsappSender: async () => ({ messageId: `wamid.e2e.human.${++messageSequence}` }),
  logger: true,
});

await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3001) });
