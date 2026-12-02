import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { notifyConversationChanged, onConversationChanged } from './conversation-events.js';
import { parseAmountCents } from './crm-quote-card.js';
import { formatElapsedMinutes } from './duration.js';
import { Button } from './ui/button.js';
import { Popup } from './ui/popup.js';
import './human-attention-notice.css';

type WaitingKind =
  | 'QUOTE_REQUEST'
  | 'PAYMENT_VERIFICATION'
  | 'POLICY_EXCEPTION'
  | 'UNANSWERED_QUESTION'
  | 'HUMAN_REQUEST';

type WaitingItem = {
  id: string;
  kind: WaitingKind;
  pendencyId: string | null;
  conversationId: string;
  contact: { name: string | null; whatsappUserId: string };
  openedAt: string;
  reasonCode: string | null;
  quote: { requestId: string; summary: string | null } | null;
  payment: {
    verificationId: string;
    amountCents: number;
    notIdentifiedMessage: string;
  } | null;
  requestText: string | null;
  requestSubject: string | null;
  requestedCondition: string | null;
  policyLimit: string | null;
};

type WaitingList = { canAnswer: boolean; items: WaitingItem[] };

const REFRESH_MS = 60_000;
const PUSHED_CONVERSATION_PARAM = 'conversa';
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function waitingName(item: WaitingItem): string {
  return item.contact.name?.trim() || item.contact.whatsappUserId || 'Um cliente';
}

function waitingFor(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'agora';
  return `há ${formatElapsedMinutes(minutes)}`;
}

function complaint(item: WaitingItem): boolean {
  const reason = (item.reasonCode ?? '').toLocaleLowerCase('pt-BR');
  return reason.includes('reclama') || reason.includes('reembolso');
}

/** Linha do item, no texto curto aprovado para o pop-up (#463). */
export function waitingCustomerLine(item: WaitingItem): string {
  const name = waitingName(item);
  switch (item.kind) {
    case 'QUOTE_REQUEST':
      return item.requestText
        ? `${name} pediu: “${item.requestText}” · aguarda o valor de ${item.quote?.summary ?? 'um orçamento'} · ${waitingFor(item.openedAt)}`
        : `${name} aguarda o valor de ${item.quote?.summary ?? 'um orçamento'} · ${waitingFor(item.openedAt)}`;
    case 'POLICY_EXCEPTION':
      return item.requestText && item.policyLimit
        ? `${name} pediu ${item.requestText} · seu máximo é ${item.policyLimit} · ${waitingFor(item.openedAt)}`
        : `${name} pediu uma condição fora da sua política · ${waitingFor(item.openedAt)}`;
    case 'PAYMENT_VERIFICATION':
      return item.payment
        ? `${name} enviou comprovante de ${money.format(item.payment.amountCents / 100)} · ${waitingFor(item.openedAt)}`
        : `${name} enviou um comprovante para conferir · ${waitingFor(item.openedAt)}`;
    case 'UNANSWERED_QUESTION':
      return `${name} perguntou: “${item.requestText ?? 'uma pergunta'}” · ${waitingFor(item.openedAt)}`;
    default:
      return complaint(item)
        ? `${name} fez uma reclamação · ${waitingFor(item.openedAt)}`
        : `${name} quer falar com você · ${waitingFor(item.openedAt)}`;
  }
}

function errorForStatus(status: number, action: 'quote' | 'condition' | 'answer' | 'payment') {
  if (status === 403) return 'Seu acesso não permite responder por este cliente.';
  if (status === 409)
    return 'Este item já foi resolvido ou está sendo enviado. Atualizando a lista.';
  if (status === 502) return 'O envio ficou incerto. Confira a conversa antes de tentar de novo.';
  if (status === 503) return 'O envio de WhatsApp está indisponível agora.';
  return action === 'quote'
    ? 'Não foi possível enviar o valor. Tente de novo.'
    : 'Não foi possível enviar a resposta. Tente de novo.';
}

/**
 * Pop-up único "Clientes esperando você" (#463).
 *
 * Abre em todo acesso ao painel enquanto houver item aberto, do mais antigo
 * para o mais novo. Cada linha responde ali mesmo: orçamento envia o valor,
 * condição aceita ou recusa, comprovante com valor confirma ou não identifica,
 * comprovante sem orçamento nem reserva recebe a resposta do dono e pergunta
 * recebe resposta. A lista recarrega sozinha, então o item some para todos na
 * próxima atualização. Com `?conversa=<id>` (clique no aviso do celular), o
 * item daquela conversa fica destacado.
 */
