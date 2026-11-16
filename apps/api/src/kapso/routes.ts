import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';
import type { KapsoClient } from './client.js';
import { createKapsoAccountService, type KapsoAccountService } from './accounts.js';
import { parseEncryptionKey } from './crypto.js';

type Database = ReturnType<typeof createDatabase>;

export type KapsoAccountRouteOptions = {
  database: Database;
  requirePlatformAdmin: (
    request: FastifyRequest,
    reply: FastifyReply,
  ) => Promise<{ id: string } | null>;
  client?: KapsoClient;
  keyEncryptionKey?: string;
  webhookUrl?: string;
};

const createSchema = z
  .object({
    label: z.string().trim().min(1).max(120),
    apiKey: z.string().trim().min(8).max(512),
  })
  .strict();

const accountIdSchema = z.object({ accountId: z.string().uuid() });

export function registerKapsoAccountRoutes(
  app: FastifyInstance,
  options: KapsoAccountRouteOptions,
) {
  let service: KapsoAccountService | null = null;
  if (options.client && options.keyEncryptionKey && options.webhookUrl) {
    service = createKapsoAccountService({
      database: options.database,
      client: options.client,
      encryptionKey: parseEncryptionKey(options.keyEncryptionKey),
      webhookUrl: options.webhookUrl,
    });
  }

  app.get('/api/platform/kapso-accounts', async (request, reply) => {
    const user = await options.requirePlatformAdmin(request, reply);
    if (!user) return;
    const accounts = await options.database.listKapsoAccounts(user.id);
    if (!accounts) return reply.code(403).send({ error: 'platform_admin_required' });
    return accounts;
  });

  app.post('/api/platform/kapso-accounts', async (request, reply) => {
    const user = await options.requirePlatformAdmin(request, reply);
    if (!user) return;
    if (!service) return reply.code(503).send({ error: 'kapso_not_configured' });
    const parsed = createSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_kapso_account' });

    const result = await service.createAccount(user.id, parsed.data);
    if (result.status !== 'ok') {
      if (result.status === 'invalid_key') {
        return reply.code(422).send({ error: 'kapso_key_invalid' });
      }
      if (result.status === 'number_connected') {
        return reply.code(409).send({ error: 'kapso_project_has_number' });
      }
      if (result.status === 'forbidden') {
        return reply.code(403).send({ error: 'platform_admin_required' });
      }
      return reply.code(502).send({ error: 'kapso_unavailable' });
    }
    return reply.code(201).send(result.account);
  });

  app.post('/api/platform/kapso-accounts/:accountId/disable', async (request, reply) => {
    const user = await options.requirePlatformAdmin(request, reply);
    if (!user) return;
    const parsed = accountIdSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(404).send({ error: 'kapso_account_not_found' });
    const result = await options.database.disableKapsoAccount(user.id, parsed.data.accountId);
    if (result === 'not_found') {
      return reply.code(404).send({ error: 'kapso_account_not_found' });
    }
    if (result === 'in_use') {
      return reply.code(409).send({ error: 'kapso_account_in_use' });
    }
    return { status: 'disabled' };
  });

  app.post('/api/platform/kapso-accounts/:accountId/release', async (request, reply) => {
    const user = await options.requirePlatformAdmin(request, reply);
    if (!user) return;
    if (!service) return reply.code(503).send({ error: 'kapso_not_configured' });
    const parsed = accountIdSchema.safeParse(request.params);
    if (!parsed.success) return reply.code(404).send({ error: 'kapso_account_not_found' });
    const result = await service.releaseAccount(user.id, parsed.data.accountId);
    if (result === 'not_found') {
      return reply.code(404).send({ error: 'kapso_account_not_found' });
    }
    if (result === 'conflict') {
      return reply.code(409).send({ error: 'kapso_account_not_in_use' });
    }
    if (result === 'kapso_error') {
      return reply.code(502).send({ error: 'kapso_unavailable' });
    }
    return { status: 'available' };
  });
}
