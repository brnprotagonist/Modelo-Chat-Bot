import type { ReactNode } from 'react';
import { formatElapsedMinutes } from './duration.js';
import { useNow } from './relative-time.js';
import { Badge, Button, EmptyState, ErrorState, Page, Section, Skeleton } from './ui/index.js';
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
  now: number,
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
      age: formatAge(quote.createdAt, now),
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
      age: formatAge(payment.receiptReceivedAt, now),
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
        // Código interno (KNOWLEDGE_GAP) vira texto; motivo já escrito para o dono fica como está.
        detail: item.reasonCode
          ? /^[A-Z_]+$/.test(item.reasonCode)
            ? item.reasonCode.replaceAll('_', ' ').toLocaleLowerCase('pt-BR')
            : item.reasonCode
          : 'A IA está em silêncio até você resolver.',
        age: formatAge(item.openedAt, now),
        action: 'Responder pelo WhatsApp',
        conversationId: item.conversationId,
      })),
  ];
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
      <Button
        className="today-queue-action"
        variant={item.kind === 'payment' ? 'primary' : 'soft'}
        aria-label={`${item.action} · ${item.contact}`}
        onClick={() => onOpen(item.conversationId)}
      >
        {item.action}
      </Button>
    </li>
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
};

/**
 * Lista acionável de pendências. A Hoje e a aba Pendências do Atendimento usam a
 * mesma lista; cada linha abre a conversa do card que a originou.
 */
export function PendencyList({
  actionCenter,
  conversations,
  loading,
  error,
  onRetry,
  onOpenConversation,
  emptyState,
}: PendencyListProps) {
  const now = useNow(60_000);
  const queue = buildQueue(actionCenter, conversations, now);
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
      {loading && !actionCenter ? (
        <div className="today-queue today-queue-skeleton" aria-label="Carregando pendências">
          {Array.from({ length: 3 }, (_, index) => (
            <div className="today-queue-row" key={index}>
              <Skeleton width="30px" height="30px" radius="9px" label="Carregando pendência" />
              <Skeleton width="100%" height="14px" label="Carregando pendência" />
            </div>
          ))}
        </div>
      ) : error && !actionCenter ? (
        <div className="today-actions-error">
          <ErrorState
            title="Não foi possível carregar as pendências"
            description={error}
            onRetry={onRetry}
          />
        </div>
      ) : queue.length ? (
        <ul className="today-queue" aria-label="Pendências abertas" data-tour="today-queue">
          {queue.map((item) => (
            <QueueRow key={item.key} item={item} onOpen={onOpenConversation} />
          ))}
        </ul>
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
  return (
    <Page
      title="Pendências"
      description="Orçamentos, pagamentos e pedidos de atendimento humano esperando uma decisão sua."
    >
      <div
        className="pendencias"
        role="region"
        aria-label="Pendências"
        aria-busy={loading}
        data-testid="pendencias-page"
      >
        <Section
          title="O que precisa de você agora"
          meta={pendencyMeta(total)}
          action={
            <Button variant="ghost" onClick={onOpenConversations}>
              Abrir conversas
            </Button>
          }
        >
          <PendencyList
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
        </Section>
      </div>
    </Page>
  );
}
