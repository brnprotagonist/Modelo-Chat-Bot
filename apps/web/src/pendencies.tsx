import { useState, type CSSProperties, type ReactNode } from 'react';
import { apiFetch } from './api.js';
import { notifyConversationChanged } from './conversation-events.js';
import { formatElapsedMinutes } from './duration.js';
import {
  PENDENCY_LATE_MINUTES,
  pendencyDetail,
  pendencyKindLabel,
  pendencyTitle,
  pendencyWaitGroup,
  type PendencyKind,
} from './pendency-labels.js';
import { useNow } from './relative-time.js';
import { ReturnToAiNotice, returnToAiNotice, type ReturnToAiResponse } from './return-to-ai.js';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Icon,
  Page,
  Skeleton,
  type IconName,
} from './ui/index.js';
import './today.css';
import './pendencies.css';

export type ContactView = { name: string | null; whatsappUserId: string };

export type QuoteItem = {
  id: string;
  conversationId: string;
  contact: ContactView;
  scope: {
    facts?: Array<{ key: string; value: string }>;
    updates?: Array<{ key: string; value: string }>;
  };
  createdAt: string;
};

export type PaymentItem = {
  id: string;
  conversationId: string;
  contact: ContactView;
  quoteAmountCents: number;
  expectedAmountCents: number | null;
  receiptReceivedAt: string;
};

export type HumanItem = {
  id: string;
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  conversationId: string | null;
  reasonCode: string | null;
  openedAt: string;
};

export type ActionCenterView = {
  quotesAwaitingValue: { count: number; items: QuoteItem[] };
  paymentsAwaitingVerification: { count: number; items: PaymentItem[] };
  humanAttention: { count: number; items: HumanItem[] };
};

export type ConversationView = {
  id: string;
  contact: ContactView;
};

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Ícone e cor do assunto: decoração que acompanha o título escrito, nunca o substitui. */
const KIND_LOOK: Record<PendencyKind, { icon: IconName; tone: 'brand' | 'success' | 'warning' }> = {
  quote: { icon: 'tag', tone: 'warning' },
  payment: { icon: 'check', tone: 'success' },
  human: { icon: 'person', tone: 'brand' },
};

function formatAge(iso: string, now: number): string {
  return formatElapsedMinutes((now - new Date(iso).getTime()) / 60_000);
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
  return pendencyTitle(item.reasonCode, item.kind);
}

function humanDetail(item: HumanItem): string {
  return pendencyDetail(item.reasonCode, item.kind);
}

/**
 * Bloqueios da própria IA que "Devolver para a IA" encerra, espelhando
 * `RETURN_TO_AI_REASON_CODES` do backend. São alertas de um turno que a IA não
 * concluiu: devolver resolve o alerta e pede a resposta da última mensagem do
 * cliente. Os demais bloqueios continuam com a própria ação.
 */
const RETURN_TO_AI_REASONS = new Set([
  'SALES_RETRY_BLOCKED',
  'SALES_DECISION_REJECTED',
  'AI_PROVIDER_BUDGET',
]);

function isAiSideBlock(item: HumanItem): boolean {
  return item.kind === 'CRITICAL_BLOCK' && item.reasonCode !== null
    ? RETURN_TO_AI_REASONS.has(item.reasonCode)
    : false;
}

type QueueItem = {
  key: string;
  kind: PendencyKind;
  title: string;
  badge: string;
  contact: string;
  detail: string;
  /** Início da espera em ms; ordena "do mais antigo para o mais novo". */
  since: number;
  age: string;
  /** Espera em minutos, para separar o que passou de meia hora. */
  ageMinutes: number;
  late: boolean;
  action: string;
  conversationId: string;
  /** `return` chama a rota de devolver para a IA sem sair da lista. */
  actionKind: 'open' | 'return';
};

type QueueSeed = Omit<QueueItem, 'since' | 'age' | 'ageMinutes' | 'late'> & { at: string };

function finish(seed: QueueSeed, now: number): QueueItem {
  const { at, ...rest } = seed;
  const since = new Date(at).getTime();
  const ageMinutes = Math.max(0, Math.round((now - since) / 60_000));
  return {
    ...rest,
    since,
    age: formatAge(at, now),
    ageMinutes,
    late: ageMinutes >= PENDENCY_LATE_MINUTES,
  };
}

