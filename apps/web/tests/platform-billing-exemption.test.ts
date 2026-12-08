import { describe, expect, it } from 'vitest';
import { billingExemptionView } from '../src/platform';

describe('isenção de cobrança na administração da plataforma', () => {
  it('mostra o estado atual e oferece isentar quando a empresa paga normalmente', () => {
    expect(billingExemptionView(false)).toEqual({
      state: 'Cobrança normal',
      action: 'Isentar de cobrança',
      nextExempt: true,
    });
  });

  it('mostra o teste sem prazo e oferece remover a isenção quando ela está ativa', () => {
    expect(billingExemptionView(true)).toEqual({
      state: 'Teste grátis sem prazo',
      action: 'Remover isenção',
      nextExempt: false,
    });
  });
});
