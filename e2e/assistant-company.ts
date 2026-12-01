import type { Page } from '@playwright/test';

/** Política comercial completa usada pelos cenários de cadastro do e2e. */
export const e2eCommercialPolicy = {
  discount: { offered: true, maxPercentPix: 5 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};

type AssistantDraft = {
  assistantName: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  objectiveText: string;
  instructionsText: string | null;
  companyConfiguration: {
    businessSummary?: string | null;
    pricingPolicy?: 'PENDING' | 'QUOTE_REQUIRED' | 'FIXED' | null;
    requiredCustomerData?: string | null;
    handoffRules?: string | null;
    catalogEntries?: unknown[] | null;
    commercialPolicy?: typeof e2eCommercialPolicy | null;
  } | null;
  revision: number;
};

/**
 * Responde as perguntas obrigatórias do Meu Assistente para a empresa criada
 * pelo cadastro. Os cenários que só exercitam publicação/ativação usam isto no
 * lugar da conversa; o cenário dedicado da configuradora responde pelas
 * mensagens normais.
 */
export async function completeMandatoryAssistantQuestions(
  page: Page,
  apiUrl = 'http://localhost:3001',
) {
  const endpoint = `${apiUrl}/api/settings/assistant`;
  const current = (await (await page.request.get(endpoint)).json()) as {
    draft: AssistantDraft | null;
  };
  if (!current.draft) throw new Error('draft missing before answering the mandatory questions');
  const previous = current.draft.companyConfiguration;
  const previousPolicy = previous?.commercialPolicy;
  const companyConfiguration = {
    businessSummary: previous?.businessSummary || 'Atendimento da empresa.',
    pricingPolicy:
      previous?.pricingPolicy && previous.pricingPolicy !== 'PENDING'
        ? previous.pricingPolicy
        : ('QUOTE_REQUIRED' as const),
    requiredCustomerData: previous?.requiredCustomerData || 'Nome e telefone.',
    handoffRules:
      previous?.handoffRules || 'Chamar uma pessoa para condições fora da política comercial.',
    catalogEntries: previous?.catalogEntries ?? [],
    commercialPolicy:
      previousPolicy?.discount && previousPolicy.installments && previousPolicy.deposit
        ? previousPolicy
        : e2eCommercialPolicy,
  };
  const response = await page.request.put(endpoint, {
    data: {
      assistantName: current.draft.assistantName,
      personality: current.draft.personality,
      objectiveText: current.draft.objectiveText,
      instructionsText: current.draft.instructionsText ?? '',
      companyConfiguration,
      revision: current.draft.revision,
    },
  });
  if (!response.ok()) {
    throw new Error(`answering the mandatory questions failed with ${response.status()}`);
  }
  await page.reload();
}
