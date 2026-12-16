import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import { assistantObjectiveIssue } from './assistant.js';
import {
  catalogAvailable,
  publishCatalogSchema,
  type CatalogAvailability,
} from './assistant-catalog.js';
import {
  catalogInterpretSchema,
  chargedByFromOwnerText,
  priceFromOwnerText,
  readCatalogExample,
  type CatalogInterpret,
} from './assistant-catalog-interpret.js';
import { reportedUsage, runMeteredAiCall } from './ai-usage.js';
import { CONFIGURATOR_MODEL, type ConfiguratorProvider } from './assistant-configurator.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

type CatalogRouteOptions = CatalogAvailability & {
  /** O mesmo cliente de IA da configuradora; ausente desliga só a leitura automática. */
  assistantConfiguratorProvider?: ConfiguratorProvider;
};

const emptyQuery = z.object({}).strict();
const interpretInput = z.object({ text: z.string().trim().min(1).max(500) }).strict();
const interpretTimeoutMs = 8_000;
const rollbackInput = z
  .object({
    expectedVersion: z.number().int().min(1).max(2147483646),
    restoreVersion: z.number().int().min(1).max(2147483646),
    confirmed: z.literal(true),
  })
  .strict();

export function registerAssistantCatalogRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  availability: CatalogRouteOptions,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });
  const disabled = { status: 404, body: { error: 'assistant_catalog_disabled' } };
  const forbidden = { status: 403, body: { error: 'missing_permission' } };
  const canRead = (actor: TenantActor) => {
    if (!catalogAvailable(availability)) return disabled;
    return actor.scope === 'TENANT' ? null : forbidden;
  };
  const canWrite = (actor: TenantActor) => {
    if (!catalogAvailable(availability)) return disabled;
    return actor.scope === 'TENANT' && actor.tenant.role === 'OWNER' ? null : forbidden;
  };

  /**
   * Pede a leitura ao modelo, com medição e limite de uso de IA da empresa
   * como as outras chamadas da configuradora. Devolve `null` para qualquer
   * falha, demora ou limite atingido: a rota cai no interpretador local.
   */
  async function interpretWithModel(
    tenantId: string,
    text: string,
  ): Promise<CatalogInterpret | null> {
    const provider = availability.assistantConfiguratorProvider;
    const interpretService = provider?.interpretService?.bind(provider);
    if (!interpretService) return null;
    const signal = AbortSignal.timeout(interpretTimeoutMs);
    try {
      const result = await runMeteredAiCall({
        database,
        tenantId,
        source: 'CONFIGURATOR_TEXT',
        model: provider?.configureModel ?? CONFIGURATOR_MODEL,
        signal,
        run: async (reportUsage) => {
          const answer = await interpretService({ text, signal });
          reportUsage(reportedUsage(answer));
          return answer;
        },
      });
      const parsed = catalogInterpretSchema.safeParse(result?.output);
      if (!parsed.success) return null;
      // Regra inviolável: o preço só sai da frase escrita pelo dono.
      return {
        ...parsed.data,
        priceCents: priceFromOwnerText(text, parsed.data.priceCents),
        chargedBy: chargedByFromOwnerText(text, parsed.data.chargedBy),
      };
    } catch {
      return null;
    }
  }

  app.post(
    '/api/settings/assistant/catalog/interpret',
    tenantRoute({
      // Só quem pode salvar o serviço gasta IA para preenchê-lo.
      gate: canWrite,
      query: emptyQuery,
      body: interpretInput,
      invalid: 'invalid_catalog_interpret',
      handle: async ({ actor, body }) => {
        const fromModel = await interpretWithModel(actor.tenant.id, body.text);
        if (fromModel) return { ...fromModel, source: 'ai' as const };
        const local = readCatalogExample(body.text);
        return {
          name: local?.name ?? '',
          type: local?.type ?? ('SERVICE' as const),
          priceCents: local ? priceFromOwnerText(body.text, local.priceCents) : null,
          chargedBy: local?.chargedBy ?? '',
          source: 'fallback' as const,
        };
      },
    }),
  );
  app.get(
    '/api/settings/assistant/catalog',
    tenantRoute({
      gate: canRead,
      query: emptyQuery,
      invalid: 'invalid_catalog_query',
      handle: async ({ actor }) => {
        const catalog = await database.getAssistantCatalog(actor.authSubject, actor.tenant.id);
        if (catalog.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        return {
          version: catalog.version,
          entries: catalog.entries,
          history: catalog.history,
          canEdit: actor.tenant.role === 'OWNER',
        };
      },
    }),
  );
  app.post(
    '/api/settings/assistant/catalog/rollback',
    tenantRoute({
      gate: canWrite,
      query: emptyQuery,
      body: rollbackInput,
      invalid: 'invalid_catalog_rollback',
      handle: async ({ request, actor, body }) => {
        const saved = await database.restoreAssistantCatalog(
          actor.authSubject,
          actor.tenant.id,
          body.expectedVersion,
          body.restoreVersion,
          request.id,
        );
        if (saved.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (saved.status === 'conflict')
          throw new TenantRouteError(409, {
            error: 'assistant_catalog_conflict',
            ...('reason' in saved &&
            saved.reason === 'integrated_configuration_requires_joint_publication'
              ? {
                  message:
                    'Edite os serviços no rascunho e publique a configuração completa junto do perfil.',
                }
              : {}),
          });
        return { version: saved.version, entries: saved.entries };
      },
    }),
  );
  app.put(
    '/api/settings/assistant/catalog',
    tenantRoute({
      gate: canWrite,
      query: emptyQuery,
      body: publishCatalogSchema,
      invalid: 'invalid_assistant_catalog',
      handle: async ({ request, actor, body }) => {
        // A catalog contains factual names/prices, never free-form instructions.
        if (body.entries.some((entry) => assistantObjectiveIssue(entry.name)))
          throw new TenantRouteError(400, { error: 'invalid_assistant_catalog' });
        const saved = await database.publishAssistantCatalog(
          actor.authSubject,
          actor.tenant.id,
          body.expectedVersion,
          body.entries,
          request.id,
        );
        if (saved.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (saved.status === 'conflict')
          throw new TenantRouteError(409, {
            error: 'assistant_catalog_conflict',
            ...('reason' in saved &&
            saved.reason === 'integrated_configuration_requires_joint_publication'
              ? {
                  message:
                    'Edite os serviços no rascunho e publique a configuração completa junto do perfil.',
                }
              : {}),
          });
        return { version: saved.version, entries: saved.entries };
      },
    }),
  );
}
