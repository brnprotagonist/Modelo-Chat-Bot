import {
  useEffect,
  useSyncExternalStore,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { apiFetch } from './api.js';
import { notifyConversationChanged } from './conversation-events.js';
import { parseAmountCents } from './crm-quote-card.js';
import { formatElapsedMinutes } from './duration.js';
import { QuoteSendUncertainActions } from './quote-send-resolution.js';
import {
  isEmergencyReason,
  PENDENCY_LATE_MINUTES,
  pendencyDetail,
  pendencyKindLabel,
  pendencyTitle,
  URGENT_BADGE,
  type PendencyKind,
} from './pendency-labels.js';
import { useNow } from './relative-time.js';
import { ReturnToAiNotice, returnToAiNotice, type ReturnToAiResponse } from './return-to-ai.js';
import { Badge, Button, EmptyState, ErrorState, Field, Page, Skeleton } from './ui/index.js';
import {
  getWaitingServerSnapshot,
  getWaitingSnapshot,
  requestWaitingRefresh,
  subscribeWaitingCustomers,
  type WaitingItem,
} from './waiting-customers-store.js';
import './today.css';
import './pendencies.css';

/** Ícones do design que o catálogo do painel ainda não tem. */
const glyphs = {
  send: 'M4 12 20 4l-4 16-4-7Zm8 1 8-9',
  arrow: 'M5 12h14M12 5l7 7-7 7',
} as const;

function Glyph({ name }: { name: keyof typeof glyphs }) {
  return (
    <svg
      className="pend-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={glyphs[name]} />
    </svg>
  );
}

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
  /** Texto do botão "Pagamento não identificado"; sem ele o botão não aparece. */
  notIdentifiedMessage?: string | null;
};

export type HumanItem = {
  id: string;
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  conversationId: string | null;
  reasonCode: string | null;
  /** Pedido do envio incerto de orçamento (`QUOTE_SEND_UNCERTAIN`); `null` nos demais. */
  quoteRequestId?: string | null;
  openedAt: string;
  /** Mensagem do cliente que abriu a Pendência, para o balão de resposta. */
  requestText?: string | null;
  /** `true` quando a rota de resposta do pop-up aceita este item. */
  answerable?: boolean;
};

export type ActionCenterView = {
  quotesAwaitingValue: { count: number; items: QuoteItem[] };
  paymentsAwaitingVerification: { count: number; items: PaymentItem[] };
  humanAttention: { count: number; items: HumanItem[] };
};

export type ConversationView = {
  id: string;
  contact: ContactView & { stage?: string | null };
  lastMessage?: { body: string | null } | null;
};

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Ícone e cor do assunto: decoração que acompanha o título escrito, nunca o substitui. */
const KIND_BADGE: Record<PendencyKind, { badge: string; tone: 'brand' | 'success' | 'warning' }> = {
  quote: { badge: 'Orçamento', tone: 'warning' },
  payment: { badge: 'Comprovante', tone: 'success' },
  human: { badge: 'Atendimento', tone: 'brand' },
};

function formatAge(iso: string, now: number): string {
  return formatElapsedMinutes((now - new Date(iso).getTime()) / 60_000);
}

function contactName(contact: ContactView | undefined): string {
  return contact?.name?.trim() || contact?.whatsappUserId || 'Contato';
}

