import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AssistantConfigurationSummary,
  type ConfiguratorState,
} from '../src/assistant-configurator';
import { buildCompanySummary, type SummaryProfile } from '../src/assistant-summary';

const companyName = 'Robinson & Robinson Tapeçaria';

/** Sessão do configurador sem nenhum dado: a empresa usa só o que está salvo. */
function emptySession(): ConfiguratorState {
  return {
    revision: 1,
    configuration: {
      assistantName: '',
      companyName,
      businessSummary: '',
      objectiveText: '',
      personality: 'FRIENDLY_CLOSE',
      instructionsText: '',
      pricingPolicy: 'PENDING',
      proposedCatalogEntries: [],
      requiredCustomerData: '',
      handoffRules: '',
      pendingFields: [],
      companyFieldsReviewed: [],
    },
    messages: [],
    missingFields: ['business', 'objective', 'personality', 'pricing', 'customerData', 'handoff'],
    readiness: 'incomplete',
    nextQuestion: null,
    usage: { inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 },
  };
}

function completePublished(): SummaryProfile {
  return {
    assistantName: 'Joy',
    personality: 'PROFESSIONAL_DIRECT',
    objectiveText: 'Explicar o treinamento de segurança do trabalho e coletar os dados do time.',
    instructionsText: '',
    companyConfiguration: {
      businessSummary: 'Treinamento de segurança do trabalho para empresas.',
      pricingPolicy: 'FIXED',
      requiredCustomerData: 'Quantidade de pessoas e cidade.',
      handoffRules: 'Chamar uma pessoa quando o cliente pedir desconto.',
      catalogEntries: [
        {
          kind: 'SERVICE',
          name: 'Treinamento',
          priceCents: 15_000,
          currency: 'BRL',
          chargedBy: 'por sessão',
        },
      ],
    },
  };
}

function render(props: Parameters<typeof AssistantConfigurationSummary>[0]) {
  return renderToStaticMarkup(createElement(AssistantConfigurationSummary, props));
}

describe('resumo de Dados da empresa', () => {
  it('mostra 7/7 com o perfil publicado mesmo sem sessão do configurador', () => {
    const published = completePublished();
    const summary = buildCompanySummary({
      companyName,
      published,
      configurator: emptySession(),
    });
    expect(summary.filled).toBe(7);
    expect(summary.missingCount).toBe(0);
    expect(summary.items.map((item) => item.value)).toEqual([
      companyName,
      'Joy',
      'Treinamento de segurança do trabalho para empresas.',
      'Explicar o treinamento de segurança do trabalho e coletar os dados do time.',
      'Profissional e objetivo',
      'Treinamento: R$\u00a0150,00',
      'Quantidade de pessoas e cidade.',
    ]);

    const markup = render({
      state: emptySession(),
      companyName,
      published,
    });
    expect(markup).toContain('Resumo · 7/7 informações');
    expect(markup).not.toContain('Pendente');
    expect(markup).toContain('Treinamento: R$\u00a0150,00');
  });

  it('marca Pendente só no que a fonte realmente não tem', () => {
    const partial = completePublished();
    partial.companyConfiguration = {
      ...partial.companyConfiguration,
      businessSummary: '',
      requiredCustomerData: '',
    };
    const summary = buildCompanySummary({
      companyName,
      draft: partial,
      configurator: emptySession(),
    });
    expect(summary.filled).toBe(5);
    expect(summary.missing.map((item) => item.key)).toEqual(['business', 'customerData']);
    expect(summary.missing.map((item) => item.label)).toEqual([
      'Negócio e público',
      'Dados para atender',
    ]);

    const markup = render({ state: emptySession(), companyName, draft: partial });
    expect(markup).toContain('Resumo · 5/7 informações');
    expect(markup.match(/Pendente/g)).toHaveLength(2);
    expect(markup).toContain(
      'Pendências para revisão antes de publicar: Negócio e público, Dados para atender.',
    );
  });

  it('o rascunho salvo vence a versão publicada e a conversa só completa o que falta', () => {
    const draft: SummaryProfile = {
      assistantName: 'Joy Atualizada',
      personality: 'CASUAL_WELCOMING',
      objectiveText: 'Novo objetivo do rascunho.',
    };
    const session = emptySession();
    session.configuration.businessSummary = 'Resumo vindo da conversa atual.';
    const summary = buildCompanySummary({
      companyName,
      draft,
      published: completePublished(),
      configurator: session,
    });
    const values = Object.fromEntries(summary.items.map((item) => [item.key, item.value]));
    expect(values.assistant).toBe('Joy Atualizada');
    expect(values.personality).toBe('Descontraído e acolhedor');
    expect(values.objective).toBe('Novo objetivo do rascunho.');
    expect(values.business).toBe('Resumo vindo da conversa atual.');
    // O rascunho não tem catálogo; a conversa é o que sobra para os preços.
    expect(values.prices).toBeNull();
    expect(summary.missingCount).toBe(2);
  });
});
