import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/api.js', () => ({
  apiFetch: vi.fn(),
  getSessionGeneration: () => 0,
  loadSetupProgress: async () => null,
}));
vi.mock('../src/subscription-panel.js', () => ({
  loadBillingCapability: async () => false,
  subscriptionUpdatedEvent: 'pulso:subscription-updated',
}));

import { AlertBannersView, bannerStyles } from '../src/alert-banners';

const limitAlert = {
  id: 'alert-ai-budget-limit',
  kind: 'ai_budget_limit',
  message: 'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.',
  actionUrl: null,
};

function render(alerts: (typeof limitAlert)[]) {
  return renderToStaticMarkup(
    createElement(AlertBannersView, {
      alerts,
      trialExpired: false,
      billingEnabled: false,
      loadFailed: false,
      onRetry: vi.fn(),
    }),
  );
}

describe('faixa do teto de IA', () => {
  it('usa o tom danger para ai_budget_limit, sem ação de edição', () => {
    expect(bannerStyles.ai_budget_limit).toEqual({ tone: 'danger' });
  });

  it('renderiza a mensagem exata do alerta no tom danger e sem link', () => {
    const markup = render([limitAlert]);
    expect(markup).toContain(
      'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.',
    );
    expect(markup).toContain('data-alert-kind="ai_budget_limit"');
    expect(markup).toContain('subscription-alert danger');
    expect(markup).not.toContain('<a ');
  });
});
