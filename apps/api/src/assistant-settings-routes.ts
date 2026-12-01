import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { missingMandatoryAssistantQuestions, type createDatabase } from '@pulso/database';
import { assistantDraftSchema, assistantObjectiveIssue } from './assistant.js';
import {
  simulateAssistantTurn,
  simulationSchema,
  type SimulationDecider,
} from './assistant-simulation.js';
import { AiUsageLimitError, runMeteredAiCall } from './ai-usage.js';
import { RejectedDecisionError } from './sales/decision.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const emptyQuery = z.object({}).strict();
const profilePublishSchema = z
  .object({
    expectedVersion: z.number().int().min(0).max(2147483646),
    draftRevision: z.number().int().min(1).max(2147483646),
    confirmed: z.literal(true),
    configuratorRevision: z.number().int().min(0).optional(),
    reviewedMissingFields: z.literal(true).optional(),
  })
  .strict();
const profileRollbackSchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(2147483646),
    restoreVersion: z.number().int().min(1).max(2147483646),
    confirmed: z.literal(true),
  })
  .strict();
const suggestionSchema = z
  .object({
    instructionsText: z.string().trim().min(1).max(2000),
  })
  .strict();

type PublicationBody = {
  expectedVersion: number;
  draftRevision?: number;
  restoreVersion?: number;
  confirmed: true;
  configuratorRevision?: number;
  reviewedMissingFields?: true;
};

