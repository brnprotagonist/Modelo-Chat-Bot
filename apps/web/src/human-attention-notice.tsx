import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { notifyConversationChanged, onConversationChanged } from './conversation-events.js';
import { parseAmountCents } from './crm-quote-card.js';
import { formatElapsedMinutes } from './duration.js';
import { isEmergencyReason, URGENT_BADGE } from './pendency-labels.js';
import { Badge } from './ui/badge.js';
import { Button } from './ui/button.js';
import { Field } from './ui/field.js';
import { Popup } from './ui/popup.js';
import {
  publishWaitingCustomers,
  registerWaitingReload,
  WAITING_REFRESH_MS,
  type WaitingItem,
  type WaitingKind,
  type WaitingList,
} from './waiting-customers-store.js';
import './human-attention-notice.css';

const PUSHED_CONVERSATION_PARAM = 'conversa';
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

function waitingName(item: WaitingItem): string {
  return item.contact.name?.trim() || item.contact.whatsappUserId || 'Um cliente';
}

/** Tempo de espera em palavras, como no cabeçalho de cada cliente. */
function waitingFor(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'agora';
  return `há ${formatElapsedMinutes(minutes)}`;
}

function complaint(item: WaitingItem): boolean {
  const reason = (item.reasonCode ?? '').toLocaleLowerCase('pt-BR');
  return reason.includes('reclama') || reason.includes('reembolso');
}

type KindMeta = {
  badge: string;
  tone: 'neutral' | 'brand' | 'success' | 'info' | 'warning' | 'danger';
};

const KIND: Record<WaitingKind, KindMeta> = {
  QUOTE_REQUEST: { badge: 'Orçamento', tone: 'warning' },
  POLICY_EXCEPTION: { badge: 'Condição', tone: 'brand' },
  PAYMENT_VERIFICATION: { badge: 'Comprovante', tone: 'success' },
  UNANSWERED_QUESTION: { badge: 'Pergunta', tone: 'info' },
  HUMAN_REQUEST: { badge: 'Atendimento', tone: 'danger' },
};

/** Etiqueta curta do tipo do item, como no design. */
function kindOf(item: WaitingItem): KindMeta {
  if (isEmergencyReason(item.reasonCode)) return URGENT_BADGE;
  if (item.kind === 'HUMAN_REQUEST' && complaint(item)) {
    return { badge: 'Reclamação', tone: 'danger' };
  }
  return KIND[item.kind];
}

/** Primeiro nome: o design usa só ele no rótulo do balão. */
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** Duas letras do nome, para o avatar do item; sem nome, o símbolo genérico. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? parts[parts.length - 1]![0] : '';
  return `${first}${last}`.toLocaleUpperCase('pt-BR') || '?';
}

/**
 * O que o cliente espera, sem o nome e sem o tempo — os dois já aparecem no
 * cabeçalho do item. `waitingCustomerLine` completa a frase para quem lê o
 * aviso fora do pop-up.
 */
export function waitingCustomerDetail(item: WaitingItem): string {
  switch (item.kind) {
    case 'QUOTE_REQUEST':
      return item.requestText
        ? `pediu: “${item.requestText}” · aguarda o valor de ${item.quote?.summary ?? 'um orçamento'}`
        : `aguarda o valor de ${item.quote?.summary ?? 'um orçamento'}`;
    case 'POLICY_EXCEPTION':
      return item.requestText && item.policyLimit
        ? `pediu ${item.requestText} · seu máximo é ${item.policyLimit}`
        : 'pediu uma condição fora da sua política';
    case 'PAYMENT_VERIFICATION':
      return item.payment
        ? `enviou comprovante de ${money.format(item.payment.amountCents / 100)}`
        : 'enviou um comprovante para conferir';
    case 'UNANSWERED_QUESTION':
      if (isEmergencyReason(item.reasonCode))
        return `relatou uma emergência: “${item.requestText ?? 'com o pet'}”`;
      return `perguntou: “${item.requestText ?? 'uma pergunta'}”`;
    default:
      return complaint(item) ? 'fez uma reclamação' : 'quer falar com você';
  }
}

