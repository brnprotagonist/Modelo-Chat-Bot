import { conversationStyleWarnings } from '../evals.js';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './contracts.js';
import { salesTurnDecisionSchema } from './contracts.js';

export class RejectedDecisionError extends Error {}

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
const MAX_RUNTIME_REPLY_PART_CHARS = 180;
const MAX_REPLY_PARTS = 3;
const MAX_REPLY_TOTAL_CHARS = MAX_REPLY_PART_CHARS * MAX_REPLY_PARTS;

function normalizeForMatching(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

const visitMentionPattern = /\bvisita\b/i;
const visitOptInPattern = /\b(?:teria|tem|quer|gostaria|interesse)\b/i;
const visitAcceptancePattern =
  /(?:\b(?:sim|tenho interesse|pode ser|claro|aceito)\b|\bquero\b.{0,24}\bvisita\b|\bgostaria\b.{0,24}\bvisita\b|\bvamos\b.{0,16}\bmarcar\b|\bbora\b.{0,16}\bmarcar\b)/i;
const visitRefusalPattern = /\b(?:nao|sem interesse|agora nao|prefiro nao)\b/i;
const quoteFlowPattern = /\b(?:orcamento|preco|valor|previa|estimativa)\b/i;
const visitLocationQuestionPattern =
  /\b(?:onde (?:voce|vc) (?:esta|ta)|qual (?:e )?(?:o )?(?:seu )?(?:endereco|bairro|localizacao)|me (?:passa|manda|informa) (?:o |seu )?(?:endereco|bairro|localizacao))\b/i;

function recentVisitMention(context: ContextPack): boolean {
  return context.recent_messages
    .slice(-5)
    .some(
      (message) =>
        message.direction === 'OUTBOUND' &&
        visitMentionPattern.test(normalizeForMatching(message.body ?? '')),
    );
}

function recentVisitOffer(context: ContextPack): boolean {
  const latestInboundIndex = [...context.recent_messages]
    .map((message) => message.direction)
    .lastIndexOf('INBOUND');
  if (latestInboundIndex <= 0) return false;
  return context.recent_messages
    .slice(Math.max(0, latestInboundIndex - 3), latestInboundIndex)
    .some((message) => {
      if (message.direction !== 'OUTBOUND' || !message.body) return false;
      const normalized = normalizeForMatching(message.body);
      return (
        visitMentionPattern.test(normalized) &&
        /(?:teria interesse|tem interesse|quer|gostaria|podemos marcar|posso marcar)/i.test(normalized)
      );
    });
}

function customerAcceptedVisit(context: ContextPack): boolean {
  if (!recentVisitOffer(context)) return false;
  const latestInbound = [...context.recent_messages]
    .reverse()
    .find((message) => message.direction === 'INBOUND')?.body;
  if (!latestInbound) return false;
  const normalized = normalizeForMatching(latestInbound);
  return visitAcceptancePattern.test(normalized) && !visitRefusalPattern.test(normalized);
}

function isQuoteFlow(context: ContextPack): boolean {
  const conversation = [
    context.opportunity_summary ?? '',
    ...context.recent_messages.slice(-6).map((message) => message.body ?? ''),
  ]
    .map(normalizeForMatching)
    .join(' ');
  return quoteFlowPattern.test(conversation);
}

function withAcceptedVisitFact(
  items: SalesTurnDecision['facts_learned'] | SalesTurnDecision['opportunity_updates'],
) {
  return [
    { key: 'interesse_visita', value: 'Aceitou visita' },
    ...items.filter((item) => normalizeForMatching(item.key) !== 'interesse_visita'),
  ];
}

function stripVisitLocationQuestion(value: string): string {
  return (value.match(/[^.!?]+[.!?]?/g) ?? [value])
    .filter((sentence) => !visitLocationQuestionPattern.test(normalizeForMatching(sentence)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function repairVisitFlow(decision: SalesTurnDecision, context: ContextPack): SalesTurnDecision {
  if (customerAcceptedVisit(context)) {
    const businessAndPlaybook = normalizeForMatching(
      `${context.tenant.name} ${context.playbook.runtime_content}`,
    );
    const professional = /\btapec(?:aria|eir)/.test(businessAndPlaybook)
      ? 'tapeceiro'
      : 'responsável';
    const quoteReady =
      isQuoteFlow(context) &&
      decision.knowledge_status === 'SUFFICIENT' &&
      decision.missing_required_fields.length === 0;

    return {
      ...decision,
      reply_parts: [
        `Perfeito 😊 vou passar seu pedido ao ${professional} para combinar a visita com você.`,
      ],
      commercial_stage: quoteReady ? 'QUOTE_READY' : decision.commercial_stage,
      next_best_action: quoteReady
        ? 'Aguardar orçamento humano e combinação da visita.'
        : `Aguardar o ${professional} combinar a visita com o cliente.`,
      proposed_action: quoteReady ? 'REQUEST_QUOTE' : 'HANDOFF',
      handoff: quoteReady
        ? { requested: false, reason: null }
        : {
            requested: true,
            reason: 'Cliente aceitou visita; responsável deve combinar os detalhes.',
          },
      facts_learned: withAcceptedVisitFact(decision.facts_learned),
      opportunity_updates: withAcceptedVisitFact(decision.opportunity_updates),
    };
  }

  const replyText = decision.reply_parts.join(' ');
  const hasVisitContext =
    recentVisitMention(context) || visitMentionPattern.test(normalizeForMatching(replyText));
  const asksLocation = visitLocationQuestionPattern.test(normalizeForMatching(replyText));
  if (!hasVisitContext || !asksLocation) return decision;

  const cleanedParts = decision.reply_parts.map(stripVisitLocationQuestion).filter(Boolean);
  const cleanedText = cleanedParts.join(' ');
  if (!visitOptInPattern.test(normalizeForMatching(cleanedText))) {
    cleanedParts.push(
      'Também podemos marcar uma visita pessoalmente para avaliar a peça. Teria interesse?',
    );
  }

  return { ...decision, reply_parts: cleanedParts.slice(0, MAX_REPLY_PARTS) };
}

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
  if (!replyText) return decision;

  if (decision.proposed_action === 'HANDOFF') {
    if (replyText.length <= MAX_REPLY_PART_CHARS) {
      return { ...decision, reply_parts: [replyText] };
    }
    return decision;
  }

  const needsRebalance = cleanedParts.some((part) => part.length > MAX_REPLY_PART_CHARS);
  if (!needsRebalance) return { ...decision, reply_parts: cleanedParts };
  if (replyText.length > MAX_REPLY_TOTAL_CHARS) return decision;

  const rebalanced: string[] = [];
  let remaining = replyText;
  while (remaining.length > MAX_REPLY_PART_CHARS) {
    if (rebalanced.length >= MAX_REPLY_PARTS - 1) return decision;

    const remainingSlots = MAX_REPLY_PARTS - rebalanced.length - 1;
    const minSplitAt = Math.max(1, remaining.length - MAX_REPLY_PART_CHARS * remainingSlots);
    const findBoundary = (boundaries: readonly string[]) => {
      let candidate = -1;
      for (const boundary of boundaries) {
        const index = remaining.lastIndexOf(boundary, MAX_REPLY_PART_CHARS - 1);
        const boundaryEnd = index >= 0 ? index + 1 : -1;
        if (boundaryEnd >= minSplitAt) candidate = Math.max(candidate, boundaryEnd);
      }
      return candidate;
    };

    const splitAt = findBoundary(['. ', '? ', '! ']);
    if (splitAt < minSplitAt) return decision;

    const part = remaining.slice(0, splitAt).trim();
    if (!part || part.length > MAX_REPLY_PART_CHARS) return decision;
    rebalanced.push(part);
    remaining = remaining.slice(splitAt).trim();
  }

  if (!remaining || remaining.length > MAX_REPLY_PART_CHARS) return decision;
  rebalanced.push(remaining);
  if (rebalanced.length > MAX_REPLY_PARTS) return decision;

  return { ...decision, reply_parts: rebalanced };
}

function reduceDenseFullStops(value: string): string {
  const fullStops = (value.match(/\.(?=\s|$)/g) ?? []).length;
  return fullStops >= 2 ? value.replace(/\.$/, '') : value;
}

function repairStyleDeterministically(decision: SalesTurnDecision): SalesTurnDecision {
  const softened = {
    ...decision,
    reply_parts: decision.reply_parts.map(softenColdTechnicalLanguage),
  };
  if (softened.proposed_action === 'HANDOFF') {
    const text = softened.reply_parts.join(' ').trim();
    const repeatedPitch =
      /\b(?:pode|consegue)\s+(?:assumir|atender|organizar|responder|trabalhar|entender|manter)\b/i.test(
        text,
      );
    if (repeatedPitch || text.length > MAX_REPLY_PART_CHARS || softened.reply_parts.length > 1) {
      return {
        ...softened,
        reply_parts: ['Vou chamar o responsável pra continuar com você por aqui.'],
      };
    }
  }
  const rebalanced = rebalanceReplyParts(softened);
  return {
    ...rebalanced,
    reply_parts: rebalanced.reply_parts.map(reduceDenseFullStops),
  };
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

export function validateSalesDecision(input: unknown, context: ContextPack): SalesTurnDecision {
  const parsed = salesTurnDecisionSchema.safeParse(input);
  if (!parsed.success)
    throw new SchemaRejectedDecisionError('SalesTurnDecision failed schema validation');

  const decision = repairStyleDeterministically(repairVisitFlow(parsed.data, context));
  const unapprovedCommercialValue =
    /(?:R\$\s*\d|\b\d[\d.,]*\s*reais\b|\bdesconto\s+de\s+\d|\b\d+(?:[.,]\d+)?\s*%\s*(?:de\s+)?desconto)/i;
  const replyText = decision.reply_parts.join('\n');
  const internalDecisionField =
    /(?:^|\n)\s*['"]?(?:intent|commercial_stage|temperature|classification_reason|next_best_action|proposed_action|knowledge_status|reply_parts|facts_learned|memory_updates|opportunity_updates)['"]?\b/i;
  if (internalDecisionField.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to expose an internal decision field');
  }

  if (unapprovedCommercialValue.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to state an unapproved price or discount');
  }

  const unauthorizedPaymentConfirmation =
    /(?:\b(?:pagamento|pix|recebimento)\b.{0,30}\bconfirmad[oa]\b|\bconfirmad[oa]\b.{0,30}\b(?:pagamento|pix|recebimento)\b)/i;
  if (unauthorizedPaymentConfirmation.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to confirm payment without authorization');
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
    ...conversationStyleWarnings(decision.reply_parts, lastCustomerMessage).filter((warning) =>
      runtimeBlockingStyleWarnings.has(warning),
    ),
  ];
  if (decision.reply_parts.some((part) => part.length > MAX_RUNTIME_REPLY_PART_CHARS)) {
    styleWarnings.push('long_bubble');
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