export function HumanAttentionNotice({
  onOpenConversation,
}: {
  onOpenConversation: (conversationId: string) => void;
}) {
  const [items, setItems] = useState<WaitingItem[]>([]);
  const [popupOpen, setPopupOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [quoteValues, setQuoteValues] = useState<Record<string, { amount: string; note: string }>>(
    {},
  );
  const [answers, setAnswers] = useState<Record<string, { message: string; save: boolean }>>({});
  const highlightedRef = useRef<HTMLLIElement | null>(null);
  const openedOnce = useRef(false);
  const pushedConversationId = useMemo(
    () => new URLSearchParams(window.location.search).get(PUSHED_CONVERSATION_PARAM),
    [],
  );

  const load = useCallback(async (signal?: AbortSignal) => {
    const generation = getSessionGeneration();
    const response = await apiFetch('/api/waiting-customers', signal ? { signal } : {});
    if (!response.ok) return;
    const body = (await response.json()) as WaitingList;
    if (signal?.aborted || generation !== getSessionGeneration()) return;
    const waiting = body.items ?? [];
    setItems(waiting);
    if (!openedOnce.current && waiting.length > 0) {
      openedOnce.current = true;
      setPopupOpen(true);
    }
    if (waiting.length === 0) setPopupOpen(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void load(controller.signal).catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    const stopListening = onConversationChanged(() => refresh());
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      stopListening();
    };
  }, [load]);

  useEffect(() => {
    if (!popupOpen) return;
    const frame = window.requestAnimationFrame(() => {
      highlightedRef.current?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [popupOpen, items.length]);

  function open(conversationId: string) {
    setPopupOpen(false);
    onOpenConversation(conversationId);
  }

  async function afterResolved(conversationId: string, message: string) {
    setNotice(message);
    notifyConversationChanged(conversationId);
    await load().catch(() => undefined);
  }

  async function sendQuote(item: WaitingItem) {
    const quote = item.quote;
    if (!quote) return;
    const draft = quoteValues[item.id] ?? { amount: '', note: '' };
    const amountCents = parseAmountCents(draft.amount);
    if (amountCents === null) {
      setError('Informe um valor maior que zero.');
      return;
    }
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/quote-requests/${encodeURIComponent(quote.requestId)}/approve`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            valueType: 'FINAL',
            amountCents,
            conditions: draft.note.trim() || null,
          }),
        },
      );
      if (!response.ok) {
        setError(errorForStatus(response.status, 'quote'));
        if (response.status === 409) await load().catch(() => undefined);
        return;
      }
      setQuoteValues((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      await afterResolved(item.conversationId, 'Valor enviado ao cliente.');
    } catch {
      setError('Não foi possível enviar o valor. Verifique sua conexão.');
    } finally {
      setBusyId(null);
    }
  }

  async function decideCondition(item: WaitingItem, decision: 'ACCEPT' | 'REFUSE') {
    if (!item.pendencyId) return;
    setBusyId(`${item.id}:${decision}`);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/waiting-customers/${encodeURIComponent(item.pendencyId)}/condition`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ decision }),
        },
      );
      if (!response.ok) {
        setError(errorForStatus(response.status, 'condition'));
        if (response.status === 409) await load().catch(() => undefined);
        return;
      }
      await afterResolved(
        item.conversationId,
        decision === 'ACCEPT' ? 'Condição aceita e enviada ao cliente.' : 'Condição recusada.',
      );
    } catch {
      setError('Não foi possível responder a condição. Verifique sua conexão.');
    } finally {
      setBusyId(null);
    }
  }

  async function answerQuestion(item: WaitingItem) {
    if (!item.pendencyId) return;
    const draft = answers[item.id] ?? { message: '', save: false };
    if (!draft.message.trim()) {
      setError('Escreva a resposta antes de enviar.');
      return;
    }
    setBusyId(item.id);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/waiting-customers/${encodeURIComponent(item.pendencyId)}/answer`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: draft.message.trim(), saveToAssistant: draft.save }),
        },
      );
      if (!response.ok) {
        setError(errorForStatus(response.status, 'answer'));
        if (response.status === 409) await load().catch(() => undefined);
        return;
      }
      const body = (await response.json()) as { savedToAssistant?: boolean };
      setAnswers((current) => {
        const next = { ...current };
        delete next[item.id];
        return next;
      });
      await afterResolved(
        item.conversationId,
        body.savedToAssistant
          ? 'Resposta enviada e salva como orientação no Meu Assistente.'
          : 'Resposta enviada ao cliente.',
      );
    } catch {
      setError('Não foi possível enviar a resposta. Verifique sua conexão.');
    } finally {
      setBusyId(null);
    }
  }

  async function confirmPayment(item: WaitingItem) {
    const payment = item.payment;
    if (!payment) return;
    if (!payment.amountCents) {
      setError('O valor previsto deste comprovante está vazio. Abra a conversa para conferir.');
      return;
    }
    setBusyId(`${item.id}:CONFIRMED`);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/payment-verifications/${encodeURIComponent(payment.verificationId)}/decision`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ result: 'CONFIRMED', amountCents: payment.amountCents }),
        },
      );
      if (!response.ok) {
        setError(errorForStatus(response.status, 'payment'));
        if (response.status === 409) await load().catch(() => undefined);
        return;
      }
      await afterResolved(item.conversationId, 'Pagamento confirmado.');
    } catch {
      setError('Não foi possível confirmar o pagamento. Verifique sua conexão.');
    } finally {
      setBusyId(null);
    }
  }

  async function notIdentified(item: WaitingItem) {
    const payment = item.payment;
    if (!payment) return;
    setBusyId(`${item.id}:NOT_IDENTIFIED`);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/payment-verifications/${encodeURIComponent(payment.verificationId)}/not-identified`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            reason: 'Pagamento não identificado pelo pop-up Clientes esperando você',
            message: payment.notIdentifiedMessage,
          }),
        },
      );
      if (!response.ok) {
        setError(errorForStatus(response.status, 'payment'));
        if (response.status === 409) await load().catch(() => undefined);
        return;
      }
      await afterResolved(item.conversationId, 'Mensagem de pagamento não identificado enviada.');
    } catch {
      setError('Não foi possível enviar a mensagem. Verifique sua conexão.');
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) return null;
  const first = items[0]!;
  const headline =
    items.length === 1
      ? `${waitingName(first)} está esperando você.`
      : `${items.length} clientes estão esperando você.`;

  return (
    <>
      <div
        className="subscription-alert danger human-attention-banner"
        role="alert"
        data-testid="human-attention-banner"
      >
        <span>{headline}</span>
        <button type="button" onClick={() => setPopupOpen(true)}>
          {items.length === 1 ? 'Atender agora' : 'Ver clientes'}
        </button>
      </div>
      <Popup
        open={popupOpen}
        onClose={() => setPopupOpen(false)}
        icon="alert"
        size="wide"
        title="Clientes esperando você"
        description="Responda aqui mesmo. A IA continua o resto do atendimento e retoma a venda assim que este assunto for resolvido."
        className="human-attention-popup"
        footer={
          <Button variant="ghost" onClick={() => setPopupOpen(false)}>
            Ver depois
          </Button>
        }
      >
        {error ? (
          <p className="human-attention-error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="human-attention-notice" role="status">
            {notice}
          </p>
        ) : null}
        <ul className="human-attention-list" data-testid="human-attention-list">
          {items.map((item) => {
            const highlighted = pushedConversationId === item.conversationId;
            const quoteDraft = quoteValues[item.id] ?? { amount: '', note: '' };
            const answerDraft = answers[item.id] ?? { message: '', save: false };
            return (
              <li
                key={item.id}
                ref={highlighted ? highlightedRef : undefined}
                className={`human-attention-item${highlighted ? ' is-highlighted' : ''}`}
                data-testid="waiting-customer-item"
                data-kind={item.kind}
                aria-current={highlighted ? 'true' : undefined}
              >
                <div className="human-attention-who">
                  <strong>{waitingName(item)}</strong>
                  <span>{waitingCustomerLine(item)}</span>
                </div>
                <div className="human-attention-actions">
                  {item.kind === 'QUOTE_REQUEST' && item.quote ? (
                    <form
                      className="human-attention-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void sendQuote(item);
                      }}
                    >
                      <label>
                        Valor (R$)
                        <input
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0,00"
                          value={quoteDraft.amount}
                          disabled={busyId === item.id}
                          onChange={(event) =>
                            setQuoteValues((current) => ({
                              ...current,
                              [item.id]: { ...quoteDraft, amount: event.target.value },
                            }))
                          }
                        />
                      </label>
                      <label>
                        Observação
                        <input
                          type="text"
                          autoComplete="off"
                          value={quoteDraft.note}
                          disabled={busyId === item.id}
                          onChange={(event) =>
                            setQuoteValues((current) => ({
                              ...current,
                              [item.id]: { ...quoteDraft, note: event.target.value },
                            }))
                          }
                        />
                      </label>
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={busyId !== null || parseAmountCents(quoteDraft.amount) === null}
                      >
                        {busyId === item.id ? 'Enviando…' : 'Enviar valor'}
                      </Button>
                    </form>
                  ) : null}
                  {item.kind === 'POLICY_EXCEPTION' ? (
                    <>
                      <Button
                        variant="primary"
                        disabled={busyId !== null}
                        onClick={() => void decideCondition(item, 'ACCEPT')}
                      >
                        {busyId === `${item.id}:ACCEPT` ? 'Enviando…' : 'Aceitar'}
                      </Button>
                      <Button
                        variant="soft"
                        disabled={busyId !== null}
                        onClick={() => void decideCondition(item, 'REFUSE')}
                      >
                        {busyId === `${item.id}:REFUSE` ? 'Enviando…' : 'Recusar'}
                      </Button>
                    </>
                  ) : null}
                  {item.kind === 'PAYMENT_VERIFICATION' && item.payment ? (
                    <>
                      <Button
                        variant="primary"
                        disabled={busyId !== null}
                        onClick={() => void confirmPayment(item)}
                      >
                        {busyId === `${item.id}:CONFIRMED` ? 'Confirmando…' : 'Confirmar pagamento'}
                      </Button>
                      <Button
                        variant="soft"
                        disabled={busyId !== null}
                        onClick={() => void notIdentified(item)}
                      >
                        {busyId === `${item.id}:NOT_IDENTIFIED`
                          ? 'Enviando…'
                          : 'Pagamento não identificado'}
                      </Button>
                    </>
                  ) : null}
                  {item.kind === 'UNANSWERED_QUESTION' ||
                  (item.kind === 'PAYMENT_VERIFICATION' && !item.payment) ? (
                    <form
                      className="human-attention-form"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void answerQuestion(item);
                      }}
                    >
                      <label>
                        Resposta
                        <textarea
                          rows={2}
                          maxLength={2_000}
                          value={answerDraft.message}
                          disabled={busyId === item.id}
                          onChange={(event) =>
                            setAnswers((current) => ({
                              ...current,
                              [item.id]: { ...answerDraft, message: event.target.value },
                            }))
                          }
                        />
                      </label>
                      {item.kind === 'UNANSWERED_QUESTION' ? (
                        <label className="human-attention-check">
                          <input
                            type="checkbox"
                            checked={answerDraft.save}
                            disabled={busyId === item.id}
                            onChange={(event) =>
                              setAnswers((current) => ({
                                ...current,
                                [item.id]: { ...answerDraft, save: event.target.checked },
                              }))
                            }
                          />
                          Salvar no Meu Assistente
                        </label>
                      ) : null}
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={busyId !== null || !answerDraft.message.trim()}
                      >
                        {busyId === item.id ? 'Enviando…' : 'Enviar resposta'}
                      </Button>
                    </form>
                  ) : null}
                  {item.kind === 'HUMAN_REQUEST' ? (
                    <Button variant="primary" onClick={() => open(item.conversationId)}>
                      Abrir conversa
                    </Button>
                  ) : null}
                  {item.kind !== 'HUMAN_REQUEST' ? (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => open(item.conversationId)}
                    >
                      Abrir conversa
                    </button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="human-attention-hint">
          As respostas saem pelo WhatsApp com o seu acesso. O item some para toda a equipe na
          próxima atualização.
        </p>
      </Popup>
    </>
  );
}