function buildQueue(
  actionCenter: ActionCenterView | null,
  conversations: ConversationView[],
  now: number,
): QueueItem[] {
  if (!actionCenter) return [];
  const nameFor = (conversationId: string) =>
    contactName(conversations.find((item) => item.id === conversationId)?.contact);
  const seeds: QueueSeed[] = [
    ...actionCenter.quotesAwaitingValue.items.map((quote) => ({
      key: `quote:${quote.id}`,
      kind: 'quote' as const,
      title: 'Orçamento aguardando valor',
      badge: 'Aguardando orçamento',
      contact: contactName(quote.contact),
      detail: quoteDetail(quote),
      at: quote.createdAt,
      action: 'Definir valor',
      conversationId: quote.conversationId,
      actionKind: 'open' as const,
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
      at: payment.receiptReceivedAt,
      action: 'Confirmar pagamento',
      conversationId: payment.conversationId,
      actionKind: 'open' as const,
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
        // Código interno (KNOWLEDGE_GAP) vira rótulo; motivo já escrito para o dono fica como está.
        detail: humanDetail(item),
        at: item.openedAt,
        action: isAiSideBlock(item) ? 'Devolver para a IA' : 'Responder pelo WhatsApp',
        conversationId: item.conversationId,
        actionKind: isAiSideBlock(item) ? ('return' as const) : ('open' as const),
      })),
  ];
  // A espera mais antiga primeiro: é a que mais pesa para o cliente.
  return seeds.map((seed) => finish(seed, now));
}

/** Soma das pendências abertas, usada no título do bloco e no aviso da Hoje. */
export function pendencyCount(actionCenter: ActionCenterView | null): number {
  return (
    (actionCenter?.quotesAwaitingValue.count ?? 0) +
    (actionCenter?.paymentsAwaitingVerification.count ?? 0) +
    (actionCenter?.humanAttention.count ?? 0)
  );
}

export function pendencyMeta(count: number): string | undefined {
  return count ? `${count} ${count === 1 ? 'pendência' : 'pendências'}` : undefined;
}

/**
 * Devolve a conversa para a IA sem sair da lista. A Pendência some no próximo
 * carregamento e as demais conversas continuam com a IA.
 */
function useReturnToAi(
  item: QueueItem,
  onRetry: () => void,
  onReturnNotice: (text: string) => void,
) {
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState('');

  async function returnToAi() {
    if (returning) return;
    setReturning(true);
    setReturnError('');
    onReturnNotice('');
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
      // Sem resposta pedida à IA, a explicação fica na lista: a pendência fecha
      // e a linha da conversa pode sair da tela junto com a devolução.
      onReturnNotice(returnToAiNotice(body));
      notifyConversationChanged(item.conversationId);
      onRetry();
    } catch {
      setReturnError('Não foi possível devolver a conversa para a IA. Tente de novo.');
    } finally {
      setReturning(false);
    }
  }

  return { returning, returnError, returnToAi };
}

type RowActions = {
  onOpen: (id: string) => void;
  onRetry: () => void;
  onReturnNotice: (text: string) => void;
};

function QueueRow({ item, onOpen, onRetry, onReturnNotice }: { item: QueueItem } & RowActions) {
  const { returning, returnError, returnToAi } = useReturnToAi(item, onRetry, onReturnNotice);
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
        {returnError ? (
          <p className="today-queue-error" role="alert">
            {returnError}
          </p>
        ) : null}
      </div>
      <span className="today-queue-time">{item.age}</span>
      <Button
        className="today-queue-action"
        variant={item.kind === 'payment' ? 'primary' : 'soft'}
        aria-label={`${item.action} · ${item.contact}`}
        disabled={returning}
        onClick={() =>
          item.actionKind === 'return' ? void returnToAi() : onOpen(item.conversationId)
        }
      >
        {returning ? 'Devolvendo…' : item.action}
      </Button>
    </li>
  );
}

/**
 * Cartão da aba Pendências: mesma informação da linha do Hoje, com espaço para
 * o dono decidir. Um cartão por Pendência, sobre a página — nada de card em card.
 */
