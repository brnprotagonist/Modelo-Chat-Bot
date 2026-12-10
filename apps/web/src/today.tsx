import { useState, type ReactNode } from 'react';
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

const PERIODS: ReadonlyArray<readonly [TodayPeriod, string]> = [
  ['hoje', 'Hoje'],
  ['7', '7 dias'],
  ['30', '30 dias'],
];

/** Título da seção de números: "Como foi hoje" / "Como foram os últimos 7 dias". */
function metricsTitle(period: TodayPeriod): string {
  return period === 'hoje' ? 'Como foi hoje' : `Como foram os últimos ${period} dias`;
}

const dateFormat = new Intl.DateTimeFormat('pt-BR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/** Data real de hoje, como o dono a lê: "Quinta-feira, 10 de dezembro". */
function todayLabel(now: Date): string {
  const label = dateFormat.format(now);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function PeriodFilter({
  period,
  onChange,
}: {
  period: TodayPeriod;
  onChange: (period: TodayPeriod) => void;
}) {
  return (
    <div
      className="today-period ui-tablist"
      role="group"
      aria-label="Período"
      data-tour="today-period"
    >
      {PERIODS.map(([value, label]) => (
        <button
          key={value}
          className="today-period-button ui-tab"
          type="button"
          onClick={() => onChange(value)}
          aria-pressed={period === value}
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
  adornment?: ReactNode;
  tone?: 'attention';
}) {
  return (
    <article
      className="today-metric"
      data-tone={tone}
      data-testid="today-metric"
      data-metric={metric}
    >
      <span className="today-metric-label">
        {label}
        {adornment}
      </span>
      <strong className="today-metric-value" data-empty={value === null ? 'true' : undefined}>
        {value ?? 'Sem dado'}
      </strong>
      <span className="today-metric-note">{note}</span>
    </article>
  );
}

/**
 * Faixa de abertura: data real e o estado honesto do dia. O título grande do
 * design traz o nome do dono e a contagem de conversas com a IA, dado que a API
 * do painel ainda não entrega à Hoje: aqui fica só o que a tela sabe de fato.
 */
function TodayHero({
  pendencies,
  conversations,
  onOpenConversations,
}: {
  pendencies: number;
  conversations: number | null;
  onOpenConversations: () => void;
}) {
  const waiting = pendencies > 0;
  return (
    <div className="today-hero">
      <span className="today-hero-date">{todayLabel(new Date())}</span>
      <div className="today-hero-row">
        <div className="today-hero-copy">
          <p className="today-hero-lede">
            <strong>
              {waiting
                ? `${pendencies} ${pendencies === 1 ? 'cliente está esperando' : 'clientes estão esperando'} você.`
                : 'Tudo em dia.'}
            </strong>
          </p>
          <p className="today-hero-sub">
            {waiting
              ? 'A IA continua atendendo o resto enquanto você decide.'
              : conversations === 0
                ? 'Sem conversas no período. O dia começa a aparecer aqui com a primeira mensagem.'
                : 'Sem decisões pendentes. Os números do período estão logo abaixo.'}
          </p>
        </div>
        {waiting ? (
          <Button variant="primary" size="lg" onClick={onOpenConversations}>
            Abrir conversas
          </Button>
        ) : null}
      </div>
    </div>
  );
}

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
  const noConversations = summary !== null && summary.conversations === 0;
  const metricsError = (
    <div className="today-metrics-error">
      <ErrorState
        title="Não foi possível carregar as métricas"
        description="Os números do período não chegaram. Tente de novo."
        onRetry={onRetrySummary}
        flat
      />
    </div>
  );

  return (
    <Page title="Hoje">
      <div
        className="today"
        role="region"
        aria-label="Hoje"
        aria-busy={metricsLoading || actionLoading}
        data-testid="today-page"
      >
        <TodayHero
          pendencies={totalPendencies}
          conversations={summary ? summary.conversations : null}
          onOpenConversations={onOpenConversations}
        />

        <div className="first-steps-slot">
          <FirstSteps variant="card" />
        </div>

        <Section title="O que precisa de você agora" meta={pendencyMeta(totalPendencies)}>
          <PendencyList
            actionCenter={actionCenter}
            conversations={conversations}
            loading={actionLoading}
            error={actionError}
            onRetry={onRetryActions}
            onOpenConversation={onOpenConversation}
            emptyState={
              <EmptyState
                icon={noConversations ? 'chat' : 'check'}
                title={noConversations ? 'Ainda sem conversas' : 'Nada esperando por você agora'}
                description={
                  noConversations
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

        {/* O título "Como foi hoje" não vira nome de região: os e2e (e os
            leitores de tela) chamam de `Hoje` só a região da página. */}
        <section
          className="ui-section"
          aria-label="Métricas do período"
          aria-busy={metricsLoading}
          data-tour="today-metrics"
        >
          <div className="ui-section-head">
            <h2 className="ui-section-title">{metricsTitle(period)}</h2>
            <PeriodFilter period={period} onChange={onPeriodChange} />
          </div>
          <div className="today-metrics">
            {metricsLoading ? (
              Array.from({ length: 6 }, (_, index) => (
                <div className="today-metric" data-testid="today-metric" key={index}>
                  <Skeleton width="70%" height="12px" label="Carregando métrica" />
                  <Skeleton width="46%" height="28px" radius="6px" label="Carregando valor" />
                  <Skeleton width="88%" height="10px" label="Carregando legenda" />
                </div>
              ))
            ) : summaryError && !summary ? (
              metricsError
            ) : summary ? (
              <>
                <Metric
                  metric="conversas"
                  label="Conversas"
                  value={String(summary.conversations)}
                  note="Com mensagem no período"
                />
                <Metric
                  metric="vendas"
                  label="Vendas"
                  adornment={<Badge stage="comprou">Comprou</Badge>}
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
                  tone={totalPendencies > 0 ? 'attention' : undefined}
                />
              </>
            ) : (
              metricsError
            )}
          </div>
        </section>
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
