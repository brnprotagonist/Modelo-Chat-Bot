import type { ContactStage } from '@pulso/database';
import { conversationStyleWarnings } from '../evals.js';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './contracts.js';
import { salesTurnDecisionSchema } from './contracts.js';

export class RejectedDecisionError extends Error {}

/** Normaliza o `commercial_stage` livre de decisões antigas para uma Etapa do funil. */
function legacyContactStage(commercialStage: string): ContactStage | null {
  const normalized = commercialStage
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (/^(?:COMPROU|WON)$/.test(normalized)) return null;
  if (/^HANDOFF$/.test(normalized)) return null;
  if (/(?:SEM_INTERESSE|SEM_INTERESSE|LOST|PERDID)/.test(normalized)) return 'Sem interesse';
  if (/(?:COMPROVANTE|PAYMENT_PENDING_VERIFICATION|VERIFICACAO_PAGAMENTO)/.test(normalized))
    return 'Comprovante enviado';
  if (
    /(?:AGUARDANDO_PAGAMENTO|PAGAMENTO_PENDENTE|PAYMENT_PENDING|CLOSING|NEGOCIACAO|FECHAMENTO|^PAYMENT$|^PAGAMENTO$)/.test(
      normalized,
    )
  )
    return 'Aguardando pagamento';
  if (/(?:ORCAMENTO_ENVIADO|ORCAMENTO_PRONTO|QUOTE_SENT|PROPOSAL_SENT|OFFER_SENT)/.test(normalized))
    return 'Orçamento enviado';
  if (
    /(?:AGUARDANDO_ORCAMENTO|ORCAMENTO_SOLICITADO|QUOTE_READY|^QUOTE$|^OFFER$|^PROPOSTA$|^ORCAMENTO$)/.test(
      normalized,
    )
  )
    return 'Aguardando orçamento';
  if (/^(?:NOVO|NEW)$/.test(normalized)) return 'Novo';
  return 'Em atendimento';
}

/**
 * Etapa que a IA grava neste turno. A decisão explícita vale; decisões antigas
 * sem `contact_stage` usam o equivalente do `commercial_stage`. Nunca devolve
 * `Comprou`: esse estado só nasce da confirmação autorizada de pagamento.
 */
export function contactStageForDecision(decision: SalesTurnDecision): ContactStage | null {
  return decision.contact_stage ?? legacyContactStage(decision.commercial_stage);
}

const pixRequestPattern =
  /(?:\b(?:onde|cade|qual|tem|me\s+pass(?:a|ar)|manda(?:r)?|envia(?:r)?|pode\s+mandar)\b.{0,40}\b(?:pix|chave)\b|\b(?:pix|chave)\b.{0,40}\b(?:onde|cade|qual|tem|pass(?:a|ar)|manda(?:r)?|envia(?:r)?|pagar|pagamento)\b|\bchave\s+pix\b|\bdados\s+(?:do|de)\s+pagamento\b)/i;

export function customerRecentlyRequestedPix(context: ContextPack): boolean {
  return [...context.recent_messages]
    .reverse()
    .filter((message) => message.direction === 'INBOUND')
    .slice(0, 3)
    .some((message) =>
      pixRequestPattern.test((message.body ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '')),
    );
}

class SchemaRejectedDecisionError extends RejectedDecisionError {}

class StyleRejectedDecisionError extends RejectedDecisionError {
  constructor(
    message: string,
    readonly warnings: readonly string[],
    readonly decision: SalesTurnDecision,
  ) {
    super(message);
  }
}

const runtimeBlockingStyleWarnings = new Set([
  'internal_jargon',
  'corporate_language',
  'cold_technical_language',
  'long_bubble',
  'long_total_reply',
  'high_customer_repetition',
  'service_dump_on_greeting',
  'premature_checklist',
  'institutional_greeting',
  'dash_punctuation',
  'period_heavy_bubble',
  'question_colon',
  'long_single_bubble',
]);

const blockedMemoryKey =
  /(?:cpf|rg|documento|document|senha|password|token|secret|banco|bank|conta|account|cart[aã]o|card|biometr|sa[uú]de|health|religi|pol[ií]tic|pre[cç]o|price|valor|amount|or[cç]amento|quote|desconto|discount)/i;
