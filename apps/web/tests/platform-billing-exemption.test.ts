import { describe, expect, it } from 'vitest';
import { billingExemptionView } from '../src/platform';
import { billingStateView } from '../src/platform-empresas';

describe('isenção de cobrança na administração da plataforma', () => {
  it('mostra o estado atual e oferece isentar quando a empresa paga normalmente', () => {
    expect(billingExemptionView(false)).toEqual({
      state: 'Cobrança normal',
      action: 'Isentar de cobrança',
      nextExempt: true,
    });
  });

  it('mostra a isenção e oferece remover a isenção quando ela está ativa', () => {
    expect(billingExemptionView(true)).toEqual({
      state: 'Isenta de cobrança',
      action: 'Remover isenção',
      nextExempt: false,
    });
  });
});

describe('billingStateView (os 7 estados da cobrança real)', () => {
  it('mapeia cada estado ao rótulo e ao tom', () => {
    expect(billingStateView({ state: 'exempt', daysLeft: null, graceEndsAt: null })).toEqual({
      label: 'Isenta de cobrança',
      tone: 'brand',
    });
    expect(billingStateView({ state: 'trial', daysLeft: 3, graceEndsAt: null })).toEqual({
      label: 'Teste grátis · faltam 3 dias',
      tone: 'info',
    });
    expect(billingStateView({ state: 'active', daysLeft: null, graceEndsAt: null })).toEqual({
      label: 'Em dia',
      tone: 'success',
    });
    expect(
      billingStateView({ state: 'pending', daysLeft: 2, graceEndsAt: '2026-12-20T00:00:00.000Z' }),
    ).toEqual({
      label: 'Pagamento pendente',
      tone: 'warning',
    });
    expect(billingStateView({ state: 'paused', daysLeft: null, graceEndsAt: null })).toEqual({
      label: 'IA pausada por atraso',
      tone: 'danger',
    });
    expect(billingStateView({ state: 'canceled', daysLeft: null, graceEndsAt: null })).toEqual({
      label: 'Cancelada',
      tone: 'neutral',
    });
    expect(billingStateView({ state: 'normal', daysLeft: null, graceEndsAt: null })).toEqual({
      label: 'Cobrança normal',
      tone: 'neutral',
    });
  });

  it('usa o singular quando falta 1 dia de teste', () => {
    expect(billingStateView({ state: 'trial', daysLeft: 1, graceEndsAt: null })).toEqual({
      label: 'Teste grátis · falta 1 dia',
      tone: 'info',
    });
  });
});
