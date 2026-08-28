import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import { createDatabase } from '@pulso/database';
import { getAuthenticatedUser, proxyNeonAuth } from './auth/neon.js';

export type BuildAppOptions = {
  databaseUrl: string;
  neonAuthBaseUrl: string;
  authCookieSecret: string;
  webOrigin: string;
};

export async function buildApp(options: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const database = createDatabase(options.databaseUrl);
  const authConfig = { baseUrl: options.neonAuthBaseUrl, cookieSecret: options.authCookieSecret };

  await app.register(cors, { origin: options.webOrigin, credentials: true });

  app.get('/health', async () => ({ status: 'ok' as const }));
  app.get('/readiness', async (_request, reply) => {
    try {
      if (!(await database.ready())) throw new Error('database unavailable');
      return { status: 'ready' as const, database: 'ok' as const };
    } catch {
      return reply.code(503).send({ status: 'not-ready', database: 'error' });
    }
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

  app.get('/api/me', async (request, reply) => {
    const user = await getAuthenticatedUser(request, reply, authConfig);
    if (!user) return reply.code(401).send({ error: 'unauthenticated' });

    const tenant = await database.resolveTenantForAuthSubject(user.id);
    if (!tenant) return reply.code(403).send({ error: 'no_membership' });

    return { user, tenant };
  });

  app.addHook('onClose', async () => database.close());
  return app;
}
