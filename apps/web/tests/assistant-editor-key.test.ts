import { describe, expect, it } from 'vitest';
import { editorKeyOf, mergeConversationIntoDraft, type DraftFields } from '../src/assistant';
import type { ConfiguratorConfiguration } from '../src/assistant-configurator';

const draft: DraftFields = {
  assistantName: 'Lia Consumo',
  personality: 'FRIENDLY_CLOSE',
  objectiveText: 'Objetivo manual que o chat não tocou',
  instructionsText: '',
  companyConfiguration: {
    businessSummary: 'Tapeçaria residencial em São Paulo.',
    pricingPolicy: 'QUOTE_REQUIRED',
    requiredCustomerData: 'Nome, tipo de móvel e bairro.',
    handoffRules: 'Chamar uma pessoa para condições fora da política comercial.',
    commercialPolicy: { discount: null, installments: null, deposit: null },
    catalogEntries: [],
  },
};

function configurator(overrides: Partial<ConfiguratorConfiguration>): ConfiguratorConfiguration {
  return {
    assistantName: 'Clara',
    companyName: 'Robinson & Robinson Tapeçaria',
    businessSummary: 'Tapeçaria residencial em São Paulo.',
    objectiveText: 'Entender a necessidade e encaminhar orçamento.',
    instructionsText: '',
    personality: 'FRIENDLY_CLOSE',
    pricingPolicy: 'QUOTE_REQUIRED',
    proposedCatalogEntries: [],
    requiredCustomerData: 'Nome, tipo de móvel e bairro.',
    handoffRules: 'Chamar uma pessoa para condições fora da política comercial.',
    commercialPolicy: { discount: null, installments: null, deposit: null },
    pendingFields: [],
    companyFieldsReviewed: [],
    ...overrides,
  };
}

describe('chave do editor do assistente', () => {
  it('fica igual para o mesmo rascunho e muda quando qualquer campo muda', () => {
    const key = editorKeyOf(draft);
    expect(editorKeyOf({ ...draft })).toBe(key);
    expect(editorKeyOf({ ...draft, assistantName: 'Clara' })).not.toBe(key);
    expect(editorKeyOf({ ...draft, personality: 'PROFESSIONAL_DIRECT' })).not.toBe(key);
    expect(editorKeyOf({ ...draft, objectiveText: 'Outro objetivo' })).not.toBe(key);
    expect(editorKeyOf({ ...draft, instructionsText: 'Pergunte um detalhe por vez.' })).not.toBe(
      key,
    );
    expect(
      editorKeyOf({
        ...draft,
        companyConfiguration: {
          ...draft.companyConfiguration!,
          commercialPolicy: {
            discount: { offered: true, maxPercentPix: 5 },
            installments: null,
            deposit: null,
          },
        },
      }),
    ).not.toBe(key);
    expect(
      editorKeyOf({
        ...draft,
        companyConfiguration: {
          ...draft.companyConfiguration!,
          catalogEntries: [
            {
              kind: 'SERVICE',
              name: 'Reforma de sofá',
              priceCents: 15000,
              currency: 'BRL',
              chargedBy: 'por sessão',
              scope: '',
              durationDays: null,
            },
          ],
        },
      }),
    ).not.toBe(key);
    expect(editorKeyOf({ ...draft, companyConfiguration: null })).not.toBe(key);
  });

  it('publica a chave nova na hora em que o chat muda o nome, antes de salvar', () => {
    const sentKey = editorKeyOf(draft);
    const merged = mergeConversationIntoDraft(draft, configurator({}), ['assistantName'], 7);
    expect(merged.assistantName).toBe('Clara');
    expect(merged.objectiveText).toBe(draft.objectiveText);
    expect(editorKeyOf(merged)).not.toBe(sentKey);
  });

  it('mantém a edição manual quando a resposta do chat só tocou outro campo', () => {
    const merged = mergeConversationIntoDraft(
      draft,
      configurator({ objectiveText: 'Objetivo vindo do chat' }),
      ['assistantName'],
      8,
    );
    expect(merged.objectiveText).toBe(draft.objectiveText);
    const touched = mergeConversationIntoDraft(
      draft,
      configurator({ objectiveText: 'Objetivo vindo do chat' }),
      ['objectiveText'],
      9,
    );
    expect(touched.objectiveText).toBe('Objetivo vindo do chat');
  });
});
