import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { Button } from './ui/index.js';

type Usage = {
  tenantId: string;
  canEdit: boolean;
  monthlyCallLimit: number | null;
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
const number = (value: number) => value.toLocaleString('pt-BR');
const date = (value: string) =>
  new Date(value + 'T00:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'UTC' });
const money = (value: number) =>
  (value / 1_000_000).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });

export function AiUsageCard({ expectedTenantId }: { expectedTenantId: string }) {
  const [data, setData] = useState<Usage | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [noLimit, setNoLimit] = useState(true);
  const [limit, setLimit] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const session = useRef(getSessionGeneration());
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  const inFlight = useRef(false);

  function clearPrivateData() {
    setData(null);
    setLimit('');
    setNoLimit(true);
    setNotice('');
  }
  const refresh = useCallback(async () => {
    if (inFlight.current || session.current !== getSessionGeneration()) return;
    const abort = new AbortController();
    const id = ++sequence.current;
    controller.current = abort;
    inFlight.current = true;
    setPending(true);
    setNotice('');
    const current = () =>
      !abort.signal.aborted &&
      id === sequence.current &&
      session.current === getSessionGeneration();
    try {
      const response = await apiFetch(endpoint, { signal: abort.signal });
      if (!current()) return;
      if ([401, 403, 404, 423].includes(response.status)) {
        clearPrivateData();
        setError(
          response.status === 423
            ? 'A empresa está suspensa. O consumo de IA está indisponível.'
            : 'Acesso indisponível ao consumo de IA nesta sessão.',
        );
        return;
      }
      if (!response.ok) throw new Error('read_failed');
      const result = (await response.json()) as Usage;
      if (!current()) return;
      if (
        typeof result.tenantId !== 'string' ||
        typeof result.canEdit !== 'boolean' ||
        !Number.isSafeInteger(result.revision) ||
        !Number.isSafeInteger(result.usedCalls) ||
        !(result.monthlyCallLimit === null || Number.isSafeInteger(result.monthlyCallLimit)) ||
        !result.usage ||
        !Array.isArray(result.breakdown)
      )
        throw new Error('invalid_usage');
      if (result.tenantId.toLowerCase() !== expectedTenantId.toLowerCase()) {
        clearPrivateData();
        setNeedsRefresh(true);
        setError(
          'A empresa ativa mudou. Recarregue o painel antes de consultar ou alterar o consumo.',
        );
        return;
      }
      setData(result);
      setLimit(result.monthlyCallLimit === null ? '' : String(result.monthlyCallLimit));
      setNoLimit(result.monthlyCallLimit === null);
      setNeedsRefresh(false);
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

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      !data?.canEdit ||
      inFlight.current ||
      needsRefresh ||
      session.current !== getSessionGeneration()
    )
      return;
    const value = noLimit ? null : /^\d+$/.test(limit.trim()) ? Number(limit) : NaN;
    if (value !== null && (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000)) {
      setError('Informe um número inteiro entre 0 e 1.000.000 ou escolha Sem limite mensal.');
      return;
    }
    const snapshot = data;
    const abort = new AbortController();
    const id = ++sequence.current;
    controller.current = abort;
    inFlight.current = true;
    setPending(true);
    setError('');
    setNotice('');
    const current = () =>
      !abort.signal.aborted &&
      id === sequence.current &&
      session.current === getSessionGeneration();
    try {
      const response = await apiFetch(endpoint, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          monthlyCallLimit: value,
          revision: snapshot.revision,
          expectedTenantId,
        }),
      });
      if (!current()) return;
      if ([401, 403, 404, 423].includes(response.status)) {
        clearPrivateData();
        setError(
          response.status === 423
            ? 'A empresa está suspensa. O consumo de IA está indisponível.'
            : 'Acesso indisponível para alterar o limite nesta sessão.',
        );
        return;
      }
      if (response.status === 409) {
        setNeedsRefresh(true);
        setError(
          'A empresa ou o limite mudou em outra sessão. Atualize os dados antes de salvar novamente.',
        );
        return;
      }
      if (!response.ok) throw new Error('save_uncertain');
      const receipt = (await response.json()) as Pick<
        Usage,
        'tenantId' | 'monthlyCallLimit' | 'revision'
      >;
      if (!current()) return;
      if (
        receipt.tenantId !== snapshot.tenantId ||
        receipt.monthlyCallLimit !== value ||
        receipt.revision !== snapshot.revision + 1
      )
        throw new Error('invalid_receipt');
      setData({ ...snapshot, ...receipt });
      setNotice(
        value === null
          ? 'Limite salvo: sem limite mensal.'
          : 'Limite salvo: ' + number(value) + ' consultas por mês.',
      );
    } catch {
      if (current()) {
        setNeedsRefresh(true);
        setError(
          'Não foi possível confirmar o limite salvo. Atualize os dados antes de tentar novamente.',
        );
      }
    } finally {
      if (current()) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  const ceiling = data?.monthlyCallLimit;
  const paused = ceiling === 0;
  const reached =
    data && ceiling !== null && ceiling !== undefined && ceiling > 0 && data.usedCalls >= ceiling;
  const warning =
    data &&
    ceiling !== null &&
    ceiling !== undefined &&
    ceiling > 0 &&
    data.usedCalls >= Math.ceil(ceiling * 0.8);
  return (
    <section
      className="ai-usage-card perfil-assistente-usage"
      aria-label="Consumo de IA"
      aria-busy={pending}
    >
      <div className="ai-usage-heading">
        <div>
          <span className="eyebrow">Controle de consultas</span>
          <h2>Consumo de IA</h2>
        </div>
        <Button variant="soft" disabled={pending} onClick={() => void refresh()}>
          Atualizar consumo
        </Button>
      </div>
      {error ? (
        <p className="ai-usage-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="ai-usage-notice" role="status">
          {notice}
        </p>
      ) : null}
      {!data ? (
        <p>
          {pending
            ? 'Carregando consumo…'
            : 'Consumo indisponível. Atualize para consultar os registros.'}
        </p>
      ) : (
        <details className="ai-usage-details">
          <summary>Ver consumo técnico</summary>
          <p>
            Período: {date(data.periodStart)} até {date(data.periodEnd)} (exclusivo), UTC.
          </p>
          <dl className="ai-usage-metrics">
            <div>
              <dt>Consultas registradas no mês</dt>
              <dd>{number(data.usedCalls)}</dd>
            </div>
            <div>
              <dt>Custo reportado (USD)</dt>
              <dd>
                {data.usage.costMicroUsd === null
                  ? 'Custo não informado'
                  : money(data.usage.costMicroUsd)}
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
          <p>Limite salvo: {ceiling === null ? 'sem limite mensal' : number(ceiling!)}.</p>
          {paused ? (
            <p className="ai-usage-warning">
              Novas consultas de IA pausadas. O recebimento de mensagens e o atendimento manual
              continuam disponíveis.
            </p>
          ) : reached ? (
            <p className="ai-usage-warning">
              Limite mensal atingido. Novas consultas aguardam o próximo mês UTC ou uma alteração
              explícita do proprietário.
            </p>
          ) : warning ? (
            <p className="ai-usage-warning">80% ou mais do limite mensal utilizado.</p>
          ) : null}
          <p>
            Inclui {number(data.reservedCalls)} reservas, {number(data.startedCalls)} consultas em
            andamento ou sem conclusão confirmada e {number(data.failedCalls)} falhas. Tentativas já
            iniciadas continuam contando, mesmo se a resposta falhar.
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
          <p>
            Histórico disponível desde a ativação deste controle, sem recuperar consultas
            anteriores. Este limite controla consultas da Pulso; o custo reportado não é uma fatura
            nem um teto financeiro do provedor.
          </p>
          {data.canEdit ? (
            <form onSubmit={save} aria-label="Limite de consultas de IA" className="ai-usage-form">
              <label className="ai-usage-unlimited">
                <input
                  type="checkbox"
                  checked={noLimit}
                  disabled={pending}
                  onChange={(e) => setNoLimit(e.target.checked)}
                />
                Sem limite mensal
              </label>
              <label>
                Limite mensal de consultas
                <input
                  type="number"
                  className="ui-input"
                  min="0"
                  max="1000000"
                  step="1"
                  inputMode="numeric"
                  value={limit}
                  disabled={pending || noLimit}
                  onChange={(e) => setLimit(e.target.value)}
                />
              </label>
              <Button type="submit" variant="primary" disabled={pending || needsRefresh}>
                {pending ? 'Aguarde…' : 'Salvar limite'}
              </Button>
              <small>
                0 pausa novas consultas. Salvar não consulta a IA nem reenvia atendimentos
                pendentes. Atualizar consumo recarrega o valor salvo e substitui a edição deste
                campo.
              </small>
            </form>
          ) : (
            <p>
              Somente o proprietário pode alterar o limite. Esta sessão permite apenas consultar.
            </p>
          )}
        </details>
      )}
    </section>
  );
}