function PendencyCard({
  item,
  index,
  onOpen,
  onRetry,
  onReturnNotice,
}: { item: QueueItem; index: number } & RowActions) {
  const { returning, returnError, returnToAi } = useReturnToAi(item, onRetry, onReturnNotice);
  const look = KIND_LOOK[item.kind];

  return (
    <article
      className="pend-card"
      data-testid="today-queue-item"
      data-kind={item.kind}
      data-late={item.late ? 'true' : undefined}
      style={{ '--i': index } as CSSProperties}
      aria-label={`${pendencyKindLabel(item.kind)} de ${item.contact}`}
    >
      <div className="pend-card-head">
        <span className="pend-card-tile" data-tone={look.tone} aria-hidden="true">
          <Icon name={look.icon} />
        </span>
        <div className="pend-card-id">
          <h3 className="pend-card-title">{item.title}</h3>
          <p className="pend-card-text">
            <strong>{item.contact}</strong>
            {item.detail ? <span> · {item.detail}</span> : null}
          </p>
        </div>
        <div className="pend-card-since" data-late={item.late ? 'true' : undefined}>
          <Badge tone={look.tone}>{item.badge}</Badge>
          <span className="pend-card-age">{item.age}</span>
        </div>
      </div>
      {returnError ? (
        <p className="pend-card-error" role="alert">
          {returnError}
        </p>
      ) : null}
      <div className="pend-card-foot">
        {item.actionKind === 'return' ? (
          <Button variant="ghost" size="sm" onClick={() => onOpen(item.conversationId)}>
            Ver conversa
          </Button>
        ) : null}
        <Button
          variant={item.kind === 'human' ? 'soft' : 'primary'}
          aria-label={`${item.action} · ${item.contact}`}
          disabled={returning}
          onClick={() =>
            item.actionKind === 'return' ? void returnToAi() : onOpen(item.conversationId)
          }
        >
          {returning ? 'Devolvendo…' : item.action}
        </Button>
      </div>
    </article>
  );
}