/** Linha do item, no texto curto aprovado para o pop-up (#463). */
export function waitingCustomerLine(item: WaitingItem): string {
  return `${waitingName(item)} ${waitingCustomerDetail(item)} · ${waitingFor(item.openedAt)}`;
}

/**
 * Manchete do item, como no design: o assunto que espera uma decisão, sem
 * repetir nome ou tempo, que já aparecem no cabeçalho.
 */
export function waitingCustomerHeadline(item: WaitingItem): string {
  switch (item.kind) {
    case 'QUOTE_REQUEST':
      return `Orçamento de ${item.quote?.summary ?? 'um pedido fora do catálogo'}`;
    case 'POLICY_EXCEPTION':
      return item.requestText?.trim() || 'Condição fora da sua política';
    case 'PAYMENT_VERIFICATION':
      return item.payment ? 'Confirmação do pagamento' : 'Comprovante para conferir';
    case 'UNANSWERED_QUESTION':
      if (isEmergencyReason(item.reasonCode)) return 'Emergência: fale com o cliente agora';
      return item.requestText?.trim() || 'Pergunta sem resposta';
    default:
      return complaint(item) ? 'Cliente fez uma reclamação' : 'Cliente quer falar com você';
  }
}

/** Fala do cliente que abre o balão do design, com o rótulo certo do verbo. */
function waitingQuote(item: WaitingItem): { label: string; text: string } | null {
  const text = item.requestText?.trim();
  if (!text) return null;
  if (item.kind === 'UNANSWERED_QUESTION' && !isEmergencyReason(item.reasonCode))
    return { label: `${firstName(waitingName(item))} perguntou`, text };
  if (item.kind === 'QUOTE_REQUEST')
    return { label: `${firstName(waitingName(item))} disse`, text };
  if (item.kind === 'HUMAN_REQUEST' || item.kind === 'UNANSWERED_QUESTION')
    return { label: `${firstName(waitingName(item))} disse`, text };
  return null;
}

function errorForStatus(status: number, action: 'quote' | 'condition' | 'answer' | 'payment') {
  if (status === 403) return 'Seu acesso não permite responder por este cliente.';
  if (status === 409)
    return 'Este item já foi resolvido ou está sendo enviado. Atualizando a lista.';
  if (status === 502)
    return action === 'quote'
      ? 'O envio do orçamento ficou incerto. Confira no WhatsApp se chegou para o cliente; em Pendências ou no topo da conversa, use "Chegou para o cliente" ou "Não chegou, reenviar".'
      : 'O envio ficou incerto. Confira a conversa antes de tentar de novo.';
  if (status === 503) return 'O envio de WhatsApp está indisponível agora.';
  return action === 'quote'
    ? 'Não foi possível enviar o valor. Tente de novo.'
    : 'Não foi possível enviar a resposta. Tente de novo.';
}

