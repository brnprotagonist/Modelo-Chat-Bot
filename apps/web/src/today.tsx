import { useEffect, useState, type ReactNode } from 'react';
import { apiFetch } from './api.js';
import { notifyConversationChanged } from './conversation-events.js';
import { formatResponseTime, formatElapsedMinutes } from './duration.js';
import { FirstSteps } from './first-steps.js';
import { usePanelResource } from './panel-resource.js';
import { pendencyCount, type ActionCenterView, type ConversationView } from './pendencies.js';
import { PENDENCY_LATE_MINUTES, pendencyDetail, pendencyTitle } from './pendency-labels.js';
import { useNow } from './relative-time.js';
import { ReturnToAiNotice, returnToAiNotice, type ReturnToAiResponse } from './return-to-ai.js';
import { Badge, Button, ErrorState, Skeleton } from './ui/index.js';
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

/* ---------- Ilustrações dos estados vazios (formas do símbolo da Pulso) ---------- */

const BUBBLE_PATH = 'M10 8h44c12 0 19 7 19 18s-7 18-19 18H10V8Z M10 44v14l14-14';

function illustration(kind: 'done' | 'chat'): ReactNode {
  return (
    <svg className="today-illus" viewBox="0 0 140 96" aria-hidden="true">
      {kind === 'done' ? (
        <>
          <path
            d={BUBBLE_PATH}
            transform="translate(30 14) scale(1.05)"
            fill="#efeafb"
            stroke="#6e58a8"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path
            d="M50 44l9 9 18-19"
            fill="none"
            stroke="#147d64"
            strokeWidth="5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <path
            d={BUBBLE_PATH}
            transform="translate(54 8) scale(0.8)"
            fill="#fff"
            stroke="#c9bfe6"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <path
            d={BUBBLE_PATH}
            transform="translate(20 26)"
            fill="#efeafb"
            stroke="#6e58a8"
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <circle cx="42" cy="52" r="4.2" fill="#62efa7" />
          <circle cx="55" cy="52" r="4.2" fill="#62efa7" />
          <circle cx="68" cy="52" r="4.2" fill="#62efa7" />
        </>
      )}
    </svg>
  );
}

/* ---------- Ícones próprios da tela (traço do design, 24 px) ---------- */

function TodayIcon({ children }: { children: ReactNode }) {
  return (
    <svg
      className="ui-icon today-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const SUN = (
  <>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </>
);

const SUNRISE = (
  <>
    <path d="M17 18a5 5 0 0 0-10 0" />
    <path d="M12 3v6M8 6l4-3 4 3M4.2 11.2l1.4 1.4M2 18h2M20 18h2M18.4 12.6l1.4-1.4M22 22H2" />
  </>
);

const MOON = <path d="M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a6.6 6.6 0 0 0 10 10Z" />;

const ARROW_RIGHT = <path d="M5 12h14M12 5l7 7-7 7" />;

const FLAG = <path d="M5 21V4h11l-2 4 2 4H5" />;

const RECEIPT = (
  <>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2Z" />
    <path d="M9 8h6M9 12h6" />
  </>
);

const TAG = (
  <>
    <path d="M3 12V4h8l10 10-8 8Z" />
    <circle cx="7.5" cy="7.5" r="1.5" />
  </>
);

/* ---------- Abertura ---------- */

type DayPeriod = 'manha' | 'tarde' | 'noite';

function dayPeriod(now: Date): DayPeriod {
  const hour = now.getHours();
  if (hour < 12) return 'manha';
  if (hour < 18) return 'tarde';
  return 'noite';
}

const DAY_ICON: Record<DayPeriod, ReactNode> = {
  manha: SUNRISE,
  tarde: SUN,
  noite: MOON,
};

const GREETING: Record<DayPeriod, string> = {
  manha: 'Bom dia',
  tarde: 'Boa tarde',
  noite: 'Boa noite',
};

/**
 * Primeiro nome do dono, quando a API de sessão o entrega. Sem nome, a
 * saudação fica sem ele: a Hoje não inventa quem está olhando.
 */
function useOwnerFirstName(): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void apiFetch('/api/me', { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { user?: { name?: string | null } } | null) => {
        const first = body?.user?.name?.trim().split(/\s+/)[0];
        setName(first || null);
      })
      .catch(() => setName(null));
    return () => controller.abort();
  }, []);
  return name;
}