type PendencyListProps = {
  actionCenter: ActionCenterView | null;
  conversations: ConversationView[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpenConversation: (conversationId: string) => void;
  /** Vazio que ensina; cada tela passa o texto que faz sentido no seu contexto. */
  emptyState: ReactNode;
  /**
   * `list` é a fila compacta da Hoje; `cards` é a aba Pendências, com o cartão
   * do design aprovado e o agrupamento por tempo de espera.
   */
  layout?: 'list' | 'cards';
};

/**
 * Lista acionável de pendências. A Hoje e a aba Pendências do Atendimento usam a
 * mesma lista; cada item abre a conversa do card que a originou.
 */
export function PendencyList({
  actionCenter,
  conversations,
  loading,
  error,
  onRetry,
  onOpenConversation,
  emptyState,
  layout = 'list',
}: PendencyListProps) {
  const now = useNow(60_000);
  const queue = buildQueue(actionCenter, conversations, now);
  const [returnNotice, setReturnNotice] = useState('');
  const cards = layout === 'cards';
  // A aba Pendências promete "do mais antigo para o mais novo"; a fila da Hoje
  // mantém a ordem que já existia para não mexer no que foi aprovado no D3.
  const cardQueue = cards ? [...queue].sort((a, b) => a.since - b.since) : queue;
  // Só assuntos com cliente esperando entram: nada de item de exemplo.
  const groups = cards
    ? [
        { late: true, items: cardQueue.filter((item) => item.late) },
        { late: false, items: cardQueue.filter((item) => !item.late) },
      ].filter((group) => group.items.length > 0)
    : [];

  return (
    <>
      {error && actionCenter ? (
        <div className="today-inline-error" role="alert">
          {/* Com dado antigo na tela a faixa fala de atualização, não de carga:
              repete a mensagem do último refresh que falhou. */}
          <span>{error}</span>
          <Button size="sm" onClick={onRetry}>
            Tentar de novo
          </Button>
        </div>
      ) : null}
      <ReturnToAiNotice className="today-queue-notice" text={returnNotice} />
      {loading && !actionCenter ? (
        cards ? (
          <div
            className="pend-grid pend-grid-skeleton today-queue-skeleton"
            aria-label="Carregando pendências"
          >
            {Array.from({ length: 4 }, (_, index) => (
              <div className="pend-card pend-card-skeleton" key={index}>
                <Skeleton width="34px" height="34px" radius="10px" label="Carregando pendência" />
                <Skeleton width="70%" height="15px" label="Carregando pendência" />
                <Skeleton width="90%" height="12px" label="Carregando pendência" />
              </div>
            ))}
          </div>
        ) : (
          <div className="today-queue today-queue-skeleton" aria-label="Carregando pendências">
            {Array.from({ length: 3 }, (_, index) => (
              <div className="today-queue-row" key={index}>
                <Skeleton width="30px" height="30px" radius="9px" label="Carregando pendência" />
                <Skeleton width="100%" height="14px" label="Carregando pendência" />
              </div>
            ))}
          </div>
        )
      ) : error && !actionCenter ? (
        <div className="today-actions-error">
          <ErrorState
            title="Não foi possível carregar as pendências"
            description={error}
            onRetry={onRetry}
          />
        </div>
      ) : queue.length ? (
        cards ? (
          <div className="pend-groups">
            {groups.map((group) => {
              const title = pendencyWaitGroup(group.late);
              return (
                <section
                  className="pend-group"
                  key={group.late ? 'late' : 'recent'}
                  aria-label={title}
                >
                  <h2 className="pend-group-title">
                    {title}
                    <span className="pend-group-count" aria-hidden="true">
                      {group.items.length}
                    </span>
                  </h2>
                  <div className="pend-grid">
                    {group.items.map((item, index) => (
                      <PendencyCard
                        key={item.key}
                        item={item}
                        index={index}
                        onOpen={onOpenConversation}
                        onRetry={onRetry}
                        onReturnNotice={setReturnNotice}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        ) : (
          <ul className="today-queue" aria-label="Pendências abertas" data-tour="today-queue">
            {queue.map((item) => (
              <QueueRow
                key={item.key}
                item={item}
                onOpen={onOpenConversation}
                onRetry={onRetry}
                onReturnNotice={setReturnNotice}
              />
            ))}
          </ul>
        )
      ) : actionCenter ? (
        emptyState
      ) : null}
    </>
  );
}

type PendenciesViewProps = {
  actionCenter: ActionCenterView | null;
  conversations: ConversationView[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onOpenConversation: (conversationId: string) => void;
  onOpenConversations: () => void;
};

/** Aba Pendências do Atendimento: o trabalho humano pendente, sem os números da Hoje. */
export function PendenciesView({
  actionCenter,
  conversations,
  loading,
  error,
  onRetry,
  onOpenConversation,
  onOpenConversations,
}: PendenciesViewProps) {
  const total = pendencyCount(actionCenter);
  const noConversations = conversations.length === 0;
  const waiting =
    total === 0
      ? 'Ninguém esperando por você. A IA continua atendendo o resto.'
      : 'Do mais antigo para o mais novo. A IA continua atendendo o resto enquanto você decide.';

  return (
    <Page title="Pendências" description={waiting}>
      <div
        className="pendencias"
        role="region"
        aria-label="Pendências"
        aria-busy={loading}
        data-testid="pendencias-page"
      >
        {total > 0 ? (
          <div className="pendencias-summary">
            <span className="pendencias-count">{pendencyMeta(total)}</span>
            <Button
              className="pendencias-open"
              variant="ghost"
              size="sm"
              onClick={onOpenConversations}
            >
              Abrir conversas
            </Button>
          </div>
        ) : null}
        <PendencyList
          layout="cards"
          actionCenter={actionCenter}
          conversations={conversations}
          loading={loading}
          error={error}
          onRetry={onRetry}
          onOpenConversation={onOpenConversation}
          emptyState={
            <EmptyState
              icon={noConversations ? 'chat' : 'check'}
              title={noConversations ? 'Ainda sem conversas' : 'Nada esperando por você agora'}
              description={
                noConversations
                  ? 'Quando a IA responder ao primeiro cliente, as pendências que precisarem de você aparecem aqui.'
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
      </div>
    </Page>
  );
}