/**
 * Pop-up único "Clientes esperando você" (#463).
 *
 * Abre em todo acesso ao painel enquanto houver item aberto: a emergência
 * primeiro, depois do mais antigo para o mais novo. Cada linha responde ali
 * mesmo: orçamento envia o valor, condição aceita ou recusa, comprovante com
 * valor confirma ou não identifica, comprovante sem orçamento nem reserva
 * recebe a resposta do dono e pergunta recebe resposta. A lista recarrega
 * sozinha, então o item some para todos na próxima atualização. Com
 * `?conversa=<id>` (clique no aviso do celular), o item daquela conversa fica
 * destacado.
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
  const [total, setTotal] = useState(0);
  const totalRef = useRef(0);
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
    totalRef.current = Math.max(totalRef.current, waiting.length);
    setTotal(totalRef.current);
    publishWaitingCustomers(body);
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
    const timer = window.setInterval(refresh, WAITING_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    registerWaitingReload(refresh);
    const stopListening = onConversationChanged(() => refresh());
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      registerWaitingReload(null);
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

  function openPopup() {
    setTotal(items.length);
    setPopupOpen(true);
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
  const resolved = Math.max(0, total - items.length);

  return (
    <>
      <div className="human-attention-banner" role="alert" data-testid="human-attention-banner">
        <span className="human-attention-dot" aria-hidden="true" />
        <span className="human-attention-banner-copy">{headline}</span>
        <button type="button" className="human-attention-cta" onClick={openPopup}>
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
          <>
            <span className="human-attention-progress">
              <span>
                {resolved} de {Math.max(total, items.length)}{' '}
                {Math.max(total, items.length) === 1 ? 'resolvido' : 'resolvidos'}
              </span>
              <span className="human-attention-progress-track" aria-hidden="true">
                <i
                  style={{
                    width: `${Math.round((resolved / Math.max(total, items.length)) * 100)}%`,
                  }}
                />
              </span>
            </span>
            <Button variant="ghost" onClick={() => setPopupOpen(false)}>
              Resolver depois
            </Button>
          </>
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
            const kind = kindOf(item);
            const late = Date.now() - new Date(item.openedAt).getTime() >= 30 * 60_000;
            const quoteSpeech = waitingQuote(item);
            const compare =
              item.kind === 'POLICY_EXCEPTION' && item.requestedCondition
                ? { asked: item.requestedCondition, limit: item.policyLimit }
                : null;
            const receipt =
              item.kind === 'PAYMENT_VERIFICATION' && item.payment && item.payment.amountCents > 0
                ? item.payment.amountCents
                : null;
            return (
              <li
                key={item.id}
                ref={highlighted ? highlightedRef : undefined}
                className={`human-attention-item${highlighted ? ' is-highlighted' : ''}`}
                data-testid="waiting-customer-item"
                data-kind={item.kind}
                aria-current={highlighted ? 'true' : undefined}
              >
                <div className="human-attention-head">
                  <span className="human-attention-avatar" aria-hidden="true">
                    {initials(waitingName(item))}
                  </span>
                  <div className="human-attention-id">
                    <strong>{waitingName(item)}</strong>
                  </div>
                  <div className="human-attention-since">
                    <Badge tone={kind.tone}>{kind.badge}</Badge>
                    <b data-late={late ? 'true' : undefined}>{waitingFor(item.openedAt)}</b>
                  </div>
                </div>
                <p className="human-attention-expects">{waitingCustomerHeadline(item)}</p>
                {quoteSpeech ? (
                  <div className="human-attention-quote">
                    <b>{quoteSpeech.label}</b>
                    {quoteSpeech.text}
                  </div>
                ) : null}
                {compare ? (
                  <div className="human-attention-compare">
                    <div>
                      <span>Pedido do cliente</span>
                      <strong>{compare.asked}</strong>
                    </div>
                    {compare.limit ? (
                      <div>
                        <span>Sua política</span>
                        <strong>{compare.limit}</strong>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {receipt !== null ? (
                  <div className="human-attention-quote human-attention-receipt">
                    <span>Comprovante recebido</span>
                    <span>
                      Valor combinado:{' '}
                      <strong className="human-attention-amount">
                        {money.format(receipt / 100)}
                      </strong>
                    </span>
                  </div>
                ) : null}
                {item.kind === 'QUOTE_REQUEST' && item.quote ? (
                  <form
                    className="human-attention-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void sendQuote(item);
                    }}
                  >
                    <div className="human-attention-row">
                      <Field
                        label="Valor"
                        control={(props) => (
                          <span className="human-attention-affix">
                            <span className="human-attention-affix-mark" aria-hidden="true">
                              R$
                            </span>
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
                            value={quoteDraft.note}
                            disabled={busyId === item.id}
                            onChange={(event) =>
                              setQuoteValues((current) => ({
                                ...current,
                                [item.id]: { ...quoteDraft, note: event.target.value },
                              }))
                            }
                            {...props}
                          />
                        )}
                      />
                    </div>
                    <div className="human-attention-foot">
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={busyId !== null || parseAmountCents(quoteDraft.amount) === null}
                      >
                        {busyId === item.id ? 'Enviando…' : 'Enviar orçamento'}
                      </Button>
                    </div>
                  </form>
                ) : null}
                {item.kind === 'POLICY_EXCEPTION' ? (
                  <div className="human-attention-foot">
                    <span className="human-attention-hint">
                      Se recusar, a IA oferece a política ou o desconto no Pix.
                    </span>
                    <span className="human-attention-buttons">
                      <Button
                        variant="danger-ghost"
                        disabled={busyId !== null}
                        onClick={() => void decideCondition(item, 'REFUSE')}
                      >
                        {busyId === `${item.id}:REFUSE` ? 'Enviando…' : 'Recusar'}
                      </Button>
                      <Button
                        variant="primary"
                        disabled={busyId !== null}
                        onClick={() => void decideCondition(item, 'ACCEPT')}
                      >
                        {busyId === `${item.id}:ACCEPT` ? 'Enviando…' : 'Aceitar'}
                      </Button>
                    </span>
                  </div>
                ) : null}
                {item.kind === 'PAYMENT_VERIFICATION' && item.payment ? (
                  <div className="human-attention-foot">
                    <span className="human-attention-hint">
                      Confira se o Pix caiu na sua conta.
                    </span>
                    <span className="human-attention-buttons">
                      <Button
                        variant="danger-ghost"
                        disabled={busyId !== null}
                        onClick={() => void notIdentified(item)}
                      >
                        {busyId === `${item.id}:NOT_IDENTIFIED`
                          ? 'Enviando…'
                          : 'Pagamento não identificado'}
                      </Button>
                      <Button
                        variant="success"
                        disabled={busyId !== null}
                        onClick={() => void confirmPayment(item)}
                      >
                        {busyId === `${item.id}:CONFIRMED` ? 'Confirmando…' : 'Confirmar pagamento'}
                      </Button>
                    </span>
                  </div>
                ) : null}
                {item.kind === 'UNANSWERED_QUESTION' ||
                item.kind === 'HUMAN_REQUEST' ||
                (item.kind === 'PAYMENT_VERIFICATION' && !item.payment) ? (
                  <form
                    className="human-attention-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void answerQuestion(item);
                    }}
                  >
                    <Field
                      label="Sua resposta"
                      control={(props) => (
                        <textarea
                          rows={2}
                          maxLength={2_000}
                          placeholder="Ex.: Sim, o certificado sai no fim do treinamento."
                          value={answerDraft.message}
                          disabled={busyId === item.id}
                          onChange={(event) =>
                            setAnswers((current) => ({
                              ...current,
                              [item.id]: { ...answerDraft, message: event.target.value },
                            }))
                          }
                          {...props}
                        />
                      )}
                    />
                    {item.kind === 'UNANSWERED_QUESTION' && !isEmergencyReason(item.reasonCode) ? (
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
                        Ensinar a IA a responder isso das próximas vezes
                      </label>
                    ) : null}
                    <div className="human-attention-foot">
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={busyId !== null || !answerDraft.message.trim()}
                      >
                        {busyId === item.id ? 'Enviando…' : 'Enviar resposta'}
                      </Button>
                    </div>
                  </form>
                ) : null}
                <button
                  type="button"
                  className="human-attention-link"
                  onClick={() => open(item.conversationId)}
                >
                  Ver conversa
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14M12 5l7 7-7 7" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      </Popup>
    </>
  );
}