function TodayHero({
  firstName,
  pendencies,
  conversations,
  onOpenConversations,
}: {
  firstName: string | null;
  pendencies: number;
  conversations: number | null;
  onOpenConversations: () => void;
}) {
  const now = new Date();
  const wait = dayPeriod(now);
  const waiting = pendencies > 0;
  const greeting = firstName ? `${GREETING[wait]}, ${firstName}.` : `${GREETING[wait]}.`;
  return (
    <div className="today-hero" data-period={wait}>
      <span className="today-hero-date">
        <TodayIcon>{DAY_ICON[wait]}</TodayIcon>
        {todayLabel(now)}
      </span>
      <div className="today-hero-row">
        <div className="today-hero-copy">
          <h1 className="today-hero-title">
            {greeting}{' '}
            <em>
              {waiting
                ? `${pendencies} ${pendencies === 1 ? 'cliente está esperando' : 'clientes estão esperando'} você.`
                : 'Tudo em dia.'}
            </em>
          </h1>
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
            Resolver agora
            <TodayIcon>{ARROW_RIGHT}</TodayIcon>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/* ---------- O que precisa de você agora ---------- */

type NeedKind = 'pendencia' | 'pagamento' | 'orcamento';

type NeedItem = {
  key: string;
  kind: NeedKind;
  /** Assunto da Pendência: texto do leitor de tela e dos testes, o design
   *  mostra a pessoa; o cabeçalho da coluna diz o assunto. */
  title: string;
  contact: string;
  expects: string;
  at: string;
  /** Rótulo completo da ação, para quem navega por leitor de tela. */
  action: string;
  conversationId: string;
  /** Devolve a conversa para a IA em vez de abrir a conversa. */
  returnToAi: boolean;
};

/** Bloqueios da própria IA que "Devolver para a IA" encerra (mesma lista do backend). */
const RETURN_TO_AI_REASONS = new Set([
  'SALES_RETRY_BLOCKED',
  'SALES_DECISION_REJECTED',
  'AI_PROVIDER_BUDGET',
]);

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function contactName(contact: { name: string | null; whatsappUserId: string } | undefined): string {
  return contact?.name?.trim() || contact?.whatsappUserId || 'Contato';
}

type ScopeFact = { key: string; value: string };

function quoteExpects(facts: ScopeFact[], updates: ScopeFact[]): string {
  const values = [...facts, ...updates]
    .map((fact) => fact.value.trim())
    .filter(Boolean)
    .slice(0, 2);
  return values.length ? values.join(' · ') : 'Contexto pronto para decisão.';
}

function buildNeeds(
  actionCenter: ActionCenterView | null,
  conversations: ConversationView[],
): NeedItem[] {
  if (!actionCenter) return [];
  const nameFor = (conversationId: string) =>
    contactName(conversations.find((item) => item.id === conversationId)?.contact);
  return [
    ...actionCenter.quotesAwaitingValue.items.map((quote) => ({
      key: `quote:${quote.id}`,
      kind: 'orcamento' as const,
      title: 'Orçamento aguardando valor',
      contact: contactName(quote.contact),
      expects: quoteExpects(quote.scope.facts ?? [], quote.scope.updates ?? []),
      at: quote.createdAt,
      action: 'Definir valor',
      conversationId: quote.conversationId,
      returnToAi: false,
    })),
    ...actionCenter.paymentsAwaitingVerification.items.map((payment) => ({
      key: `payment:${payment.id}`,
      kind: 'pagamento' as const,
      title: 'Pagamento para confirmar',
      contact: contactName(payment.contact),
      expects: `Comprovante recebido · ${money.format(
        (payment.expectedAmountCents ?? payment.quoteAmountCents) / 100,
      )}`,
      at: payment.receiptReceivedAt,
      action: 'Confirmar pagamento',
      conversationId: payment.conversationId,
      returnToAi: false,
    })),
    ...actionCenter.humanAttention.items
      .filter((item) => Boolean(item.conversationId))
      .map((item) => {
        const conversationId = item.conversationId as string;
        const aiSide =
          item.kind === 'CRITICAL_BLOCK' &&
          item.reasonCode !== null &&
          RETURN_TO_AI_REASONS.has(item.reasonCode);
        return {
          key: `human:${item.id}`,
          kind: 'pendencia' as const,
          title: pendencyTitle(item.reasonCode, item.kind),
          contact: nameFor(conversationId),
          expects: pendencyDetail(item.reasonCode, item.kind),
          at: item.openedAt,
          action: aiSide ? 'Devolver para a IA' : 'Responder pelo WhatsApp',
          conversationId,
          returnToAi: aiSide,
        };
      }),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
}

const NEED_GROUPS: ReadonlyArray<{
  kind: NeedKind;
  title: string;
  icon: ReactNode;
  tone: 'brand' | 'success' | 'warning';
  empty: string;
}> = [
  {
    kind: 'pendencia',
    title: 'Pendências',
    icon: FLAG,
    tone: 'brand',
    empty: 'Nenhuma pendência agora.',
  },
  {
    kind: 'pagamento',
    title: 'Pagamentos para confirmar',
    icon: RECEIPT,
    tone: 'success',
    empty: 'Nenhum comprovante esperando.',
  },
  {
    kind: 'orcamento',
    title: 'Orçamentos esperando',
    icon: TAG,
    tone: 'warning',
    empty: 'Nenhum orçamento esperando.',
  },
];

/** Avatares do design: iniciais em círculo; o tom sai do nome, sempre o mesmo. */
const AVATAR_TONES = 6;

function avatarTone(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) >>> 0;
  }
  return hash % AVATAR_TONES;
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function useReturnToAi(onDone: () => void, onNotice: (text: string) => void) {
  const [returning, setReturning] = useState('');
  const [returnError, setReturnError] = useState('');

  async function returnToAi(item: NeedItem) {
    if (returning) return;
    setReturning(item.key);
    setReturnError('');
    onNotice('');
    try {
      const response = await apiFetch(`/api/conversations/${item.conversationId}/return-to-ai`, {
        method: 'POST',
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { message?: string } | null;
        setReturnError(
          body?.message ?? 'Não foi possível devolver a conversa para a IA. Tente de novo.',
        );
        return;
      }
      const body = (await response.json().catch(() => null)) as ReturnToAiResponse | null;
      onNotice(returnToAiNotice(body));
      notifyConversationChanged(item.conversationId);
      onDone();
    } catch {
      setReturnError('Não foi possível devolver a conversa para a IA. Tente de novo.');
    } finally {
      setReturning('');
    }
  }

  return { returning, returnError, returnToAi };
}

function NeedRow({
  item,
  now,
  onOpen,
  returning,
  onReturn,
}: {
  item: NeedItem;
  now: number;
  onOpen: (conversationId: string) => void;
  returning: string;
  onReturn: (item: NeedItem) => void;
}) {
  const ageMinutes = Math.max(0, Math.round((now - new Date(item.at).getTime()) / 60_000));
  const late = ageMinutes >= PENDENCY_LATE_MINUTES;
  const age = ageMinutes < 1 ? 'agora' : `há ${formatElapsedMinutes(ageMinutes)}`;
  return (
    <li className="ui-list-row today-need-row" data-testid="today-queue-item" data-kind={item.kind}>
      <span className="today-avatar" data-tone={avatarTone(item.contact)} aria-hidden="true">
        {initials(item.contact)}
      </span>
      <div className="ui-list-main today-need-main">
        <span className="ui-list-title">
          <strong>{item.contact}</strong>
        </span>
        <span className="today-need-expects">{item.expects}</span>
        <span className="today-need-since" data-late={late ? 'true' : undefined}>
          {age}
        </span>
        <span className="sr-only">{item.title}</span>
      </div>
      <div className="today-need-actions">
        <Button
          variant="soft"
          size="sm"
          aria-label={`${item.action} · ${item.contact}`}
          disabled={returning === item.key}
          onClick={() => (item.returnToAi ? onReturn(item) : onOpen(item.conversationId))}
        >
          {returning === item.key ? 'Devolvendo…' : 'Resolver'}
        </Button>
        <button
          type="button"
          className="today-need-link"
          aria-label={`Conversa · ${item.contact}`}
          onClick={() => onOpen(item.conversationId)}
        >
          Conversa
        </button>
      </div>
    </li>
  );
}

function NeedsGrid({
  needs,
  now,
  loading,
  error,
  noConversations,
  onRetry,
  onRefresh,
  onOpenConversation,
  onOpenConversations,
}: {
  needs: NeedItem[];
  now: number;
  loading: boolean;
  error: string;
  noConversations: boolean;
  onRetry: () => void;
  onRefresh: () => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenConversations: () => void;
}) {
  const [notice, setNotice] = useState('');
  const { returning, returnError, returnToAi } = useReturnToAi(onRefresh, setNotice);

  if (loading && !needs.length && error === '' && !noConversations) {
    return (
      <div className="today-needs-grid" aria-label="Carregando pendências">
        {Array.from({ length: 3 }, (_, index) => (
          <div className="ui-list today-need-list" key={index}>
            <div className="ui-list-row today-need-row">
              <Skeleton width="34px" height="34px" radius="50%" label="Carregando pendência" />
              <Skeleton width="100%" height="14px" label="Carregando pendência" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error && !needs.length) {
    return (
      <div className="today-actions-error">
        <ErrorState
          title="Não foi possível carregar as pendências"
          description={error}
          onRetry={onRetry}
        />
      </div>
    );
  }

  if (!needs.length) {
    return (
      <div className="ui-state-card today-empty" data-tone="success">
        {illustration(noConversations ? 'chat' : 'done')}
        <h3 className="ui-state-title">
          {noConversations ? 'Ainda sem conversas' : 'Nada esperando por você agora'}
        </h3>
        <p className="ui-state-description">
          {noConversations
            ? 'Quando a IA responder ao primeiro cliente, os números e as pendências aparecem aqui.'
            : 'Orçamentos, pagamentos e pedidos de atendimento humano aparecem aqui quando precisam de uma decisão sua.'}
        </p>
        <div className="ui-state-actions">
          <Button variant="soft" onClick={onOpenConversations}>
            Abrir conversas
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      {error ? (
        <div className="today-inline-error" role="alert">
          <span>{error}</span>
          <Button size="sm" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      <ReturnToAiNotice className="today-queue-notice" text={notice} />
      {returnError ? (
        <p className="today-inline-error" role="alert">
          {returnError}
        </p>
      ) : null}
      <div className="today-needs-grid" data-tour="today-queue">
        {NEED_GROUPS.map((group) => {
          const items = needs.filter((item) => item.kind === group.kind);
          return (
            <div className="today-needs-group" key={group.kind}>
              <div className="today-needs-head">
                <span className="today-needs-tile" data-tone={group.tone} aria-hidden="true">
                  <TodayIcon>{group.icon}</TodayIcon>
                </span>
                {group.title}
                <span className="today-count-badge">{items.length}</span>
              </div>
              {items.length ? (
                <ul className="ui-list today-need-list">
                  {items.map((item) => (
                    <NeedRow
                      key={item.key}
                      item={item}
                      now={now}
                      onOpen={onOpenConversation}
                      returning={returning}
                      onReturn={(current) => void returnToAi(current)}
                    />
                  ))}
                </ul>
              ) : (
                <div className="ui-list today-need-list">
                  <div className="today-need-empty">
                    <TodayIcon>
                      <path d="m5 12.5 4.5 4.5L19 7.5" />
                    </TodayIcon>
                    {group.empty}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

/* ---------- Números do período ---------- */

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
  hint,
  adornment,
  tone,
  children,
}: {
  metric: string;
  label: string;
  value: string | null;
  hint: ReactNode;
  adornment?: ReactNode;
  tone?: 'attention';
  children?: ReactNode;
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
      {children ?? (
        <strong className="today-metric-value" data-empty={value === null ? 'true' : undefined}>
          {value ?? 'Sem dado'}
        </strong>
      )}
      <span className="today-metric-note">{hint}</span>
    </article>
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
  const firstName = useOwnerFirstName();
  const now = useNow(60_000);
  const totalPendencies = pendencyCount(actionCenter);
  const needs = buildNeeds(actionCenter, conversations);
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

  const iaSeconds = summary?.aiResponseSeconds ?? null;
  const humanSeconds = summary?.humanResponseSeconds ?? null;

  return (
    <div className="ui-page today" data-testid="ui-page">
      <div
        className="today-screen"
        role="region"
        aria-label="Hoje"
        aria-busy={metricsLoading || actionLoading}
        data-testid="today-page"
      >
        {/* O design abre a tela na saudação; o nome da página continua no
            título para leitores de tela e para a navegação por títulos. */}
        <h1 className="sr-only">Hoje</h1>

        <TodayHero
          firstName={firstName}
          pendencies={totalPendencies}
          conversations={summary ? summary.conversations : null}
          onOpenConversations={onOpenConversations}
        />

        <div className="today-steps-mobile">
          <FirstSteps variant="card" />
        </div>

        <section
          className="ui-section"
          aria-label="O que precisa de você agora"
          data-testid="ui-section"
        >
          <div className="ui-section-head">
            <h2 className="ui-section-title">O que precisa de você agora</h2>
            {totalPendencies ? (
              <span className="ui-section-meta">Do mais antigo para o mais novo</span>
            ) : null}
          </div>
          <NeedsGrid
            needs={needs}
            now={now}
            loading={actionLoading}
            error={actionError}
            noConversations={noConversations}
            onRetry={onRetryActions}
            onRefresh={onRetryActions}
            onOpenConversation={onOpenConversation}
            onOpenConversations={onOpenConversations}
          />
        </section>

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
              Array.from({ length: 5 }, (_, index) => (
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
                  hint="Com mensagem no período"
                />
                <Metric
                  metric="vendas"
                  label="Vendas"
                  adornment={<Badge stage="comprou">Comprou</Badge>}
                  value={String(summary.sales)}
                  hint="Pagamento confirmado no período"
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
                  hint="Comprou ÷ conversas"
                />
                <Metric
                  metric="tempo"
                  label="Tempo de resposta"
                  value={null}
                  hint={`Você: ${humanSeconds === null ? 'Sem dado' : formatResponseTime(humanSeconds)}`}
                >
                  <strong
                    className="today-metric-value"
                    data-empty={iaSeconds === null ? 'true' : undefined}
                  >
                    {iaSeconds === null ? (
                      'Sem dado'
                    ) : (
                      <>
                        {formatResponseTime(iaSeconds)}
                        <small> IA</small>
                      </>
                    )}
                  </strong>
                </Metric>
                <Metric
                  metric="pendencias"
                  label="Pendências abertas"
                  // O mesmo número da aba Pendências e do menu: sai da lista
                  // acionável já carregada, não de uma segunda consulta.
                  value={actionCenter === null ? null : String(totalPendencies)}
                  hint="Esperando você agora"
                  tone={totalPendencies > 0 ? 'attention' : undefined}
                />
              </>
            ) : (
              metricsError
            )}
          </div>
        </section>
      </div>
    </div>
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