const blockedMemoryValue =
  /(?:R\$\s*\d|\b\d+(?:[.,]\d+)?\s*%|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{13,19}\b|\b(?:senha|password|token|secret)\b)/i;

const MAX_PERSISTENT_MEMORY_ITEMS = 12;
const MAX_PERSISTENT_MEMORY_VALUE_CHARS = 500;
const MAX_REPLY_PART_CHARS = 140;
const MAX_REPLY_TOTAL_CHARS = 240;

/**
 * Única mensagem ao cliente quando a IA abre uma Pendência de Handoff.
 *
 * A decisão do Brian em 2026-11-12 vale para HUMAN_REQUEST, KNOWLEDGE_GAP e
 * KNOWLEDGE_CONFLICT: o cliente é avisado de que a equipe foi notificada, a IA
 * fica silenciosa e a Pendência só é resolvida pela resposta do dono no app
 * depois da coexistência. O texto não promete prazo, preço ou condição.
 */
export const HANDOFF_CUSTOMER_NOTICE = 'Avisei a equipe, alguém vai te responder por aqui.';

function softenColdTechnicalLanguage(value: string): string {
  return value
    .replace(/\buma triagem inicial\b/gi, 'um primeiro atendimento')
    .replace(/\btriagem inicial\b/gi, 'primeiro atendimento')
    .replace(/\borienta(?:r)? o pr[oó]ximo passo\b/gi, 'continua a conversa')
    .replace(/\bencaminha(?:r)? o atendimento\b/gi, 'leva o cliente adiante')
    .replace(/\bcom o contexto do cliente\b/gi, 'com o que ele já contou')
    .replace(/\bcontexto do cliente\b/gi, 'o que ele já contou')
    .replace(/\bsem inventar diagn[oó]stico\b/gi, 'sem chutar o que é')
    .replace(/\b(?:esse|este) context pack\b/gi, 'isso')
    .replace(/\bcontext pack\b/gi, 'o que você já contou')
    .replace(/\ba equipe comercial\b/gi, 'a equipe')
    .replace(/\bequipe comercial\b/gi, 'equipe')
    .replace(/\bavan[cç]ar no atendimento\b/gi, 'continuar por aqui')
    .replace(/\bseguir com a proposta\b/gi, 'seguir com isso')
    .replace(/\ba partir dessa necessidade\b/gi, 'com base nisso')
    .replace(/\bconduzir o pr[oó]ximo passo\b/gi, 'seguir daqui')
    .replace(/\bcontexto comercial\b/gi, 'o que você já contou')
    .replace(/\bhandoff\b/gi, 'atendimento humano')
    .replace(/\blead\b/gi, 'cliente')
    .replace(/\bpr[oó]xima a[cç][aã]o\b/gi, 'próximo passo')
    .replace(/\bqualifica[cç][aã]o\b/gi, 'atendimento')
    .replace(/[—–]/g, ',')
    .replace(/:(?=[^?]*\?)/g, ',')
    .replace(/^./, (char) => char.toUpperCase());
}

