import type { AiCallSource, AiUsageMeasurement, createDatabase } from '@pulso/database';

type UsageDatabase = Pick<
  ReturnType<typeof createDatabase>,
  'reserveAiCall' | 'startAiCall' | 'cancelAiCall' | 'finishAiCall'
>;
export type AiUsageReporter = (usage: AiUsageMeasurement) => void;

export class AiUsageLimitError extends Error {
  readonly code = 'ai_usage_limit';
  constructor() {
    super('O limite de consultas de IA foi atingido ou a reserva não está mais disponível.');
    this.name = 'AiUsageLimitError';
  }
}

function safeCount(value: unknown, max = Number.MAX_SAFE_INTEGER): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
    ? value
    : null;
}

export async function runMeteredAiCall<T>(input: {
  database: UsageDatabase;
  tenantId: string;
  source: AiCallSource;
  model: string;
  signal?: AbortSignal;
  run: (reportUsage: AiUsageReporter) => Promise<T>;
}): Promise<T> {
  input.signal?.throwIfAborted();
  const reservation = await input.database.reserveAiCall({
    tenantId: input.tenantId,
    source: input.source,
    model: input.model,
  });
  if (reservation.status === 'limit') throw new AiUsageLimitError();
  if (reservation.status !== 'reserved') throw new Error('ai_usage_tenant_inactive');
  try {
    input.signal?.throwIfAborted();
    if (!(await input.database.startAiCall(input.tenantId, reservation.id)))
      throw new AiUsageLimitError();
  } catch (cause) {
    await input.database.cancelAiCall(input.tenantId, reservation.id);
    throw cause;
  }

  let measurement: AiUsageMeasurement | null = null;
  let acceptingReports = true;
  const reportUsage: AiUsageReporter = (usage) => {
    if (!acceptingReports) return;
    measurement = {
      inputTokens: safeCount(usage?.inputTokens),
      outputTokens: safeCount(usage?.outputTokens),
      costMicroUsd: safeCount(usage?.costMicroUsd),
      providerCalls: safeCount(usage?.providerCalls, 1_000_000),
    };
  };
  let result!: T;
  let failure: unknown;
  let outcome: 'SUCCEEDED' | 'FAILED' = 'SUCCEEDED';
  try {
    input.signal?.throwIfAborted();
    result = await input.run(reportUsage);
  } catch (cause) {
    failure = cause;
    outcome = 'FAILED';
  } finally {
    acceptingReports = false;
  }
  // A lost completion record leaves STARTED counted; never return capacity after dispatch.
  const recorded = await input.database.finishAiCall(
    input.tenantId,
    reservation.id,
    outcome,
    measurement,
  );
  if (!recorded) throw new Error('ai_usage_recording_conflict');
  if (outcome === 'FAILED') throw failure;
  return result;
}

export function reportedCostMicroUsd(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const scaled = value * 1_000_000;
  const micros =
    value === 0 ? 0 : Math.max(1, Math.ceil(scaled - Number.EPSILON * Math.max(1, scaled)));
  return Number.isSafeInteger(micros) ? micros : null;
}

export function reportedUsage(input: {
  inputTokens?: number | null | undefined;
  outputTokens?: number | null | undefined;
  actualCostUsd?: number | null | undefined;
}): AiUsageMeasurement {
  return {
    inputTokens: safeCount(input.inputTokens),
    outputTokens: safeCount(input.outputTokens),
    costMicroUsd: reportedCostMicroUsd(input.actualCostUsd),
    providerCalls: 1,
  };
}
