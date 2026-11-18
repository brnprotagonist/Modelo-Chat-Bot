import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AssistantConfigurationSummary,
  type ConfiguratorState,
} from '../src/assistant-configurator';

function stateWithSite(): ConfiguratorState {
  return {
    revision: 3,
    configuration: {
      assistantName: 'Lia',
      companyName: 'Tapeçaria',
      businessSummary: 'Reforma de sofás e poltronas.',
      objectiveText: 'Entender o móvel e agendar uma visita.',
      personality: 'FRIENDLY_CLOSE',
      instructionsText: '',
      pricingPolicy: 'PENDING',
      proposedCatalogEntries: [
        {
          kind: 'SERVICE',
          name: 'Reforma de sofá',
          priceCents: null,
          currency: 'BRL',
          unit: 'UNSPECIFIED',
        },
      ],
      requiredCustomerData: 'Nome e bairro.',
      handoffRules: 'Chamar uma pessoa quando pedir prazo fechado.',
      pendingFields: ['pricing'],
      companyFieldsReviewed: [],
    },
    messages: [],
    missingFields: ['pricing'],
    readiness: 'incomplete',
    nextQuestion: 'Há produtos ou serviços com preço fixo, ou tudo depende de orçamento?',
    nextExample: 'Exemplo: tudo depende de orçamento.',
    site: {
      url: 'https://tapecaria.example/',
      host: 'tapecaria.example',
      pagesRead: 2,
      fields: ['businessSummary', 'objectiveText', 'requiredCustomerData'],
      priceNotes: ['R$ 150 por sessão de avaliação'],
      readAt: '2026-11-18T12:00:00.000Z',
    },
    usage: { inputTokens: 10, outputTokens: 5, estimatedCostUsd: 0.000001 },
  };
}

describe('marcas do site no rascunho', () => {
  it('mostra "Vindo do site" nos campos preenchidos e "Confirme este preço" no preço', () => {
    const markup = renderToStaticMarkup(
      createElement(AssistantConfigurationSummary, { state: stateWithSite() }),
    );
    expect(markup).toContain('Vindo do site');
    expect(markup).toContain('Confirme este preço');
    expect(markup).toContain('R$ 150 por sessão de avaliação');
    expect(markup).toContain('Preços e prazos do site são só um aviso');
    expect(markup).not.toMatch(/Sob orçamento[^<]*R\$ 150/);
  });

  it('não mostra as marcas quando o rascunho não veio do site', () => {
    const markup = renderToStaticMarkup(
      createElement(AssistantConfigurationSummary, { state: { ...stateWithSite(), site: null } }),
    );
    expect(markup).not.toContain('Vindo do site');
    expect(markup).not.toContain('Confirme este preço');
  });
});
