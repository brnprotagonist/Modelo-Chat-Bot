import { describe, expect, it } from 'vitest';
import {
  assistantExplainedDone,
  mandatoryAssistantQuestionKeys,
  missingMandatoryAssistantQuestions,
  type CompanyConfiguration,
} from '../src/index.js';

const completePolicy: NonNullable<CompanyConfiguration['commercialPolicy']> = {
  discount: { offered: true, maxPercentPix: 5 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};
const completeConfiguration: CompanyConfiguration = {
  businessSummary: 'Tapeçaria residencial.',
  pricingPolicy: 'QUOTE_REQUIRED',
  requiredCustomerData: 'Nome e bairro.',
  handoffRules: 'Chamar uma pessoa para condições especiais.',
  catalogEntries: [],
  commercialPolicy: completePolicy,
};
const completeFacts = {
  companyName: 'Empresa A',
  assistantName: 'Lia',
  objectiveText: 'Entender o pedido e agendar a visita.',
  configuration: completeConfiguration,
};

describe('Etapa 1 explained criterion', () => {
  it('is done only when no mandatory question is open on the shown facts', () => {
    expect(assistantExplainedDone(completeFacts)).toBe(true);
    expect(
      assistantExplainedDone({
        companyName: 'Empresa A',
        assistantName: null,
        objectiveText: null,
        configuration: null,
      }),
    ).toBe(false);
    expect(
      assistantExplainedDone({
        ...completeFacts,
        configuration: {
          ...completeConfiguration,
          commercialPolicy: { ...completePolicy, discount: null },
        },
      }),
    ).toBe(false);
  });

  it('não conclui com perfil publicado só de identidade e objetivo, sem configuração', () => {
    const publishedWithoutConfiguration = {
      companyName: 'Padaria Aurora',
      assistantName: 'Aurora',
      objectiveText: 'Vender pães',
      configuration: null,
    };
    expect(assistantExplainedDone(publishedWithoutConfiguration)).toBe(false);
    expect(missingMandatoryAssistantQuestions(publishedWithoutConfiguration)).toEqual([
      'business',
      'pricing',
      'customerData',
      'handoff',
      'discount',
      'installments',
      'deposit',
    ]);
  });
});

describe('mandatory Meu Assistente questions', () => {
  it('lists every open question for facts that never answered anything', () => {
    expect(
      missingMandatoryAssistantQuestions({
        companyName: 'Empresa A',
        assistantName: null,
        objectiveText: null,
        configuration: null,
      }),
    ).toEqual(mandatoryAssistantQuestionKeys.filter((key) => key !== 'personality'));
  });

  it('accepts complete facts and treats a "no" policy answer as answered', () => {
    expect(missingMandatoryAssistantQuestions(completeFacts)).toEqual([]);
    const noPolicy: CompanyConfiguration = {
      ...completeConfiguration,
      commercialPolicy: {
        discount: { offered: false, maxPercentPix: null },
        installments: { offered: false, maxInstallments: null, withInterest: null },
        deposit: { required: false, percent: null },
      },
    };
    expect(
      missingMandatoryAssistantQuestions({ ...completeFacts, configuration: noPolicy }),
    ).toEqual([]);
  });

  it('keeps each commercial question open on its own', () => {
    const missingFor = (commercialPolicy: CompanyConfiguration['commercialPolicy']) =>
      missingMandatoryAssistantQuestions({
        ...completeFacts,
        configuration: { ...completeConfiguration, commercialPolicy },
      });
    expect(missingFor({ ...completePolicy, discount: null })).toEqual(['discount']);
    expect(missingFor({ ...completePolicy, installments: null })).toEqual(['installments']);
    expect(missingFor({ ...completePolicy, deposit: null })).toEqual(['deposit']);
    expect(
      missingFor({
        ...completePolicy,
        installments: { offered: true, maxInstallments: null, withInterest: null },
      }),
    ).toEqual(['installments']);
    expect(missingFor({ discount: null, installments: null, deposit: null })).toEqual([
      'discount',
      'installments',
      'deposit',
    ]);
  });

  it('requires an explicit price answer and the company facts the worker reads', () => {
    expect(
      missingMandatoryAssistantQuestions({
        ...completeFacts,
        companyName: '   ',
        assistantName: '',
        configuration: {
          ...completeConfiguration,
          businessSummary: '',
          requiredCustomerData: '',
          handoffRules: '',
          pricingPolicy: 'PENDING',
        },
      }),
    ).toEqual(['identity', 'business', 'pricing', 'customerData', 'handoff']);
    expect(
      missingMandatoryAssistantQuestions({
        ...completeFacts,
        configuration: { ...completeConfiguration, pricingPolicy: 'FIXED' },
      }),
    ).toEqual(['pricing']);
    expect(
      missingMandatoryAssistantQuestions({
        ...completeFacts,
        configuration: {
          ...completeConfiguration,
          pricingPolicy: 'FIXED',
          catalogEntries: [
            { kind: 'SERVICE', name: 'Sem preço', priceCents: null, unit: 'UNSPECIFIED' },
          ],
        },
      }),
    ).toEqual(['pricing']);
  });
});
