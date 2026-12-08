import { useState, type ReactNode } from 'react';
import { apiFetch } from './api.js';
import { notifyConversationChanged } from './conversation-events.js';
import { formatElapsedMinutes } from './duration.js';
import { pendencyDetail, pendencyTitle } from './pendency-labels.js';
import { useNow } from './relative-time.js';
import { ReturnToAiNotice, returnToAiNotice, type ReturnToAiResponse } from './return-to-ai.js';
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
  kind: 'quote' | 'payment' | 'human';
  title: string;
  badge: string;
  contact: string;
  detail: string;
  age: string;
  action: string;
  conversationId: string;
  /** `return` chama a rota de devolver para a IA sem sair da lista. */
  actionKind: 'open' | 'return';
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
      age: formatAge(payment.receiptReceivedAt, now),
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
        age: formatAge(item.openedAt, now),
        action: isAiSideBlock(item) ? 'Devolver para a IA' : 'Responder pelo WhatsApp',
        conversationId: item.conversationId,
        actionKind: isAiSideBlock(item) ? ('return' as const) : ('open' as const),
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

function QueueRow({
  item,
  onOpen,
  onRetry,
  onReturnNotice,
}: {
  item: QueueItem;
  onOpen: (id: string) => void;
  onRetry: () => void;
  /** Avisa a lista quando a devolução não pediu resposta à IA (janela de 24 h). */
  onReturnNotice: (text: string) => void;
}) {
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState('');
  const symbol = item.kind === 'quote' ? 'OR' : item.kind === 'payment' ? 'PG' : '!';

  /** Devolve a conversa para a IA sem sair da lista: a pendência some ao recarregar. */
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
  const [returnNotice, setReturnNotice] = useState('');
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
            <QueueRow
              key={item.key}
              item={item}
              onOpen={onOpenConversation}
              onRetry={onRetry}
              onReturnNotice={setReturnNotice}
            />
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
