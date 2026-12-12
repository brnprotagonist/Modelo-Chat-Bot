import { describe, expect, it } from 'vitest';
import { draftContent, stableJson, type DraftFields } from '../src/assistant';

const draft: DraftFields = {
  assistantName: 'Aurora',
  personality: 'FRIENDLY_CLOSE',
  objectiveText: 'Entender o pedido.',
  instructionsText: '',
  companyConfiguration: {
    businessSummary: 'Atendimento da empresa.',
    pricingPolicy: 'QUOTE_REQUIRED',
    requiredCustomerData: 'Nome e telefone.',
    handoffRules: 'Chamar uma pessoa.',
    commercialPolicy: { discount: null, installments: null, deposit: null },
    catalogEntries: [],
  },
};

describe('draft comparison', () => {
  it('ignores the key order the server returns', () => {
    const company = draft.companyConfiguration!;
    const reordered = {
      handoffRules: company.handoffRules,
      catalogEntries: company.catalogEntries,
      pricingPolicy: company.pricingPolicy,
      commercialPolicy: { deposit: null, installments: null, discount: null },
      requiredCustomerData: company.requiredCustomerData,
      businessSummary: company.businessSummary,
    };
    expect(stableJson(reordered)).toBe(stableJson(company));
  });

  it('does not treat a new source revision as a draft change', () => {
    const withRevision: DraftFields = {
      ...draft,
      companyConfiguration: { ...draft.companyConfiguration!, configuratorRevision: 0 },
    };
    expect(draftContent(withRevision)).toBe(draftContent(draft));
    const answered: DraftFields = { ...draft, assistantName: 'Clara' };
    expect(draftContent(answered)).not.toBe(draftContent(draft));
  });
});