export function registerAssistantSettingsRoutes(
  app: FastifyInstance,
  input: {
    database: ReturnType<typeof createDatabase>;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
    draftEnabled: boolean;
    catalogEnabled: boolean;
    configuratorEnabled: boolean;
    simulationEnabled: boolean;
    simulationDecider: SimulationDecider | undefined;
  },
) {
  const tenantRoute = createTenantRoute({ resolveActor: input.resolveActor });
  const ownerGate = (actor: TenantActor) =>
    actor.scope === 'TENANT' && actor.tenant.role === 'OWNER'
      ? null
      : { status: 403, body: { error: 'missing_permission' } };

  app.get(
    '/api/settings/assistant',
    tenantRoute({
      handle: async ({ request, actor }) => {
        if (!input.draftEnabled) return { enabled: false, canEdit: false, draft: null };
        if (actor.scope !== 'TENANT')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (Object.keys(request.query as object).length)
          throw new TenantRouteError(400, { error: 'invalid_assistant_query' });
        const result = await input.database.getAssistantDraft(actor.authSubject, actor.tenant.id);
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        const profilePublishingEnabled = input.catalogEnabled;
        // Perfil publicado e sugestões não dependem do rascunho: carregam juntos.
        const [published, suggestions] = await Promise.all([
          profilePublishingEnabled
            ? input.database.getPublishedAssistantProfile(actor.authSubject, actor.tenant.id)
            : Promise.resolve(null),
          input.database.listAssistantSuggestions(actor.authSubject, actor.tenant.id),
        ]);
        const source = result.draft ?? (published?.status === 'ok' ? published.profile : null);
        return {
          enabled: true,
          canEdit: result.canEdit,
          draft: result.draft,
          publishedProfile: published?.status === 'ok' ? published.profile : null,
          publishedVersion: published?.status === 'ok' ? published.version : 0,
          publishedHistory: published?.status === 'ok' ? published.history : [],
          suggestions,
          missingAssistantQuestions: missingMandatoryAssistantQuestions({
            companyName: actor.tenant.name,
            assistantName: source?.assistantName ?? null,
            objectiveText: source?.objectiveText ?? null,
            configuration: source?.companyConfiguration ?? null,
          }),
          capabilities: {
            ...(input.configuratorEnabled ? { configurator: result.canEdit } : {}),
            simulation:
              result.canEdit &&
              input.simulationEnabled === true &&
              Boolean(input.simulationDecider),
            publishing: result.canEdit && profilePublishingEnabled,
          },
        };
      },
    }),
  );
  for (const action of ['publish', 'rollback'] as const) {
    app.post(
      `/api/settings/assistant/${action}`,
      tenantRoute({
        gate: (actor) => {
          if (!input.draftEnabled || !input.catalogEnabled)
            return { status: 404, body: { error: 'assistant_profile_disabled' } };
          return ownerGate(actor);
        },
        body: (action === 'publish'
          ? profilePublishSchema
          : profileRollbackSchema) as z.ZodType<PublicationBody>,
        query: emptyQuery,
        invalid: 'invalid_assistant_publication',
        handle: async ({ request, actor, body }) => {
          if (action === 'publish' && input.configuratorEnabled) {
            const session = await input.database.getConfiguratorSession(
              actor.authSubject,
              actor.tenant.id,
            );
            if (
              body.configuratorRevision !== session.revision ||
              body.reviewedMissingFields !== true
            ) {
              throw new TenantRouteError(409, {
                error: 'configurator_review_required',
                message:
                  'Revise o resumo e as pendências atuais da configuradora antes de publicar.',
              });
            }
          }
          const result = await input.database.publishAssistantProfile(
            actor.authSubject,
            actor.tenant.id,
            body.expectedVersion,
            action === 'publish' ? (body.draftRevision ?? null) : null,
            action === 'rollback' ? (body.restoreVersion ?? null) : null,
            request.id,
            action === 'publish' && input.configuratorEnabled
              ? body.configuratorRevision
              : undefined,
          );
          if (result.status === 'forbidden')
            throw new TenantRouteError(403, { error: 'missing_permission' });
          if (result.status === 'incomplete')
            throw new TenantRouteError(409, {
              error: 'assistant_incomplete',
              message: 'Responda as perguntas obrigatórias do Meu Assistente antes de publicar.',
              missing: result.missing,
            });
          if (result.status === 'conflict')
            throw new TenantRouteError(409, { error: 'assistant_publication_conflict' });
          return { version: result.version };
        },
      }),
    );
  }
  app.post(
    '/api/settings/assistant/simulations',
    tenantRoute({
      gate: (actor) => {
        if (!input.draftEnabled || !input.simulationEnabled)
          return { status: 404, body: { error: 'simulation_disabled' } };
        const blocked = ownerGate(actor);
        if (blocked) return blocked;
        if (!input.simulationDecider)
          return {
            status: 503,
            body: {
              error: 'simulation_unavailable',
              message: 'O provedor de IA para testes ainda não está disponível.',
            },
          };
        return null;
      },
      body: simulationSchema,
      query: emptyQuery,
      invalid: {
        error: 'invalid_simulation',
        message:
          'Use a revisão salva e até 20 mensagens alternadas, de até 1000 caracteres, terminando com a mensagem do cliente.',
      },
      handle: async ({ request, actor, body }) => {
        const reservation = await input.database.reserveAssistantSimulation(
          actor.authSubject,
          actor.tenant.id,
          body.revision,
        );
        if (reservation.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (reservation.status === 'stale')
          throw new TenantRouteError(409, {
            error: 'assistant_draft_conflict',
            message: 'Salve e recarregue o rascunho atual antes de testar.',
          });
        if (reservation.status === 'limited')
          throw new TenantRouteError(
            429,
            {
              error: 'simulation_limit',
              message: 'Aguarde o teste atual ou a renovação do limite de 30 testes por hora.',
            },
            { 'Retry-After': '120' },
          );
        const simulationDecider = input.simulationDecider!;
        let outcome: 'SUCCESS' | 'REJECTED' | 'FAILED' | 'STALE' = 'FAILED';
        let releaseLease = true;
        try {
          const simulationAbort = new AbortController();
          const tenantSettings = await input.database.getTenantSettings(
            actor.authSubject,
            actor.tenant.id,
            actor.scope,
          );
          const pix =
            tenantSettings.paymentMethods.find((method) => method.isDefault) ??
            tenantSettings.paymentMethods[0] ??
            null;
          const simulation = await simulateAssistantTurn({
            onTimeout: () => simulationAbort.abort(),
            tenant: actor.tenant,
            draft: {
              ...reservation.draft,
              companyConfiguration: input.catalogEnabled
                ? reservation.draft.companyConfiguration
                : null,
            },
            playbook: reservation.playbook,
            approvedCatalog: input.catalogEnabled ? (reservation.catalog?.entries ?? []) : [],
            messages: body.messages,
            agenda: {
              database: input.database,
              paymentPix: pix
                ? {
                    label: pix.label,
                    keyType: pix.pixKeyType,
                    key: pix.pixKey,
                    recipientName: pix.recipientName,
                  }
                : null,
            },
            decider: {
              ...simulationDecider,
              decide: (context) =>
                runMeteredAiCall({
                  database: input.database,
                  tenantId: actor.tenant.id,
                  source: 'SIMULATION',
                  signal: simulationAbort.signal,
                  model: simulationDecider.model ?? 'unreported:simulation',
                  run: (reportUsage) => simulationDecider.decide(context, { onUsage: reportUsage }),
                }),
            },
          });
          const current = await input.database.getAssistantDraft(
            actor.authSubject,
            actor.tenant.id,
          );
          if (current.status !== 'ok' || !current.canEdit)
            throw new TenantRouteError(403, { error: 'missing_permission' });
          if (current.draft?.revision !== body.revision) {
            outcome = 'STALE';
            throw new TenantRouteError(409, {
              error: 'assistant_draft_conflict',
              message: 'O rascunho mudou durante o teste. Recarregue a revisão e teste novamente.',
            });
          }
          outcome = 'SUCCESS';
          return {
            replyParts: simulation.replyParts,
            // Avisos do que o WhatsApp faria e não aparece na conversa de teste.
            notices: simulation.notices,
            revision: body.revision,
            remaining: reservation.remaining,
            model: simulationDecider.model ?? 'current-sales-model',
          };
        } catch (error) {
          if (error instanceof AiUsageLimitError)
            throw new TenantRouteError(429, {
              error: 'ai_usage_limit',
              message:
                'O limite mensal de consultas de IA foi atingido. O proprietário pode revisar o limite nas configurações da empresa.',
            });
          // Route failures raised after the simulation must keep their status.
          if (error instanceof TenantRouteError) throw error;
          // A timeout cannot cancel every provider adapter. Keep its lease until it
          // expires instead of immediately allowing another expensive inference.
          if (error instanceof Error && error.message === 'simulation_timeout')
            releaseLease = false;
          request.log.warn(
            {
              event: 'assistant_simulation_failed',
              reason:
                error instanceof RejectedDecisionError
                  ? error.message
                  : 'provider_or_validation_failed',
            },
            'Assistant simulation failed safely',
          );
          if (
            error instanceof Error &&
            (error.message === 'simulation_external_action_rejected' ||
              error instanceof RejectedDecisionError)
          )
            outcome = 'REJECTED';
          throw new TenantRouteError(503, {
            error: 'simulation_failed',
            message:
              'Não foi possível concluir um teste seguro agora. Nenhuma mensagem foi enviada a clientes. Tente novamente mais tarde.',
          });
        } finally {
          if (releaseLease)
            await input.database.finishAssistantSimulation(
              actor.authSubject,
              actor.tenant.id,
              reservation.runId,
              outcome,
            );
        }
      },
    }),
  );
  app.put(
    '/api/settings/assistant',
    tenantRoute({
      gate: (actor) => {
        if (!input.draftEnabled)
          return { status: 404, body: { error: 'assistant_draft_disabled' } };
        return ownerGate(actor);
      },
      body: assistantDraftSchema,
      query: emptyQuery,
      invalid: {
        error: 'invalid_assistant_draft',
        message:
          'Informe nome de 1 a 60 caracteres, uma das três personalidades, objetivo de 1 a 2000 caracteres e a revisão atual. Campos extras não são permitidos.',
      },
      handle: async ({ request, actor, body }) => {
        if (body.companyConfiguration && !input.catalogEnabled)
          throw new TenantRouteError(404, { error: 'assistant_company_configuration_disabled' });
        const issue = assistantObjectiveIssue(
          `${body.assistantName}. ${body.objectiveText}. ${body.instructionsText ?? ''}. ${body.companyConfiguration?.handoffRules ?? ''}`,
        );
        if (issue)
          throw new TenantRouteError(400, { error: 'invalid_assistant_draft', message: issue });
        const result = await input.database.saveAssistantDraft(
          actor.authSubject,
          actor.tenant.id,
          body,
          request.id,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, {
            error: 'assistant_draft_conflict',
            message:
              'O rascunho mudou em outra sessão. Recarregue a versão salva antes de tentar novamente.',
          });
        return {
          draft: result.draft,
          missingAssistantQuestions: missingMandatoryAssistantQuestions({
            companyName: actor.tenant.name,
            assistantName: result.draft.assistantName,
            objectiveText: result.draft.objectiveText,
            configuration: result.draft.companyConfiguration,
          }),
        };
      },
    }),
  );
  app.post(
    '/api/settings/assistant/suggestions',
    tenantRoute({
      gate: (actor) => {
        if (!input.draftEnabled)
          return { status: 404, body: { error: 'assistant_draft_disabled' } };
        return actor.scope === 'TENANT'
          ? null
          : { status: 403, body: { error: 'missing_permission' } };
      },
      body: suggestionSchema,
      query: emptyQuery,
      invalid: 'invalid_assistant_suggestion',
      handle: async ({ request, reply, actor, body }) => {
        const issue = assistantObjectiveIssue(body.instructionsText);
        if (issue)
          throw new TenantRouteError(400, {
            error: 'invalid_assistant_suggestion',
            message: issue,
          });
        const result = await input.database.suggestAssistantGuidance(
          actor.authSubject,
          actor.tenant.id,
          body.instructionsText,
          request.id,
        );
        if (result.status === 'limited')
          throw new TenantRouteError(429, { error: 'assistant_suggestion_limit' });
        return reply.code(201).send({ id: result.id, status: 'PENDING_REVIEW' });
      },
    }),
  );
}
