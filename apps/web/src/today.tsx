import { useState } from 'react';
import { apiFetch } from './api.js';
import { formatResponseTime } from './duration.js';
import { FirstSteps } from './first-steps.js';
import { usePanelResource } from './panel-resource.js';
import {
  PendencyList,
  pendencyCount,
  pendencyMeta,
  type ActionCenterView,
  type ConversationView,
} from './pendencies.js';
import { Badge, Button, EmptyState, ErrorState, Page, Section, Skeleton } from './ui/index.js';
import './today.css';

export type TodayPeriod = 'hoje' | '7' | '30';

export type TodaySummary = {
  conversations: number;
  sales: number;
  conversionRate: number | null;
  aiResponseSeconds: number | null;
  humanResponseSeconds: number | null;
  openPendencies: number;
};

type TodayViewProps = {
  period: TodayPeriod;
  onPeriodChange: (period: TodayPeriod) => void;
  summary: TodaySummary | null;
  summaryLoading: boolean;
  summaryError: string;
  onRetrySummary: () => void;
  actionCenter: ActionCenterView | null;
  conversations: ConversationView[];
  actionLoading: boolean;
  actionError: string;
  onRetryActions: () => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenConversations: () => void;
};

function PeriodFilter({
  period,
  onChange,
}: {
  period: TodayPeriod;
  onChange: (period: TodayPeriod) => void;
}) {
  return (
    <div className="today-period" role="group" aria-label="Período" data-tour="today-period">
      {(
        [
          ['hoje', 'Hoje'],
          ['7', '7 dias'],
          ['30', '30 dias'],
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          className="today-period-button"
          type="button"
          aria-pressed={period === value}
          onClick={() => onChange(value)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Metric({
  metric,
  label,
  value,
  note,
  adornment,
  tone,
}: {
  metric: string;
  label: string;
  value: string | null;
  note: string;
  adornment?: string;
  tone?: 'alert';
}) {
  return (
    <article
      className={tone === 'alert' ? 'today-metric today-metric-alert' : 'today-metric'}
      data-testid="today-metric"
      data-metric={metric}
    >
      <span className="today-metric-label">
        {label}
        {adornment ? <Badge tone="success">{adornment}</Badge> : null}
      </span>
      <strong className="today-metric-value" data-empty={value === null ? 'true' : undefined}>
        {value ?? 'Sem dado'}
      </strong>
      <span className="today-metric-note">{note}</span>
    </article>
  );
}

export function TodayView({
  period,
  onPeriodChange,
  summary,
  summaryLoading,
  summaryError,
  onRetrySummary,
  actionCenter,
  conversations,
  actionLoading,
  actionError,
  onRetryActions,
  onOpenConversation,
  onOpenConversations,
}: TodayViewProps) {
  const totalPendencies = pendencyCount(actionCenter);
  const metricsLoading = summaryLoading && !summary;

  return (
    <Page
      title="Hoje"
      description="O que aconteceu e o que precisa de você agora."
      actions={<PeriodFilter period={period} onChange={onPeriodChange} />}
    >
      <div
        className="today"
        role="region"
        aria-label="Hoje"
        aria-busy={metricsLoading || actionLoading}
        data-testid="today-page"
      >
        <div className="first-steps-slot">
          <FirstSteps variant="card" />
        </div>
        <section
          className="today-metrics"
          aria-label="Métricas do período"
          data-tour="today-metrics"
        >
          {metricsLoading ? (
            Array.from({ length: 6 }, (_, index) => (
              <div className="today-metric" data-testid="today-metric" key={index}>
                <Skeleton width="70%" height="12px" label="Carregando métrica" />
                <Skeleton width="46%" height="28px" radius="6px" label="Carregando valor" />
                <Skeleton width="88%" height="10px" label="Carregando legenda" />
              </div>
            ))
          ) : summaryError && !summary ? (
            <div className="today-metrics-error">
              <ErrorState
                title="Não foi possível carregar as métricas"
                description="Os números do período não chegaram. Tente de novo."
                onRetry={onRetrySummary}
              />
            </div>
          ) : summary ? (
            <>
              <Metric
                metric="conversas"
                label="Conversas"
                value={String(summary.conversations)}
                note="Conversas com mensagem no período"
              />
              <Metric
                metric="vendas"
                label="Vendas"
                adornment="Comprou"
                value={String(summary.sales)}
                note="Pagamento confirmado no período"
              />
              <Metric
                metric="conversao"
                label="Conversão"
                value={
                  summary.conversionRate === null
                    ? null
                    : summary.conversionRate.toLocaleString('pt-BR', {
                        style: 'percent',
                        minimumFractionDigits: 1,
                        maximumFractionDigits: 1,
                      })
                }
                note="Comprou ÷ conversas do período"
              />
              <Metric
                metric="ia"
                label="Resposta da IA"
                value={
                  summary.aiResponseSeconds === null
                    ? null
                    : formatResponseTime(summary.aiResponseSeconds)
                }
                note="Média entre a mensagem e a resposta"
              />
              <Metric
                metric="humano"
                label="Resposta humana"
                value={
                  summary.humanResponseSeconds === null
                    ? null
                    : formatResponseTime(summary.humanResponseSeconds)
                }
                note="Média das pendências resolvidas"
              />
              <Metric
                metric="pendencias"
                label="Pendências abertas"
                // O mesmo número da aba Pendências e do menu: sai da lista
                // acionável já carregada, não de uma segunda consulta.
                value={actionCenter === null ? null : String(totalPendencies)}
                note="Esperando você agora"
                tone="alert"
              />
            </>
          ) : (
            <div className="today-metrics-error">
              <ErrorState
                title="Não foi possível carregar as métricas"
                description="Os números do período não chegaram. Tente de novo."
                onRetry={onRetrySummary}
              />
            </div>
          )}
        </section>

        <Section
          title="O que precisa de você agora"
          meta={pendencyMeta(totalPendencies)}
          action={
            <Button variant="ghost" onClick={onOpenConversations}>
              Abrir conversas
            </Button>
          }
        >
          <PendencyList
            actionCenter={actionCenter}
            conversations={conversations}
            loading={actionLoading}
            error={actionError}
            onRetry={onRetryActions}
            onOpenConversation={onOpenConversation}
            emptyState={
              <EmptyState
                icon={summary && summary.conversations === 0 ? 'chat' : 'check'}
                title={
                  summary && summary.conversations === 0
                    ? 'Ainda sem conversas'
                    : 'Nada esperando por você agora'
                }
                description={
                  summary && summary.conversations === 0
                    ? 'Quando a IA responder ao primeiro cliente, os números e as pendências aparecem aqui.'
                    : 'Orçamentos, pagamentos e pedidos de atendimento humano aparecem aqui quando precisam de uma decisão sua.'
                }
                action={
                  <Button variant="soft" onClick={onOpenConversations}>
                    Abrir conversas
                  </Button>
                }
              />
            }
          />
        </Section>
      </div>
    </Page>
  );
}

async function loadSummary(period: TodayPeriod, signal: AbortSignal): Promise<TodaySummary> {
  const response = await apiFetch(`/api/today?period=${period}`, { signal });
  if (!response.ok) throw new Error('Não foi possível carregar as métricas do período.');
  return (await response.json()) as TodaySummary;
}

export function TodayPage({
  actionCenter,
  conversations,
  loading,
  error,
  onOpenPendingConversation,
  onRefresh,
  onOpenConversations,
}: {
  actionCenter: ActionCenterView | null;
  conversations: ConversationView[];
  loading: boolean;
  error: string;
  onOpenPendingConversation: (id: string) => void;
  onRefresh: () => Promise<void>;
  onOpenConversations: () => void;
}) {
  // A página se chama Hoje: abre no dia corrente. As janelas de 7 e 30 dias
  // continuam a um toque, mas não podem ser o número que o dono lê como "hoje".
  const [period, setPeriod] = useState<TodayPeriod>('hoje');
  const [summary, setSummary] = useState<TodaySummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [summaryLoading, setSummaryLoading] = useState(true);
  const summaryResource = usePanelResource<TodaySummary>({
    key: () => `today:${period}`,
    load: (signal) => loadSummary(period, signal),
    clearOnKeyChange: true,
    classifyError: (cause) => ({
      message:
        cause instanceof Error
          ? cause.message
          : 'Não foi possível carregar as métricas do período.',
    }),
    onData: setSummary,
    onError: (message) => setSummaryError(message ?? ''),
    onClear: () => {
      setSummary(null);
      setSummaryError('');
    },
    onLoading: setSummaryLoading,
  });

  return (
    <TodayView
      period={period}
      onPeriodChange={setPeriod}
      summary={summary}
      summaryLoading={summaryLoading}
      summaryError={summaryError}
      onRetrySummary={() => void summaryResource.reload()}
      actionCenter={actionCenter}
      conversations={conversations}
      actionLoading={loading}
      actionError={error}
      onRetryActions={() => void onRefresh().catch(() => undefined)}
      onOpenConversation={onOpenPendingConversation}
      onOpenConversations={onOpenConversations}
    />
  );
}
