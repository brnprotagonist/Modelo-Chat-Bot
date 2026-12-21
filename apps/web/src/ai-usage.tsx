import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import {
  aiBudgetPercent,
  aiBudgetTone,
  formatUsdMicroUsd,
  percentText,
} from './platform-orcamento.js';
import { Button } from './ui/index.js';

export type AiUsageData = {
  tenantId: string;
  canEdit: boolean;
  monthlyCapMicroUsd: number | null;
  spentMicroUsd: number;
  revision: number;
  periodStart: string;
  periodEnd: string;
  usedCalls: number;
  reservedCalls: number;
  startedCalls: number;
  failedCalls: number;
  usage: {
    costMicroUsd: number | null;
    inputTokens: number | null;
    outputTokens: number | null;
    unmeasuredCostCalls: number;
    unmeasuredTokenCalls: number;
  };
  breakdown: Array<{ source: string; usedCalls: number }>;
};

const endpoint = '/api/settings/ai-usage';
const sourceLabels: Record<string, string> = {
  SALES: 'Atendimento comercial',
  SIMULATION: 'Testes do assistente',
  CONFIGURATOR_TEXT: 'Configuração por conversa',
  CONFIGURATOR_AUDIO: 'Áudios da configuração',
  MEDIA_TRANSCRIPTION: 'Áudios de clientes',
  MEDIA_INTERPRETATION: 'Imagens de clientes',
};
const monthNames = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
] as const;

const number = (value: number) => value.toLocaleString('pt-BR');

/**
 * Rótulo do mês de Brasília: `periodEnd` vem exclusivo (dia 1 do mês
 * seguinte), então o último dia exibido é o dia anterior.
 */
export function aiUsagePeriodLabel(periodStart: string, periodEnd: string): string {
  const parse = (value: string) => value.split('-').map(Number) as [number, number, number];
  const daysInMonth = (year: number, month: number) =>
    [
      31,
      year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
      31,
      30,
      31,
      30,
      31,
      31,
      30,
      31,
      30,
      31,
    ][month - 1]!;
  const [startYear, startMonth, startDay] = parse(periodStart);
  const [endYear, endMonth, endDay] = parse(periodEnd);
  const inclusiveEnd: [number, number, number] =
    endDay > 1
      ? [endYear, endMonth, endDay - 1]
      : endMonth > 1
        ? [endYear, endMonth - 1, daysInMonth(endYear, endMonth - 1)]
        : [endYear - 1, 12, 31];
  const [lastYear, lastMonth, lastDay] = inclusiveEnd;
  const startText = `${startDay} de ${monthNames[startMonth - 1]}`;
  const endText = `${lastDay} de ${monthNames[lastMonth - 1]}`;
  return startMonth === lastMonth && startYear === lastYear
    ? `${startDay} a ${endText}`
    : `${startText} a ${endText}`;
}

function validUsage(result: AiUsageData): boolean {
  const nonNegativeInt = (value: unknown) =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  return (
    typeof result.tenantId === 'string' &&
    typeof result.canEdit === 'boolean' &&
    nonNegativeInt(result.revision) &&
    nonNegativeInt(result.usedCalls) &&
    nonNegativeInt(result.spentMicroUsd) &&
    (result.monthlyCapMicroUsd === null || nonNegativeInt(result.monthlyCapMicroUsd)) &&
    typeof result.periodStart === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(result.periodStart) &&
    typeof result.periodEnd === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(result.periodEnd) &&
    Boolean(result.usage) &&
    Array.isArray(result.breakdown)
  );
}

