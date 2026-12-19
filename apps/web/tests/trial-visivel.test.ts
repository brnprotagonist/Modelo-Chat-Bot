import { describe, expect, it } from 'vitest';
import { stepsFromProgress } from '../src/first-steps';
import { aiStartTrialNote } from '../src/setup-assistant';
import {
  subscriptionPanelView,
  type SubscriptionSummary,
  type TrialSummary,
} from '../src/subscription-panel';

const notStarted: TrialSummary = {
  startedAt: null,
  endsAt: null,
  active: false,
  expired: false,
  exempt: false,
};

const activeTrial: TrialSummary = {
  startedAt: '2026-12-10T12:00:00.000Z',
  endsAt: '2026-12-17T12:00:00.000Z',
  active: true,
  expired: false,
  exempt: false,
};

const expiredTrial: TrialSummary = {
  startedAt: '2026-12-01T12:00:00.000Z',
  endsAt: '2026-12-08T12:00:00.000Z',
  active: false,
  expired: true,
  exempt: false,
};

const exemptTrial: TrialSummary = {
  startedAt: '2026-11-01T12:00:00.000Z',
  endsAt: null,
  active: true,
  expired: false,
  exempt: true,
};

function subscription(overrides: Partial<SubscriptionSummary> = {}): SubscriptionSummary {
  return {
    id: 'sub-1',
    status: 'pending',
    method: 'pix',
    amountCents: 19_900,
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
    graceEndsAt: null,
    daysOfGraceLeft: 0,
    banner: false,
    externalCustomerId: 'cus_1',
    ...overrides,
  };
}

describe('aba Assinatura com a cobrança ligada', () => {
  it('antes de o teste começar, o teste é o conteúdo principal e assinar fica secundário', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: notStarted,
      subscription: null,
    });
    expect(view.trial).toEqual({
      text: 'Seu teste grátis de 7 dias começa quando você ligar a IA.',
      ended: false,
    });
    expect(view.trialMain).toBe(true);
    expect(view.offerSubscribe).toBe(true);
    expect(view.showCheckout).toBe(false);
    expect(view.showNoSubscription).toBe(false);
  });

  it('durante o teste mostra a data de fim e não abre o checkout por padrão', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: activeTrial,
      subscription: null,
    });
    expect(view.trial).toEqual({ text: 'Teste grátis até 17/12/2026.', ended: false });
    expect(view.trialMain).toBe(true);
    expect(view.showCheckout).toBe(false);
    expect(view.offerSubscribe).toBe(true);
  });

  it('"Assinar agora" abre o checkout sem tirar o teste do lugar principal', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: activeTrial,
      subscription: null,
      checkoutOpen: true,
    });
    expect(view.trialMain).toBe(true);
    expect(view.showCheckout).toBe(true);
    expect(view.offerSubscribe).toBe(true);
  });

  it('depois do teste vencido, o checkout volta a ser o caminho principal', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: expiredTrial,
      subscription: null,
    });
    expect(view.trial).toEqual({
      text: 'Seu teste grátis acabou. A IA está pausada.',
      ended: true,
    });
    expect(view.trialMain).toBe(false);
    expect(view.showCheckout).toBe(true);
    expect(view.offerSubscribe).toBe(false);
    expect(view.showNoSubscription).toBe(false);
  });

  it('teste vencido com assinatura cancelada mantém o Assinar disponível', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: expiredTrial,
      subscription: subscription({ status: 'canceled' }),
    });
    expect(view.showCheckout).toBe(true);
    expect(view.showStatus).toBe(true);
  });

  it('não oferece assinar de novo enquanto o pagamento do ciclo está em aberto', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: activeTrial,
      subscription: subscription({ status: 'pending' }),
    });
    expect(view.trial).toBeNull();
    expect(view.showStatus).toBe(true);
    expect(view.showCheckout).toBe(false);
    expect(view.offerSubscribe).toBe(false);
  });

  it('checkout abandonado (pendente sem pagamento) volta a oferecer assinar', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: expiredTrial,
      subscription: subscription({ status: 'pending', method: null, currentPeriodEnd: null }),
    });
    expect(view.showCheckout).toBe(true);
    expect(view.showStatus).toBe(true);
  });

  it('empresa fora do cadastro público não tem teste: a assinatura é o conteúdo principal', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: false,
      trial: notStarted,
      subscription: null,
    });
    expect(view.trial).toBeNull();
    expect(view.showNoSubscription).toBe(true);
    expect(view.showCheckout).toBe(true);
    expect(view.offerSubscribe).toBe(false);
  });
});