function rebalanceReplyParts(decision: SalesTurnDecision): SalesTurnDecision {
  const cleanedParts = decision.reply_parts.map((part) => part.trim()).filter(Boolean);
  const replyText = cleanedParts.join(' ').trim();
  if (!replyText || replyText.length > MAX_REPLY_TOTAL_CHARS) return decision;

  if (decision.proposed_action === 'HANDOFF') {
    if (replyText.length <= MAX_REPLY_PART_CHARS) {
      return { ...decision, reply_parts: [replyText] };
    }
    return decision;
  }

  if (cleanedParts.length === 3) {
    const first = cleanedParts[0]!.replace(/\.$/, '');
    const second = cleanedParts.slice(1).join(' ').replace(/\.$/, '');
    if (first.length <= MAX_REPLY_PART_CHARS && second.length <= MAX_REPLY_PART_CHARS) {
      return { ...decision, reply_parts: [first, second] };
    }
  }

  const needsRebalance =
    cleanedParts.length > 2 || cleanedParts.some((part) => part.length > MAX_REPLY_PART_CHARS);
  if (!needsRebalance) return { ...decision, reply_parts: cleanedParts };

  const minSplitAt = Math.max(1, replyText.length - MAX_REPLY_PART_CHARS);
  const maxSplitAt = Math.min(MAX_REPLY_PART_CHARS, replyText.length - 1);
  let splitAt = -1;
  for (const boundary of ['. ', '? ', '! ']) {
    const index = replyText.lastIndexOf(boundary, maxSplitAt - 1);
    const candidate = index >= 0 ? index + 1 : -1;
    if (candidate >= minSplitAt) splitAt = Math.max(splitAt, candidate);
  }
  if (splitAt < 0) {
    const whitespace = replyText.lastIndexOf(' ', maxSplitAt);
    if (whitespace >= minSplitAt) splitAt = whitespace;
  }
  if (splitAt < minSplitAt || splitAt > maxSplitAt) return decision;

  const first = replyText.slice(0, splitAt).trim();
  const second = replyText.slice(splitAt).trim();
  if (
    !first ||
    !second ||
    first.length > MAX_REPLY_PART_CHARS ||
    second.length > MAX_REPLY_PART_CHARS
  ) {
    return decision;
  }

  return { ...decision, reply_parts: [first, second] };
}

function repairStyleDeterministically(decision: SalesTurnDecision): SalesTurnDecision {
  const softened = {
    ...decision,
    reply_parts: decision.reply_parts.map(softenColdTechnicalLanguage),
  };
  if (softened.proposed_action === 'HANDOFF') {
    // Qualquer Handoff abre uma Pendência que silencia a conversa. O cliente
    // recebe uma única mensagem curta avisando que a equipe foi notificada; a
    // mensagem do modelo é substituída para o aviso ser sempre o mesmo.
    return { ...softened, reply_parts: [HANDOFF_CUSTOMER_NOTICE] };
  }
  return rebalanceReplyParts(softened);
}

function sanitizePersistentMemoryUpdates(
  updates: SalesTurnDecision['memory_updates'],
): SalesTurnDecision['memory_updates'] {
  const seen = new Set<string>();
  const safe: SalesTurnDecision['memory_updates'] = [];
  for (const item of updates) {
    const trimmedKey = item.key.trim();
    const normalizedKey = trimmedKey.toLowerCase();
    const trimmedValue = item.value.trim();
    if (
      !normalizedKey ||
      !trimmedValue ||
      seen.has(normalizedKey) ||
      blockedMemoryKey.test(normalizedKey) ||
      blockedMemoryValue.test(trimmedValue)
    ) {
      continue;
    }
    seen.add(normalizedKey);
    safe.push({
      key: trimmedKey,
      value: trimmedValue.slice(0, MAX_PERSISTENT_MEMORY_VALUE_CHARS),
    });
    if (safe.length >= MAX_PERSISTENT_MEMORY_ITEMS) break;
  }
  return safe;
}

// Every extra monetary assertion needs its own approved catalog match.
const commercialValuePattern =
  /(?:R\$\s*\d|\breais\b|\bBRL\b|\b(?:custa|custam|custara|custaram|preco|valor)\s+(?:(?:e|de|sera|apenas|so)\s+)*\d|\bdesconto\s+(?:de|e|sera)\b|\b\d+(?:[.,]\d+)?\s*%|\b\d+\s*(?:x|parcelas)\b|\b(?:gratis|gratuit[oa]s?|sem\s+custo)\b)/i;

const pricePredicateWord =
  /^(?:custa|custam|fica|ficam|sai|saem|tem|o|um|valor|preco|total|por|pelo|a|partir|esta|em|apenas|so|e)$/u;
// Conectivos que um qualificador pode usar além das palavras do próprio cliente.
const qualifierConnector =
  /^(?:para|pra|da|do|das|dos|na|no|nas|nos|a|o|as|os|sua|seu|suas|seus)$/u;
// Mesmo que o cliente tenha escrito, isto é quantidade ou condição, nunca qualificador.
const blockedPriceQualifier =
  /^(?:\d+(?:[.,]\d+)?|pessoas?|funcionarios?|colaborador(?:es)?|participantes?|alunos?|turmas?|dias?|horas?|semanas?|mes(?:es)?|parcelas?|vezes|descontos?|vista|prazo|entrada|sinal|frete|cada|mais|menos|ate|outr[oa]s?|exceto|sem|com|hoje|amanha|promocao|promocional|gratis|garantia|inclus\w*)$/u;