/** Duas letras do nome, para o avatar do cartão; sem nome, o símbolo genérico. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]![0] : '';
  return `${first}${last}`.toLocaleUpperCase('pt-BR') || '?';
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
  contact: string;
  /** Etapa do contato, como o design mostra abaixo do nome. */
  stage: string | null;
  /** Frase que abre o cartão: o assunto que espera uma decisão. */
  expects: string;
  /** Fala do cliente no balão do design, só quando a API traz o texto. */
  quote: string | null;
  /** `true` usa "perguntou" no rótulo do balão; senão, "disse". */
  asked: boolean;
  /** Contexto do balão de comprovante, sem rótulo. */
  receipt: string | null;
  /** Valor combinado do comprovante, para o bloco do design. */
  amountCents: number | null;
  /** Linha curta da fila compacta da Hoje. */
  detail: string;
  /** Início da espera em ms; ordena "do mais antigo para o mais novo". */
  since: number;
  age: string;
  /** Espera em minutos, para separar o que passou de meia hora. */
  ageMinutes: number;
  late: boolean;
  action: string;
  conversationId: string;
  /**
   * `return` chama a rota de devolver para a IA sem sair da lista;
   * `uncertain-quote` resolve o envio incerto do orçamento no próprio cartão.
   */
  actionKind: 'open' | 'return' | 'uncertain-quote';
  /** Id do pedido de orçamento, para enviar o valor sem sair da lista. */
  quoteRequestId: string | null;
  /** Id da verificação de pagamento, para confirmar sem sair da lista. */
  paymentId: string | null;
  /** Texto do "Pagamento não identificado"; `null` esconde a ação. */
  notIdentifiedMessage: string | null;
  /** Id da Pendência humana, para responder sem sair da lista. */
  pendencyId: string | null;
  /** Categoria da Pendência humana: pedido de pessoa ou bloqueio da IA. */
  pendencyKind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK' | null;
  /** `true` mostra a caixa de resposta no cartão humano. */
  answerable: boolean;
  /** Emergência com o pet: etiqueta "Urgente" e primeiro lugar na lista. */
  urgent?: boolean;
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

/** Fala do cliente já registrada na conversa; nunca inventa texto. */
function lastWords(conversation: ConversationView | undefined): string | null {
  const body = conversation?.lastMessage?.body?.trim();
  return body ? body : null;
}

/** Motivo em frase que descreve reclamação, como o pop-up já reconhece. */
function complaintReason(reasonCode: string | null): boolean {
  const reason = (reasonCode ?? '').toLocaleLowerCase('pt-BR');
  return reason.includes('reclama') || reason.includes('reembolso');
}

function waitingItemName(item: WaitingItem): string {
  return item.contact.name?.trim() || item.contact.whatsappUserId || 'Contato';
}

/**
 * Título do cartão que só existe na lista de `clientes esperando você`:
 * pergunta sem resposta, comprovante sem orçamento e condição fora da política
 * não passam pelo centro de ações, mas precisam aparecer na aba Pendências.
 */
function waitingItemTitle(item: WaitingItem): string {
  switch (item.kind) {
    case 'UNANSWERED_QUESTION':
      return item.reasonCode
        ? pendencyTitle(item.reasonCode, 'CRITICAL_BLOCK')
        : 'Pergunta sem resposta';
    case 'POLICY_EXCEPTION':
      return 'Condição fora da política';
    case 'PAYMENT_VERIFICATION':
      return item.payment ? 'Pagamento para confirmar' : 'Comprovante para conferir';
    case 'QUOTE_REQUEST':
      return 'Orçamento aguardando valor';
    default:
      return complaintReason(item.reasonCode)
        ? 'Cliente fez uma reclamação'
        : 'Pedido de atendimento humano';
  }
}

function waitingItemExpects(item: WaitingItem): string {
  if (item.kind === 'QUOTE_REQUEST') {
    return (
      item.quote?.summary?.trim() || item.requestText?.trim() || 'Contexto pronto para decisão.'
    );
  }
  if (item.kind === 'UNANSWERED_QUESTION') {
    return waitingItemTitle(item);
  }
  if (item.kind === 'POLICY_EXCEPTION') {
    return item.requestText?.trim() || 'Condição fora da sua política';
  }
  return waitingItemTitle(item);
}

function waitingItemDetail(item: WaitingItem): string {
  if (item.kind === 'QUOTE_REQUEST') {
    return (
      item.quote?.summary?.trim() || item.requestText?.trim() || 'Contexto pronto para decisão.'
    );
  }
  if (item.kind === 'PAYMENT_VERIFICATION') {
    return item.payment
      ? `Comprovante recebido · ${money.format(item.payment.amountCents / 100)}`
      : 'Comprovante recebido. Responda o cliente avisando que vai conferir.';
  }
  if (isEmergencyReason(item.reasonCode)) {
    return 'Fale com o cliente agora. Sua resposta vai direto ao cliente.';
  }
  if (item.kind === 'UNANSWERED_QUESTION') {
    return 'A IA não soube responder. Sua resposta vai direto ao cliente.';
  }
  if (item.kind === 'POLICY_EXCEPTION') {
    return item.policyLimit ? `Seu limite: ${item.policyLimit}` : 'Condição fora da sua política';
  }
  return pendencyDetail(item.reasonCode, 'HUMAN_REQUEST');
}

