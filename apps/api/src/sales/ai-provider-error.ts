/**
 * Falha de crédito ou de limite do provedor de IA.
 *
 * Nenhuma das duas paga outra inferência no turno. `BUDGET` é bloqueio
 * imediato no worker: sem retry, sem mensagem ao cliente e com uma Pendência
 * própria para o dono. `RATE_LIMIT` segue o fallback determinístico do turno,
 * também sem segunda chamada. Todo o resto continua sendo a falha genérica do
 * Sales Brain.
 */
export type AiProviderFailureKind = 'BUDGET' | 'RATE_LIMIT';

export class AiProviderUnavailableError extends Error {
  readonly kind: AiProviderFailureKind;

  constructor(kind: AiProviderFailureKind) {
    super(kind === 'BUDGET' ? 'AI provider budget exhausted' : 'AI provider rate limit reached');
    this.name = 'AiProviderUnavailableError';
    this.kind = kind;
  }
}

export type AiProviderFailureSignals = {
  statusCode?: unknown;
  upstreamStatusCode?: unknown;
  gatewayType?: unknown;
  upstreamType?: unknown;
  code?: unknown;
  message?: unknown;
};

function status(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

// O 402 da Vercel AI Gateway chega como `gatewayType: internal_server_error`;
// o orçamento aparece no `upstreamType` ou na mensagem do provedor. Crédito de
// gateway esgotado também é orçamento: a Eve o classifica como
// `insufficient_funds` / "A positive credit balance is required".
const BUDGET_PATTERN =
  /quota_for_entity_exceeded|insufficient_quota|insufficient_funds|a positive credit balance is required|budget (?:has been |was )?exceeded|exceeds? (?:the )?budget/;
const RATE_LIMIT_PATTERN = /rate_limit_exceeded|rate limit/;

/**
 * Classifica uma falha do provedor pelo status HTTP ou pelo corpo do erro.
 *
 * A ordem importa: um 429 com mensagem de orçamento continua sendo `BUDGET`,
 * porque o dono precisa ser avisado na hora e o turno não pode ser repetido.
 */
export function classifyAiProviderFailure(
  signals: AiProviderFailureSignals,
): AiProviderFailureKind | null {
  const statuses = [status(signals.statusCode), status(signals.upstreamStatusCode)];
  const description = [signals.upstreamType, signals.gatewayType, signals.code, signals.message]
    .map(text)
    .join(' ')
    .toLowerCase();
  if (statuses.includes(402) || BUDGET_PATTERN.test(description)) return 'BUDGET';
  if (statuses.includes(429) || RATE_LIMIT_PATTERN.test(description)) return 'RATE_LIMIT';
  return null;
}

/** Lê os campos que o SDK da OpenAI expõe no erro, inclusive no `cause`. */
export function aiProviderFailureFromError(error: unknown): AiProviderFailureKind | null {
  if (!error || typeof error !== 'object') return null;
  const value = error as Record<string, unknown>;
  const cause =
    value.cause && typeof value.cause === 'object'
      ? (value.cause as Record<string, unknown>)
      : null;
  return classifyAiProviderFailure({
    statusCode: value.status ?? value.statusCode,
    upstreamStatusCode: cause?.statusCode,
    gatewayType: value.type ?? cause?.type,
    upstreamType: cause?.upstreamType,
    code: value.code,
    message: `${text(value.message)} ${text(cause?.message)}`.trim(),
  });
}
