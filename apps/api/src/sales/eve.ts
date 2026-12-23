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
import { RejectedDecisionError } from './decision.js';
import { salesDecisionOutputSchemaForEve } from './openai.js';

/**
 * Turno que terminou sem decisão porque a sessão não pode pagar uma segunda
 * chamada ao modelo, ou porque o provedor truncou a resposta
 * (`finishReason: 'length'`).
 *
 * Os limites de `apps/eve-agent/agent/agent.ts` só são conferidos antes de uma
 * nova chamada: uma decisão válida é entregue com qualquer número de tokens de
 * saída (22/12/2026: 4.652 tokens entregues com teto de 1.200). A sessão pede
 * outra chamada quando o `final_output` da primeira é inválido, e
 * `maxInputTokensPerSession: 1` a nega.
 *
 * Não é falha do provedor: repetir a mesma chamada pagaria outra inferência. O
 * worker já trata `RejectedDecisionError` com o fallback determinístico, sem
 * segunda inferência (PM-20261110-970251c2).
 */
export class SalesTurnCapReachedError extends RejectedDecisionError {
  constructor(reason: string) {
    super(reason);
    this.name = 'SalesTurnCapReachedError';
  }
}

type EveMessageResult = {
  status: 'waiting' | 'completed' | 'failed';
  data?: unknown;
  events?: readonly unknown[];
  inputRequests?: readonly unknown[];
};

/** Códigos com que o runtime da Eve encerra a sessão no teto configurado. */
const SESSION_CAP_CODES = new Set([
  'SESSION_TOKEN_LIMIT_REACHED',
  'SESSION_TOKEN_COST_LIMIT_REACHED',
]);

/**
 * Motivo da sessão estacionada. `final_output` é a única ferramenta do agente:
 * um passo que terminou em `tool-calls` sem entregar decisão chamou essa
 * ferramenta com JSON quebrado ou fora do formato.
 */
function eveParkedReason(events: EveMessageResult['events']): string {
  const calledFinalOutput = (events ?? []).some((raw) => {
    const event = record(raw);
    return event?.type === 'step.completed' && record(event.data)?.finishReason === 'tool-calls';
  });
  return calledFinalOutput
    ? 'Eve discarded an invalid final_output and parked before a second model call'
    : 'Eve turn parked on the session token or cost cap';
}

/**
 * Motivo do limite de sessão que encerrou o turno, ou `null` quando o turno
 * terminou por outra causa.
 *
 * O runtime estaciona a sessão pedindo aprovação para gastar mais
 * (`input.requested` com `kind: 'session-limit'`) e, quando não há como pedir
 * aprovação, falha a chamada com os códigos de `SESSION_CAP_CODES`.
 */
function eveSessionCapReason(result: EveMessageResult): string | null {
  const parked = (result.inputRequests ?? []).some(
    (request) => record(request)?.kind === 'session-limit',
  );
  if (parked) return eveParkedReason(result.events);
  let truncated: string | null = null;
  for (const raw of result.events ?? []) {
    const event = record(raw);
    if (!event) continue;
    const type = String(event.type);
    const data = record(event.data);
    if (type === 'input.requested') {
      const requests = Array.isArray(data?.requests) ? data.requests : [];
      if (requests.some((request) => record(request)?.kind === 'session-limit')) {
        return eveParkedReason(result.events);
      }
    }
    if (type === 'step.failed' || type === 'turn.failed' || type === 'session.failed') {
      if (data && SESSION_CAP_CODES.has(String(data.code))) {
        return 'Eve turn stopped by the session token or cost cap';
      }
    }
    if (type === 'step.completed' && data?.finishReason === 'length') {
      truncated = 'Eve output was truncated before a complete decision';
    }
  }
  return truncated;
}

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

/**
 * Campos cujo `null` carrega significado e por isso nunca saem do pacote:
 * `approved_catalog[].priceCents` nulo é item sem preço publicado (base do
 * orçamento por foto) e `payment.pix` nulo é ausência de chave aprovada.
 */
const MEANINGFUL_NULL_KEYS = new Set(['priceCents', 'pix']);

/** Flags de sessão cujo `false` é o padrão e não precisa ir ao modelo. */
const DEFAULT_FALSE_KEYS = new Set([
  'reentry_after_idle',
  'playbook_changed_since_opportunity_started',
]);

/**
 * Recorte do Context Pack que vai ao modelo, sem os campos que só repetem a
 * ausência de dado (`null`, string vazia, lista vazia, flag padrão `false`).
 * A Eve serializa `clientContext` com `JSON.stringify` compacto; um
 * `"interaction":null` por mensagem não informa nada além da ausência e paga
 * token em todo turno. Nenhum campo com dado ou com `null` significativo é
 * removido, e as chaves que o modelo lê continuam com o mesmo nome.
 */
export function contextForEve(context: ContextPack): Record<string, unknown> {
  // O modelo não lê o id interno do tenant nem o instante em que a pendência
  // nasceu; ambos seguem no pacote do backend e saem só do recorte do modelo.
  return compactValue({
    ...context,
    tenant: { name: context.tenant.name },
    ...(context.open_pendencies
      ? {
          open_pendencies: context.open_pendencies.map(({ subject }) => ({ subject })),
        }
      : {}),
  } as unknown as Record<string, unknown>);
}

function compactValue(value: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (child === null || child === undefined) {
      if (MEANINGFUL_NULL_KEYS.has(key)) result[key] = child;
      continue;
    }
    if (child === false && DEFAULT_FALSE_KEYS.has(key)) continue;
    if (typeof child === 'string') {
      if (child.trim() !== '') result[key] = child;
      continue;
    }
    if (Array.isArray(child)) {
      if (child.length === 0) continue;
      result[key] = child.map((item) => {
        if (Array.isArray(item)) return item;
        if (item && typeof item === 'object') {
          return compactValue(item as Record<string, unknown>);
        }
        return item;
      });
      continue;
    }
    if (typeof child === 'object') {
      const nested = compactValue(child as Record<string, unknown>);
      if (Object.keys(nested).length > 0) result[key] = nested;
      continue;
    }
    result[key] = child;
  }
  return result;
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
        clientContext: contextForEve(context),
        // Schema relaxado: a Eve descarta em silêncio um `final_output` que
        // viola o schema e a sessão não tem segunda chamada. O backend valida
        // a decisão com o schema estrito depois de normalizar.
        outputSchema: salesDecisionOutputSchemaForEve(context),
        signal: controller.signal,
      });
      session = created.session;
      const result = await created.response.result();
      telemetry?.onUsage(eveReportedUsage(result.events));
      // Uma decisão entregue encerra o turno normalmente: o teto só vira falha
      // quando foi ele que impediu a decisão de existir.
      const capReason = result.data === undefined ? eveSessionCapReason(result) : null;
      if (capReason) throw new SalesTurnCapReachedError(capReason);
      if (result.status === 'failed' || result.data === undefined) {
        const kind = eveFailureKind(result.events);
        if (kind) throw new AiProviderUnavailableError(kind);
        throw new Error('Eve sales turn failed without a structured decision');
      }
      return result.data;
    } catch (error) {
      if (error instanceof AiProviderUnavailableError) throw error;
      if (error instanceof RejectedDecisionError) throw error;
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
