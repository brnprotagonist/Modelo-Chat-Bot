import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { AiUsageLimitError, reportedUsage, runMeteredAiCall } from './ai-usage.js';
import {
  applySiteResult,
  CONFIGURATOR_MODEL,
  configuratorStateFrom,
  type ConfiguratorProfileSource,
  type ConfiguratorProvider,
  type ConfiguratorState,
} from './assistant-configurator.js';
import {
  createSiteReader,
  SiteRejectedError,
  siteReaderMessages,
  type SiteReader,
} from './site-reader/index.js';

type Actor = {
  authSubject: string;
  scope: string;
  tenant: { id: string; name: string; role: string };
};
const revision = z.number().int().min(0).max(2147483646);
const bodySchema = z
  .object({ expectedRevision: revision, url: z.string().trim().min(3).max(500) })
  .strict();

export function registerAssistantSiteRoutes(
  app: FastifyInstance,
  input: {
    database: ReturnType<typeof createDatabase>;
    enabled: boolean;
    provider: ConfiguratorProvider | undefined;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<Actor | null>;
    reader?: SiteReader;
    /**
     * Somente testes (fixture do Playwright e testes de unidade): libera
     * loopback/rede privada. A produção nunca passa esta opção; a variável de
     * ambiente equivalente só é aceita com NODE_ENV=test (ver config/env.ts).
     */
    allowPrivateNetwork?: boolean;
  },
) {
  const endpoint = '/api/settings/assistant/configurator/site';
  const reader = input.reader ?? createSiteReader();
  async function owner(request: FastifyRequest, reply: FastifyReply) {
    const actor = await input.resolveActor(request, reply);
    if (!actor) return null;
    reply.header('Cache-Control', 'no-store');
    if (actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER') {
      reply.code(403).send({ error: 'missing_permission' });
      return null;
    }
    if (!input.enabled) {
      reply.code(404).send({ error: 'configurator_disabled' });
      return null;
    }
    if (Object.keys(request.query as object).length) {
      reply.code(400).send({ error: 'invalid_query' });
      return null;
    }
    return actor;
  }
  async function savedAssistant(actor: Actor): Promise<{
    draft: ConfiguratorProfileSource | null;
    published: ConfiguratorProfileSource | null;
  }> {
    const [draft, published] = await Promise.all([
      input.database.getAssistantDraft(actor.authSubject, actor.tenant.id),
      input.database.getPublishedAssistantProfile(actor.authSubject, actor.tenant.id),
    ]);
    if (draft.status === 'forbidden' || published.status === 'forbidden')
      throw new Error('configurator_forbidden');
    return {
      draft: draft.draft,
      published: published.status === 'ok' ? published.profile : null,
    };
  }
  function state(
    row: { revision: number; session: unknown; usage?: Record<string, unknown> },
    company: string,
    sources: Awaited<ReturnType<typeof savedAssistant>>,
  ): ConfiguratorState {
    return configuratorStateFrom(row, company, sources);
  }
  app.post(endpoint, async (request, reply) => {
    const actor = await owner(request, reply);
    if (!actor) return;
    const parsed = bodySchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: 'invalid_site',
        message: 'Informe o site da empresa, como https://suaempresa.com.br.',
      });
    if (!input.provider?.summarizeSite)
      return reply.code(503).send({
        error: 'provider_unavailable',
        message: 'A leitura do site está indisponível. Preencha a entrevista manualmente.',
      });
    const reserved = await input.database.reserveConfiguratorCall(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.expectedRevision,
      false,
    );
    if (reserved.status !== 'ok')
      return reply.code(reserved.status === 'conflict' ? 409 : 429).send({
        error: reserved.status,
        message:
          reserved.status === 'conflict'
            ? 'A conversa mudou em outra sessão. Revise antes de tentar ler o site.'
            : 'Limite de uso atingido ou chamada em andamento. Aguarde antes de tentar novamente.',
      });
    const signal = AbortSignal.timeout(40_000);
    try {
      const site = await reader({
        url: parsed.data.url,
        signal,
        allowPrivateNetwork: input.allowPrivateNetwork === true,
      });
      const sources = await savedAssistant(actor);
      const previous = state(reserved.current, actor.tenant.name, sources);
      const result = await runMeteredAiCall({
        database: input.database,
        tenantId: actor.tenant.id,
        source: 'CONFIGURATOR_TEXT',
        model: input.provider.configureModel ?? CONFIGURATOR_MODEL,
        signal,
        run: async (reportUsage) => {
          const result = await input.provider!.summarizeSite!({ site, signal });
          reportUsage(reportedUsage(result));
          return result;
        },
      });
      const next = applySiteResult(
        previous,
        result,
        { url: site.url, host: site.host, pagesRead: site.pages.length },
        actor.tenant.name,
      );
      const saved = await input.database.finishConfiguratorCall(
        actor.authSubject,
        actor.tenant.id,
        reserved.run,
        next,
        true,
      );
      if (!saved) return reply.code(409).send({ error: 'configurator_conflict' });
      return { ...next, revision: saved.revision };
    } catch (error) {
      try {
        await input.database.finishConfiguratorCall(
          actor.authSubject,
          actor.tenant.id,
          reserved.run,
          null,
          false,
        );
      } catch {
        return reply.code(403).send({ error: 'missing_permission' });
      }
      if (error instanceof SiteRejectedError)
        return reply.code(422).send({ error: error.code, message: error.message });
      if (error instanceof AiUsageLimitError)
        return reply.code(429).send({
          error: 'ai_usage_limit',
          message:
            'O limite mensal de consultas de IA foi atingido. Revise o limite nas configurações da empresa.',
        });
      if (signal.aborted)
        return reply.code(504).send({
          error: 'site_timeout',
          message: siteReaderMessages.timeout,
        });
      return reply.code(502).send({
        error: 'site_reader_failed',
        message:
          'Não conseguimos ler o site agora. Confira o endereço ou preencha a entrevista manualmente.',
      });
    }
  });
}
