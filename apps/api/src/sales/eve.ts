import { Client } from 'eve/client';
import type { AiUsageMeasurement } from '@pulso/database';
import type { ContextPack, SalesDecisionTelemetry } from './contracts.js';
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
        throw new Error('Eve sales turn failed without a structured decision');
      }
      return result.data;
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

function eveReportedUsage(events: readonly unknown[] | undefined): AiUsageMeasurement {
  const steps = new Map<
    string,
    { started: boolean; failed: boolean; usage: Record<string, unknown> | null }
  >();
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
    const step = steps.get(key) ?? { started: false, failed: false, usage: null };
    if (event.type === 'step.started') step.started = true;
    else if (event.type === 'step.failed') step.failed = true;
    // One completion per model step. Replayed events cannot add its cost twice.
    else if (step.usage === null) step.usage = record(data.usage);
    steps.set(key, step);
  }
  const values = [...steps.values()];
  const sumTokens = (key: string) => {
    if (!values.length) return null;
    let total = 0;
    for (const step of values) {
      const value = !step.failed ? tokenCount(step.usage?.[key]) : null;
      if (value === null) return null;
      total += value;
      if (!Number.isSafeInteger(total)) return null;
    }
    return total;
  };
  let usd = 0;
  let completeCost = values.length > 0;
  for (const step of values) {
    const cost = step.usage?.costUsd;
    if (step.failed || typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0)
      completeCost = false;
    else usd += cost;
  }
  const scaled = usd * 1_000_000;
  // Ceiling at micro-USD precision, excluding binary addition noise. A positive
  // sub-micro amount never becomes an asserted zero charge.
  const micros =
    usd === 0 ? 0 : Math.max(1, Math.ceil(scaled - Number.EPSILON * Math.max(1, scaled)));
  return {
    inputTokens: sumTokens('inputTokens'),
    outputTokens: sumTokens('outputTokens'),
    costMicroUsd: completeCost && Number.isSafeInteger(micros) ? micros : null,
    providerCalls: values.length ? values.length : null,
  };
}
