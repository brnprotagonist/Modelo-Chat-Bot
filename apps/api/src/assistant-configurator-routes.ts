import { AiUsageLimitError, reportedUsage, runMeteredAiCall } from './ai-usage.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ActorScope, AgendaSettings, createDatabase } from '@pulso/database';
import {
  applyAgendaCapacityReply,
  applyConfiguratorResult,
  CONFIGURATOR_MODEL,
  configuratorStateFrom,
  type ConfiguratorProfileSource,
  type ConfiguratorProvider,
  type ConfiguratorState,
} from './assistant-configurator.js';
import {
  agendaCapacityFrom,
  agendaCapacityReply,
  resolveAgendaCapacity,
  type ConfiguratorAgendaContext,
} from './assistant-configurator-agenda.js';
import { publishedCatalogServices } from './integrations/agenda-settings.js';
import { audioDuration, MAX_AUDIO_BYTES } from './assistant-audio.js';

type Actor = {
  authSubject: string;
  scope: ActorScope;
  tenant: { id: string; name: string; role: string };
};
const revision = z.number().int().min(0).max(2147483646);
const messageSchema = z
  .object({ expectedRevision: revision, message: z.string().trim().min(1).max(2000) })
  .strict();
const audioSchema = z
  .object({
    mimeType: z.enum(['audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/mp4']),
    audioBase64: z
      .string()
      .min(4)
      .max(Math.ceil(MAX_AUDIO_BYTES / 3) * 4)
      .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
    durationSeconds: z.number().positive().max(120),
  })
  .strict();