/** Cartões que vêm da mesma resposta que abre o pop-up "Clientes esperando você". */
function buildWaitingSeeds(
  waitingCustomers: WaitingItem[],
  findConversation: (conversationId: string) => ConversationView | undefined,
  stageFor: (conversationId: string) => string | null,
): QueueSeed[] {
  return waitingCustomers.map((item) => {
    const detail = waitingItemDetail(item);
    const conversation = findConversation(item.conversationId);
    if (item.kind === 'QUOTE_REQUEST' && item.quote) {
      return {
        key: `quote:${item.quote.requestId}`,
        kind: 'quote' as const,
        title: 'Orçamento aguardando valor',
        contact: waitingItemName(item),
        stage: stageFor(item.conversationId),
        expects: waitingItemExpects(item),
        quote: lastWords(conversation),
        asked: false,
        receipt: null,
        amountCents: null,
        detail,
        at: item.openedAt,
        action: 'Enviar orçamento',
        conversationId: item.conversationId,
        actionKind: 'open' as const,
        quoteRequestId: item.quote.requestId,
        paymentId: null,
        notIdentifiedMessage: null,
        pendencyId: item.id,
        pendencyKind: null,
        answerable: false,
      };
    }
    if (item.kind === 'PAYMENT_VERIFICATION' && item.payment) {
      const { amountCents, verificationId, notIdentifiedMessage } = item.payment;
      return {
        key: `payment:${verificationId}`,
        kind: 'payment' as const,
        title: 'Pagamento para confirmar',
        contact: waitingItemName(item),
        stage: stageFor(item.conversationId),
        expects: 'Pagamento para confirmar',
        quote: null,
        asked: false,
        receipt: 'Comprovante recebido',
        amountCents,
        detail,
        at: item.openedAt,
        action: 'Confirmar pagamento',
        conversationId: item.conversationId,
        actionKind: 'open' as const,
        quoteRequestId: null,
        paymentId: verificationId,
        notIdentifiedMessage,
        pendencyId: null,
        pendencyKind: null,
        answerable: false,
      };
    }
    const answerable = item.kind !== 'POLICY_EXCEPTION';
    const urgent = isEmergencyReason(item.reasonCode);
    const question = item.kind === 'UNANSWERED_QUESTION' && !urgent;
    return {
      key: `human:${item.id}`,
      kind: 'human' as const,
      title: waitingItemTitle(item),
      contact: waitingItemName(item),
      stage: stageFor(item.conversationId),
      expects: waitingItemExpects(item),
      quote: answerable ? item.requestText?.trim() || lastWords(conversation) : null,
      asked: true,
      receipt: null,
      amountCents: null,
      detail,
      at: item.openedAt,
      action: 'Responder pelo WhatsApp',
      conversationId: item.conversationId,
      actionKind: 'open' as const,
      quoteRequestId: null,
      paymentId: null,
      notIdentifiedMessage: null,
      pendencyId: item.pendencyId ?? item.id,
      // A pergunta usa o cartão de conhecimento: "perguntou" e a opção de
      // ensinar a IA valem para ela, como no pop-up.
      pendencyKind: question ? ('CRITICAL_BLOCK' as const) : ('HUMAN_REQUEST' as const),
      answerable,
      urgent,
    };
  });
}

