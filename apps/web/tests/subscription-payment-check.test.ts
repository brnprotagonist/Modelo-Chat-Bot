import { describe, expect, it } from 'vitest';
import { paymentCheckNotice, type SubscriptionSummary } from '../src/subscription-panel.js';

const base: SubscriptionSummary = {
  id: 'sub-1',
  status: 'pending',
  method: 'pix',
  amountCents: 9700,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  graceEndsAt: null,
  daysOfGraceLeft: null,
  banner: false,
  pix: null,
};

describe('"Já paguei, verificar pagamento"', () => {
  it('avisa quando o pagamento ainda não foi recebido', () => {
    expect(paymentCheckNotice(base)).toContain('Ainda não recebemos o pagamento');
    expect(paymentCheckNotice(null)).toContain('Ainda não recebemos o pagamento');
    expect(paymentCheckNotice({ ...base, status: 'paused' })).toContain(
      'Ainda não recebemos o pagamento',
    );
  });

  it('confirma só com a assinatura ativa', () => {
    expect(paymentCheckNotice({ ...base, status: 'active' })).toBe('Pagamento confirmado.');
  });
});
