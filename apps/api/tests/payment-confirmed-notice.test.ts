import { describe, expect, it, vi } from 'vitest';
import {
  paymentConfirmedText,
  sendPaymentConfirmedNotice,
} from '../src/payment-confirmed-notice.js';

const now = new Date('2026-12-24T12:00:00.000Z');

function scenario(input: { hoursSinceCustomer: number | null; claimed?: boolean }) {
  const sender = vi.fn(async () => ({ messageId: 'wamid.notice' }));
  const recordReservationConfirmationMessage = vi.fn(async () => undefined);
  const claimPaymentConfirmedNotice = vi.fn(async () => input.claimed ?? true);
  const database = {
    claimPaymentConfirmedNotice,
    recordReservationConfirmationMessage,
    getConversationLastInbound: async () =>
      input.hoursSinceCustomer === null
        ? null
        : { receivedAt: new Date(now.getTime() - input.hoursSinceCustomer * 3_600_000) },
    getConversationOutboundTarget: async () => ({ to: '5511999990000', phoneNumberId: 'phone' }),
  } as unknown as Parameters<typeof sendPaymentConfirmedNotice>[0]['database'];
  const send = () =>
    sendPaymentConfirmedNotice({
      database,
      sender: sender as never,
      tenantId: 'tenant',
      verificationId: 'verification',
      conversationId: 'conversation',
      amountCents: 18_990,
      now,
    });
  return { send, sender, claimPaymentConfirmedNotice, recordReservationConfirmationMessage };
}

describe('payment confirmed notice', () => {
  it('tells the customer the payment is confirmed and keeps the service open', async () => {
    const { send, sender, recordReservationConfirmationMessage } = scenario({
      hoursSinceCustomer: 1,
    });
    expect(await send()).toBe('sent');
    const body = paymentConfirmedText(18_990);
    expect(body).toBe(
      'Seu pagamento de R$ 189,90 foi confirmado. ✅ Se tiver alguma dúvida ou precisar de mais alguma coisa, é só me chamar por aqui.',
    );
    expect(sender).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ body }));
    // O texto entra no histórico: a IA continua a partir dele.
    expect(recordReservationConfirmationMessage).toHaveBeenCalledExactlyOnceWith(
      'tenant',
      'conversation',
      'wamid.notice',
      body,
    );
  });

  it('does not send twice', async () => {
    const { send, sender } = scenario({ hoursSinceCustomer: 1, claimed: false });
    expect(await send()).toBe('already');
    expect(sender).not.toHaveBeenCalled();
  });

  it.each([[25], [null]])(
    'asks the owner to notify when WhatsApp refuses free text (%s h)',
    async (hoursSinceCustomer) => {
      const { send, sender, claimPaymentConfirmedNotice } = scenario({ hoursSinceCustomer });
      expect(await send()).toBe('window_closed');
      expect(claimPaymentConfirmedNotice).not.toHaveBeenCalled();
      expect(sender).not.toHaveBeenCalled();
    },
  );
});