export function AiUsageCardView({
  data,
  pending,
  error,
  onRefresh,
}: {
  data: AiUsageData | null;
  pending: boolean;
  error: string;
  onRefresh: () => void;
}) {
  const cap = data?.monthlyCapMicroUsd ?? null;
  const percent = data ? aiBudgetPercent(data.spentMicroUsd, cap) : null;
  const tone = aiBudgetTone(percent);
  const spendLine = data
    ? cap === null
      ? `Gasto da IA neste mês: ${formatUsdMicroUsd(data.spentMicroUsd)} · sem teto definido`
      : `Gasto da IA neste mês: ${formatUsdMicroUsd(data.spentMicroUsd)} de ${formatUsdMicroUsd(cap)}`
    : '';
  return (
    <section
      className="ai-usage-card perfil-assistente-usage"
      aria-label="Consumo de IA"
      aria-busy={pending}
    >
      <div className="ai-usage-heading">
        <div>
          <h2>Consumo de IA</h2>
        </div>
        <Button variant="soft" disabled={pending} onClick={onRefresh}>
          Atualizar consumo
        </Button>
      </div>
      {error ? (
        <p className="ai-usage-error" role="alert">
          {error}
        </p>
      ) : null}
      {!data ? (
        <p>
          {pending
            ? 'Carregando consumo…'
            : 'Consumo indisponível. Atualize para consultar os registros.'}
        </p>
      ) : (
        <>
          <p className="ai-usage-spend">{spendLine}</p>
          {percent !== null ? (
            <>
              <div
                className="ai-usage-progress"
                data-tone={tone}
                role="progressbar"
                aria-label="Uso do teto de IA"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(100, Math.round(percent))}
              >
                <span style={{ width: `${Math.min(100, percent)}%` }} />
              </div>
              <p className="ai-usage-percent">{percentText(percent)} do teto utilizado.</p>
            </>
          ) : null}
          {tone === 'danger' ? (
            <p className="ai-usage-warning danger">A IA atingiu o limite de uso deste mês.</p>
          ) : tone === 'warning' ? (
            <p className="ai-usage-warning">80% ou mais do teto mensal utilizado.</p>
          ) : null}
          <p className="ai-usage-period">
            Período: {aiUsagePeriodLabel(data.periodStart, data.periodEnd)} (horário de Brasília).
          </p>
          <p className="ai-usage-cap-note">
            O teto é definido pela Pulso. Fale com a Pulso para ajustar.
          </p>
          <details className="ai-usage-details">
            <summary>Ver consumo técnico</summary>
            <dl className="ai-usage-metrics">
              <div>
                <dt>Consultas registradas no mês</dt>
                <dd>{number(data.usedCalls)}</dd>
              </div>
              <div>
                <dt>Custo reportado (US$)</dt>
                <dd>
                  {data.usage.costMicroUsd === null
                    ? 'Custo não informado'
                    : formatUsdMicroUsd(data.usage.costMicroUsd)}
                </dd>
              </div>
              <div>
                <dt>Tokens de entrada informados</dt>
                <dd>
                  {data.usage.inputTokens === null
                    ? 'Não informados'
                    : number(data.usage.inputTokens)}
                </dd>
              </div>
              <div>
                <dt>Tokens de saída informados</dt>
                <dd>
                  {data.usage.outputTokens === null
                    ? 'Não informados'
                    : number(data.usage.outputTokens)}
                </dd>
              </div>
            </dl>
            <p>
              Inclui {number(data.reservedCalls)} reservas, {number(data.startedCalls)} consultas em
              andamento ou sem conclusão confirmada e {number(data.failedCalls)} falhas. Tentativas
              já iniciadas continuam contando, mesmo se a resposta falhar.
            </p>
            <p>
              {number(data.usage.unmeasuredCostCalls)} consultas sem custo informado e{' '}
              {number(data.usage.unmeasuredTokenCalls)} sem medição completa de tokens. Valores
              informados são parciais quando faltam medições; ausência de custo não significa custo
              zero.
            </p>
            {data.breakdown.length ? (
              <ul className="ai-usage-sources" aria-label="Consultas por origem">
                {data.breakdown.map((row) => (
                  <li key={row.source}>
                    <span>{sourceLabels[row.source] ?? row.source}</span>
                    <strong>{number(row.usedCalls)}</strong>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Nenhuma consulta registrada neste período.</p>
            )}
          </details>
        </>
      )}
    </section>
  );
}

export function AiUsageCard({ expectedTenantId }: { expectedTenantId: string }) {
  const [data, setData] = useState<AiUsageData | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const session = useRef(getSessionGeneration());
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current || session.current !== getSessionGeneration()) return;
    const abort = new AbortController();
    const id = ++sequence.current;
    controller.current = abort;
    inFlight.current = true;
    setPending(true);
    const current = () =>
      !abort.signal.aborted &&
      id === sequence.current &&
      session.current === getSessionGeneration();
    try {
      const response = await apiFetch(endpoint, { signal: abort.signal });
      if (!current()) return;
      if ([401, 403, 404, 423].includes(response.status)) {
        setData(null);
        setError(
          response.status === 423
            ? 'A empresa está suspensa. O consumo de IA está indisponível.'
            : 'Acesso indisponível ao consumo de IA nesta sessão.',
        );
        return;
      }
      if (!response.ok) throw new Error('read_failed');
      const result = (await response.json()) as AiUsageData;
      if (!current()) return;
      if (!validUsage(result)) throw new Error('invalid_usage');
      if (result.tenantId.toLowerCase() !== expectedTenantId.toLowerCase()) {
        setData(null);
        setError('A empresa ativa mudou. Recarregue o painel antes de consultar o consumo.');
        return;
      }
      setData(result);
      setError('');
    } catch {
      if (current())
        setError(
          'Não foi possível atualizar o consumo. Últimos dados preservados, se disponíveis. Tente atualizar novamente.',
        );
    } finally {
      if (current()) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }, [expectedTenantId]);

  useEffect(() => {
    void refresh();
    return () => {
      sequence.current += 1;
      controller.current?.abort();
      inFlight.current = false;
    };
  }, [refresh]);

  return (
    <AiUsageCardView data={data} pending={pending} error={error} onRefresh={() => void refresh()} />
  );
}
