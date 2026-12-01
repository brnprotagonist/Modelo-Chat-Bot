import { useState, type FormEvent } from 'react';
import { apiFetch } from './api.js';
import { formatDateTime } from './format-date.js';
import { usePanelResource } from './panel-resource.js';
import { Button } from './ui/index.js';

type PaymentCardItem = {
  id: string;
  conversationId: string;
  contactName: string | null;
  whatsappUserId: string;
  contactStage: string;
  quoteAmountCents: number;
  expectedAmountCents: number | null;
  receiptReceivedAt: string;
  notIdentifiedMessage: string | null;
};

type PaymentCardsResponse = {
  canDecide: boolean;
  defaultText: string;
  items: PaymentCardItem[];
};

type DecisionDraft = { id: string; reason: string; message: string; fixed: boolean };

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

async function readPaymentCards(signal?: AbortSignal): Promise<PaymentCardsResponse> {
  const response = await apiFetch('/api/crm/payment-cards', signal ? { signal } : {});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as PaymentCardsResponse;
}

/**
 * Card "Comprovante enviado" do kanban. Confirmar pagamento é o único caminho
 * para Comprou; Pagamento não identificado exige motivo e envia o texto uma vez.
 */
export function CrmPaymentCardSection({
  onChanged,
  onOpenConversation,
}: {
  onChanged: () => void;
  onOpenConversation: (conversationId: string) => void;
}) {
  const [data, setData] = useState<PaymentCardsResponse | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [draft, setDraft] = useState<DecisionDraft | null>(null);

  const cardsResource = usePanelResource<PaymentCardsResponse>({
    key: () => 'crm:payment-cards',
    load: (signal) => readPaymentCards(signal),
    classifyError: () => ({ message: 'Não foi possível carregar os comprovantes.' }),
    onData: setData,
    onError: (message) => setError(message ?? ''),
  });

  if (!data || !data.canDecide) return null;
  // Depois da última decisão a lista fica vazia, mas o retorno ao dono não pode
  // sumir junto: o aviso de sucesso ou o erro continuam na tela.
  if (data.items.length === 0 && !notice && !error) return null;

  async function decide(event: FormEvent<HTMLFormElement>, item: PaymentCardItem) {
    event.preventDefault();
    if (busy) return;
    const result = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
    if (!result) return;
    setBusy(item.id + result);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/payment-verifications/${encodeURIComponent(item.id)}/decision`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            result,
            amountCents: item.expectedAmountCents ?? item.quoteAmountCents,
          }),
        },
      );
      if (!response.ok) {
        setError(
          response.status === 403
            ? 'Seu acesso não permite confirmar pagamentos.'
            : 'Não foi possível concluir a decisão. Recarregue antes de tentar novamente.',
        );
        return;
      }
      setNotice('Pagamento confirmado. O contato foi para Comprou.');
      const body = (await response.json().catch(() => null)) as {
        reservationWarning?: string;
        reservationLabel?: string | null;
      } | null;
      if (body?.reservationWarning === 'horario_indisponivel') {
        setNotice(
          `O horário de ${body.reservationLabel ?? 'reserva'} não está mais livre. Combine outro horário com o cliente.`,
        );
      }
      await cardsResource.reload();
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
    setBusy(draft.id + 'NOT_IDENTIFIED');
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(
        `/api/payment-verifications/${encodeURIComponent(draft.id)}/not-identified`,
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
      setNotice('Mensagem enviada. O contato foi para Aguardando pagamento.');
      setDraft(null);
      await cardsResource.reload();
      onChanged();
    } catch {
      setError('Não foi possível enviar a mensagem. Verifique sua conexão.');
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="crm-receipts" aria-labelledby="payment-cards-title">
      <div className="crm-receipts-head">
        <div>
          <h2 id="payment-cards-title">Pagamentos para conferir</h2>
          <p>Receber comprovante não confirma pagamento. A decisão é humana.</p>
        </div>
      </div>
      {error ? (
        <p className="crm-alert" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="crm-alert crm-alert-ok" role="status">
          {notice}
        </p>
      ) : null}
      <div className="crm-receipt-list">
        {data.items.map((item) => {
          const name = item.contactName || item.whatsappUserId;
          const amount = item.expectedAmountCents ?? item.quoteAmountCents;
          return (
            <article className="crm-receipt" key={item.id} aria-label={`Comprovante de ${name}`}>
              <div className="crm-receipt-copy">
                <strong>{name}</strong>
                <span>{item.whatsappUserId}</span>
                <span>
                  Valor previsto: {money.format(amount / 100)} · recebido em{' '}
                  {formatDateTime(item.receiptReceivedAt)}
                </span>
                <span>Etapa: {item.contactStage}</span>
              </div>
              <form className="crm-receipt-actions" onSubmit={(event) => void decide(event, item)}>
                <Button
                  type="submit"
                  name="result"
                  value="CONFIRMED"
                  variant="primary"
                  disabled={Boolean(busy)}
                >
                  Confirmar pagamento
                </Button>
                <button
                  type="button"
                  className="secondary"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    setDraft((current) =>
                      current?.id === item.id
                        ? null
                        : {
                            id: item.id,
                            reason: '',
                            message: item.notIdentifiedMessage ?? data.defaultText,
                            fixed: item.notIdentifiedMessage !== null,
                          },
                    )
                  }
                >
                  Pagamento não identificado
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => onOpenConversation(item.conversationId)}
                >
                  Abrir conversa
                </button>
              </form>
              {draft?.id === item.id ? (
                <form
                  className="crm-receipt-form"
                  onSubmit={(event) => void sendNotIdentified(event)}
                >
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
                  <button type="submit" disabled={Boolean(busy)}>
                    Enviar mensagem
                  </button>
                </form>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