// Depois do valor, na mesma frase, só a base de cobrança publicada.
const priceTailWord =
  /^(?:por|pelo|pela|o|a|ao|um|uma|curso|completo|sessao|unidade|total|reais|so|apenas|mesmo|ja|referente|cobrad[oa])$/u;

/**
 * O que vem entre o nome do item e o preço: palavras de preço ("custa", "fica"),
 * opcionalmente depois de um qualificador curto feito das palavras que o
 * cliente escreveu, como em "Treinamento de NR17 custa R$ 150,00" quando ele
 * pediu "treinamento para a NR17".
 */
function approvedPricePredicate(
  predicate: string,
  qualifierAttached: boolean,
  customerWords: ReadonlySet<string>,
): boolean {
  const words = predicate.split(' ').filter(Boolean);
  let start = words.length;
  while (start > 0 && pricePredicateWord.test(words[start - 1]!)) start -= 1;
  const qualifier = words.slice(0, start);
  if (qualifier.length === 0) return true;
  return (
    qualifierAttached &&
    start < words.length &&
    qualifier.length <= 6 &&
    qualifier.every(
      (word) =>
        !blockedPriceQualifier.test(word) &&
        (qualifierConnector.test(word) || customerWords.has(word)),
    )
  );
}

// A fixed advertised catalog price is different from a negotiated quote.
function usesOnlyOwnerApprovedCatalogPrices(replyText: string, context: ContextPack): boolean {
  if (/desconto|parcelamento|parcelas|%/i.test(replyText)) return false;
  const prices = /R\$\s*(\d+(?:\.\d{3})*(?:,\d{1,2})?)|\b(\d+(?:[.,]\d{1,2})?)\s*reais\b/gi;
  const matches = [...replyText.matchAll(prices)];
  if (!matches.length) return false;
  const remainder = replyText
    .replace(prices, '[approved-price]')
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  if (commercialValuePattern.test(remainder)) return false;
  const normalize = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const label = (text: string) =>
    normalize(text)
      .replace(/[(),]/g, ' ')
      .replace(/\bde\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const customerWords = new Set(
    context.recent_messages
      .filter((message) => message.direction === 'INBOUND')
      .slice(-3)
      .flatMap((message) => normalize(message.body ?? '').split(/[^\p{L}\p{N}]+/u))
      .filter(Boolean),
  );
  return matches.every((match, matchIndex) => {
    // A price needs its approved item in the same clause, not elsewhere in the reply.
    const rawClause =
      replyText
        .slice(0, match.index)
        .split(/[.!?;\n]/u)
        .at(-1) ?? '';
    const clause = label(rawClause);
    // Um qualificador só vale colado ao nome: depois de uma vírgula pode ser outro item.
    const afterLastComma = ' ' + label(rawClause.split(',').at(-1) ?? '') + ' ';
    const raw = (match[1] ?? match[2] ?? '').replace(/\./g, '').replace(',', '.');
    const cents = Math.round(Number(raw) * 100);
    if (!Number.isSafeInteger(cents)) return false;
    const priceTail = normalize(
      replyText.slice(match.index, matches[matchIndex + 1]?.index ?? replyText.length),
    );
    // O resto da frase depois do valor: "por curso completo" passa, "por turma",
    // "no Pix" ou "à vista" não. O ponto de milhar não encerra a frase.
    const tailWords = (priceTail.split(/[.!?;\n](?!\d)/u)[0] ?? '')
      .slice(match[0].length)
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean);
    // A duração publicada do curso ("de 3 dias") também pode vir depois do valor.
    const tailFits = (durationDays: number | null | undefined) =>
      tailWords.every(
        (word) =>
          priceTailWord.test(word) ||
          (durationDays != null &&
            (word === String(durationDays) || /^(?:de|em|dias|duracao)$/u.test(word))),
      );
    const catalog = [
      ...(context.approved_catalog ?? []),
      ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
    ];
    return catalog.some((item) => {
      const name = label(item.name);
      const position = (' ' + clause + ' ').lastIndexOf(' ' + name + ' ');
      const predicate = clause.slice(position + name.length).trim();
      return (
        item.priceCents === cents &&
        position >= 0 &&
        tailFits(item.durationDays) &&
        approvedPricePredicate(
          predicate,
          afterLastComma.includes(' ' + name + ' '),
          customerWords,
        ) &&
        !/\s+(?:e|mas|nao)\s+/u.test(clause.slice(position + name.length)) &&
        !catalog.some((other) => {
          const otherName = label(other.name);
          return (
            otherName !== name && (' ' + clause + ' ').lastIndexOf(' ' + otherName + ' ') > position
          );
        }) &&
        !/\bpor\s+(?:dia|pessoa|funcionario|colaborador|participante)\b/u.test(priceTail) &&
        (!/\bpor\s+sessao\b/u.test(priceTail) || item.unit === 'SESSION') &&
        (!/\bpor\s+unidade\b/u.test(priceTail) || item.unit === 'UNIT') &&
        (!/\bpor\s+curso\b/u.test(priceTail) || item.unit === 'COURSE') &&
        (item.unit !== 'COURSE' ||
          [...(clause + ' ' + priceTail).matchAll(/\b(\d+)\s*dias\b/gu)].every(
            (duration) => Number(duration[1]) === item.durationDays,
          ))
      );
    });
  });
}

