import { useState } from 'react';
import { apiFetch } from './api.js';
import { FirstSteps } from './first-steps.js';
import { usePanelResource } from './panel-resource.js';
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

type ContactView = { name: string | null; whatsappUserId: string };

type QuoteItem = {
  id: string;
  conversationId: string;
  contact: ContactView;
  scope: {
    facts?: Array<{ key: string; value: string }>;
    updates?: Array<{ key: string; value: string }>;
  };
  createdAt: string;
};

type PaymentItem = {
  id: string;
  conversationId: string;
  contact: ContactView;
  quoteAmountCents: number;
  expectedAmountCents: number | null;
  receiptReceivedAt: string;
};

type HumanItem = {
  id: string;
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  conversationId: string | null;
  reasonCode: string | null;
  openedAt: string;
};

type ActionCenterView = {
  quotesAwaitingValue: { count: number; items: QuoteItem[] };
  paymentsAwaitingVerification: { count: number; items: PaymentItem[] };
  humanAttention: { count: number; items: HumanItem[] };
};

type ConversationView = {
  id: string;
  contact: ContactView;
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

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3_600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3_600).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} h`;
}

function formatAge(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.floor(hours / 24)} d`;
}

function contactName(contact: ContactView | undefined): string {
  return contact?.name?.trim() || contact?.whatsappUserId || 'Contato';
}

function quoteDetail(quote: QuoteItem): string {
  const facts = [...(quote.scope.facts ?? []), ...(quote.scope.updates ?? [])]
    .map((fact) => fact.value.trim())
    .filter(Boolean)
    .slice(0, 2);
  return facts.length ? facts.join(' · ') : 'Contexto pronto para decisão.';
}

function humanLabel(item: HumanItem): string {
  if (item.kind === 'HUMAN_REQUEST') return 'Pedido de atendimento humano';
  if (item.reasonCode === 'KNOWLEDGE_GAP') return 'Dúvida que precisa de você';
  if (item.reasonCode === 'KNOWLEDGE_CONFLICT') return 'Informação conflitante';
  return 'Atendimento humano';
}

type QueueItem = {
  key: string;
  kind: 'quote' | 'payment' | 'human';
  title: string;
  badge: string;
  contact: string;
  detail: string;
  age: string;
  action: string;
  conversationId: string;
};

function buildQueue(
  actionCenter: ActionCenterView | null,
  conversations: ConversationView[],
): QueueItem[] {
  if (!actionCenter) return [];
  const nameFor = (conversationId: string) =>
    contactName(conversations.find((item) => item.id === conversationId)?.contact);
  return [
    ...actionCenter.quotesAwaitingValue.items.map((quote) => ({
      key: `quote:${quote.id}`,
      kind: 'quote' as const,
      title: 'Orçamento aguardando valor',
      badge: 'Aguardando orçamento',
      contact: contactName(quote.contact),
      detail: quoteDetail(quote),
      age: formatAge(quote.createdAt),
      action: 'Definir valor',
      conversationId: quote.conversationId,
    })),
    ...actionCenter.paymentsAwaitingVerification.items.map((payment) => ({
      key: `payment:${payment.id}`,
      kind: 'payment' as const,
      title: 'Pagamento para confirmar',
      badge: 'Aguardando pagamento',
      contact: contactName(payment.contact),
      detail: `Comprovante recebido · ${money.format(
        (payment.expectedAmountCents ?? payment.quoteAmountCents) / 100,
      )}`,
      age: formatAge(payment.receiptReceivedAt),
      action: 'Confirmar pagamento',
      conversationId: payment.conversationId,
    })),
    ...actionCenter.humanAttention.items
      .filter((item): item is HumanItem & { conversationId: string } =>
        Boolean(item.conversationId),
      )
      .map((item) => ({
        key: `human:${item.id}`,
        kind: 'human' as const,
        title: humanLabel(item),
        badge: 'Pendência',
        contact: nameFor(item.conversationId),
        detail: item.reasonCode
          ? item.reasonCode.replaceAll('_', ' ').toLocaleLowerCase('pt-BR')
          : 'A IA está em silêncio até você resolver.',
        age: formatAge(item.openedAt),
        action: 'Responder pelo WhatsApp',
        conversationId: item.conversationId,
      })),
  ];
}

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

