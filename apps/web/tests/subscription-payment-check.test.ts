import { describe, expect, it } from 'vitest';
import {
  canRetryCheckout,
  checkoutReturnState,
  checkoutSuccessMessage,
  type SubscriptionSummary,
} from '../src/subscription-panel.js';

const base: SubscriptionSummary = {
  id: 'sub-1',
  status: 'pending',
  method: null,
  amountCents: 19700,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  graceEndsAt: null,
  daysOfGraceLeft: 0,
  banner: false,
  externalCustomerId: 'cus_1',
};

describe('retorno do Checkout da Stripe', () => {
  it('reconhece success e cancelled no hash', () => {
    expect(checkoutReturnState('#perfil/assinatura?checkout=success')).toBe('success');
    expect(checkoutReturnState('#perfil/assinatura?checkout=cancelled')).toBe('cancelled');
    expect(checkoutReturnState('#perfil/assinatura')).toBeNull();
    expect(checkoutReturnState('#perfil/dados')).toBeNull();
  });

  it('a mensagem de sucesso diz que ativa quando o pagamento confirmar', () => {
    expect(checkoutSuccessMessage).toContain('Pagamento recebido pela Stripe');
    expect(checkoutSuccessMessage).toContain('quando o pagamento confirmar');
    expect(checkoutSuccessMessage).toContain('Pix Automático');
  });
});

describe('checkout abandonado', () => {
  it('pendente sem pagamento pode tentar de novo', () => {
    expect(canRetryCheckout(base)).toBe(true);
  });

  it('pendente com pagamento anterior não pode', () => {
    expect(canRetryCheckout({ ...base, method: 'card' })).toBe(false);
    expect(
      canRetryCheckout({ ...base, currentPeriodEnd: '2026-12-15T12:00:00.000Z' }),
    ).toBe(false);
  });

  it('ativa, pausada e cancelada não são retry', () => {
    expect(canRetryCheckout({ ...base, status: 'active' })).toBe(false);
    expect(canRetryCheckout({ ...base, status: 'paused' })).toBe(false);
    expect(canRetryCheckout({ ...base, status: 'canceled' })).toBe(false);
    expect(canRetryCheckout(null)).toBe(false);
  });
});
