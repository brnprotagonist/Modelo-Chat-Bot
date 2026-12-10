import { useState, type FormEvent } from 'react';
import { apiFetch } from './api.js';
import { formatDateTime } from './format-date.js';
import { usePanelResource } from './panel-resource.js';
import { Badge, Button, Icon } from './ui/index.js';
import './crm-contact.css';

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

/** Iniciais do contato para o selo; telefones sem nome caem nos dois dígitos. */
function initials(name: string): string {
  const letters = name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0))
    .join('')
    .slice(0, 2)
    .toLocaleUpperCase('pt-BR');
  return letters || name.slice(0, 2).toLocaleUpperCase('pt-BR');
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
        <span className="crm-receipts-badge" aria-hidden="true">
          <Icon name="shield" />
        </span>
        <div className="crm-receipts-copy">
          <div className="crm-receipts-title">
            <h2 id="payment-cards-title">Pagamentos para conferir</h2>
            {data.items.length > 0 ? (
              <span className="crm-receipts-count" aria-hidden="true">
                {data.items.length}
              </span>
            ) : null}
          </div>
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
              <header className="crm-receipt-head">
                <span className="crm-contact-avatar" aria-hidden="true">
                  {initials(name)}
                </span>
                <div className="crm-receipt-id">
                  <strong>{name}</strong>
                  <span>{item.whatsappUserId}</span>
                  <span className="crm-receipt-copy">Etapa: {item.contactStage}</span>
                </div>
                <Badge tone="success">Comprovante</Badge>
              </header>
              <div className="crm-receipt-amount">
                <span>Valor previsto</span>
                <strong>{money.format(amount / 100)}</strong>
                <span className="crm-receipt-received">
                  Recebido em {formatDateTime(item.receiptReceivedAt)}
                </span>
              </div>
              <form className="crm-receipt-actions" onSubmit={(event) => void decide(event, item)}>
                <Button
                  type="submit"
                  name="result"
                  value="CONFIRMED"
                  variant="success"
                  disabled={Boolean(busy)}
                >
                  <Icon name="check" />
                  Confirmar pagamento
                </Button>
                <Button
                  variant="danger-ghost"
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
                </Button>
                <Button variant="ghost" onClick={() => onOpenConversation(item.conversationId)}>
                  Abrir conversa
                </Button>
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
                  <Button type="submit" variant="primary" disabled={Boolean(busy)}>
                    Enviar mensagem
                  </Button>
                </form>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
