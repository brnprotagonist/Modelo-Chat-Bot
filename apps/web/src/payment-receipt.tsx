import { useState } from 'react';
import { apiFetch } from './api.js';
import { parseAmountCents } from './crm-quote-card.js';
import { ProtectedMediaPreview, type ProtectedMedia } from './protected-media.js';
import { Button } from './ui/button.js';
import { Field } from './ui/field.js';
import { Popup } from './ui/popup.js';
import './payment-receipt.css';

export type ReceiptMedia = ProtectedMedia & { kind: 'IMAGE' | 'DOCUMENT' };

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

type ConfirmResponse = {
  customerNotice?: 'sent' | 'already' | 'window_closed' | 'failed';
  reservationWarning?: string;
  reservationLabel?: string | null;
};

/** O que o dono lê depois de confirmar: o cliente foi avisado ou ele precisa avisar. */
export function paymentConfirmedMessage(body: ConfirmResponse | null): string {
  if (body?.reservationWarning === 'horario_indisponivel') {
    return `Pagamento confirmado. O horário de ${body.reservationLabel ?? 'reserva'} não está mais livre. Combine outro horário com o cliente.`;
  }
  switch (body?.customerNotice) {
    case 'sent':
    case 'already':
      return 'Pagamento confirmado. O cliente já foi avisado e a IA continua o atendimento.';
    case 'window_closed':
      return 'Pagamento confirmado. A última mensagem do cliente tem mais de 24 horas e o WhatsApp não deixa a Pulso avisar. Avise pelo seu WhatsApp.';
    case 'failed':
      return 'Pagamento confirmado, mas o aviso ao cliente não saiu. Avise na conversa.';
    default:
      return 'Pagamento confirmado.';
  }
}

export async function confirmPayment(
  verificationId: string,
  amountCents: number,
): Promise<{ ok: true; message: string } | { ok: false; status: number }> {
  const response = await apiFetch(
    `/api/payment-verifications/${encodeURIComponent(verificationId)}/decision`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ result: 'CONFIRMED', amountCents }),
    },
  );
  if (!response.ok) return { ok: false, status: response.status };
  const body = (await response.json().catch(() => null)) as ConfirmResponse | null;
  return { ok: true, message: paymentConfirmedMessage(body) };
}

/** Botão que abre o comprovante do cliente sem sair do cartão. */
export function ReceiptButton({
  conversationId,
  receipt,
  contactName,
  size,
}: {
  conversationId: string;
  receipt: ReceiptMedia | null;
  contactName: string;
  size?: 'sm';
}) {
  const [open, setOpen] = useState(false);
  if (!receipt) {
    return (
      <p className="payment-receipt-missing">
        O cliente avisou que pagou, mas nenhum arquivo chegou junto. Confira na conversa.
      </p>
    );
  }
  return (
    <>
      <Button
        variant="soft"
        {...(size ? { size } : {})}
        aria-label={`Ver comprovante · ${contactName}`}
        onClick={() => setOpen(true)}
      >
        Ver comprovante
      </Button>
      {open ? (
        <Popup title={`Comprovante de ${contactName}`} onClose={() => setOpen(false)}>
          <div className="payment-receipt-view">
            <ProtectedMediaPreview conversationId={conversationId} media={receipt} />
          </div>
        </Popup>
      ) : null}
    </>
  );
}

/**
 * Valor do pagamento: o combinado quando o orçamento ou o serviço o define; sem
 * ele, o dono digita quanto recebeu. O valor nunca vem da IA nem do cliente.
 */
export function usePaymentAmount(expectedCents: number | null) {
  const [typed, setTyped] = useState('');
  const known = expectedCents !== null && expectedCents > 0;
  return { known, amountCents: known ? expectedCents : parseAmountCents(typed), typed, setTyped };
}

export function PaymentAmount({
  amount,
  disabled,
}: {
  amount: ReturnType<typeof usePaymentAmount>;
  disabled: boolean;
}) {
  if (amount.known) {
    return (
      <span>
        Valor combinado:{' '}
        <strong className="payment-receipt-amount">
          {money.format((amount.amountCents ?? 0) / 100)}
        </strong>
      </span>
    );
  }
  return (
    <Field
      label="Valor recebido (R$)"
      control={(props) => (
        <input
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          value={amount.typed}
          disabled={disabled}
          onChange={(event) => amount.setTyped(event.target.value)}
          {...props}
        />
      )}
    />
  );
}