describe('aba Assinatura sem cobrança e com isenção', () => {
  it('teste vencido mantém o aviso e não abre checkout', () => {
    const view = subscriptionPanelView({
      billingEnabled: false,
      selfService: true,
      trial: expiredTrial,
      subscription: null,
    });
    expect(view.trial?.ended).toBe(true);
    expect(view.showCheckout).toBe(false);
    expect(view.offerSubscribe).toBe(false);
  });

  it('empresa isenta vê que está isenta de cobrança e nunca o checkout', () => {
    const view = subscriptionPanelView({
      billingEnabled: true,
      selfService: true,
      trial: exemptTrial,
      subscription: null,
    });
    expect(view.trial).toEqual({ text: 'Isenta de cobrança', ended: false });
    expect(view.trialMain).toBe(true);
    expect(view.offerSubscribe).toBe(false);
    expect(view.showCheckout).toBe(false);
  });

  it('empresa sem teste e sem cobrança vê o aviso de indisponível', () => {
    const view = subscriptionPanelView({
      billingEnabled: false,
      selfService: false,
      trial: notStarted,
      subscription: null,
    });
    expect(view.showUnavailable).toBe(true);
    expect(view.trial).toBeNull();
    expect(view.showCheckout).toBe(false);
  });
});

describe('Ligar a IA', () => {
  it('mostra o começo do teste grátis com a cobrança ligada', () => {
    expect(aiStartTrialNote({ selfService: true, facts: { trial: { startedAt: null } } })).toBe(
      'Ao ligar a IA, começa seu teste grátis de 7 dias.',
    );
  });

  it('não repete a frase depois que o teste já começou', () => {
    expect(
      aiStartTrialNote({
        selfService: true,
        facts: { trial: { startedAt: '2026-12-10T12:00:00.000Z' } },
      }),
    ).toBeNull();
  });

  it('a empresa isenta vê que está isenta de cobrança', () => {
    expect(aiStartTrialNote({ selfService: true, facts: { trial: { exempt: true } } })).toBe(
      'Isenta de cobrança',
    );
  });

  it('empresa fora do cadastro público não vê teste grátis', () => {
    expect(
      aiStartTrialNote({ selfService: false, facts: { trial: { startedAt: null } } }),
    ).toBeNull();
  });
});

describe('Primeiros passos', () => {
  function progress(allowsAi: boolean, billingEnabled: boolean) {
    return {
      selfService: true,
      step: 'subscribe_connect' as const,
      billingEnabled,
      facts: {
        assistantExplained: true,
        assistantPublished: true,
        questionsTested: 3,
        simulatorTested: true,
        subscriptionActive: false,
        subscriptionAllowsAi: allowsAi,
        whatsappConnected: false,
        aiEnabled: false,
        firstConversation: false,
      },
    };
  }

  it('com o teste em curso, o passo é Conectar o WhatsApp', () => {
    const connect = stepsFromProgress(progress(true, true)).find((step) => step.key === 'connect');
    expect(connect?.label).toBe('Conectar o WhatsApp');
    expect(connect?.href).toBe('#perfil/whatsapp');
  });

  it('com o teste vencido, o passo volta a pedir a assinatura', () => {
    const connect = stepsFromProgress(progress(false, true)).find((step) => step.key === 'connect');
    expect(connect?.label).toBe('Assinar e conectar');
    expect(connect?.href).toBe('#perfil/assinatura');
  });
});
