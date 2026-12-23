import { AiProviderUnavailableError } from '../sales/ai-provider-error.js';
import type { SalesExternalAdapters } from '../sales/contracts.js';
import type { OperationalAlertsLogger, OperationalAlertsService } from './service.js';

const REQUEST_TIMEOUT_MS = 10_000;

export type AiCreditOptions = {
  apiKey: string;
  baseUrl: string;
  /** Saldo em US$ abaixo do qual a plataforma é avisada. */
  alertThresholdUsd: number;
  fetch?: typeof fetch;
};

/**
 * Saldo em US$ da conta da Vercel AI Gateway. `GET /credits` é gratuito e não
 * chama modelo. Uma leitura que falha devolve `null`. O log leva só o status ou
 * o nome do erro, porque a mensagem de um header inválido repete a chave.
 */
export async function readAiCreditBalanceUsd(
  options: AiCreditOptions,
  logger?: OperationalAlertsLogger,
): Promise<number | null> {
  const failed = (reason: string) => {
    logger?.warn?.({ event: 'ai_credit_check_failed', reason }, 'AI credit check failed');
    return null;
  };
  try {
    const response = await (options.fetch ?? fetch)(
      `${options.baseUrl.replace(/\/+$/, '')}/credits`,
      {
        headers: { authorization: `Bearer ${options.apiKey}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!response.ok) return failed(`http_${response.status}`);
    const { balance } = (await response.json()) as { balance?: unknown };
    const usd = typeof balance === 'string' && balance.trim() ? Number(balance) : NaN;
    return Number.isFinite(usd) ? usd : failed('invalid_balance');
  } catch (error) {
    return failed(error instanceof Error ? error.name : 'unknown_error');
  }
}

/**
 * Avisa a plataforma quando o provedor recusa um turno de venda por orçamento e
 * encerra o aviso no primeiro turno que ele volta a responder. O aviso corre
 * fora do turno, em ordem, e uma falha dele só vai para o log.
 */
export function withAiProviderBlockAlert(
  decide: SalesExternalAdapters['decide'],
  alerts: Pick<OperationalAlertsService, 'reportAiProviderBlocked' | 'resolveAiProviderBlocked'>,
  logger?: OperationalAlertsLogger,
): SalesExternalAdapters['decide'] {
  // Começa ligado: o processo anterior pode ter deixado um aviso aberto.
  let alertMayBeOpen = true;
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (work: () => Promise<void>) => {
    queue = queue.then(work).catch((error: unknown) => {
      alertMayBeOpen = true;
      logger?.error(
        {
          event: 'ai_provider_alert_failed',
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'AI provider alert failed',
      );
    });
  };
  return async (context, telemetry) => {
    let decision: unknown;
    try {
      decision = await decide(context, telemetry);
    } catch (error) {
      if (error instanceof AiProviderUnavailableError && error.kind === 'BUDGET') {
        alertMayBeOpen = true;
        enqueue(() => alerts.reportAiProviderBlocked());
      }
      throw error;
    }
    if (alertMayBeOpen) {
      alertMayBeOpen = false;
      enqueue(() => alerts.resolveAiProviderBlocked());
    }
    return decision;
  };
}
