import { reportedCostMicroUsd } from '../ai-usage.js';
import { Client } from 'eve/client';
import type { AiUsageMeasurement } from '@pulso/database';
import type { ContextPack, SalesDecisionTelemetry } from './contracts.js';
import {
  AiProviderUnavailableError,
  aiProviderFailureFromError,
  classifyAiProviderFailure,
  type AiProviderFailureKind,
} from './ai-provider-error.js';
import { salesDecisionSchemaForContext } from './openai.js';

type EveMessageResult = {
  status: 'waiting' | 'completed' | 'failed';
  data?: unknown;
  events?: readonly unknown[];
};

type EveClientLike = {
  sessions: {
    create(input: unknown): Promise<{
      session: { reset(input: { reason: string }): Promise<unknown> };
      response: { result(): Promise<EveMessageResult> };
    }>;
  };
};

function currentCustomerMessage(context: ContextPack): string {
  let lastOutbound = -1;
  for (let index = context.recent_messages.length - 1; index >= 0; index -= 1) {
    if (context.recent_messages[index]?.direction === 'OUTBOUND') {
      lastOutbound = index;
      break;
    }
  }
  const parts = context.recent_messages
    .slice(lastOutbound + 1)
    .filter((message) => message.direction === 'INBOUND')
    .flatMap((message) => [
      message.body?.trim() ?? '',
      message.media?.transcript?.trim() ?? '',
      ...(message.media?.observation?.visible_facts ?? []),
    ])
    .filter(Boolean);
  return (
    parts.join('\n') || 'O cliente enviou uma mídia sem texto. Use o Context Pack desta rodada.'
  );
}

export function createEveSalesDecider(input: {
  host: string;
  username: string;
  password: string;
  timeoutMs?: number;
  client?: EveClientLike;
}) {
  const client: EveClientLike =
    input.client ??
    (new Client({
      host: input.host,
      auth: {
        basic: {
          username: input.username,
          password: input.password,
        },
      },
      redirect: 'error',
    }) as EveClientLike);

  return async (context: ContextPack, telemetry?: SalesDecisionTelemetry): Promise<unknown> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 45_000);
    let session: { reset(input: { reason: string }): Promise<unknown> } | null = null;

    try {
      const created = await client.sessions.create({
        message: currentCustomerMessage(context),
        clientContext: context,
        outputSchema: salesDecisionSchemaForContext(context),
        signal: controller.signal,
      });
      session = created.session;
      const result = await created.response.result();
      telemetry?.onUsage(eveReportedUsage(result.events));
      if (result.status === 'failed' || result.data === undefined) {
        const kind = eveFailureKind(result.events);
        if (kind) throw new AiProviderUnavailableError(kind);
        throw new Error('Eve sales turn failed without a structured decision');
      }
      return result.data;
    } catch (error) {
      if (error instanceof AiProviderUnavailableError) throw error;
      const kind = aiProviderFailureFromError(error);
      if (kind) throw new AiProviderUnavailableError(kind);
      throw error;
    } finally {
      clearTimeout(timeout);
      if (session) {
        await session.reset({ reason: 'Pulso turn completed' }).catch(() => undefined);
      }
    }
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function tokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/**
 * Lê as falhas de modelo da Eve. O detalhe do Vercel AI Gateway
 * (`statusCode`, `upstreamType`, `gatewayType`, `apiErrorMessage`) vem em
 * `step.failed`, `turn.failed` ou `session.failed`, não no status do turno.
 */
function eveFailureKind(events: readonly unknown[] | undefined): AiProviderFailureKind | null {
  let rateLimit: AiProviderFailureKind | null = null;
  for (const raw of events ?? []) {
    const event = record(raw);
    if (!event) continue;
    const type = String(event.type);
    if (type !== 'step.failed' && type !== 'turn.failed' && type !== 'session.failed') continue;
    const data = record(event.data);
    if (!data) continue;
    const details = record(data.details);
    const message = [data.message, details?.apiErrorMessage, details?.upstreamMessage]
      .filter((value): value is string => typeof value === 'string' && value.length > 0)
      .join(' ');
    const kind = classifyAiProviderFailure({
      statusCode: details?.statusCode,
      upstreamStatusCode: details?.upstreamStatusCode,
      gatewayType: details?.gatewayType,
      upstreamType: details?.upstreamType,
      code: data.code,
      message,
    });
    if (kind === 'BUDGET') return kind;
    rateLimit = rateLimit ?? kind;
  }
  return rateLimit;
}

function eveReportedUsage(events: readonly unknown[] | undefined): AiUsageMeasurement {
  const steps = new Map<string, Record<string, unknown> | null>();
  for (const raw of events ?? []) {
    const event = record(raw);
    if (!event || !['step.started', 'step.completed', 'step.failed'].includes(String(event.type)))
      continue;
    const data = record(event.data);
    if (
      !data ||
      typeof data.turnId !== 'string' ||
      !data.turnId ||
      tokenCount(data.stepIndex) === null
    )
      continue;
    // These are local session guards, not a failed model request.
    if (
      event.type === 'step.failed' &&
      ['SESSION_TOKEN_LIMIT_REACHED', 'SESSION_TOKEN_COST_LIMIT_REACHED'].includes(
        String(data.code),
      )
    )
      continue;
    const key = data.turnId + ':' + data.stepIndex;
    // One completion per model step. Replayed events cannot add its cost twice.
    if (event.type === 'step.completed') {
      if (!steps.get(key)) steps.set(key, record(data.usage));
    } else if (!steps.has(key)) steps.set(key, null);
  }
  const values = [...steps.values()];
  // Falha em um passo não apaga o que o provedor já mediu: a auditoria de custo
  // soma todo passo com uso informado, inclusive num turno que terminou em falha.
  // Só fica desconhecido o que nenhum passo informou.
  const measured = values.filter((usage): usage is Record<string, unknown> => usage !== null);
  const sumTokens = (key: string) => {
    if (!measured.length) return null;
    let total = 0;
    for (const usage of measured) {
      const value = tokenCount(usage[key]);
      if (value === null) return null;
      total += value;
      if (!Number.isSafeInteger(total)) return null;
    }
    return total;
  };
  let usd = 0;
  let completeCost = measured.length > 0;
  for (const usage of measured) {
    const cost = usage.costUsd;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) completeCost = false;
    else usd += cost;
  }
  return {
    inputTokens: sumTokens('inputTokens'),
    outputTokens: sumTokens('outputTokens'),
    costMicroUsd: completeCost ? reportedCostMicroUsd(usd) : null,
    providerCalls: values.length ? values.length : null,
  };
}