export function buildPendencyQueue(
  actionCenter: ActionCenterView | null,
  conversations: ConversationView[],
  now: number,
  waitingCustomers: WaitingItem[] = [],
): QueueItem[] {
  const findConversation = (conversationId: string) =>
    conversations.find((item) => item.id === conversationId);
  const nameFor = (conversationId: string) =>
    contactName(findConversation(conversationId)?.contact);
  const stageFor = (conversationId: string): string | null => {
    const stage = findConversation(conversationId)?.contact.stage?.trim();
    return stage ? stage : null;
  };
  const waitingSeeds = buildWaitingSeeds(waitingCustomers, findConversation, stageFor);
  const waitingKeys = new Set(waitingSeeds.map((seed) => seed.key));
  const seeds: QueueSeed[] = [...waitingSeeds];
  if (actionCenter) {
    seeds.push(
      ...actionCenter.quotesAwaitingValue.items
        .filter((quote) => !waitingKeys.has(`quote:${quote.id}`))
        .map((quote) => {
          const detail = quoteDetail(quote);
          return {
            key: `quote:${quote.id}`,
            kind: 'quote' as const,
            title: 'Orçamento aguardando valor',
            contact: contactName(quote.contact),
            stage: stageFor(quote.conversationId),
            expects: detail,
            quote: lastWords(findConversation(quote.conversationId)),
            asked: false,
            receipt: null,
            amountCents: null,
            detail,
            at: quote.createdAt,
            action: 'Enviar orçamento',
            conversationId: quote.conversationId,
            actionKind: 'open' as const,
            quoteRequestId: quote.id,
            paymentId: null,
            notIdentifiedMessage: null,
            pendencyId: null,
            pendencyKind: null,
            answerable: false,
          };
        }),
      ...actionCenter.paymentsAwaitingVerification.items
        .filter((payment) => !waitingKeys.has(`payment:${payment.id}`))
        .map((payment) => {
          const amountCents = payment.expectedAmountCents ?? payment.quoteAmountCents;
          return {
            key: `payment:${payment.id}`,
            kind: 'payment' as const,
            title: 'Pagamento para confirmar',
            contact: contactName(payment.contact),
            stage: stageFor(payment.conversationId),
            expects: 'Pagamento para confirmar',
            quote: null,
            asked: false,
            receipt: 'Comprovante recebido',
            amountCents,
            detail: `Comprovante recebido · ${money.format(amountCents / 100)}`,
            at: payment.receiptReceivedAt,
            action: 'Confirmar pagamento',
            conversationId: payment.conversationId,
            actionKind: 'open' as const,
            quoteRequestId: null,
            paymentId: payment.id,
            notIdentifiedMessage: payment.notIdentifiedMessage ?? null,
            pendencyId: null,
            pendencyKind: null,
            answerable: false,
          };
        }),
      ...actionCenter.humanAttention.items
        .filter((item): item is HumanItem & { conversationId: string } =>
          Boolean(item.conversationId),
        )
        .filter((item) => !waitingKeys.has(`human:${item.id}`))
        .map((item) => {
          const answerable = Boolean(item.answerable);
          const uncertainQuote =
            item.kind === 'CRITICAL_BLOCK' &&
            item.reasonCode === 'QUOTE_SEND_UNCERTAIN' &&
            Boolean(item.quoteRequestId);
          return {
            key: `human:${item.id}`,
            kind: 'human' as const,
            title: humanLabel(item),
            contact: nameFor(item.conversationId),
            stage: stageFor(item.conversationId),
            expects: humanLabel(item),
            quote: answerable
              ? item.requestText?.trim() || lastWords(findConversation(item.conversationId))
              : null,
            asked: true,
            receipt: null,
            amountCents: null,
            // Código interno (KNOWLEDGE_GAP) vira rótulo; motivo já escrito para o dono fica como está.
            detail: humanDetail(item),
            at: item.openedAt,
            action: uncertainQuote
              ? 'Chegou para o cliente'
              : isAiSideBlock(item)
                ? 'Devolver para a IA'
                : 'Responder pelo WhatsApp',
            conversationId: item.conversationId,
            actionKind: uncertainQuote
              ? ('uncertain-quote' as const)
              : isAiSideBlock(item)
                ? ('return' as const)
                : ('open' as const),
            quoteRequestId: uncertainQuote ? (item.quoteRequestId ?? null) : null,
            paymentId: null,
            notIdentifiedMessage: null,
            pendencyId: item.id,
            pendencyKind: item.kind,
            answerable,
          };
        }),
    );
  }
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

/**
 * Quantas pendências do pop-up ainda não aparecem no centro de ações: pergunta
 * sem resposta, comprovante sem orçamento e condição fora da política. O selo
 * do menu e a aba contam a lista inteira, sem duplicar o que as duas fontes
 * trazem.
 */
export function waitingOnlyCount(
  actionCenter: ActionCenterView | null,
  waitingCustomers: WaitingItem[],
): number {
  if (!actionCenter) return waitingCustomers.length;
  const quotes = new Set(actionCenter.quotesAwaitingValue.items.map((item) => item.id));
  const payments = new Set(actionCenter.paymentsAwaitingVerification.items.map((item) => item.id));
  const humans = new Set(actionCenter.humanAttention.items.map((item) => item.id));
  return waitingCustomers.filter((item) => {
    if (item.kind === 'QUOTE_REQUEST') return !item.quote || !quotes.has(item.quote.requestId);
    if (item.kind === 'PAYMENT_VERIFICATION')
      return !item.payment || !payments.has(item.payment.verificationId);
    return !humans.has(item.id);
  }).length;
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

  function resolvedUncertainQuote(message: string) {
    onReturnNotice(message);
    notifyConversationChanged(item.conversationId);
    onRetry();
  }

  return (
    <li className="today-queue-row" data-testid="today-queue-item" data-kind={item.kind}>
      <span className={`today-queue-icon today-queue-${item.kind}`} aria-hidden="true">
        {symbol}
      </span>
      <div className="today-queue-main">
        <div className="today-queue-title">
          {item.title}
          {item.urgent ? (
            <Badge tone={URGENT_BADGE.tone}>{URGENT_BADGE.badge}</Badge>
          ) : (
            <Badge
              tone={
                item.kind === 'quote' ? 'brand' : item.kind === 'payment' ? 'warning' : 'neutral'
              }
            >
              {KIND_BADGE[item.kind].badge}
            </Badge>
          )}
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
      {item.actionKind === 'uncertain-quote' && item.quoteRequestId ? (
        <QuoteSendUncertainActions
          quoteRequestId={item.quoteRequestId}
          contactName={item.contact}
          size="sm"
          onResolved={resolvedUncertainQuote}
          onRetry={onRetry}
        />
      ) : (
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
      )}
    </li>
  );
}

/**
 * Valor do orçamento enviado direto do cartão, como no design: a IA manda a
 * mensagem ao cliente pelo WhatsApp e a Pendência fecha quando o envio sai.
 */
function QuoteForm({ item, onRetry }: { item: QueueItem; onRetry: () => void }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amountCents = parseAmountCents(amount);

  async function send(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (busy || !item.quoteRequestId || amountCents === null) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(
        `/api/quote-requests/${encodeURIComponent(item.quoteRequestId)}/approve`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            valueType: 'FINAL',
            amountCents,
            conditions: note.trim() || null,
          }),
        },
      );
      if (!response.ok) {
        setError(
          response.status === 403
            ? 'Seu acesso não permite enviar este valor.'
            : 'Não foi possível enviar o valor. Tente de novo.',
        );
        return;
      }
      notifyConversationChanged(item.conversationId);
      onRetry();
    } catch {
      setError('Não foi possível enviar o valor. Verifique sua conexão.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pend-form" onSubmit={(event) => void send(event)}>
      <div className="pend-row">
        <Field
          label="Valor"
          control={(props) => (
            <span className="pend-affix">
              <span className="pend-affix-mark" aria-hidden="true">
                R$
              </span>
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0,00"
                value={amount}
                disabled={busy}
                onChange={(event) => setAmount(event.target.value)}
                {...props}
              />
            </span>
          )}
        />
        <Field
          label="Observação (opcional)"
          control={(props) => (
            <input
              type="text"
              autoComplete="off"
              placeholder="Ex.: inclui visita técnica"
              value={note}
              disabled={busy}
              onChange={(event) => setNote(event.target.value)}
              {...props}
            />
          )}
        />
      </div>
      {error ? (
        <p className="pend-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pend-foot">
        <Button
          type="submit"
          variant="primary"
          aria-label={`Enviar orçamento · ${item.contact}`}
          disabled={busy || amountCents === null}
        >
          <Glyph name="send" />
          {busy ? 'Enviando…' : 'Enviar orçamento'}
        </Button>
      </div>
    </form>
  );
}

/**
 * Decide o comprovante no próprio cartão pela rota de pagamento. O design põe
 * as duas saídas lado a lado: "Pagamento não identificado" (recusa, sem
 * confirmar nada) e "Confirmar pagamento" — a única ação que move o contato
 * para Comprou, com a autorização refeita pelo backend.
 */
function PaymentAction({ item, onRetry }: { item: QueueItem; onRetry: () => void }) {
  const [busy, setBusy] = useState<'confirm' | 'not-identified' | null>(null);
  const [error, setError] = useState('');

  async function decide(result: 'CONFIRMED' | 'NOT_IDENTIFIED') {
    if (busy || !item.paymentId) return;
    if (result === 'CONFIRMED' && !item.amountCents) {
      setError('O valor previsto deste comprovante está vazio. Abra a conversa para conferir.');
      return;
    }
    if (result === 'NOT_IDENTIFIED' && !item.notIdentifiedMessage) return;
    setBusy(result === 'CONFIRMED' ? 'confirm' : 'not-identified');
    setError('');
    const url =
      result === 'CONFIRMED'
        ? `/api/payment-verifications/${encodeURIComponent(item.paymentId)}/decision`
        : `/api/payment-verifications/${encodeURIComponent(item.paymentId)}/not-identified`;
    try {
      const response = await apiFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body:
          result === 'CONFIRMED'
            ? JSON.stringify({ result: 'CONFIRMED', amountCents: item.amountCents })
            : JSON.stringify({
                reason: 'Pagamento não identificado pela aba Pendências',
                message: item.notIdentifiedMessage,
              }),
      });
      if (!response.ok) {
        setError(
          response.status === 403
            ? result === 'CONFIRMED'
              ? 'Seu acesso não permite confirmar este pagamento.'
              : 'Seu acesso não permite responder este pagamento.'
            : result === 'CONFIRMED'
              ? 'Não foi possível confirmar o pagamento. Tente de novo.'
              : 'Não foi possível enviar a mensagem. Tente de novo.',
        );
        return;
      }
      notifyConversationChanged(item.conversationId);
      onRetry();
    } catch {
      setError(
        result === 'CONFIRMED'
          ? 'Não foi possível confirmar o pagamento. Verifique sua conexão.'
          : 'Não foi possível enviar a mensagem. Verifique sua conexão.',
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {error ? (
        <p className="pend-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pend-foot">
        <span className="pend-hint">Confira se o Pix caiu na sua conta.</span>
        <span className="pend-buttons">
          {item.notIdentifiedMessage ? (
            <Button
              variant="danger-ghost"
              aria-label={`Pagamento não identificado · ${item.contact}`}
              disabled={busy !== null}
              onClick={() => void decide('NOT_IDENTIFIED')}
            >
              {busy === 'not-identified' ? 'Enviando…' : 'Pagamento não identificado'}
            </Button>
          ) : null}
          <Button
            variant="success"
            aria-label={`Confirmar pagamento · ${item.contact}`}
            disabled={busy !== null}
            onClick={() => void decide('CONFIRMED')}
          >
            <Glyph name="send" />
            {busy === 'confirm' ? 'Confirmando…' : 'Confirmar pagamento'}
          </Button>
        </span>
      </div>
    </>
  );
}

/**
 * Resposta do cartão humano, como no design: a IA repassa o texto no WhatsApp e
 * a Pendência fecha depois que a mensagem sai. A rota refaz a autorização e o
 * envio é idempotente, então o clique duplo não manda duas mensagens.
 */
function HumanAnswer({ item, onRetry }: { item: QueueItem; onRetry: () => void }) {
  const [message, setMessage] = useState('');
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function answer(event: { preventDefault: () => void }) {
    event.preventDefault();
    if (busy || !item.pendencyId || !message.trim()) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiFetch(
        `/api/waiting-customers/${encodeURIComponent(item.pendencyId)}/answer`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: message.trim(), saveToAssistant: save }),
        },
      );
      if (!response.ok) {
        setError(
          response.status === 403
            ? 'Seu acesso não permite responder por este cliente.'
            : response.status === 409 || response.status === 502
              ? 'Este item já foi resolvido ou o envio ficou incerto. Atualizando a lista.'
              : 'Não foi possível enviar a resposta. Tente de novo.',
        );
        if (response.status === 409) onRetry();
        return;
      }
      notifyConversationChanged(item.conversationId);
      onRetry();
    } catch {
      setError('Não foi possível enviar a resposta. Verifique sua conexão.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="pend-form" onSubmit={(event) => void answer(event)}>
      <Field
        label="Sua resposta"
        control={(props) => (
          <textarea
            rows={2}
            maxLength={2_000}
            placeholder="Ex.: Sim, o certificado sai no fim do treinamento."
            value={message}
            disabled={busy}
            onChange={(event) => setMessage(event.target.value)}
            {...props}
          />
        )}
      />
      {item.pendencyKind === 'CRITICAL_BLOCK' ? (
        <label className="pend-check">
          <input
            type="checkbox"
            checked={save}
            disabled={busy}
            onChange={(event) => setSave(event.target.checked)}
          />
          Ensinar a IA a responder isso das próximas vezes
        </label>
      ) : null}
      {error ? (
        <p className="pend-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pend-foot">
        <Button
          type="submit"
          variant="primary"
          aria-label={`Enviar resposta · ${item.contact}`}
          disabled={busy || !message.trim()}
        >
          <Glyph name="send" />
          {busy ? 'Enviando…' : 'Enviar resposta'}
        </Button>
      </div>
    </form>
  );
}

/**
 * Cartão da aba Pendências: o bloco do design aprovado, com o cliente, o
 * assunto, a fala dele e a decisão no próprio cartão.
 */
function PendencyCard({
  item,
  index,
  onOpen,
  onRetry,
  onReturnNotice,
}: { item: QueueItem; index: number } & RowActions) {
  const { returning, returnError, returnToAi } = useReturnToAi(item, onRetry, onReturnNotice);
  const look = item.urgent ? URGENT_BADGE : KIND_BADGE[item.kind];

  function resolvedUncertainQuote(message: string) {
    onReturnNotice(message);
    notifyConversationChanged(item.conversationId);
    onRetry();
  }
  const hasQuote =
    item.quote !== null && (item.kind === 'quote' || (item.kind === 'human' && item.answerable));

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
        <span className="pend-avatar" aria-hidden="true">
          {initials(item.contact)}
        </span>
        <div className="pend-card-id">
          <strong className="pend-card-name">{item.contact}</strong>
          {item.stage ? <span className="pend-card-stage">{item.stage}</span> : null}
        </div>
        <div className="pend-card-since" data-late={item.late ? 'true' : undefined}>
          <Badge tone={look.tone}>{look.badge}</Badge>
          <b className="pend-card-age">{item.age}</b>
        </div>
      </div>
      <p className="pend-card-expects">{item.expects}</p>
      {hasQuote ? (
        <div className="pend-quote">
          <b>
            {item.contact.split(/\s+/)[0]}{' '}
            {item.pendencyKind === 'CRITICAL_BLOCK' ? 'perguntou' : 'disse'}
          </b>
          {item.quote}
        </div>
      ) : null}
      {item.kind === 'payment' && item.amountCents !== null ? (
        <div className="pend-quote pend-receipt">
          <span>{item.receipt}</span>
          <span>
            Valor combinado:{' '}
            <strong className="pend-amount">{money.format(item.amountCents / 100)}</strong>
          </span>
        </div>
      ) : null}
      {item.kind === 'quote' ? <QuoteForm item={item} onRetry={onRetry} /> : null}
      {item.kind === 'payment' ? <PaymentAction item={item} onRetry={onRetry} /> : null}
      {item.kind === 'human' ? (
        item.answerable ? (
          <>
            <p className="pend-note">{item.detail}</p>
            <HumanAnswer item={item} onRetry={onRetry} />
          </>
        ) : item.actionKind === 'uncertain-quote' && item.quoteRequestId ? (
          <>
            <p className="pend-note">{item.detail}</p>
            <div className="pend-foot">
              <QuoteSendUncertainActions
                quoteRequestId={item.quoteRequestId}
                contactName={item.contact}
                onResolved={resolvedUncertainQuote}
                onRetry={onRetry}
              />
            </div>
          </>
        ) : (
          <>
            <p className="pend-note">{item.detail}</p>
            {returnError ? (
              <p className="pend-error" role="alert">
                {returnError}
              </p>
            ) : null}
            <div className="pend-foot">
              <Button
                variant="soft"
                aria-label={`${item.action} · ${item.contact}`}
                disabled={returning}
                onClick={() =>
                  item.actionKind === 'return' ? void returnToAi() : onOpen(item.conversationId)
                }
              >
                {returning ? 'Devolvendo…' : item.action}
              </Button>
            </div>
          </>
        )
      ) : null}
      <button
        type="button"
        className="pend-link"
        onClick={() => onOpen(item.conversationId)}
        aria-label={`Ver conversa · ${item.contact}`}
      >
        Ver conversa
        <Glyph name="arrow" />
      </button>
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
  /** Itens da mesma lista do pop-up "Clientes esperando você". */
  waitingCustomers?: WaitingItem[];
  /**
   * `list` é a fila compacta da Hoje; `cards` é a aba Pendências, com o cartão
   * do design aprovado, do mais antigo para o mais novo.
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
  waitingCustomers = [],
  layout = 'list',
}: PendencyListProps) {
  const now = useNow(60_000);
  const queue = buildPendencyQueue(actionCenter, conversations, now, waitingCustomers);
  const hasData = actionCenter !== null || waitingCustomers.length > 0;
  const [returnNotice, setReturnNotice] = useState('');
  const cards = layout === 'cards';
  // A aba Pendências mostra a emergência e depois do mais antigo para o mais novo;
  // a fila da Hoje mantém a ordem que já existia para não mexer no que foi
  // aprovado no D3.
  const cardQueue = cards
    ? [...queue].sort(
        (a, b) => Number(Boolean(b.urgent)) - Number(Boolean(a.urgent)) || a.since - b.since,
      )
    : queue;

  return (
    <>
      {error && hasData ? (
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
      {loading && !hasData ? (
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
      ) : error && !hasData ? (
        <div className="today-actions-error">
          <ErrorState
            title="Não foi possível carregar as pendências"
            description={error}
            onRetry={onRetry}
          />
        </div>
      ) : queue.length ? (
        cards ? (
          <div className="pend-grid">
            {cardQueue.map((item, index) => (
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
      ) : hasData ? (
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
  // A aba lê a mesma resposta do pop-up. O pop-up é quem mantém o poll de 1
  // minuto; aqui só assinamos o resultado e pedimos uma leitura ao abrir.
  const snapshot = useSyncExternalStore(
    subscribeWaitingCustomers,
    getWaitingSnapshot,
    getWaitingServerSnapshot,
  );
  useEffect(() => {
    requestWaitingRefresh();
  }, []);
  const waitingCustomers = snapshot.items;
  const total = buildPendencyQueue(
    actionCenter,
    conversations,
    Date.now(),
    waitingCustomers,
  ).length;
  const waiting =
    !actionCenter && waitingCustomers.length === 0
      ? 'Carregando as pendências.'
      : total === 0
        ? 'Ninguém esperando por você.'
        : `Você tem ${total} ${total === 1 ? 'cliente esperando' : 'clientes esperando'}.`;
  const retry = () => {
    requestWaitingRefresh();
    onRetry();
  };

  return (
    <div className="pendencias-screen">
      <Page title="Atendimento" description={waiting}>
        <div
          className="pendencias"
          role="region"
          aria-label="Pendências"
          aria-busy={loading}
          data-testid="pendencias-page"
        >
          <PendencyList
            layout="cards"
            actionCenter={actionCenter}
            conversations={conversations}
            loading={loading}
            error={error}
            onRetry={retry}
            onOpenConversation={onOpenConversation}
            waitingCustomers={waitingCustomers}
            emptyState={
              <EmptyState
                icon="check"
                title="Nenhuma pendência"
                description="A IA está dando conta. Quando ela precisar de uma decisão sua, o pedido aparece aqui."
                action={
                  <Button variant="soft" onClick={onOpenConversations}>
                    Ver conversas
                  </Button>
                }
              />
            }
          />
        </div>
      </Page>
    </div>
  );
}