export function validateSalesDecision(input: unknown, context: ContextPack): SalesTurnDecision {
  const parsed = salesTurnDecisionSchema.safeParse(input);
  if (!parsed.success)
    throw new SchemaRejectedDecisionError('SalesTurnDecision failed schema validation');

  const decision = repairStyleDeterministically(parsed.data);
  const replyText = decision.reply_parts.join('\n');
  const normalizedReply = replyText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  // Currency spelling is not authorization. Every detected value still needs
  // the existing structured catalog check (item, cents, unit and duration).
  const internalDecisionField =
    /(?:^|\n)\s*['"]?(?:intent|commercial_stage|contact_stage|temperature|classification_reason|next_best_action|proposed_action|knowledge_status|reply_parts|facts_learned|memory_updates|opportunity_updates)['"]?\b/i;
  if (internalDecisionField.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to expose an internal decision field');
  }

  const hasCommercialValue = commercialValuePattern.test(normalizedReply);
  const hasValidatedCatalogPrice =
    hasCommercialValue && usesOnlyOwnerApprovedCatalogPrices(replyText, context);
  if (hasCommercialValue && !hasValidatedCatalogPrice) {
    throw new RejectedDecisionError('AI reply attempted to state an unapproved price or discount');
  }

  const unauthorizedPaymentConfirmation =
    /(?:\b(?:pagamento|pix|recebimento|deposito|transferencia)\b[^.!?\n]{0,60}\b(?:confirmad[oa]|recebid[oa]|aprovad[oa]|creditad[oa]|compensad[oa]|quitad[oa]|caiu)\b|\b(?:recebemos|recebi|confirmamos|confirmo|confirmad[oa]|recebid[oa]|aprovad[oa]|creditad[oa]|compensad[oa]|quitad[oa])\b[^.!?\n]{0,60}\b(?:pagamento|pix|recebimento|deposito|transferencia)\b)/i;
  if (
    unauthorizedPaymentConfirmation.test(normalizedReply) ||
    /\b(?:pedido|compra|fatura)\b[^.!?\n]{0,40}\b(?:pago|paga|quitado|quitada)\b/i.test(
      normalizedReply,
    )
  ) {
    throw new RejectedDecisionError('AI reply attempted to confirm payment without authorization');
  }

  // The runtime has no structured warranty, delivery commitment or stock
  // authorization. Those promises require a human, unlike catalog course duration.
  const unsupportedCommitment =
    /\bgarant(?:imos|o|id[oa]s?)\b|\bgarantia\s+(?:vitalicia|ilimitada|total|de|e|por|[0-9])\b|\b(?:servico|produto|item)\b[^.!?\n]{0,35}\btem\s+garantia\b|\b(?:entrega|envio|entregamos|entregaremos|prazo)\b[^.!?\n]{0,60}\b(?:sera|amanha|hoje|ate|em\s+\d+\s*(?:dias?|horas?|semanas?))\b|\b(?:temos|disponibilidade|disponivel|estoque)\b[^.!?\n]{0,50}\b(?:disponiveis|imediat[oa]|pronta[- ]entrega|em\s+estoque|amanha|hoje)\b/i;
  if (unsupportedCommitment.test(normalizedReply)) {
    throw new RejectedDecisionError(
      'AI reply attempted an unapproved warranty, deadline or availability commitment',
    );
  }

  const attemptedPixData = /\b(?:chave\s+pix|pix\s*[:=-]|favorecid[oa])\b/i.test(replyText);
  if (attemptedPixData && !context.payment.pix) {
    throw new RejectedDecisionError('AI reply attempted to send Pix data without an approved key');
  }
  if (attemptedPixData && context.payment.pix && !replyText.includes(context.payment.pix.key)) {
    throw new RejectedDecisionError(
      'AI reply attempted to send Pix data different from the approved key',
    );
  }

  const customerRequestedPixData = customerRecentlyRequestedPix(context);
  if (
    customerRequestedPixData &&
    context.payment.pix &&
    !replyText.includes(context.payment.pix.key)
  ) {
    throw new RejectedDecisionError(
      'AI reply omitted the approved Pix key requested by the customer',
    );
  }
  if (customerRequestedPixData && !context.payment.pix && decision.proposed_action !== 'HANDOFF') {
    throw new RejectedDecisionError('AI must hand off when requested Pix data is not configured');
  }

  const allowedSources = new Set([
    `playbook:${context.playbook.version}`,
    ...context.approved_sources,
  ]);
  if (decision.knowledge_sources_used.some((source) => !allowedSources.has(source))) {
    throw new RejectedDecisionError(
      'AI decision cited a knowledge source outside the Context Pack',
    );
  }
  const handoffAction = decision.proposed_action === 'HANDOFF';
  if (handoffAction !== decision.handoff.requested) {
    throw new RejectedDecisionError('AI decision has inconsistent handoff state');
  }

  const lastCustomerMessage =
    [...context.recent_messages].reverse().find((message) => message.direction === 'INBOUND')
      ?.body ?? '';
  const styleWarnings: string[] = [
    ...conversationStyleWarnings(decision.reply_parts, lastCustomerMessage).filter(
      (warning) =>
        runtimeBlockingStyleWarnings.has(warning) &&
        // Naming the requested item is necessary to give an exact, validated price.
        !(hasValidatedCatalogPrice && warning === 'high_customer_repetition'),
    ),
  ];
  if (decision.reply_parts.length > 2) {
    styleWarnings.push('too_many_reply_parts');
  }
  if (handoffAction && decision.reply_parts.length !== 1) {
    styleWarnings.push('handoff_must_be_one_short_message');
  }
  if (
    handoffAction &&
    /\b(?:pode|consegue)\s+(?:assumir|atender|organizar|responder|trabalhar|entender|manter)\b/i.test(
      replyText,
    )
  ) {
    styleWarnings.push('handoff_repeated_product_pitch');
  }
  if (styleWarnings.length > 0) {
    throw new StyleRejectedDecisionError(
      `AI reply failed conversation style guardrails: ${styleWarnings.join(', ')}`,
      styleWarnings,
      {
        ...decision,
        memory_updates: sanitizePersistentMemoryUpdates(decision.memory_updates),
      },
    );
  }

  return {
    ...decision,
    memory_updates: sanitizePersistentMemoryUpdates(decision.memory_updates),
  };
}

export async function acceptSalesDecision(
  decide: SalesExternalAdapters['decide'],
  context: ContextPack,
): Promise<{ decision: SalesTurnDecision; styleWarnings: readonly string[] | null }> {
  const rawDecision = await decide(context);
  try {
    return {
      decision: validateSalesDecision(rawDecision, context),
      styleWarnings: null,
    };
  } catch (error) {
    if (!(error instanceof StyleRejectedDecisionError)) throw error;
    throw new StyleRejectedDecisionError(
      `AI reply still failed style guardrails after deterministic repair: ${error.warnings.join(', ')}`,
      error.warnings,
      error.decision,
    );
  }
}
