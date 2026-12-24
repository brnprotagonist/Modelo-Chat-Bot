import { useState, type FormEvent } from 'react';
import { apiFetch } from './api.js';
import { usePanelResource } from './panel-resource.js';
import {
  confirmPayment,
  PaymentAmount,
  ReceiptButton,
  usePaymentAmount,
  type ReceiptMedia,
} from './payment-receipt.js';
import { Button } from './ui/index.js';
import './crm-contact.css';

export type PaymentCardItem = {
  id: string;
  conversationId: string;
  contactId: string;
  contactName: string | null;
  whatsappUserId: string;
  contactStage: string;
  quoteAmountCents: number;
  expectedAmountCents: number | null;
  receiptReceivedAt: string;
  notIdentifiedMessage: string | null;
  receipt?: ReceiptMedia | null;
};

export type PaymentCardsResponse = {
  canDecide: boolean;
  defaultText: string;
  items: PaymentCardItem[];
};

type DecisionDraft = { reason: string; message: string; fixed: boolean };

async function readPaymentCards(signal?: AbortSignal): Promise<PaymentCardsResponse> {
  const response = await apiFetch('/api/crm/payment-cards', signal ? { signal } : {});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as PaymentCardsResponse;
}

/**
 * Comprovantes que dependem de decisão humana. O CRM usa a lista para vestir o
 * card do contato na Etapa *Comprovante enviado*; fora daí, nada aparece.
 */
export function usePaymentCards() {
  const [data, setData] = useState<PaymentCardsResponse | null>(null);
  const [loadError, setLoadError] = useState('');
  const resource = usePanelResource<PaymentCardsResponse>({
    key: () => 'crm:payment-cards',
    load: (signal) => readPaymentCards(signal),
    classifyError: () => ({
      message: 'Não foi possível carregar os comprovantes.',
      clear: true,
    }),
    onData: setData,
    onError: (message) => setLoadError(message ?? ''),
  });
  return { data, loadError, reload: resource.reload };
}

/**
 * Ações do comprovante dentro do card do contato. *Confirmar pagamento* é o
 * único caminho para *Comprou*; *Pagamento não identificado* exige motivo e
 * envia o texto uma vez.
 */
export function CrmReceiptActions({
  item,
  defaultText,
  disabled,
  onNotice,
  onChanged,
}: {
  item: PaymentCardItem;
  defaultText: string;
  disabled?: boolean;
  onNotice: (message: string) => void;
  onChanged: () => void;
}) {
  const name = item.contactName || item.whatsappUserId;
  const amount = usePaymentAmount(item.expectedAmountCents ?? item.quoteAmountCents);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<DecisionDraft | null>(null);

  async function decide(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || amount.amountCents === null) return;
    setBusy('CONFIRMED');
    setError('');
    try {
      const result = await confirmPayment(item.id, amount.amountCents);
      if (!result.ok) {
        setError(
          result.status === 403
            ? 'Seu acesso não permite confirmar pagamentos.'
            : 'Não foi possível concluir a decisão. Recarregue antes de tentar novamente.',
        );
        return;
      }
      onNotice(result.message);
      onChanged();
    } catch {
      setError('Não foi possível concluir a decisão. Verifique sua conexão.');
    } finally {
      setBusy('');
    }
  }

  async function sendNotIdentified(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    if (!draft.reason.trim() || !draft.message.trim()) {
      setError('Informe o motivo e a mensagem antes de enviar.');
      return;
    }
    setBusy('NOT_IDENTIFIED');
    setError('');
    try {
      const response = await apiFetch(
        `/api/payment-verifications/${encodeURIComponent(item.id)}/not-identified`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason: draft.reason, message: draft.message }),
        },
      );
      if (!response.ok) {
        setError(
          response.status === 403
            ? 'Seu acesso não permite recusar pagamentos.'
            : response.status === 409
              ? 'Esta mensagem já foi enviada ou ainda está em processamento.'
              : 'Não foi possível enviar a mensagem. O comprovante segue pendente.',
        );
        return;
      }
      setDraft(null);
      onNotice('Mensagem enviada. O contato foi para Aguardando pagamento.');
      onChanged();
    } catch {
      setError('Não foi possível enviar a mensagem. Verifique sua conexão.');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="crm-receipt" aria-label={`Comprovante de ${name}`}>
      <div className="payment-receipt">
        <PaymentAmount amount={amount} disabled={Boolean(busy) || Boolean(disabled)} />
        <ReceiptButton
          conversationId={item.conversationId}
          receipt={item.receipt ?? null}
          contactName={name}
          size="sm"
        />
      </div>
      <form className="crm-card-actions" onSubmit={(event) => void decide(event)}>
        <Button
          type="submit"
          variant="success"
          size="sm"
          disabled={Boolean(busy) || disabled || amount.amountCents === null}
        >
          {busy === 'CONFIRMED' ? 'Confirmando…' : 'Confirmar pagamento'}
        </Button>
        <Button
          variant="danger-ghost"
          size="sm"
          disabled={Boolean(busy) || disabled}
          onClick={() =>
            setDraft((current) =>
              current
                ? null
                : {
                    reason: '',
                    message: item.notIdentifiedMessage ?? defaultText,
                    fixed: item.notIdentifiedMessage !== null,
                  },
            )
          }
        >
          Pagamento não identificado
        </Button>
      </form>
      {error ? (
        <p className="crm-quote-error" role="alert">
          {error}
        </p>
      ) : null}
      {draft ? (
        <form className="crm-receipt-form" onSubmit={(event) => void sendNotIdentified(event)}>
          <label>
            Motivo obrigatório
            <input
              required
              maxLength={2_000}
              value={draft.reason}
              onChange={(event) =>
                setDraft((current) =>
                  current ? { ...current, reason: event.target.value } : current,
                )
              }
            />
          </label>
          <label>
            Mensagem para o cliente
            <textarea
              required
              rows={3}
              maxLength={2_000}
              value={draft.message}
              readOnly={draft.fixed}
              onChange={(event) =>
                setDraft((current) =>
                  current ? { ...current, message: event.target.value } : current,
                )
              }
            />
          </label>
          {draft.fixed ? (
            <p className="crm-receipt-hint">
              O texto do comprovante de reserva é fixo: valor e chave vêm do catálogo e de
              Pagamento.
            </p>
          ) : null}
          <Button type="submit" variant="primary" size="sm" disabled={Boolean(busy)}>
            Enviar mensagem
          </Button>
        </form>
      ) : null}
    </div>
  );
}
