import type { createDatabase } from '@pulso/database';
import type { WhatsAppTextSender } from './sales/contracts.js';

/** Fora desta janela o WhatsApp recusa texto livre da empresa. */
const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1_000;

const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/**
 * `sent`: o cliente foi avisado agora. `already`: o aviso saiu antes.
 * `window_closed`: a última mensagem dele tem mais de 24 horas. `failed`: o
 * envio não saiu; o pagamento continua confirmado e o painel pede o aviso.
 */
export type PaymentConfirmedNotice = 'sent' | 'already' | 'window_closed' | 'failed';

export function paymentConfirmedText(amountCents: number | null): string {
  const payment = amountCents
    ? `Seu pagamento de ${money.format(amountCents / 100).replace(/\u00a0/g, ' ')}`
    : 'Seu pagamento';
  return `${payment} foi confirmado. ✅ Se tiver alguma dúvida ou precisar de mais alguma coisa, é só me chamar por aqui.`;
}

/**
 * Avisa o cliente uma única vez depois de `Confirmar pagamento`. O texto é do
 * backend, sem chamar o modelo, e a IA continua o atendimento a partir dele.
 */
export async function sendPaymentConfirmedNotice(input: {
  database: Pick<
    ReturnType<typeof createDatabase>,
    | 'claimPaymentConfirmedNotice'
    | 'getConversationLastInbound'
    | 'getConversationOutboundTarget'
    | 'recordReservationConfirmationMessage'
  >;
  sender: WhatsAppTextSender | undefined;
  tenantId: string;
  verificationId: string;
  conversationId: string;
  amountCents: number | null;
  now?: Date;
}): Promise<PaymentConfirmedNotice> {
  const { database, sender, tenantId, conversationId } = input;
  if (!sender) return 'failed';
  const now = input.now ?? new Date();
  const lastInbound = await database.getConversationLastInbound(tenantId, conversationId);
  if (
    !lastInbound ||
    now.getTime() - lastInbound.receivedAt.getTime() > CUSTOMER_SERVICE_WINDOW_MS
  ) {
    return 'window_closed';
  }
  const target = await database.getConversationOutboundTarget(tenantId, conversationId);
  if (!target) return 'failed';
  if (!(await database.claimPaymentConfirmedNotice(tenantId, input.verificationId))) {
    return 'already';
  }
  const body = paymentConfirmedText(input.amountCents);
  const sent = await sender({ ...target, body });
  if (!('messageId' in sent)) return 'failed';
  // A mensagem já saiu: um erro no histórico não pode pedir um segundo aviso.
  await database
    .recordReservationConfirmationMessage(tenantId, conversationId, sent.messageId, body)
    .catch(() => undefined);
  return 'sent';
}
