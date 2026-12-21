import type { AiCallSource, AiUsageMeasurement, createDatabase } from '@pulso/database';

type Database = ReturnType<typeof createDatabase>;
type UsageDatabase = Pick<
  Database,
  'reserveAiCall' | 'startAiCall' | 'cancelAiCall' | 'finishAiCall'
> & {
  // Opcional para os dublês de teste sem banco; no banco real o sync roda
  // depois de cada fim gravado e nunca derruba a chamada por falhar.
  syncAiBudgetAlerts?: Database['syncAiBudgetAlerts'];
};
type CallInput = { tenantId: string; source: AiCallSource; model: string };
export type AiUsageReporter = (usage: AiUsageMeasurement) => void;

/** A consultation reserved and started before dispatch, in one transaction. */
export type BegunAiCall = {
  readonly begin: ReturnType<Database['beginAiCall']>;
  /** Refunds the consultation. Only for one that never reached the provider. */
  abandon(): Promise<void>;
};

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

/**
 * Starts the consultation ahead of dispatch, so the metering runs while the
 * caller prepares the request. A caller that does not dispatch calls `abandon`.
 */
export function beginMeteredAiCall(
  database: Pick<Database, 'beginAiCall' | 'abandonAiCall'>,
  input: CallInput,
): BegunAiCall {
  let begin: BegunAiCall['begin'];
  try {
    begin = database.beginAiCall(input);
  } catch (error) {
    begin = Promise.reject(error);
  }
  begin.catch(() => undefined);
  return {
    begin,
    async abandon() {
      const begun = await begin.catch(() => null);
      if (begun?.status !== 'started') return;
      await database.abandonAiCall(input.tenantId, begun.id).catch(() => false);
    },
  };
}

async function reserveAndStart(
  database: UsageDatabase,
  input: CallInput,
  signal: AbortSignal | undefined,
): Promise<string> {
  const reservation = await database.reserveAiCall(input);
  if (reservation.status === 'limit') throw new AiUsageLimitError();
  if (reservation.status !== 'reserved') throw new Error('ai_usage_tenant_inactive');
  try {
    signal?.throwIfAborted();
    if (!(await database.startAiCall(input.tenantId, reservation.id)))
      throw new AiUsageLimitError();
  } catch (cause) {
    await database.cancelAiCall(input.tenantId, reservation.id);
    throw cause;
  }
  return reservation.id;
}

async function begunCallId(begun: BegunAiCall): Promise<string> {
  const result = await begun.begin;
  if (result.status === 'limit') throw new AiUsageLimitError();
  if (result.status !== 'started') throw new Error('ai_usage_tenant_inactive');
  return result.id;
}

async function recordFinish(
  database: UsageDatabase,
  call: { tenantId: string; id: string },
  outcome: 'SUCCEEDED' | 'FAILED',
  measurement: AiUsageMeasurement | null,
  attempts: number,
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    let recorded: boolean;
    try {
      recorded = await database.finishAiCall(call.tenantId, call.id, outcome, measurement);
    } catch (error) {
      if (attempt < attempts) continue;
      throw error;
    }
    if (!recorded) throw new Error('ai_usage_recording_conflict');
    return;
  }
}

export async function runMeteredAiCall<T>(input: {
  database: UsageDatabase;
  tenantId: string;
  source: AiCallSource;
  model: string;
  signal?: AbortSignal;
  /** Consultation already begun by `beginMeteredAiCall`. */
  begun?: BegunAiCall;
  /**
   * Takes the completion record instead of waiting for it. The record retries a
   * failed write; the receiver awaits it before its own work ends.
   */
  deferRecording?: (recording: Promise<void>) => void;
  run: (reportUsage: AiUsageReporter) => Promise<T>;
}): Promise<T> {
  input.signal?.throwIfAborted();
  const id = input.begun
    ? await begunCallId(input.begun)
    : await reserveAndStart(
        input.database,
        { tenantId: input.tenantId, source: input.source, model: input.model },
        input.signal,
      );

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
  const call = { tenantId: input.tenantId, id };
  const recording = recordFinish(
    input.database,
    call,
    outcome,
    measurement,
    input.deferRecording ? 3 : 1,
  ).then(async () => {
    await input.database.syncAiBudgetAlerts?.(input.tenantId).catch(() => null);
  });
  if (input.deferRecording) {
    input.deferRecording(recording);
  } else {
    await recording;
  }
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