export function registerConfiguratorRoutes(
  app: FastifyInstance,
  input: {
    database: ReturnType<typeof createDatabase>;
    enabled: boolean;
    provider: ConfiguratorProvider | undefined;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<Actor | null>;
  },
) {
  const endpoint = '/api/settings/assistant/configurator';
  const timings = new WeakMap<FastifyRequest, { start: number; last: number; values: string[] }>();
  app.addHook('onSend', async (request, reply, payload) => {
    const value = timings.get(request);
    if (value)
      reply.header(
        'Server-Timing',
        [...value.values, `total;dur=${(performance.now() - value.start).toFixed(1)}`].join(', '),
      );
    return payload;
  });
  function timing(request: FastifyRequest, reply: FastifyReply, phase: string) {
    const value = timings.get(request);
    if (!value) return;
    if (value.values.some((item) => item.startsWith(phase + ';'))) return;
    const now = performance.now();
    value.values.push(`${phase};dur=${(now - value.last).toFixed(1)}`);
    value.last = now;
    reply.header(
      'Server-Timing',
      [...value.values, `total;dur=${(now - value.start).toFixed(1)}`].join(', '),
    );
  }
  async function owner(request: FastifyRequest, reply: FastifyReply) {
    const start = performance.now();
    timings.set(request, { start, last: start, values: [] });
    const actor = await input.resolveActor(request, reply);
    timing(request, reply, 'auth');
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
  /**
   * O rascunho e o perfil publicado são a fonte do conteúdo já configurado.
   * Sem eles a configuradora começa a entrevista do zero; com eles ela revisa
   * só o que falta, sem apagar o assistente que já atende.
   */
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
    sources: {
      draft?: ConfiguratorProfileSource | null;
      published?: ConfiguratorProfileSource | null;
    } = {},
  ): ConfiguratorState {
    return configuratorStateFrom(row, company, sources);
  }
  async function agendaContext(
    actor: Actor,
  ): Promise<{ agenda: ConfiguratorAgendaContext; settings: AgendaSettings }> {
    const [connection, catalog, settings] = await Promise.all([
      input.database.getGoogleCalendarConnection(actor.authSubject, actor.tenant.id, actor.scope),
      input.database.getAssistantCatalog(actor.authSubject, actor.tenant.id),
      input.database.getAgendaSettings(actor.tenant.id),
    ]);
    if (connection.status === 'forbidden' || catalog.status === 'forbidden')
      throw new Error('configurator_forbidden');
    return {
      agenda: {
        connected:
          connection.connection.hasRefreshToken && connection.connection.disconnectedAt === null,
        services: settings.services,
        catalogServices: publishedCatalogServices(catalog.entries),
      },
      settings,
    };
  }
  app.get(endpoint, async (request, reply) => {
    const actor = await owner(request, reply);
    if (!actor) return;
    const [row, sources] = await Promise.all([
      input.database.getConfiguratorSession(actor.authSubject, actor.tenant.id),
      savedAssistant(actor),
    ]);
    timing(request, reply, 'database');
    return state(row, actor.tenant.name, sources);
  });
  app.delete(endpoint, async (request, reply) => {
    const actor = await owner(request, reply);
    if (!actor) return;
    const parsed = z.object({ expectedRevision: revision }).strict().safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_revision' });
    const result = await input.database.resetConfiguratorSession(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.expectedRevision,
    );
    if (!result) return reply.code(409).send({ error: 'configurator_conflict' });
    const [row, sources] = await Promise.all([
      input.database.getConfiguratorSession(actor.authSubject, actor.tenant.id),
      savedAssistant(actor),
    ]);
    return state(row, actor.tenant.name, sources);
  });
  app.post(endpoint + '/messages', async (request, reply) => {
    const actor = await owner(request, reply);
    if (!actor) return;
    const parsed = messageSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_message' });
    if (!input.provider)
      return reply.code(503).send({
        error: 'provider_unavailable',
        message:
          'A configuradora está indisponível. Use as configurações avançadas ou tente mais tarde.',
      });
    const reserved = await input.database.reserveConfiguratorCall(
      actor.authSubject,
      actor.tenant.id,
      parsed.data.expectedRevision,
      false,
    );
    timing(request, reply, 'reservation');
    if (reserved.status !== 'ok')
      return reply.code(reserved.status === 'conflict' ? 409 : 429).send({
        error: reserved.status,
        message:
          reserved.status === 'conflict'
            ? 'A conversa mudou em outra sessão. Revise antes de reenviar; seu texto foi preservado.'
            : 'Limite de uso atingido ou chamada em andamento. Aguarde antes de tentar novamente.',
      });
    const signal = AbortSignal.timeout(30_000);
    try {
      const [sources, { agenda, settings: currentSettings }] = await Promise.all([
        savedAssistant(actor),
        agendaContext(actor),
      ]);
      const previous = state(reserved.current, actor.tenant.name, sources);
      const result = await Promise.race([
        runMeteredAiCall({
          database: input.database,
          tenantId: actor.tenant.id,
          source: 'CONFIGURATOR_TEXT',
          model: input.provider.configureModel ?? CONFIGURATOR_MODEL,
          signal,
          run: async (reportUsage) => {
            const result = await input.provider!.configure({
              state: previous,
              message: parsed.data.message,
              agenda,
              signal,
            });
            reportUsage(reportedUsage(result));
            return result;
          },
        }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }),
        ),
      ]);
      timing(request, reply, 'provider');
      const next = applyConfiguratorResult(
        previous,
        parsed.data.message,
        result,
        actor.tenant.name,
      );
      const action = agendaCapacityFrom(result.output);
      let final = next;
      if (action) {
        const outcome = resolveAgendaCapacity(action, agenda, currentSettings);
        if (outcome.kind === 'saved') {
          const agendaSaved = await input.database.saveAgendaSettings(
            actor.tenant.id,
            outcome.settings,
            actor.authSubject,
            request.id,
            actor.scope,
          );
          if (agendaSaved === 'forbidden') throw new Error('configurator_forbidden');
        }
        const reply = agendaCapacityReply(outcome, currentSettings);
        if (reply) final = applyAgendaCapacityReply(next, reply);
      }
      const saved = await input.database.finishConfiguratorCall(
        actor.authSubject,
        actor.tenant.id,
        reserved.run,
        final,
        true,
      );
      timing(request, reply, 'persist');
      if (!saved) return reply.code(409).send({ error: 'configurator_conflict' });
      return { ...final, revision: saved.revision };
    } catch (error) {
      timing(request, reply, 'provider');
      if (error instanceof Error && error.message === 'configurator_forbidden')
        return reply.code(403).send({ error: 'missing_permission' });
      try {
        await input.database.finishConfiguratorCall(
          actor.authSubject,
          actor.tenant.id,
          reserved.run,
          null,
          false,
        );
        timing(request, reply, 'persist');
      } catch {
        return reply.code(403).send({ error: 'missing_permission' });
      }
      if (error instanceof AiUsageLimitError)
        return reply.code(429).send({
          error: 'ai_usage_limit',
          message:
            'O limite mensal de consultas de IA foi atingido. Revise o limite nas configurações da empresa.',
        });
      return reply.code(signal.aborted ? 504 : 502).send({
        error: 'configurator_failed',
        message:
          'Não foi possível preparar a resposta. Sua mensagem foi preservada. Nenhuma repetição automática foi feita.',
      });
    }
  });
  app.post(endpoint + '/transcriptions', { bodyLimit: 6 * 1024 * 1024 }, async (request, reply) => {
    const actor = await owner(request, reply);
    if (!actor) return;
    const parsed = audioSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: 'invalid_audio',
        message: 'Envie WAV, WebM, Ogg/Opus ou MP4, até 4 MB e 2 minutos.',
      });
    const bytes = Buffer.from(parsed.data.audioBase64, 'base64');
    let duration: number;
    try {
      duration = audioDuration(bytes, parsed.data.mimeType);
    } catch (error) {
      bytes.fill(0);
      request.log.warn(
        {
          event: 'configurator_audio_validation_failed',
          mimeType: parsed.data.mimeType,
          bytes: bytes.length,
          reason: error instanceof Error ? error.message : 'invalid_audio',
        },
        'Configurator audio rejected before transcription',
      );
      return reply.code(400).send({
        error: 'invalid_audio_duration',
        message:
          'Não foi possível validar este áudio. Grave novamente ou envie outro arquivo de até 2 minutos.',
      });
    }
    if (!input.provider) {
      bytes.fill(0);
      return reply.code(503).send({ error: 'provider_unavailable' });
    }
    const reserved = await input.database.reserveConfiguratorCall(
      actor.authSubject,
      actor.tenant.id,
      null,
      true,
    );
    timing(request, reply, 'reservation');
    if (reserved.status !== 'ok') {
      bytes.fill(0);
      return reply.code(429).send({
        error: 'quota',
        message: 'Limite de transcrição atingido. Tente mais tarde ou escreva sua resposta.',
      });
    }
    const signal = AbortSignal.timeout(30_000);
    try {
      const result = await Promise.race([
        runMeteredAiCall({
          database: input.database,
          tenantId: actor.tenant.id,
          source: 'CONFIGURATOR_AUDIO',
          model: input.provider.transcriptionModel ?? 'unreported:configurator-audio',
          signal,
          run: async (reportUsage) => {
            const result = await input.provider!.transcribe({
              bytes,
              mimeType: parsed.data.mimeType,
              signal,
            });
            reportUsage(reportedUsage(result));
            return result;
          },
        }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }),
        ),
      ]);
      timing(request, reply, 'provider');
      const text = z.string().trim().min(1).max(10_000).parse(result.text);
      const previous = state(reserved.current, actor.tenant.name);
      const usage = {
        ...previous.usage,
        transcriptionCalls: previous.usage.transcriptionCalls + 1,
        transcriptionSeconds: previous.usage.transcriptionSeconds + duration,
        transcriptionInputTokens:
          previous.usage.transcriptionInputTokens + (result.inputTokens ?? 0),
        transcriptionOutputTokens:
          previous.usage.transcriptionOutputTokens + (result.outputTokens ?? 0),
        transcriptionEstimatedCostUsd:
          previous.usage.transcriptionEstimatedCostUsd +
          ((result.inputTokens ?? 0) * 2 + (result.outputTokens ?? 0) * 12) / 1_000_000,
        unmeteredTranscriptions:
          previous.usage.unmeteredTranscriptions +
          (result.inputTokens == null || result.outputTokens == null ? 1 : 0),
      };
      const saved = await input.database.finishConfiguratorCall(
        actor.authSubject,
        actor.tenant.id,
        reserved.run,
        { ...previous, usage },
        false,
      );
      timing(request, reply, 'persist');
      if (!saved) return reply.code(409).send({ error: 'configurator_conflict' });
      return {
        text,
        usage: {
          durationSeconds: duration,
          inputTokens: result.inputTokens ?? null,
          outputTokens: result.outputTokens ?? null,
          actualCostUsd: result.actualCostUsd ?? null,
        },
      };
    } catch (error) {
      timing(request, reply, 'provider');
      if (error instanceof Error && error.message === 'configurator_forbidden')
        return reply.code(403).send({ error: 'missing_permission' });
      try {
        await input.database.finishConfiguratorCall(
          actor.authSubject,
          actor.tenant.id,
          reserved.run,
          null,
          false,
        );
        timing(request, reply, 'persist');
      } catch {
        return reply.code(403).send({ error: 'missing_permission' });
      }
      if (error instanceof AiUsageLimitError)
        return reply.code(429).send({
          error: 'ai_usage_limit',
          message:
            'O limite mensal de consultas de IA foi atingido. Revise o limite nas configurações da empresa.',
        });
      return reply.code(signal.aborted ? 504 : 502).send({
        error: 'transcription_failed',
        message: 'Não foi possível transcrever. Você pode escrever sua resposta.',
      });
    } finally {
      bytes.fill(0);
    }
  });
}
