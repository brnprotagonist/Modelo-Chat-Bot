import { randomBytes } from 'node:crypto';
import { buildApp } from '../apps/api/src/app.js';

const databaseUrl = process.env.DATABASE_URL;
const neonAuthBaseUrl = process.env.NEON_AUTH_BASE_URL;
if (!databaseUrl || !neonAuthBaseUrl) throw new Error('Database and Auth configuration required');

const app = await buildApp({
  databaseUrl,
  neonAuthBaseUrl,
  authCookieSecret: randomBytes(32).toString('hex'),
  webOrigin: 'http://127.0.0.1:5173',
  metaAppSecret: randomBytes(32).toString('hex'),
  metaWebhookVerifyToken: randomBytes(32).toString('hex'),
  dataLifecycleWorker: false,
  logger: false,
});

await app.listen({ host: '127.0.0.1', port: 3001 });
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close());
}
