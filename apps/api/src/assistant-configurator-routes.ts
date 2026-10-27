import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import {
  applyConfiguratorResult,
  initialConfiguratorState,
  type ConfiguratorProvider,
  type ConfiguratorState,
} from './assistant-configurator.js';
import { audioDuration, MAX_AUDIO_BYTES } from './assistant-audio.js';

type Actor = {
  authSubject: string;
  scope: string;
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
  function state(
    row: { revision: number; session: unknown; usage?: Record<string, unknown> },
    company: string,
  ): ConfiguratorState {
    const result = row.session as ConfiguratorState | null;
    return {
      ...(result ?? initialConfiguratorState(company)),
      revision: row.revision,
      usage: {
        ...initialConfiguratorState(company).usage,
        ...((row.usage as Partial<ConfiguratorState['usage']>) ?? result?.usage),
      },
    };
  }
  app.get(endpoint, async (request, reply) => {
    const actor = await owner(request, reply);
    if (!actor) return;
    return state(
      await input.database.getConfiguratorSession(actor.authSubject, actor.tenant.id),
      actor.tenant.name,
    );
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
    return state(
      await input.database.getConfiguratorSession(actor.authSubject, actor.tenant.id),
      actor.tenant.name,
    );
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
      const previous = state(reserved.current, actor.tenant.name);
      const result = await Promise.race([
        input.provider.configure({ state: previous, message: parsed.data.message, signal }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }),
        ),
      ]);
      const next = applyConfiguratorResult(
        previous,
        parsed.data.message,
        result,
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
      } catch {
        return reply.code(403).send({ error: 'missing_permission' });
      }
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
    } catch {
      bytes.fill(0);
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
        input.provider.transcribe({ bytes, mimeType: parsed.data.mimeType, signal }),
        new Promise<never>((_, reject) =>
          signal.addEventListener('abort', () => reject(new Error('timeout')), { once: true }),
        ),
      ]);
      const text = z.string().trim().min(1).max(2000).parse(result.text);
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
      } catch {
        return reply.code(403).send({ error: 'missing_permission' });
      }
      return reply.code(signal.aborted ? 504 : 502).send({
        error: 'transcription_failed',
        message: 'Não foi possível transcrever. Você pode escrever sua resposta.',
      });
    } finally {
      bytes.fill(0);
    }
  });
}
