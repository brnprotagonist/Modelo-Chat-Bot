import { conversationStyleWarnings } from '../evals.js';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './contracts.js';
import { salesTurnDecisionSchema } from './contracts.js';

export class RejectedDecisionError extends Error {}

class SchemaRejectedDecisionError extends RejectedDecisionError {}

class StyleRejectedDecisionError extends RejectedDecisionError {
  constructor(
    message: string,
    readonly warnings: readonly string[],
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

function softenColdTechnicalLanguage(value: string): string {
  return value
    .replace(/\buma triagem inicial\b/gi, 'um primeiro atendimento')
    .replace(/\btriagem inicial\b/gi, 'primeiro atendimento')
    .replace(/\borienta(?:r)? o pr[oó]ximo passo\b/gi, 'continua a conversa')
    .replace(/\bencaminha(?:r)? o atendimento\b/gi, 'leva o cliente adiante')
    .replace(/\bcom o contexto do cliente\b/gi, 'com o que ele já contou')
    .replace(/\bcontexto do cliente\b/gi, 'o que ele já contou')
    .replace(/\bsem inventar diagn[oó]stico\b/gi, 'sem chutar o que é');
}

function rebalanceReplyParts(decision: SalesTurnDecision): SalesTurnDecision {
  const replyText = decision.reply_parts.join(' ').trim();
  const shouldSplitLongBubble = decision.reply_parts.some(
    (part) => part.length > MAX_REPLY_PART_CHARS,
  );
  if (
    decision.reply_parts.length > 2 ||
    replyText.length > MAX_REPLY_TOTAL_CHARS ||
    !shouldSplitLongBubble
  ) {
    return decision;
  }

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

  const decision = rebalanceReplyParts({
    ...parsed.data,
    reply_parts: parsed.data.reply_parts.map(softenColdTechnicalLanguage),
  });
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
): Promise<{ decision: SalesTurnDecision; styleRepairWarnings: readonly string[] | null }> {
  try {
    return {
      decision: validateSalesDecision(await decide(context), context),
      styleRepairWarnings: null,
    };
  } catch (error) {
    if (error instanceof SchemaRejectedDecisionError) {
      const repairContext: ContextPack = {
        ...context,
        motor_rules: [
          ...context.motor_rules,
          'A decisão anterior não respeitou o schema. Gere novamente usando somente os campos definidos. Não adicione campos extras; use handoff.reason para o motivo do handoff.',
        ],
      };
      return {
        decision: validateSalesDecision(await decide(repairContext), repairContext),
        styleRepairWarnings: null,
      };
    }
    if (!(error instanceof StyleRejectedDecisionError)) throw error;
    const repairContext: ContextPack = {
      ...context,
      motor_rules: [
        ...context.motor_rules,
        `A resposta anterior foi rejeitada por estilo (${error.warnings.join(', ')}). Gere uma nova decisão. Em conversa normal, use 1 ou 2 mensagens curtas, no máximo 140 caracteres cada e até 220 caracteres no total. Se houver reação ou explicação e depois uma pergunta, prefira 2 mensagens. Não use travessão, não use dois-pontos para introduzir opções dentro de uma pergunta e evite mais de um ponto final na mesma mensagem. Se for HANDOFF, use 1 mensagem curta, apenas confirme o encaminhamento e não reapresente o produto ou serviço.`,
      ],
    };
    return {
      decision: validateSalesDecision(await decide(repairContext), repairContext),
      styleRepairWarnings: error.warnings,
    };
  }
}
