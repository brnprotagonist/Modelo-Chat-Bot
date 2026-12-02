/**
 * Resumo de "Dados da empresa".
 *
 * A configuração salva é a fonte da verdade: o rascunho atual quando existe,
 * senão a versão publicada. A sessão do configurador é uma conversa em
 * andamento e só preenche o que a fonte ainda não tem. Assim o resumo mostra o
 * que a IA realmente recebeu, e "Pendente" fica só para o que falta.
 */
type Personality = 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
type PricingPolicy = 'PENDING' | 'QUOTE_REQUIRED' | 'FIXED';

export const personalityLabels: Record<Personality, string> = {
  FRIENDLY_CLOSE: 'Simpático e próximo',
  PROFESSIONAL_DIRECT: 'Profissional e objetivo',
  CASUAL_WELCOMING: 'Descontraído e acolhedor',
};

export type SummaryCatalogEntry = {
  name: string;
  priceCents: number | null;
  currency?: string | undefined;
};

export type SummaryCompanyConfiguration = {
  businessSummary?: string | null | undefined;
  pricingPolicy?: PricingPolicy | null | undefined;
  requiredCustomerData?: string | null | undefined;
  handoffRules?: string | null | undefined;
  catalogEntries?: ReadonlyArray<SummaryCatalogEntry> | null | undefined;
};

export type SummaryProfile = {
  assistantName?: string | null | undefined;
  personality?: Personality | null | undefined;
  objectiveText?: string | null | undefined;
  instructionsText?: string | null | undefined;
  companyConfiguration?: SummaryCompanyConfiguration | null | undefined;
};

export type SummaryConfigurator = {
  configuration?:
    | {
        companyName?: string | null | undefined;
        assistantName?: string | null | undefined;
        businessSummary?: string | null | undefined;
        objectiveText?: string | null | undefined;
        personality?: Personality | null | undefined;
        instructionsText?: string | null | undefined;
        pricingPolicy?: PricingPolicy | null | undefined;
        proposedCatalogEntries?: ReadonlyArray<SummaryCatalogEntry> | null | undefined;
        requiredCustomerData?: string | null | undefined;
        handoffRules?: string | null | undefined;
      }
    | null
    | undefined;
  missingFields?: readonly string[] | null | undefined;
};

export type SummaryItemKey =
  'company' | 'assistant' | 'business' | 'objective' | 'personality' | 'prices' | 'customerData';

export type SummaryItem = {
  key: SummaryItemKey;
  label: string;
  /** `null` quando o item está pendente. */
  value: string | null;
};

export type SummaryDetail = { key: 'handoff' | 'instructions'; label: string; value: string };

export type CompanySummary = {
  total: number;
  filled: number;
  missingCount: number;
  items: SummaryItem[];
  missing: SummaryItem[];
  /** Não entram na contagem de 7; aparecem só quando a fonte tem o conteúdo. */
  details: SummaryDetail[];
};

const labels: Record<SummaryItemKey, string> = {
  company: 'Empresa',
  assistant: 'Assistente',
  business: 'Negócio e público',
  objective: 'Objetivo',
  personality: 'Personalidade',
  prices: 'Preços',
  customerData: 'Dados para atender',
};

function text(value: string | null | undefined) {
  return typeof value === 'string' ? value.trim() : '';
}

function priceLabel(entry: SummaryCatalogEntry) {
  const price = (entry.priceCents ?? 0) / 100;
  return `${entry.name}: ${price.toLocaleString('pt-BR', {
    style: 'currency',
    currency: entry.currency ?? 'BRL',
  })}`;
}

/**
 * Preço só existe quando há um serviço com valor no catálogo. Um catálogo só
 * com itens "sob orçamento" ainda não responde a pergunta de preços.
 */
function pricesValue(entries: ReadonlyArray<SummaryCatalogEntry> | null | undefined) {
  const priced = (entries ?? []).filter(
    (entry) => typeof entry.priceCents === 'number' && entry.priceCents !== null,
  );
  if (!priced.length) return null;
  const shown = priced.slice(0, 3).map(priceLabel);
  if (priced.length > 3) shown.push(`+${priced.length - 3}`);
  return shown.join(' · ');
}

export function buildCompanySummary(input: {
  companyName?: string | null;
  draft?: SummaryProfile | null;
  published?: SummaryProfile | null;
  configurator?: SummaryConfigurator | null;
}): CompanySummary {
  const configuration = input.configurator?.configuration ?? null;
  const missingFields = input.configurator?.missingFields ?? [];
  const source = input.draft ?? input.published ?? null;
  // Com rascunho ou perfil salvo, só o que está salvo conta: um campo vazio no
  // rascunho é uma pendência real e não pode ser mascarado pela conversa. A
  // conversa só completa o perfil quando ele ainda não tem configuração salva.
  const sourceCompany = source?.companyConfiguration ?? null;
  const conversation = source ? null : configuration;
  const conversationCompany = sourceCompany ? null : configuration;
  const sourcePersonality =
    source?.personality && personalityLabels[source.personality]
      ? personalityLabels[source.personality]
      : null;
  const configuratorPersonality =
    conversation?.personality &&
    personalityLabels[conversation.personality] &&
    !missingFields.includes('personality')
      ? personalityLabels[conversation.personality]
      : null;

  const items: SummaryItem[] = [
    {
      key: 'company',
      label: labels.company,
      value: text(input.companyName) || text(conversation?.companyName) || null,
    },
    {
      key: 'assistant',
      label: labels.assistant,
      value: text(source?.assistantName) || text(conversation?.assistantName) || null,
    },
    {
      key: 'business',
      label: labels.business,
      value:
        text(sourceCompany?.businessSummary) || text(conversationCompany?.businessSummary) || null,
    },
    {
      key: 'objective',
      label: labels.objective,
      value: text(source?.objectiveText) || text(conversation?.objectiveText) || null,
    },
    {
      key: 'personality',
      label: labels.personality,
      value: sourcePersonality ?? configuratorPersonality,
    },
    {
      key: 'prices',
      label: labels.prices,
      value:
        pricesValue(sourceCompany?.catalogEntries) ??
        pricesValue(conversationCompany?.proposedCatalogEntries),
    },
    {
      key: 'customerData',
      label: labels.customerData,
      value:
        text(sourceCompany?.requiredCustomerData) ||
        text(conversationCompany?.requiredCustomerData) ||
        null,
    },
  ];

  const handoff = text(sourceCompany?.handoffRules) || text(conversationCompany?.handoffRules);
  const instructions = text(source?.instructionsText) || text(conversation?.instructionsText);
  const details: SummaryDetail[] = [];
  if (handoff)
    details.push({ key: 'handoff', label: 'Encaminhamento humano e limites', value: handoff });
  if (instructions)
    details.push({ key: 'instructions', label: 'Orientações', value: instructions });

  const missing = items.filter((item) => item.value === null);
  return {
    total: items.length,
    filled: items.length - missing.length,
    missingCount: missing.length,
    items,
    missing,
    details,
  };
}