function QueueRow({ item, onOpen }: { item: QueueItem; onOpen: (id: string) => void }) {
  const symbol = item.kind === 'quote' ? 'OR' : item.kind === 'payment' ? 'PG' : '!';
  return (
    <li className="today-queue-row" data-testid="today-queue-item" data-kind={item.kind}>
      <span className={`today-queue-icon today-queue-${item.kind}`} aria-hidden="true">
        {symbol}
      </span>
      <div className="today-queue-main">
        <div className="today-queue-title">
          {item.title}
          <Badge
            tone={item.kind === 'quote' ? 'brand' : item.kind === 'payment' ? 'warning' : 'neutral'}
          >
            {item.badge}
          </Badge>
        </div>
        <p className="today-queue-text">
          <strong>{item.contact}</strong>
          {item.detail ? <span> · {item.detail}</span> : null}
        </p>
      </div>
      <span className="today-queue-time">{item.age}</span>
      <button
        className="ui-button today-queue-action"
        data-variant="soft"
        type="button"
        aria-label={`${item.action} · ${item.contact}`}
        onClick={() => onOpen(item.conversationId)}
      >
        {item.action}
      </button>
    </li>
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
  const queue = buildQueue(actionCenter, conversations);
  const totalPendencies =
    (actionCenter?.quotesAwaitingValue.count ?? 0) +
    (actionCenter?.paymentsAwaitingVerification.count ?? 0) +
    (actionCenter?.humanAttention.count ?? 0);
  const metricsLoading = summaryLoading && !summary;
  const actionMissing = !actionCenter && !actionLoading;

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
                    : formatDuration(summary.aiResponseSeconds)
                }
                note="Média entre a mensagem e a resposta"
              />
              <Metric
                metric="humano"
                label="Resposta humana"
                value={
                  summary.humanResponseSeconds === null
                    ? null
                    : formatDuration(summary.humanResponseSeconds)
                }
                note="Média das pendências resolvidas"
              />
              <Metric
                metric="pendencias"
                label="Pendências abertas"
                value={String(summary.openPendencies)}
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

        <div className="today-queue-section" data-tour="today-queue">
          <Section
            title="O que precisa de você agora"
            meta={
              totalPendencies
                ? `${totalPendencies} ${totalPendencies === 1 ? 'pendência' : 'pendências'}`
                : undefined
            }
            action={
              <Button variant="ghost" onClick={onOpenConversations}>
                Abrir conversas
              </Button>
            }
          >
            {actionError && actionCenter ? (
              <p className="today-inline-error" role="alert">
                {actionError}
                <Button size="sm" onClick={onRetryActions}>
                  Tentar de novo
                </Button>
              </p>
            ) : null}
            {actionLoading && !actionCenter ? (
              <div className="today-queue today-queue-skeleton" aria-label="Carregando pendências">
                {Array.from({ length: 3 }, (_, index) => (
                  <div className="today-queue-row" key={index}>
                    <Skeleton
                      width="30px"
                      height="30px"
                      radius="9px"
                      label="Carregando pendência"
                    />
                    <Skeleton width="100%" height="14px" label="Carregando pendência" />
                  </div>
                ))}
              </div>
            ) : actionError && !actionCenter ? (
              <div className="today-actions-error">
                <ErrorState
                  title="Não foi possível carregar as pendências"
                  description={actionError}
                  onRetry={onRetryActions}
                />
              </div>
            ) : queue.length ? (
              <ul className="today-queue" aria-label="Pendências abertas">
                {queue.map((item) => (
                  <QueueRow key={item.key} item={item} onOpen={onOpenConversation} />
                ))}
              </ul>
            ) : actionMissing ? null : (
              <EmptyState
                symbol={summary && summary.conversations === 0 ? '…' : '✓'}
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
            )}
          </Section>
        </div>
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
  const [period, setPeriod] = useState<TodayPeriod>('7');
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
