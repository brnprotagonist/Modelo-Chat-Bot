import { catalogReplyInsteadOfWaiting } from './catalog-price-request.js';
import { resolveKnowledgeSource } from './knowledge-source.js';
import { aliasedReplyTexts, replyTexts } from './reply-shape.js';
import type { ContactStage, PendingSubject } from '@pulso/database';
import { conversationStyleWarnings } from '../evals.js';
import { agendaActionReplyParts, agendaTemplateReplyParts, customerSlotChoice } from './agenda.js';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './contracts.js';
import {
  withoutUnaskedPerson,
  withPaymentReason,
  withPixKeyFromTeam,
  withRescheduleForOwner,
} from './customer-reason.js';
import {
  AI_CONTACT_STAGES,
  DECISION_TEXT_LIMIT,
  QUOTE_REQUEST_TEXT_LIMIT,
  quoteRequestSchema,
  REPLY_PART_LIMIT,
  REPLY_PARTS_LIMIT,
  salesTurnDecisionSchema,
} from './contracts.js';
import { clinicalAdviceCheck, withoutClinicalAdvice } from './clinical-advice.js';
import {
  caresForAnimals,
  emergencyDecision,
  emergencyFollowUp,
  emergencyGoesOn,
  withoutEmergencyRisk,
} from './emergency.js';
import { RESERVATION_RECEIPT_REPLY } from './post-reservation.js';
import { grantsHeldCondition } from './condition-grant.js';
import { asksAnotherSubject, withChangeForOwner, withoutRepeatedHandoff } from './pending-chase.js';
import { lastReplyBodies, withAcceptedBooking } from './booking-acceptance.js';
import { withOfferedSlots } from './slot-offer.js';
import { withIgnoredQuestionForwarded, withOwnerAnswerForDenial } from './unpublished-denial.js';
import { statesPixData } from './pix-data.js';
import { withoutDanglingConnectives } from './reply-connective.js';
import { bookingRequestReply } from './booking-request-reply.js';
import {
  FORWARDED_QUESTION_AGAIN,
  FORWARDED_QUESTION_REPLY,
  leavesUnanswered,
  withPendencyForPromise,
  withPublishedAnswerBeforeQuote,
  withQuoteForOwner,
} from './owner-quote.js';
import { joinBrokenSentences, joinSentences, wholeSentenceBubbles } from './reply-bubbles.js';
import {
  ASKING_PATTERN,
  asksForCancellation,
  missingSchedulingDataQuestion,
} from './scheduling-question.js';
import { withoutRefusedComplements, withoutUnapprovedPriceParts } from './unapproved-price-part.js';
import {
  offersUnavailableTime,
  sentencesOf,
  turnIsAboutScheduling,
  withoutUnconfirmedTime,
} from './unconfirmed-time.js';
import { withoutUnpublishedClaims, withUnpublishedQuestionForOwner } from './unpublished-claim.js';
import { withoutUnpublishedTotal } from './unpublished-total.js';
import {
  catalogPriceAnswerForInbound,
  checkCommercialValues,
  customerCountDiffers,
  currentCustomerTurnText,
  hasCommercialValue,
  quantityFromText,
  sameQuoteItem,
  sentQuoteRepeatReply,
  usableApprovedQuote,
  withoutApprovedQuoteConditions,
  type CommercialValueCheck,
} from './price-authorization.js';
import { isGreetingTurn } from './greeting-turn.js';

export class RejectedDecisionError extends Error {
  /** Decisão barrada pela trava: a Pendência do dono guarda o texto recusado. */
  readonly decision: SalesTurnDecision | undefined;
  /** Texto recusado quando a decisão nem chegou a passar no schema. */
  readonly rejectedText: string | undefined;
  /** Campos do log `sales_decision_rejected`: só formato e contagens, nunca texto. */
  readonly logFields: Readonly<Record<string, unknown>> | undefined;

  constructor(
    message: string,
    detail: {
      decision?: SalesTurnDecision;
      rejectedText?: string;
      logFields?: Record<string, unknown>;
    } = {},
  ) {
    super(message);
    this.decision = detail.decision;
    this.rejectedText = detail.rejectedText;
    this.logFields = detail.logFields;
  }
}

/** Campos estruturados de uma recusa para o log do worker; vazio para outros erros. */
export function rejectionLogFields(error: unknown): Record<string, unknown> {
  return error instanceof RejectedDecisionError && error.logFields ? { ...error.logFields } : {};
}

/** A IA citou horário fora dos `offeredSlots` do turno; o fallback lista a oferta. */
export class AgendaTimeRejectedError extends RejectedDecisionError {}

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
  // Fora do ramo ou número errado não move a Etapa: o cliente só recebe a
  // recusa curta, sem pendência e sem virar "Sem interesse" por engano.
  if (decision.out_of_scope === true) return null;
  return decision.contact_stage ?? legacyContactStage(decision.commercial_stage);
}

/**
 * Etapa de um turno que só repete o orçamento já enviado. A Etapa atual manda:
 * um contato que já avançou para pagamento ou comprovante não volta para
 * `Orçamento enviado` só porque perguntou o valor de novo.
 */
function sentQuoteContactStage(
  current: string,
): 'Orçamento enviado' | 'Aguardando pagamento' | 'Comprovante enviado' {
  return current === 'Aguardando pagamento' || current === 'Comprovante enviado'
    ? current
    : 'Orçamento enviado';
}

/**
 * Pedido explícito da chave ou dos dados Pix. "Tem desconto no Pix?" é pergunta
 * de desconto, não pedido da chave: por isso "tem" não é sinal de pedido.
 */
const pixRequestPattern =
  /(?:\b(?:onde|cade|qual|me\s+pass(?:a|ar)|manda(?:r)?|envia(?:r)?|pode\s+mandar)\b.{0,40}\b(?:pix|chave)\b|\b(?:pix|chave)\b.{0,40}\b(?:onde|cade|qual|pass(?:a|ar)|manda(?:r)?|envia(?:r)?|pagar|pagamento)\b|\bchave\s+pix\b|\bdados\s+(?:do|de)\s+pagamento\b)/i;

export function customerRecentlyRequestedPix(context: ContextPack): boolean {
  const pixKey = context.payment.pix?.key;
  const inbound: string[] = [];
  for (const message of [...context.recent_messages].reverse()) {
    if (message.direction !== 'INBOUND') {
      // Uma resposta que já levou a chave Pix atende os pedidos anteriores a ela.
      if (pixKey && (message.body ?? '').includes(pixKey)) break;
      continue;
    }
    inbound.push(message.body ?? '');
    if (inbound.length === 3) break;
  }
  return inbound.some((body) =>
    pixRequestPattern.test(body.normalize('NFD').replace(/\p{Diacritic}/gu, '')),
  );
}

class SchemaRejectedDecisionError extends RejectedDecisionError {}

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

/**
 * Confirmação de pagamento sem autorização. "Recebi seu dinheiro" também é
 * confirmação: comprovante sozinho não confirma pagamento.
 */
const unauthorizedPaymentConfirmation =
  /(?:\b(?:pagamento|pix|recebimento|deposito|transferencia|dinheiro|quantia)\b[^.!?\n]{0,60}\b(?:confirmad[oa]|recebid[oa]|aprovad[oa]|creditad[oa]|compensad[oa]|quitad[oa]|caiu)\b|\b(?:recebemos|recebi|confirmamos|confirmo|confirmad[oa]|recebid[oa]|aprovad[oa]|creditad[oa]|compensad[oa]|quitad[oa])\b[^.!?\n]{0,60}\b(?:pagamento|pix|recebimento|deposito|transferencia|dinheiro|quantia)\b)/i;

/** Promessa de garantia, prazo, entrega ou estoque sem fonte humana. */
const unsupportedCommitment =
  /\bgarant(?:imos|o|id[oa]s?)\b|\bgarantia\s+(?:vitalicia|ilimitada|total|de|e|por|[0-9])\b|\b(?:servico|produto|item)\b[^.!?\n]{0,35}\btem\s+garantia\b|\b(?:entrega|envio|entregamos|entregaremos|prazo)\b[^.!?\n]{0,60}\b(?:sera|amanha|hoje|ate|em\s+\d+\s*(?:dias?|horas?|semanas?))\b|\b(?:temos|disponibilidade|disponivel|estoque)\b[^.!?\n]{0,50}\b(?:disponiveis|imediat[oa]|pronta[- ]entrega|em\s+estoque|amanha|hoje)\b/i;

/** Aprovar, reembolsar, remarcar ou cancelar é decisão do dono, não da IA. */
const pendingSubjectDecisionPattern =
  /\b(?:aprov(?:ad[oa]|o|ei|ar)|autoriz(?:ad[oa]|o)|liber(?:ad[oa]|o)|reembols\w+|estorn\w+|remarc\w+|reagend\w+|cancel(?:ad[oa]|o|ei|ar|amento))\b/i;

/**
 * Promessa de verificar, avaliar, retornar depois ou abrir um novo orçamento.
 * O turno que repete o valor enviado não pode prometer uma resposta futura: o
 * cliente esperaria por um retorno que ninguém vai dar.
 */
const waitingPromisePattern =
  /\b(?:vou|vamos|irei|iremos)\s+(?:(?:ja|so)\s+)?(?:te\s+)?(?:verificar|ver|checar|conferir|confirmar|consultar|analisar|avaliar|levantar|pedir|solicitar|encaminhar|passar|perguntar|falar|chamar|procurar|retornar|responder|avisar|enviar|mandar|preparar|montar|cotar|orcar|calcular)\b|\b(?:ja\s+)?te\s+(?:retorno|aviso|falo|confirmo|respondo|mando|envio|passo|chamo|procuro)\b|\b(?:dar|dou|daremos|passar|passo)\s+(?:um\s+)?retorno\b|\b(?:em\s+breve|um\s+momento|um\s+instante|aguarde|aguarda|ja\s+ja|ja\s+volto)\b|\b(?:assim\s+que|quando)\b[^.!?\n]{0,70}\b(?:te\s+)?(?:retorno|aviso|confirmo|falo|respondo|mando|envio|passo)\b|\b(?:a\s+)?(?:equipe|responsavel|pessoa|alguem)\b[^.!?\n]{0,40}\b(?:vai|ira|pode)\b[^.!?\n]{0,30}\b(?:te\s+)?(?:responder|retornar|falar|avisar|entrar\s+em\s+contato|chamar)\b|\bdeixa\s+(?:eu|a\s+gente)\b|\bdeixe-me\b|\b(?:estou|estamos)\s+(?:verificando|avaliando|checando|confirmando|consultando|levantando|vendo)\b|\bdar\s+uma\s+olhada\b/;

/**
 * Prazo, entrega, disponibilidade, garantia ou condição especial que o turno
 * não pode afirmar sem fonte: `AGENTS.md` manda preço, desconto, prazo,
 * disponibilidade e condição saírem só do Playbook ou do catálogo publicado.
 */
const unsupportedRepeatTurnCommitment =
  /\b(?:fic(?:a|ar|ou|amos)|pront[oa]s?|entreg(?:a|ar|amos)|prazo|lev(?:a|amos|ar)|demor(?:a|amos|ar)|conclu(?:o|ir|imos)|termin(?:a|amos|ar)|finaliz(?:a|amos|ar))\b[^.!?\n]{0,50}\b(?:(?:em|dentro\s+de|daqui\s+a|depois\s+de|ate|de)\s+)?(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|alguns|algumas|poucos|poucas|\d+)\s*(?:dias?|semanas?|mes(?:es)?|horas?|h)\b|\b(?:em|dentro\s+de|daqui\s+a)\s+(?:um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|alguns|algumas|poucos|poucas|\d+)\s*(?:dias?|semanas?|mes(?:es)?|horas?)\b|\b(?:amanha|hoje|depois\s+de\s+amanha|semana\s+que\s+vem|mes\s+que\s+vem|proxim[oa]\s+semana|proxim[oa]\s+mes|no\s+mesmo\s+dia|ate\s+(?:segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira)?)\b|\b(?:temos|tem|ha)\s+(?:vaga|vagas|disponibilidade|estoque|horario\s+livre|horarios\s+livres)\b|\b(?:disponi(?:vel|veis)|pronta[- ]entrega|em\s+estoque|agenda\s+(?:aberta|livre|cheia|lotada))\b|\bgarantia\b|\bcondic(?:ao|oes)\s+(?:especia(?:l|is)|diferente|melhor|fora)\b|\bexcecao\b|\bmetade\s+(?:agora|antes|na\s+entrada|no\s+pix)\b|\b(?:paga|pagando|pagamento)\s+(?:so\s+)?(?:metade|parte)\b/;

/** Campo interno da decisão exposto na resposta ao cliente. */
const internalDecisionFieldPattern =
  /(?:^|\n)\s*['"]?(?:intent|commercial_stage|contact_stage|temperature|classification_reason|next_best_action|proposed_action|knowledge_status|reply_parts|facts_learned|memory_updates|opportunity_updates)['"]?\b/i;

const blockedMemoryKey =
  /(?:cpf|rg|documento|document|senha|password|token|secret|banco|bank|conta|account|cart[aã]o|card|biometr|sa[uú]de|health|religi|pol[ií]tic|pre[cç]o|price|valor|amount|or[cç]amento|quote|desconto|discount)/i;
const blockedMemoryValue =
  /(?:R\$\s*\d|\b\d+(?:[.,]\d+)?\s*%|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{13,19}\b|\b(?:senha|password|token|secret)\b)/i;

const MAX_PERSISTENT_MEMORY_ITEMS = 12;
const MAX_PERSISTENT_MEMORY_VALUE_CHARS = DECISION_TEXT_LIMIT.NOTE;
const MAX_REPLY_PART_CHARS = 140;
const MAX_REPLY_TOTAL_CHARS = 240;
const MAX_OWNER_SUMMARY_CHARS = 280;

const ownerSummaryInternalTerm =
  /\bhandoffs?\b|\betapas?\b|\bplaybooks?\b|\bcatalogos?\b|\bcontext\s*packs?\b/;

/**
 * Resumo do dono é opcional e nunca rejeita a decisão. Resumo ausente, vazio,
 * maior que 280 caracteres ou com termo interno é tratado como ausente, e o
 * banco mantém o último resumo gravado.
 */
export function sanitizeOwnerSummary(input: unknown): string | undefined {
  if (typeof input !== 'string') return undefined;
  const summary = input.trim();
  if (!summary || summary.length > MAX_OWNER_SUMMARY_CHARS) return undefined;
  const normalized = summary.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return ownerSummaryInternalTerm.test(normalized) ? undefined : summary;
}

/**
 * Mensagens fixas ao cliente dos motivos fechados (decisão do Brian em
 * 01/12/2026). O texto do modelo é substituído por estas mensagens: o cliente
 * nunca recebe "avisei a equipe" fora destes casos e o dono sempre vê o mesmo
 * encaminhamento para o mesmo motivo.
 */
export const HANDOFF_CUSTOMER_MESSAGES = {
  /** Pessoa, reclamação ou reembolso. */
  PERSON: 'Claro! Já deixei seu pedido com o responsável, ele te responde por aqui em breve.',
  /** Condição fora da política comercial. */
  CONDITION: 'Vou avaliar essa condição e já te retorno.',
  /** Orçamento de algo que o catálogo não cobre. */
  QUOTE: 'Um momento, vou avaliar com a equipe e já te retorno com o valor.',
  /** Pergunta que a IA não sabe responder. */
  QUESTION: 'Essa eu vou confirmar e já te falo.',
  /** Comprovante para conferir fora de uma reserva: acusa sem citar a equipe (#462). */
  RECEIPT: 'Recebi seu comprovante! Assim que o Pix cair, te mando a confirmação final.',
} as const;

/** Fala fixa por motivo fechado; `null` para motivo ausente ou desconhecido. */
export function handoffCustomerMessage(reasonCode: string | null | undefined): string | null {
  switch (reasonCode) {
    case 'CUSTOMER_ASKED_PERSON':
    case 'COMPLAINT_OR_REFUND':
    case 'PAID_RESCHEDULE_OR_CANCEL':
      return HANDOFF_CUSTOMER_MESSAGES.PERSON;
    case 'COMMERCIAL_POLICY_EXCEPTION':
      return HANDOFF_CUSTOMER_MESSAGES.CONDITION;
    case 'UNCATALOGUED_QUOTE':
      return HANDOFF_CUSTOMER_MESSAGES.QUOTE;
    case 'UNANSWERED_QUESTION':
      return HANDOFF_CUSTOMER_MESSAGES.QUESTION;
    case 'PAYMENT_RECEIPT':
      return HANDOFF_CUSTOMER_MESSAGES.RECEIPT;
    default:
      return null;
  }
}

/** O modelo pediu Handoff por um motivo fora da lista fechada (vira venda). */
export class UnrecognizedHandoffReasonError extends RejectedDecisionError {}

const installmentWordValues: Readonly<Record<string, number>> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
};

/**
 * Leitura determinística da política comercial em uma resposta. Um desconto,
 * parcelamento ou sinal dentro do que o dono configurou passa; acima (ou
 * quando a pergunta foi respondida com "não"), o turno vira Handoff por
 * condição fora da política. Sem política no Context Pack, todo valor de
 * desconto, parcela ou sinal está fora.
 */
export function analyzeCommercialPolicyReply(
  replyText: string,
  policy: ContextPack['commercial_policy'],
): {
  violation: 'discount' | 'installments' | 'deposit' | null;
  approved: boolean;
  cleanedReply: string;
} {
  const normalized = replyText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const ranges: Array<[number, number]> = [];
  let violation: 'discount' | 'installments' | 'deposit' | null = null;
  const window = (index: number, length: number) =>
    normalized.slice(Math.max(0, index - 48), Math.min(normalized.length, index + length + 32));
  const discount = policy?.discount ?? null;
  const installments = policy?.installments ?? null;
  const deposit = policy?.deposit ?? null;

  for (const match of normalized.matchAll(/(\d{1,3}(?:[.,]\d+)?)\s*(?:%|por\s+cento)/g)) {
    const index = match.index ?? 0;
    const percent = Number(match[1]!.replace(',', '.'));
    if (!Number.isFinite(percent)) continue;
    const near = window(index, match[0].length);
    const depositClaim = /\b(?:sinal|entrada)\b/.test(near);
    const discountClaim = /\bdesconto\b|\boff\b|\bpix\b|\ba\s*vista\b/.test(near);
    // O desconto publicado é o do Pix. Cartão, boleto ou parcelado com desconto
    // é condição fora da política, mesmo dentro do percentual máximo.
    const cardChannel =
      /\b(?:cartao|credito|debito|boleto|parcelado)\b/.test(near) &&
      !/\bpix\b|\ba\s*vista\b/.test(near);
    // A condição aprovada do Pix não se estende ao cartão: "5% no Pix e no
    // cartão" mantém o percentual na mesma oração e precisa ser condição fora
    // da política, mesmo com o Pix também citado.
    const clauseAfterPercent = normalized.slice(index, index + 90).split(/[.!?;\n]/u)[0] ?? '';
    const extendedToCard =
      /\b(?:no|para|em|via)\s+(?:o\s+)?(?:cartao|credito|debito|boleto|parcelado)\b/u.test(
        clauseAfterPercent,
      );
    if (depositClaim) {
      if (!deposit?.required || deposit.percent === null || deposit.percent !== percent) {
        violation = 'deposit';
        break;
      }
      ranges.push([index, index + match[0].length]);
      continue;
    }
    if (discountClaim) {
      if (
        cardChannel ||
        extendedToCard ||
        !discount?.offered ||
        discount.maxPercentPix === null ||
        percent > discount.maxPercentPix
      ) {
        violation = 'discount';
        break;
      }
      ranges.push([index, index + match[0].length]);
    }
  }

  if (!violation) {
    for (const match of normalized.matchAll(
      /(\d{1,2})\s*(?:x\b|vezes\b|parcelas?\b|presta[cç][oõ]es\b)|(?<word>um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte)\s+(?:x\b|vezes\b|parcelas?\b|presta[cç][oõ]es\b)/g,
    )) {
      const index = match.index ?? 0;
      const count = match.groups?.word
        ? installmentWordValues[match.groups.word]
        : Number(match[1]);
      if (count === undefined || count < 2) continue;
      // "duas vezes por semana" é frequência, não parcelamento.
      const near = window(index, match[0].length);
      if (/\b(?:por|ao)\s+(?:dia|semana|mes|ano|hora)\b/.test(near)) continue;
      if (
        !installments?.offered ||
        installments.maxInstallments === null ||
        count > installments.maxInstallments
      ) {
        violation = 'installments';
        break;
      }
      // "sem juros" só existe quando o dono configurou parcelamento sem juros.
      const withoutInterest =
        /\bsem\s+juros\b|\b(?:nao|não)\s+(?:paga|pagar|tem|ha|há|cobra|incide)\w*\s+(?:nenhum\s+|nada\s+de\s+)?juros\b|\bjuros\s+zero\b/.test(
          near,
        );
      const withInterestClaim = /\bcom\s+juros\b|\bjuros\s+de\b/.test(near);
      if (
        (withoutInterest && installments.withInterest !== false) ||
        (withInterestClaim && installments.withInterest !== true)
      ) {
        violation = 'installments';
        break;
      }
      // "3x de 100" é valor comercial: o guard de preço confere parcela × total.
      // "3x sem juros" é só condição e sai do texto antes da checagem de valor.
      const after = normalized.slice(index + match[0].length);
      if (!/^\s+de\s+(?:r\$\s*)?\d/.test(after)) {
        ranges.push([index, index + match[0].length]);
      }
    }
  }

  // Prometer ausência de juros sem dizer o número de parcelas também é uma
  // condição: só vale quando a política é sem juros.
  if (
    !violation &&
    installments?.withInterest !== false &&
    /\b(?:nao|não)\s+(?:paga|pagar|tem|ha|há|cobra|incide)\w*\s+(?:nenhum\s+|nada\s+de\s+)?juros\b|\bjuros\s+zero\b/.test(
      normalized,
    )
  ) {
    violation = 'installments';
  }

  if (violation) return { violation, approved: false, cleanedReply: replyText };
  if (ranges.length === 0) return { violation: null, approved: false, cleanedReply: replyText };

  let cleanedReply = '';
  let cursor = 0;
  for (const [start, end] of ranges.sort((left, right) => left[0] - right[0])) {
    cleanedReply += replyText.slice(cursor, start) + ' ';
    cursor = end;
  }
  cleanedReply += replyText.slice(cursor);
  return {
    violation: null,
    approved: true,
    // As palavras que acompanham o valor aprovado não são um novo valor.
    cleanedReply: cleanedReply.replace(/\b(?:desconto|parcelamento|parcelas?)\b/gi, ' '),
  };
}

/** A resposta prometeu condição fora da política: mensagem fixa + Pendência. */
export function commercialPolicyExceptionDecision(decision: SalesTurnDecision): SalesTurnDecision {
  return {
    ...decision,
    reply_parts: [HANDOFF_CUSTOMER_MESSAGES.CONDITION],
    proposed_action: 'HANDOFF',
    knowledge_status: 'SUFFICIENT',
    handoff: {
      requested: true,
      reason: 'Condição fora da política comercial',
      reason_code: 'COMMERCIAL_POLICY_EXCEPTION',
    },
    agendaAction: undefined,
  };
}

/**
 * Mensagem fixa de espera por assunto (#459). Uma cobrança do cliente sobre o
 * assunto em espera nunca é respondida pelo modelo: o backend envia este texto
 * uma vez a cada 30 minutos.
 */
export const PENDING_SUBJECT_WAITING_MESSAGES: Record<PendingSubject, string> = {
  orçamento: 'Ainda estou cuidando do seu orçamento, já te retorno!',
  condição: 'Ainda estou avaliando a condição que você pediu, já te retorno!',
  comprovante: 'Ainda estou conferindo seu comprovante, já te retorno!',
  atendimento: 'Ainda estou cuidando do seu pedido, já te retorno!',
  pergunta: 'Ainda estou cuidando do seu pedido, já te retorno!',
};

export function waitingMessageForSubject(subject: PendingSubject): string {
  return PENDING_SUBJECT_WAITING_MESSAGES[subject];
}

/**
 * Resumo organizado do orçamento para o dono, montado somente com os campos
 * estruturados do turno. O modelo não escreve este texto: nada é inferido.
 */
export function quoteRequestSummary(decision: SalesTurnDecision): string | null {
  const quote = decision.quote_request;
  if (!quote) return null;
  const parts = [quote.item.trim()];
  if (quote.quantity) parts.push(`quantidade ${quote.quantity.trim()}`);
  if (quote.measurements) parts.push(quote.measurements.trim());
  if (quote.photo_received) parts.push('foto enviada');
  if (quote.desired_date) parts.push(`para ${quote.desired_date.trim()}`);
  return [...new Set(parts.filter(Boolean))].join(' · ');
}

/** `true` quando o turno é a mensagem fixa de espera de algum assunto. */
export function isWaitingMessageReply(replyParts: readonly string[]): boolean {
  if (replyParts.length !== 1) return false;
  return Object.values(PENDING_SUBJECT_WAITING_MESSAGES).includes(replyParts[0]!);
}

/**
 * Palavras de uma mensagem que só confirma ou agradece o que a empresa já
 * respondeu ("Fica sim, obrigado!", "Ok, combinado", "Perfeito, valeu!").
 * Nenhuma delas pede algo novo, então nenhuma precisa de uma pessoa.
 */
const acknowledgementWords = new Set([
  'sim',
  'ok',
  'okay',
  'okey',
  'beleza',
  'blz',
  'combinado',
  'combinada',
  'combinamos',
  'perfeito',
  'perfeita',
  'certinho',
  'certo',
  'certa',
  'otimo',
  'otima',
  'excelente',
  'maravilha',
  'show',
  'top',
  'legal',
  'bacana',
  'joia',
  'tranquilo',
  'tranquila',
  'sossegado',
  'fechado',
  'bom',
  'boa',
  'tudo',
  'bem',
  'isso',
  'mesmo',
  'mesma',
  'claro',
  'de',
  'acordo',
  'ta',
  'valeu',
  'vlw',
  'flw',
  'falou',
  'obrigado',
  'obrigada',
  'agradeco',
  'agradecido',
  'agradecida',
  'muito',
  'demais',
  'fica',
  'fico',
  'ficamos',
  'no',
  'aguardo',
  'aguardando',
  'abraco',
  'ate',
  'logo',
  'qualquer',
  'coisa',
  'chama',
  'chamo',
  'por',
  'pela',
  'pelo',
  'ajuda',
  'atencao',
  'informacao',
  'informacoes',
  'retorno',
  'mensagem',
  'resposta',
  'nada',
  'disponha',
  'viu',
  'gente',
  'pessoal',
  'senhor',
  'senhora',
  'voce',
  'voces',
  'vc',
  'vcs',
  'ai',
  'entao',
  'ne',
  'a',
  'o',
  'e',
  'eu',
]);

/** Resposta curta e neutra a um reconhecimento: não confirma nem decide nada. */
export const ACKNOWLEDGEMENT_REPLY = 'Ótimo! Qualquer coisa, é só me chamar por aqui.';

/**
 * Palavras que fecham o assunto. Sem uma delas, "sim", "ok" e "beleza" podem
 * ser a resposta a uma pergunta e não um reconhecimento do que já foi
 * respondido (revisão de 11/12/2026).
 */
const closingAcknowledgementWords = new Set([
  'obrigado',
  'obrigada',
  'agradeco',
  'agradecido',
  'agradecida',
  'valeu',
  'vlw',
  'abraco',
  'falou',
  'flw',
  'disponha',
]);

/**
 * Mensagem que só agradece ou encerra o que já foi respondido. Ela nunca abre
 * Handoff: depois de o dono responder a remarcação pelo painel, "Fica sim,
 * obrigado!" recebeu de novo "Já deixei seu pedido com o responsável" e uma
 * Pendência repetida (jornada real r5 de 11/12/2026). Reconhecer não é pedir.
 *
 * Só um agradecimento ou fechamento conta: "Sim" e "Ok, aguardo" podem ser a
 * resposta a uma pergunta em aberto (revisão de 11/12/2026).
 */
export function isPlainAcknowledgement(text: string): boolean {
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  if (!normalized || normalized.includes('?') || /\d/u.test(normalized)) return false;
  const words = normalized.split(/[^\p{L}]+/u).filter(Boolean);
  return (
    words.length > 0 &&
    words.length <= 12 &&
    words.every((word) => acknowledgementWords.has(word)) &&
    words.some((word) => closingAcknowledgementWords.has(word))
  );
}

/** Última mensagem do cliente na conversa, com a mídia que veio nela. */
function lastInboundMessage(context: ContextPack): ContextPack['recent_messages'][number] | null {
  return (
    [...context.recent_messages].reverse().find((message) => message.direction === 'INBOUND') ??
    null
  );
}

/**
 * A empresa já respondeu o cliente antes deste turno? Um reconhecimento só
 * fecha uma conversa que teve resposta: a resposta do dono pelo painel (ou a
 * linha de Handoff da IA para o assunto em espera) vem antes do agradecimento.
 * Pergunta em aberto e primeiro contato continuam sem reconhecimento.
 */
export function answeredBeforeThisTurn(context: ContextPack): boolean {
  const inbound = lastInboundMessage(context);
  const index = inbound ? context.recent_messages.lastIndexOf(inbound) : -1;
  if (index <= 0) return false;
  return context.recent_messages
    .slice(0, index)
    .some((message) => message.direction === 'OUTBOUND');
}

/** O cliente mandou só um cumprimento neste turno (ver `greeting-turn.ts`). */
export function customerOnlyGreets(context: ContextPack): boolean {
  return isGreetingTurn(currentCustomerTurnText(context), context.session.reentry_after_idle);
}

/** Continuação neutra quando a resposta do modelo era só a saudação repetida. */
export const CONTINUATION_WITHOUT_GREETING_REPLY = 'Pode continuar, tô te ouvindo.';

/**
 * Só cláusula de saudação isolada sai: palavra de cumprimento, "seja
 * bem-vindo(a) …" até o fecho `.!?` ou até a primeira vírgula (o conteúdo
 * depois dela fica), ou "tudo bem" com fecho `.!?` ou no fim. "Tudo bem
 * se …" não é fechamento e fica intacto.
 */
const leadingGreetingPattern =
  /^\s*(?:(?:oi+|ol[aá]|alô|alo|bom\s+dia|boa\s+tarde|boa\s+noite|e\s+a[ií]|opa)(?!\p{L})[!?,.]*|seja\s+bem[-\s]?vind[oa](?!\p{L})(?:[^.!?,\n]*?(?:[.!?]+|,(?=\s|$))|(?:\s+de\s+(?:volta|novo)(?!\p{L}))?(?=\s*$))|tudo\s+bem(?!\p{L})(?:[.!?]+|(?=\s*$)))\s*/iu;
/**
 * Autoapresentação pura: uma frase sem vírgula, terminada em `.!?` ou no fim
 * da bolha. Com vírgula, a frase carrega outra cláusula ("…, posso seguir?")
 * e fica inteira.
 */
const leadingIntroductionPattern =
  /^\s*(?:(?:prazer|muito\s+prazer)(?!\p{L})[!.?,]*\s*)?(?:eu\s+)?(?:sou|aqui\s+[ée]|me\s+chamo)(?!\p{L})[^.,!?\n]*?\b(?:assistente|atendente|vendedor|consultor|virtual)(?!\p{L})[^.,!?\n]*?(?:[.!?]+|(?=\s*$))\s*/iu;

/** Cliente perguntando quem fala, se é robô/bot ou o nome da empresa. */
const identityQuestionPattern =
  /\bquem\s+(?:fala|e|eh|esta|atende|chama)\b|\bcom\s+quem\s+(?:eu\s+)?(?:falo|fala|estou\s+falando)\b|\bquem\s+e\s+(?:voce|vc)\b|\b(?:voce\s+)?e\s+(?:um\s+|uma\s+)?(?:robo|bot|maquina|humano|pessoa|assistente\s+virtual|inteligencia\s+artificial)\b|\bqual\s+(?:e\s+)?seu\s+nome\b|\bseu\s+nome\b|\bcomo\s+(?:voce\s+se\s+chama|e\s+(?:o\s+)?(?:seu\s+)?nome)\b|\b(?:qual|que)\s+(?:e\s+)?(?:o\s+)?nome\s+(?:da|dessa|desta)\s+empresa\b|\bnome\s+(?:da|dessa|desta)\s+empresa\b|\b(?:qual|que)\s+empresa\b|\bde\s+qual\s+empresa\b/u;

function customerAsksIdentity(context: ContextPack): boolean {
  const turn = currentCustomerTurnText(context)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  return identityQuestionPattern.test(turn);
}

/**
 * Tira a saudação isolada e, quando ela não responde a quem fala, a
 * autoapresentação pura do começo de uma bolha no meio da conversa ("Oi!
 * Tudo bem? Sobre o sofá…", "Seja bem-vindo! …"). O resto da bolha fica: só
 * a abertura repetida sai. Segmento com valor comercial nunca sai.
 */
function stripLeadingGreeting(text: string, keepIntroduction = false): string {
  let rest = text.trim();
  let stripped = false;
  for (;;) {
    const greeting = leadingGreetingPattern.exec(rest);
    if (greeting && !hasCommercialValue(greeting[0])) {
      rest = rest.slice(greeting[0].length).trim();
      stripped = true;
      continue;
    }
    if (keepIntroduction) break;
    const introduction = leadingIntroductionPattern.exec(rest);
    if (introduction && !hasCommercialValue(introduction[0])) {
      rest = rest.slice(introduction[0].length).trim();
      stripped = true;
      continue;
    }
    break;
  }
  return stripped ? rest.replace(/^./, (char) => char.toUpperCase()) : text;
}

/**
 * Depois da primeira resposta, a IA nunca cumprimenta nem se apresenta de
 * novo (observação do dono em conversas reais). Vale para qualquer turno no
 * meio da conversa — depois de trocas, de uma pausa, de uma pendência em
 * espera ou de uma resposta do dono — porque `answeredBeforeThisTurn` só
 * olha se a empresa já respondeu antes da última mensagem do cliente. A
 * exceção é o cliente que manda só um cumprimento: ele recebe outro de volta.
 */
function withoutRepeatedGreeting(replyParts: readonly string[], context: ContextPack): string[] {
  if (!answeredBeforeThisTurn(context) || customerOnlyGreets(context)) return [...replyParts];
  const keepIntroduction = customerAsksIdentity(context);
  const cleaned = replyParts
    .map((part) => stripLeadingGreeting(part, keepIntroduction).trim())
    .filter(Boolean);
  return cleaned.length > 0 ? cleaned : [CONTINUATION_WITHOUT_GREETING_REPLY];
}

/** Corta um texto de cliente em uma linha e no limite, sem reticências. */
function shortCustomerLine(value: string, maxChars: number): string {
  const cleaned = value.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  const cut = cleaned.slice(0, maxChars);
  const boundary = cut.lastIndexOf(' ');
  return (boundary > 0 ? cut.slice(0, boundary) : cut).trim();
}

/** Frases verbais iniciais do resumo que a recusa reconstrói como "trabalha com <ramo>". */
const DECLINE_BRANCH_LEAD_PATTERNS: readonly RegExp[] = [
  /^(?:atua|trabalha)\s+(?:no\s+ramo|na\s+área|no\s+setor)\s+(?:de|da|do|das|dos)(?:\s+|$)/i,
  /^é\s+(?:uma?\s+)?(?:empresa\s+)?(?:de|em|com|na|no|da|do)(?:\s+|$)/i,
  /^presta\s+serviços?\s+(?:de|em|com|na|no|para)(?:\s+|$)/i,
  /^(?:atua|trabalha)\s+(?:em|com|na|no|para)(?:\s+|$)/i,
  /^(?:uma?\s+)?empresa\s+(?:de|em)(?:\s+|$)/i,
  /^especializad[ao]\s+(?:em|na|no)(?:\s+|$)/i,
  /^focad[ao]\s+(?:em|na|no)(?:\s+|$)/i,
  /^(?:(?:é|e)(?=[\s,;:—]|$)|(?:atua|trabalha|oferece|presta|realiza|vende|executa)(?![\p{L}\p{N}_]))\s*/iu,
];

/** Tira as frases verbais do começo, com ou sem o nome da empresa antes delas. */
function stripLeadingDeclineVerbPhrase(sentence: string): string {
  let rest = sentence.replace(/^[\s:,—-]+/, '').trim();
  for (let round = 0; round < 4; round += 1) {
    const subject = rest
      .replace(
        /^(?:a|o)\s+[^\s,;:]{1,30}\s+(?=(?:atua|trabalha|é|oferece|presta)(?![\p{L}\p{N}_]))/iu,
        '',
      )
      .replace(
        /^(?:[A-ZÀ-Þ][^\s,;:]*\s+){1,5}(?=(?:atua|trabalha|é|oferece|presta)(?![\p{L}\p{N}_]))/u,
        '',
      )
      .trim();
    if (subject !== rest) {
      rest = subject;
      continue;
    }
    const matched = DECLINE_BRANCH_LEAD_PATTERNS.map((pattern) => rest.replace(pattern, ''));
    const next = matched.find((candidate) => candidate !== rest);
    if (next === undefined) break;
    rest = next.replace(/^[\s:,—-]+/, '').trim();
  }
  return rest.trim();
}

const DECLINE_TRAILING_WORDS = new Set([
  'e',
  'ou',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'em',
  'na',
  'no',
  'nas',
  'nos',
  'com',
  'para',
  'por',
  'a',
  'o',
  'as',
  'os',
  'um',
  'uma',
  'ao',
  'aos',
  'à',
  'às',
  'que',
  'também',
  'é',
  'são',
  'está',
  'estão',
  'oferece',
  'presta',
  'atua',
  'trabalha',
  'realiza',
  'vende',
  'executa',
]);

/** Índice do primeiro "(" sem ")" correspondente, ou -1 quando está tudo fechado. */
function firstUnclosedParenIndex(value: string): number {
  const open: number[] = [];
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === '(') open.push(index);
    else if (value[index] === ')' && open.length > 0) open.pop();
  }
  return open[0] ?? -1;
}

/** Tira pontuação e palavra de ligação penduradas no fim, para o ponto final fechar a frase. */
function cleanDeclineBranchEnd(value: string): string {
  let rest = value.trim();
  for (;;) {
    // A pontuação final sai, mas um ")" que fecha um "(" do ramo fica: tirá-lo
    // deixaria o parêntese aberto pendurado na frase.
    for (;;) {
      rest = rest.trim();
      const last = rest.charAt(rest.length - 1);
      if (!last || !/[\s,;:.\-—–!?…)\]}>"'»]/u.test(last)) break;
      if (last === ')') {
        const opens = rest.split('(').length - 1;
        const closes = rest.split(')').length - 1;
        if (opens >= closes) break;
      }
      rest = rest.slice(0, -1);
    }
    rest = rest.trim();
    const unclosed = firstUnclosedParenIndex(rest);
    if (unclosed >= 0) {
      rest = rest.slice(0, unclosed).trim();
      continue;
    }
    const lastWord = /([^\s]+)$/u.exec(rest);
    if (lastWord && DECLINE_TRAILING_WORDS.has(lastWord[1]!.toLowerCase())) {
      rest = rest.slice(0, lastWord.index).trim();
      continue;
    }
    return rest;
  }
}

/**
 * Encurta o ramo no orçamento da recusa: corta antes de uma segunda cláusula
 * verbal ("… e oferece …") quando ela existe; senão, na última palavra inteira.
 */
function shortDeclineBranch(branch: string, budget: number): string {
  const cleaned = cleanDeclineBranchEnd(branch);
  if (!cleaned) return '';
  if (cleaned.length <= budget) return cleaned;
  const beforeVerbClause =
    /\s+(?:e\s+)?(?:oferece|presta|atua|trabalha|realiza|vende|executa)(?![\p{L}\p{N}_])/iu.exec(
      cleaned,
    );
  if (beforeVerbClause) {
    const clause = cleanDeclineBranchEnd(cleaned.slice(0, beforeVerbClause.index));
    if (clause.length >= 10 && clause.length <= budget) return clause;
  }
  return cleanDeclineBranchEnd(shortCustomerLine(cleaned, budget));
}

/**
 * Ramo curto da empresa para a recusa fora do escopo: a primeira frase do
 * `businessSummary` do Context Pack, sem preço nem a repetição do nome.
 * Sem resumo utilizável, `null` e a recusa fica só com o nome da empresa.
 */
function businessBranchForDecline(context: ContextPack): string | null {
  const summary = context.company_configuration?.businessSummary?.trim();
  if (!summary) return null;
  let sentence = (summary.replace(/\s+/g, ' ').trim().split(/\.\s+/)[0] ?? '')
    .replace(/\.$/, '')
    .trim();
  if (!sentence || /r\$|%/i.test(sentence)) return null;
  const name = context.tenant.name.trim();
  if (name) {
    const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const namedStart = new RegExp(`^(?:a|o)\\s+${escapedName}(?![\\p{L}\\p{N}_])`, 'iu');
    const startsWithName =
      sentence.toLowerCase().startsWith(name.toLowerCase()) || namedStart.test(sentence);
    if (startsWithName) {
      sentence = sentence
        .replace(namedStart, '')
        .replace(new RegExp(`^${escapedName}`, 'i'), '')
        .trim();
    }
  }
  sentence = stripLeadingDeclineVerbPhrase(sentence);
  if (!sentence.replace(/[^\p{L}\p{N}]/gu, '')) return null;
  // "Consultoria..." vira "consultoria...", mas sigla ("EPI...") fica intacta.
  return /^[A-ZÀ-Þ]{2}/u.test(sentence)
    ? sentence
    : sentence.charAt(0).toLowerCase() + sentence.slice(1);
}

/**
 * Recusa curta do turno fora do escopo quando o modelo não devolveu uma fala
 * utilizável (vazia ou com promessa de retorno): diz que a empresa não faz o
 * pedido, em uma cláusula o que ela faz e oferece ajuda nessa área. Sem
 * saudação, para não brigar com a guarda de saudação repetida.
 */
export function outOfScopeDeclineReplyParts(context: ContextPack): string[] {
  const offer = 'Posso te ajudar com algo nessa área?';
  const name = shortCustomerLine(context.tenant.name ?? '', 60);
  const branch = businessBranchForDecline(context);
  let decline: string;
  if (name && branch) {
    const prefix = `Esse serviço a gente não faz por aqui. A ${name} trabalha com `;
    const budget = 140 - prefix.length - 1;
    const shortBranch = budget >= 10 ? shortDeclineBranch(branch, budget) : '';
    decline = shortBranch ? `${prefix}${shortBranch}.` : `Esse serviço a ${name} não faz.`;
  } else if (name) {
    decline = `Esse serviço a ${name} não faz.`;
  } else {
    decline = 'Esse serviço a gente não faz por aqui.';
  }
  const joined = `${decline} ${offer}`;
  return joined.length <= 140 ? [joined] : [decline, offer];
}

const SCOPE_STOP_WORDS = new Set([
  'a',
  'o',
  'as',
  'os',
  'de',
  'da',
  'do',
  'das',
  'dos',
  'e',
  'em',
  'na',
  'no',
  'nas',
  'nos',
  'para',
  'com',
  'por',
  'um',
  'uma',
]);

function normalizeScopeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scopeTokens(value: string): Set<string> {
  return new Set(
    normalizeScopeText(value)
      .split(' ')
      .filter((word) => word.length >= 3 && !SCOPE_STOP_WORDS.has(word)),
  );
}

/** Casa por frase contida ou por todas as palavras do nome mais curto, sem acento/caixa. */
function scopeTextMatches(text: string, name: string): boolean {
  const haystack = normalizeScopeText(text);
  const needle = normalizeScopeText(name);
  if (haystack.length < 4 || needle.length < 4) return false;
  if (` ${haystack} `.includes(` ${needle} `) || ` ${needle} `.includes(` ${haystack} `)) {
    return true;
  }
  const hayTokens = scopeTokens(text);
  const needleTokens = scopeTokens(name);
  if (hayTokens.size === 0 || needleTokens.size === 0) return false;
  return (
    [...needleTokens].every((token) => hayTokens.has(token)) ||
    [...hayTokens].every((token) => needleTokens.has(token))
  );
}

function playbookServiceNames(runtimeContent: string): string[] {
  const names: string[] = [];
  let inServices = false;
  for (const rawLine of runtimeContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+)$/.exec(line)?.[1]?.trim();
    if (heading) {
      names.push(heading);
      inServices = /(servic|ofert|produt)/.test(normalizeScopeText(heading));
      continue;
    }
    const item = /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(line)?.[1]?.trim().replace(/\*\*/g, '');
    if (item) {
      names.push(item);
      continue;
    }
    if (inServices) names.push(line.replace(/\*\*/g, ''));
  }
  return names;
}

function playbookScopeMatches(texts: readonly string[], context: ContextPack): boolean {
  const runtime = context.playbook.runtime_content ?? '';
  if (!runtime.trim()) return false;
  const normalizedPlaybook = normalizeScopeText(runtime);
  const playbookTokens = scopeTokens(runtime);
  const names = playbookServiceNames(runtime);
  for (const text of texts) {
    const normalized = normalizeScopeText(text);
    if (normalized.length < 4) continue;
    if (` ${normalizedPlaybook} `.includes(` ${normalized} `)) return true;
    const tokens = scopeTokens(text);
    if (tokens.size > 0 && [...tokens].every((token) => playbookTokens.has(token))) return true;
    if (names.some((name) => scopeTextMatches(text, name))) return true;
  }
  return false;
}

/** Mesmo escopo do orçamento já enviado/aprovado, pela régua de `sentQuoteRepeatReply`. */
function sentQuoteScopeMatches(
  quoteItem: string | null | undefined,
  context: ContextPack,
): boolean {
  const quote = usableApprovedQuote(context);
  if (!quote) return false;
  const customerText = currentCustomerTurnText(context);
  if (customerCountDiffers(customerText, quantityFromText(quote.quantity))) return false;
  if (quote.item && quoteItem && sameQuoteItem(quoteItem, quote.item)) return true;
  if (quote.item && scopeTextMatches(customerText, quote.item)) return true;
  if (quote.item && quoteItem && scopeTextMatches(quoteItem, quote.item)) return true;
  return false;
}

type OutOfScopeIgnoredReason =
  'non_quote_handoff' | 'sent_quote_scope' | 'catalog_or_playbook_match';

/**
 * A marca do modelo não suprime sozinha um pedido legítimo: Handoff por motivo
 * que não é orçamento, escopo já orçado/enviado ou item do catálogo/Playbook
 * publicado voltam ao caminho normal; o resto segue para a recusa.
 */
function outOfScopeIgnoredReason(
  input: {
    handoffRequested?: unknown;
    handoffReasonCode?: unknown;
    proposedAction?: unknown;
    quoteItem?: unknown;
  },
  context: ContextPack,
): OutOfScopeIgnoredReason | null {
  const reasonCode =
    typeof input.handoffReasonCode === 'string' ? input.handoffReasonCode.trim() : '';
  const activeHandoff = input.handoffRequested === true || input.proposedAction === 'HANDOFF';
  if (activeHandoff && reasonCode && reasonCode !== 'UNCATALOGUED_QUOTE') {
    return 'non_quote_handoff';
  }
  const quoteItem = typeof input.quoteItem === 'string' ? input.quoteItem : null;
  if (sentQuoteScopeMatches(quoteItem, context)) return 'sent_quote_scope';
  const texts = [quoteItem ?? '', currentCustomerTurnText(context)].filter(Boolean);
  const catalogNames = [
    ...(context.approved_catalog ?? []).map((entry) => entry.name),
    ...(context.agenda?.services ?? []).map((service) => service.name),
  ];
  if (catalogNames.some((name) => texts.some((text) => scopeTextMatches(text, name)))) {
    return 'catalog_or_playbook_match';
  }
  if (playbookScopeMatches(texts, context)) return 'catalog_or_playbook_match';
  return null;
}

/** Turno fora do escopo: só resposta, sem pendência, sem mudar a Etapa. */
function withOutOfScopeDecline(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  const replyText = decision.reply_parts.join(' ').trim();
  const normalized = replyText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const normalizedKey = normalized.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const greetingOnly =
    decision.reply_parts.length > 0 &&
    decision.reply_parts.every((part) => !stripLeadingGreeting(part).trim());
  const needsDeclineFallback =
    !replyText ||
    waitingPromisePattern.test(normalized) ||
    normalizedKey === 'pode continuar to te ouvindo' ||
    greetingOnly;
  const currentStage = AI_CONTACT_STAGES.find((stage) => stage === context.contact.stage);
  return {
    ...decision,
    reply_parts: needsDeclineFallback ? outOfScopeDeclineReplyParts(context) : decision.reply_parts,
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    handoff: { requested: false, reason: null, reason_code: null },
    quote_request: null,
    agendaAction: undefined,
    missing_required_fields: [],
    ...(currentStage ? { contact_stage: currentStage } : { contact_stage: undefined }),
  };
}

/** Troca a resposta pela espera fixa e impede nova Pendência neste turno. */
function withWaitingReply(decision: SalesTurnDecision, text: string): SalesTurnDecision {
  return {
    ...decision,
    reply_parts: [text],
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    agendaAction: undefined,
  };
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
    .replace(/\bconfigura[cç][aã]o que (?:eu )?tenho\b/gi, 'informação que eu tenho')
    .replace(/\bhandoff\b/gi, 'atendimento humano')
    .replace(/\blead\b/gi, 'cliente')
    .replace(/\bpr[oó]xima a[cç][aã]o\b/gi, 'próximo passo')
    .replace(/\bqualifica[cç][aã]o\b/gi, 'atendimento')
    .replace(/[—–]/g, ',')
    .replace(/(?<!\d):(?!\d)(?=[^?]*\?)/g, ',')
    .replace(/^./, (char) => char.toUpperCase());
}

function rebalanceReplyParts(decision: SalesTurnDecision): SalesTurnDecision {
  const cleanedParts = joinBrokenSentences(
    decision.reply_parts.map((part) => part.trim()).filter(Boolean),
  );
  const replyText = joinSentences(cleanedParts);
  if (!replyText) return decision;
  if (replyText.length > MAX_REPLY_TOTAL_CHARS) return { ...decision, reply_parts: cleanedParts };

  if (decision.proposed_action === 'HANDOFF') {
    return {
      ...decision,
      reply_parts: replyText.length <= MAX_REPLY_PART_CHARS ? [replyText] : cleanedParts,
    };
  }

  if (cleanedParts.length === 3) {
    const first = cleanedParts[0]!.replace(/\.$/, '');
    const second = joinSentences(cleanedParts.slice(1)).replace(/\.$/, '');
    if (first.length <= MAX_REPLY_PART_CHARS && second.length <= MAX_REPLY_PART_CHARS) {
      return { ...decision, reply_parts: [first, second] };
    }
  }

  const needsRebalance =
    cleanedParts.length > 2 || cleanedParts.some((part) => part.length > MAX_REPLY_PART_CHARS);
  return {
    ...decision,
    reply_parts: needsRebalance
      ? wholeSentenceBubbles(cleanedParts, MAX_REPLY_PART_CHARS)
      : cleanedParts,
  };
}

/** Falas fixas de espera: o turno que repete o valor não as envia junto. */
const fixedWaitingTexts = [
  ...Object.values(HANDOFF_CUSTOMER_MESSAGES),
  ...Object.values(PENDING_SUBJECT_WAITING_MESSAGES),
];

/** Tira de um texto a fala fixa de espera ("Um momento, vou avaliar..."). */
function withoutFixedWaitingText(text: string): string {
  let cleaned = text;
  for (const fixed of fixedWaitingTexts) {
    const escaped = fixed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned.replace(new RegExp(escaped, 'giu'), ' ');
  }
  return cleaned.replace(/\s+/g, ' ').trim();
}

/**
 * Parte da resposta do modelo que pode sair junto de uma fala do backend: não
 * fala de valor, pagamento, prazo ou condição por conta própria. Uma parte com
 * valor comercial é descartada inteira, nunca enviada.
 */
function guardedReplyText(part: string, context: ContextPack): string | null {
  const text = withoutFixedWaitingText(part);
  if (!text) return null;
  if (hasCommercialValue(text)) return null;
  const commercial = commercialReplyValues(text, context);
  if (commercial.policy.violation) return null;
  if (commercial.values && !commercial.values.authorized) return null;
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (unauthorizedPaymentConfirmation.test(normalized)) return null;
  if (unsupportedCommitment.test(normalized)) return null;
  if (statesPixData(text, context) || grantsCondition(text, context)) return null;
  if (internalDecisionFieldPattern.test(text)) return null;
  // Promessa de verificar, retornar ou abrir outro orçamento faria o cliente
  // esperar por um retorno que o turno não dá; prazo, disponibilidade e
  // condição sem fonte ficam de fora junto (AGENTS.md).
  if (waitingPromisePattern.test(normalized)) return null;
  if (unsupportedRepeatTurnCommitment.test(normalized)) return null;
  if (
    (context.open_pendencies?.length ?? 0) > 0 &&
    pendingSubjectDecisionPattern.test(normalized)
  ) {
    return null;
  }
  if (offersUnavailableTime(text, context)) return null;
  return text;
}

/**
 * Resposta do turno que repete o orçamento enviado: a linha do valor do dono e,
 * logo depois, o que o modelo respondeu às outras perguntas do mesmo turno. As
 * partes que sobram passam pelas mesmas travas de conteúdo antes de sair.
 */
function sentQuoteRepeatReplyParts(
  replyParts: readonly string[],
  repeatedSentQuote: string,
  context: ContextPack,
): string[] {
  const followUps = replyParts
    .map((part) => guardedReplyText(softenColdTechnicalLanguage(part), context))
    .filter((part): part is string => part !== null);
  return followUps.length > 0 ? [repeatedSentQuote, followUps.join(' ')] : [repeatedSentQuote];
}

function repairStyleDeterministically(decision: SalesTurnDecision): SalesTurnDecision {
  const softened = {
    ...decision,
    reply_parts: decision.reply_parts.map(softenColdTechnicalLanguage),
  };
  // Um Handoff fechado usa a mensagem fixa do motivo; os estilos são reparados
  // e enviados, nunca viram aviso genérico.
  const closedMessage = handoffCustomerMessage(decision.handoff.reason_code);
  if (softened.proposed_action === 'HANDOFF' && closedMessage) {
    return { ...softened, reply_parts: [closedMessage] };
  }
  // Conhecimento bloqueante é a pergunta que a IA não sabe responder.
  if (softened.proposed_action === 'HANDOFF' && decision.knowledge_status !== 'SUFFICIENT') {
    return { ...softened, reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUESTION] };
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

/**
 * Política comercial e valores da resposta, na ordem das travas: a política
 * sai do texto primeiro (as condições aprovadas do orçamento não contam como
 * pedido de condição) e cada valor que sobra precisa de uma fonte aprovada.
 * `values` é `null` quando a resposta não cita valor comercial.
 */
function commercialReplyValues(
  replyText: string,
  context: ContextPack,
): {
  policy: ReturnType<typeof analyzeCommercialPolicyReply>;
  values: CommercialValueCheck | null;
} {
  const policy = analyzeCommercialPolicyReply(
    withoutApprovedQuoteConditions(replyText, context),
    context.commercial_policy,
  );
  const values =
    policy.violation || !hasCommercialValue(policy.cleanedReply)
      ? null
      : checkCommercialValues(policy.cleanedReply, context, policy.approved);
  return { policy, values };
}

/** A fala concede, mesmo sem número, a condição que espera o dono. */
function grantsCondition(replyText: string, context: ContextPack): boolean {
  return grantsHeldCondition(
    replyText,
    context,
    (text) => commercialReplyValues(text, context).policy.violation !== null,
  );
}

/** Contagens da checagem de valores para o log, sem nenhum valor ou texto. */
function priceCheckLogFields(check: CommercialValueCheck): Record<string, unknown> {
  return {
    priceCheck: {
      values: check.values,
      fromQuote: check.fromQuote,
      fromCatalog: check.fromCatalog,
      unauthorized: check.unauthorized,
      residue: check.residue,
      forms: check.forms,
    },
  };
}

/**
 * Corta um texto no limite da última palavra antes de `limit` e marca o corte
 * com "…". Um campo limitado nunca recusa o turno: recusar custaria um fallback
 * ou uma segunda chamada ao modelo.
 */
function truncateAtWordBoundary(value: string, limit: number): string {
  if (value.length <= limit) return value;
  const head = value.slice(0, Math.max(1, limit - 1));
  const next = value.charAt(head.length);
  const midWord = next !== '' && !/[\s.,;:!?)]/u.test(next);
  const boundary = midWord ? head.search(/\s+\S*$/u) : -1;
  const cut = boundary > 0 ? head.slice(0, boundary) : head;
  return `${cut.trimEnd()}…`;
}

function clampTextField(record: Record<string, unknown>, key: string, limit: number): void {
  const value = record[key];
  if (typeof value === 'string') record[key] = truncateAtWordBoundary(value, limit);
}

function clampTextItems(record: Record<string, unknown>, key: string, limit: number): void {
  const items = record[key];
  if (!Array.isArray(items)) return;
  record[key] = items.map((item) =>
    typeof item === 'string' ? truncateAtWordBoundary(item, limit) : item,
  );
}

function clampKeyValueValues(record: Record<string, unknown>, key: string, limit: number): void {
  const items = record[key];
  if (!Array.isArray(items)) return;
  record[key] = items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const entry = { ...(item as Record<string, unknown>) };
    clampTextField(entry, 'value', limit);
    return entry;
  });
}

/** Cópia editável do objeto aninhado, ou `null` quando o campo não é objeto. */
function clampObjectField(
  record: Record<string, unknown>,
  key: string,
): Record<string, unknown> | null {
  const value = record[key];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const copy = { ...(value as Record<string, unknown>) };
  record[key] = copy;
  return copy;
}

/**
 * Aplica os limites de `DECISION_TEXT_LIMIT` nos textos livres da decisão antes
 * do parse. O schema informa o limite ao modelo, mas nem todo provedor de
 * structured output aplica `maxLength`; o backend trunca o excesso em vez de
 * recusar o turno.
 */
export function clampDecisionTextFields(input: unknown): unknown {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const decision = { ...(input as Record<string, unknown>) };
  clampTextField(decision, 'intent', DECISION_TEXT_LIMIT.LABEL);
  clampTextField(decision, 'commercial_stage', DECISION_TEXT_LIMIT.LABEL);
  clampTextField(decision, 'classification_reason', DECISION_TEXT_LIMIT.LABEL);
  clampTextField(decision, 'objection', DECISION_TEXT_LIMIT.LABEL);
  clampTextField(decision, 'next_best_action', DECISION_TEXT_LIMIT.LABEL);
  clampTextItems(decision, 'signals', DECISION_TEXT_LIMIT.LABEL);
  clampTextItems(decision, 'media_observations', DECISION_TEXT_LIMIT.NOTE);
  clampTextItems(decision, 'missing_required_fields', DECISION_TEXT_LIMIT.LABEL);
  clampTextItems(decision, 'knowledge_sources_used', DECISION_TEXT_LIMIT.NOTE);
  clampKeyValueValues(decision, 'facts_learned', DECISION_TEXT_LIMIT.NOTE);
  clampKeyValueValues(decision, 'memory_updates', DECISION_TEXT_LIMIT.NOTE);
  clampKeyValueValues(decision, 'opportunity_updates', DECISION_TEXT_LIMIT.NOTE);
  const handoff = clampObjectField(decision, 'handoff');
  if (handoff) clampTextField(handoff, 'reason', DECISION_TEXT_LIMIT.LABEL);
  const quoteRequest = clampObjectField(decision, 'quote_request');
  if (quoteRequest) clampTextField(quoteRequest, 'item', DECISION_TEXT_LIMIT.LABEL);
  return decision;
}

/** Chaves que o schema estrito conhece em cada nível da decisão. */
const DECISION_KEYS = Object.keys(salesTurnDecisionSchema.shape);
const QUOTE_REQUEST_KEYS = Object.keys(quoteRequestSchema.shape);
const HANDOFF_KEYS = ['requested', 'reason', 'reason_code'] as const;
const AGENDA_ACTION_KEYS: Record<string, readonly string[]> = {
  reserve: ['type', 'catalogItemId', 'slotStart'],
  cancel: ['type'],
  reschedule: ['type', 'catalogItemId', 'slotStart'],
};

/**
 * Máximo de itens de cada lista da decisão, o mesmo de `contracts.ts`. O
 * excesso é cortado antes do parse em vez de recusar o turno.
 */
const DECISION_ARRAY_LIMITS = {
  reply_parts: 3,
  signals: 12,
  facts_learned: 20,
  media_observations: 20,
  knowledge_sources_used: 20,
  missing_required_fields: 20,
  memory_updates: 20,
  opportunity_updates: 20,
} as const;

function isDecisionRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Cópia com só as chaves que o schema estrito conhece. */
function keepKnownKeys(value: unknown, keys: readonly string[]): unknown {
  if (!isDecisionRecord(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of keys) {
    if (Object.hasOwn(value, key)) copy[key] = value[key];
  }
  return copy;
}

/**
 * Texto fixo de um Handoff fechado quando o modelo não devolveu resposta. É a
 * mesma mensagem que `repairStyleDeterministically` escolhe para o motivo: o
 * backend nunca compõe texto novo, só repete a fala aprovada do motivo (ou a de
 * pergunta sem resposta).
 */
function handoffFixedReply(reasonCode: unknown): string {
  const closedMessage = typeof reasonCode === 'string' ? handoffCustomerMessage(reasonCode) : null;
  return closedMessage ?? HANDOFF_CUSTOMER_MESSAGES.QUESTION;
}

/**
 * Motivo fechado conhecido pelo texto fixo ao cliente, ou `null` quando o
 * motivo está ausente ou fora da lista. Sem motivo fechado não existe fala
 * aprovada para repor: o turno continua sendo recusado pelo schema estrito.
 */
function closedHandoffReplyReason(decision: Record<string, unknown>): string | null {
  const handoff = decision.handoff;
  if (!isDecisionRecord(handoff) || typeof handoff.reason_code !== 'string') return null;
  return handoffCustomerMessage(handoff.reason_code) === null ? null : handoff.reason_code;
}

/** `reply_parts` presente e utilizável: lista não vazia de textos. */
function hasUsableReplyParts(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((part) => typeof part === 'string' && part.trim().length > 0)
  );
}

/**
 * Ponto de corte de uma bolha longa: fim de frase, senão espaço, senão o
 * próprio limite. Sempre avança pelo menos um caractere.
 */
function replyPartCut(text: string, limit: number): number {
  const head = text.slice(0, limit);
  const sentence = Math.max(...['. ', '? ', '! '].map((boundary) => head.lastIndexOf(boundary)));
  if (sentence >= 0) return sentence + 1;
  const space = head.lastIndexOf(' ');
  return space > 0 ? space : limit;
}

/** Divide um texto acima do limite em bolhas inteiras, sem perder o conteúdo. */
function splitReplyPart(text: string, limit: number): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const cut = replyPartCut(rest, limit);
    const head = rest.slice(0, cut).trim();
    if (head) chunks.push(head);
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * Ajusta `reply_parts` ao schema estrito antes do parse. O schema do modelo não
 * repete `maxLength`/`maxItems` para a Eve não descartar o `final_output`
 * inteiro por causa de uma bolha; a normalização é do backend: qualquer formato
 * com texto (`reply-shape.ts`) vira lista de textos, item vazio é descartado,
 * bolha acima do limite é dividida e o excesso de bolhas é cortado na palavra.
 * Sem `reply_parts`, vale a fala que o modelo escreveu com outro nome na raiz.
 * Nada disso inventa conteúdo: só reduz o que veio do modelo ao formato aceito.
 */
function normalizeReplyParts(
  decision: Record<string, unknown>,
  raw: Record<string, unknown>,
): void {
  const written = replyTexts(decision.reply_parts);
  const texts = written.length > 0 ? written : aliasedReplyTexts(raw);
  // `ends` marca o último pedaço de cada texto do modelo: só ali cabe um ponto
  // ao juntar o excedente, nunca no meio de um texto longo dividido.
  const pieces = texts.flatMap((text) =>
    splitReplyPart(text, REPLY_PART_LIMIT).map((part, index, all) => ({
      part,
      ends: index === all.length - 1,
    })),
  );
  const parts = pieces.map(({ part }) => part);
  if (parts.length === 0) {
    delete decision.reply_parts;
    return;
  }
  if (parts.length > REPLY_PARTS_LIMIT) {
    // O excedente continua no começo da última bolha; só o fim do texto é cortado.
    const rest = pieces.slice(REPLY_PARTS_LIMIT - 1);
    parts.splice(
      REPLY_PARTS_LIMIT - 1,
      parts.length,
      truncateAtWordBoundary(
        rest
          .map(({ part, ends }, index) =>
            ends && index < rest.length - 1 && /[\p{L}\p{N})]$/u.test(part) ? `${part}.` : part,
          )
          .join(' '),
        REPLY_PART_LIMIT,
      ),
    );
  }
  decision.reply_parts = parts;
}

/**
 * `true` quando a decisão traz um motivo fechado de Handoff e o modelo não
 * devolveu uma resposta utilizável. A Eve descarta em silêncio o `final_output`
 * que viola o schema e a sessão aceita uma única chamada; sem esta reposição o
 * turno terminaria sem decisão. Vale para qualquer `proposed_action`: o modelo
 * pode pedir `HANDOFF`, `REQUEST_QUOTE` ou só marcar `handoff.requested`, e o
 * motivo fechado é o que autoriza repetir a fala aprovada. Qualquer outra
 * decisão sem resposta continua sendo recusada pelo schema estrito.
 */
function needsFixedHandoffReply(decision: Record<string, unknown>): boolean {
  if (closedHandoffReplyReason(decision) === null) return false;
  return !hasUsableReplyParts(decision.reply_parts);
}

/**
 * Handoff fechado sem fala do modelo: o cliente recebe a mensagem fixa do
 * motivo e o dono, a Pendência. Só o motivo é logado, nunca o texto do cliente.
 */
function applyFixedHandoffReply(decision: Record<string, unknown>): void {
  const reasonCode = closedHandoffReplyReason(decision);
  decision.reply_parts = [handoffFixedReply(reasonCode)];
  // A fala fixa é um Handoff de verdade: sem `requested` e sem a ação, o
  // cliente ouviria o aviso e o dono nunca saberia do assunto.
  decision.handoff = {
    ...(decision.handoff as Record<string, unknown>),
    requested: true,
  };
  // O orçamento fora do catálogo continua `REQUEST_QUOTE`: o worker abre o
  // pedido do dono por esse caminho, com a ação estruturada.
  const keepsQuoteRequest =
    decision.proposed_action === 'REQUEST_QUOTE' && reasonCode === 'UNCATALOGUED_QUOTE';
  if (!keepsQuoteRequest) decision.proposed_action = 'HANDOFF';
  console.warn(
    JSON.stringify({
      event: 'sales_decision_handoff_reply_filled',
      reason_code: reasonCode,
    }),
  );
}

/**
 * Template de agenda para a decisão sem `reply_parts` (issue Q2, produção de
 * 09/12/2026). Vale a `agendaAction` do modelo quando ela casa com a oferta do
 * turno; sem ação, vale o horário oferecido que o cliente escolheu na mensagem
 * (`customerSlotChoice`). O texto é o template da reserva, com preço do
 * catálogo e chave Pix do Context Pack; o worker reserva pela mesma validação
 * e troca o texto pelo template do resultado. Devolve `false` sem escolha
 * determinística: uma ação fora da oferta nunca vira promessa.
 */
function fillAgendaReply(decision: Record<string, unknown>, context: ContextPack): boolean {
  if (!context.agenda) return false;
  let source = 'agenda_action';
  let parts = agendaActionReplyParts(context.agenda, decision.agendaAction);
  // A escolha deduzida do texto nunca passa por cima de um pedido de orçamento
  // do modelo: `REQUEST_QUOTE` segue para o orçamento fora do catálogo.
  if (
    !parts &&
    decision.proposed_action !== 'REQUEST_QUOTE' &&
    (decision.agendaAction === undefined || decision.agendaAction === null)
  ) {
    const choice = customerSlotChoice(context);
    parts = choice ? agendaActionReplyParts(context.agenda, choice) : null;
    if (parts) {
      decision.agendaAction = choice;
      source = 'customer_slot_choice';
    }
  }
  if (!parts) return false;
  decision.reply_parts = parts;
  // O horário oferecido já tem preço publicado: nem orçamento nem Handoff sem
  // motivo fechado cabem neste turno. Um Handoff com motivo fechado nunca é
  // desfeito aqui: só a resposta é preenchida e o dono continua avisado.
  if (closedHandoffReplyReason(decision) === null) {
    decision.proposed_action = 'REPLY_ONLY';
    decision.handoff = { requested: false, reason: null, reason_code: null };
  }
  console.warn(JSON.stringify({ event: 'sales_decision_reply_filled', source }));
  return true;
}

/**
 * `REQUEST_QUOTE` sem `reply_parts` (smoke de 09/12/2026): o backend não tem
 * fala do modelo para pedir dado nem para explicar o valor. O turno vira o
 * orçamento fora do catálogo: a fala fixa do motivo `UNCATALOGUED_QUOTE`, o
 * pedido na fila do dono e a Pendência, pelo mesmo caminho do Handoff fechado.
 * Nenhum valor é dito ao cliente.
 */
function fillQuoteReply(decision: Record<string, unknown>): boolean {
  if (decision.proposed_action !== 'REQUEST_QUOTE') return false;
  const handoff = isDecisionRecord(decision.handoff) ? decision.handoff : {};
  decision.handoff = {
    ...handoff,
    reason:
      typeof handoff.reason === 'string' && handoff.reason.trim()
        ? handoff.reason
        : 'Cliente pediu orçamento',
    reason_code: 'UNCATALOGUED_QUOTE',
  };
  applyFixedHandoffReply(decision);
  return true;
}

function replaceWithKnownKeys(
  record: Record<string, unknown>,
  key: string,
  keys: readonly string[],
): void {
  if (Object.hasOwn(record, key)) record[key] = keepKnownKeys(record[key], keys);
}

/**
 * Listas auxiliares da decisão (`signals`, observações, fontes, campos
 * faltantes): ausência vira lista vazia e item que não é texto é descartado.
 * Nada disso é fala ao cliente; o formato não pode derrubar o turno.
 */
function normalizeTextList(record: Record<string, unknown>, key: string): void {
  const items = record[key];
  record[key] = (Array.isArray(items) ? items : []).filter(
    (item): item is string => typeof item === 'string',
  );
}

/**
 * Listas `{ key, value }`: item sem chave ou de outro formato é lixo do
 * modelo, não fato comercial. As chaves extras também saem.
 */
function normalizeKeyValueItems(record: Record<string, unknown>, key: string): void {
  const items = record[key];
  const normalized: Array<{ key: string; value: string }> = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!isDecisionRecord(item)) continue;
    const itemKey = typeof item.key === 'string' ? item.key.trim() : '';
    const itemValue =
      typeof item.value === 'string'
        ? item.value
        : typeof item.value === 'number'
          ? String(item.value)
          : null;
    if (!itemKey || itemValue === null) continue;
    normalized.push({ key: itemKey, value: itemValue });
  }
  record[key] = normalized;
}

/**
 * `quote_request` vindo do modelo com texto vazio ou acima do limite: o schema
 * da Eve não repete `minLength`/`maxLength`, então o backend ajusta o formato.
 * Sem `item` não existe pedido de orçamento a abrir: o campo inteiro sai dele.
 */
function normalizeQuoteRequest(record: Record<string, unknown>): void {
  const value = record.quote_request;
  if (value === undefined || value === null) return;
  if (!isDecisionRecord(value)) {
    delete record.quote_request;
    return;
  }
  const item = typeof value.item === 'string' ? value.item.trim() : '';
  if (!item) {
    delete record.quote_request;
    return;
  }
  const quote: Record<string, unknown> = { ...value };
  quote.item = truncateAtWordBoundary(item, DECISION_TEXT_LIMIT.LABEL);
  for (const field of ['quantity', 'measurements', 'desired_date'] as const) {
    const raw = quote[field];
    const text = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : '';
    quote[field] = text ? truncateAtWordBoundary(text, QUOTE_REQUEST_TEXT_LIMIT) : null;
  }
  if (typeof quote.photo_received !== 'boolean') quote.photo_received = false;
  record.quote_request = quote;
}

/**
 * Etapa canônica do contato quando o modelo muda acento ou caixa. Um valor que
 * não é uma das Etapas da IA continua intacto: `Comprou`, por exemplo, é
 * recusado pelo schema em vez de virar uma etapa por aproximação.
 */
function normalizeContactStage(record: Record<string, unknown>): void {
  const value = record.contact_stage;
  if (typeof value !== 'string') return;
  const normalize = (text: string) =>
    text.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  const stage = AI_CONTACT_STAGES.find((candidate) => normalize(candidate) === normalize(value));
  if (stage) record.contact_stage = stage;
}

/** Rótulo interno do funil: um valor fora da lista vira o neutro `MORNO`. */
function normalizeTemperature(record: Record<string, unknown>): void {
  if (!salesTurnDecisionSchema.shape.temperature.safeParse(record.temperature).success) {
    record.temperature = 'MORNO';
  }
}

/**
 * O objeto `handoff` é obrigatório no schema estrito. Quando o modelo o omite
 * (a Eve não repete `required` no formato), o estado nasce desligado; quando
 * vem com tipo errado, cada campo volta ao valor neutro. O motivo fechado
 * continua sendo validado depois.
 */
function normalizeHandoff(record: Record<string, unknown>): void {
  const value = record.handoff;
  if (!isDecisionRecord(value)) {
    record.handoff = {
      requested: record.proposed_action === 'HANDOFF',
      reason: null,
      reason_code: null,
    };
    return;
  }
  const handoff = { ...value };
  if (typeof handoff.requested !== 'boolean') {
    const truthyText =
      typeof handoff.requested === 'string' &&
      /^(?:true|sim|yes|1)$/i.test(handoff.requested.trim());
    const hasReason =
      (typeof handoff.reason === 'string' && handoff.reason.trim() !== '') ||
      (typeof handoff.reason_code === 'string' && handoff.reason_code.trim() !== '');
    handoff.requested = record.proposed_action === 'HANDOFF' || (truthyText && hasReason);
    // O modelo pediu Handoff com texto ("true"): manter o pedido sem manter a
    // ação também o perderia na checagem de coerência. O Handoff com motivo
    // fechado continua válido; o motivo desconhecido vira resposta de venda.
    // `REQUEST_QUOTE` mantém a ação: o pedido de orçamento com motivo fechado
    // já é um Handoff coerente.
    if (
      truthyText &&
      hasReason &&
      record.proposed_action !== 'HANDOFF' &&
      record.proposed_action !== 'REQUEST_QUOTE'
    ) {
      record.proposed_action = 'HANDOFF';
    }
  }
  if (handoff.reason !== null && typeof handoff.reason !== 'string') handoff.reason = null;
  // `reason_code` é opcional no schema estrito: só um valor de outro tipo é
  // neutralizado, sem introduzir a chave em decisões antigas que não a têm.
  if (Object.hasOwn(handoff, 'reason_code') && handoff.reason_code !== null) {
    if (typeof handoff.reason_code !== 'string') handoff.reason_code = null;
  }
  record.handoff = handoff;
}

/**
 * Campos internos de rótulo (nunca vão ao cliente) que o schema exige com ao
 * menos um caractere. Um texto vazio do modelo não pode custar o turno: o
 * backend usa um rótulo neutro e a fala ao cliente continua sendo a do modelo.
 */
const REQUIRED_LABEL_DEFAULTS = {
  intent: 'ATENDIMENTO',
  commercial_stage: 'Em atendimento',
  classification_reason: 'Decisão do modelo sem justificativa.',
  next_best_action: 'Seguir a venda com o cliente.',
} as const;

function normalizeRequiredLabels(record: Record<string, unknown>): void {
  for (const [key, fallback] of Object.entries(REQUIRED_LABEL_DEFAULTS)) {
    const value = record[key];
    if (typeof value !== 'string' || value.trim() === '') record[key] = fallback;
  }
}

/** Ajusta ao schema estrito os campos que o formato da Eve não restringe. */
function normalizeDecisionShape(record: Record<string, unknown>): void {
  if (record.owner_summary !== undefined && typeof record.owner_summary !== 'string') {
    delete record.owner_summary;
  }
  if (
    record.chasing_pending_subject !== undefined &&
    typeof record.chasing_pending_subject !== 'boolean'
  ) {
    delete record.chasing_pending_subject;
  }
  // Fora do escopo só vale como booleano: qualquer outro tipo é ausência do
  // sinal (false), para o turno seguir o caminho de sempre.
  if (record.out_of_scope !== undefined && typeof record.out_of_scope !== 'boolean') {
    delete record.out_of_scope;
  }
  if (record.contact_stage === null) delete record.contact_stage;
  normalizeContactStage(record);
  normalizeTemperature(record);
  normalizeHandoff(record);
  normalizeQuoteRequest(record);
  for (const key of ['signals', 'media_observations', 'missing_required_fields']) {
    normalizeTextList(record, key);
  }
  normalizeTextList(record, 'knowledge_sources_used');
  for (const key of ['facts_learned', 'memory_updates', 'opportunity_updates']) {
    normalizeKeyValueItems(record, key);
  }
  normalizeRequiredLabels(record);
}

/** Corta as chaves sobrantes da ação de agenda, conforme o tipo declarado. */
function normalizeAgendaAction(value: unknown): unknown {
  if (!isDecisionRecord(value)) return value;
  const keys = AGENDA_ACTION_KEYS[String(value.type)];
  return keys ? keepKnownKeys(value, keys) : value;
}

/**
 * Fontes citadas pelo modelo são referência, não decisão: uma citação
 * malformada ou inventada não pode derrubar o turno inteiro e calar a IA.
 * Cada entrada é aparada e perde o espaço ao redor do primeiro dois-pontos;
 * uma citação a uma seção aprovada do Context Pack ou a um item do catálogo vira
 * a fonte permitida correspondente (`knowledge-source.ts`), e o resto é
 * descartado. Só as contagens entram no log, nunca os valores citados.
 */
function normalizeKnowledgeSources(decision: Record<string, unknown>, context: ContextPack): void {
  const items = decision.knowledge_sources_used;
  if (!Array.isArray(items)) return;
  const allowedSources = new Set([
    `playbook:${context.playbook.version}`,
    ...context.approved_sources,
  ]);
  const seen = new Set<string>();
  const normalized: unknown[] = [];
  let mapped = 0;
  let dropped = 0;
  for (const item of items) {
    if (typeof item !== 'string') {
      normalized.push(item);
      continue;
    }
    const source = item.trim().replace(/\s*:\s*/u, ':');
    const resolved = allowedSources.has(source) ? source : resolveKnowledgeSource(source, context);
    if (resolved === null) {
      dropped++;
      continue;
    }
    if (resolved !== source) mapped++;
    if (seen.has(resolved)) {
      dropped++;
      continue;
    }
    seen.add(resolved);
    normalized.push(resolved);
  }
  decision.knowledge_sources_used = normalized;
  if (mapped > 0 || dropped > 0) {
    console.warn(
      JSON.stringify({
        event: 'sales_decision_knowledge_sources_normalized',
        mapped,
        dropped,
      }),
    );
  }
}

/**
 * Prepara a decisão bruta do modelo para o parse estrito: aplica os limites de
 * texto, descarta chaves que o schema não conhece e corta o excesso das listas.
 *
 * A Eve entrega a decisão com o schema relaxado (`openai.ts`,
 * `salesDecisionOutputSchemaForEve`), então chegam aqui chaves e tamanhos que o
 * schema estrito recusaria. Nada disso é decisão: descartar o excesso mantém o
 * turno sem inventar conteúdo.
 */
function normalizeDecisionForParse(input: unknown, context: ContextPack): unknown {
  const clamped = clampDecisionTextFields(input);
  if (!isDecisionRecord(clamped)) return clamped;
  const decision = keepKnownKeys(clamped, DECISION_KEYS) as Record<string, unknown>;
  replaceWithKnownKeys(decision, 'handoff', HANDOFF_KEYS);
  replaceWithKnownKeys(decision, 'quote_request', QUOTE_REQUEST_KEYS);
  // `objection` ausente é ausência de objeção; o schema estrito exige o campo.
  if (decision.objection === undefined) decision.objection = null;
  // Formato que o schema da Eve não restringe: listas, `handoff` e
  // `quote_request` são ajustados antes de decidir se falta resposta.
  normalizeDecisionShape(decision);
  // Fora do escopo o backend nunca abre pendência: orçamento, Handoff e
  // agenda saem antes dos preenchimentos abaixo, para nenhum deles ressuscitar
  // a fala fixa de orçamento nem um template de reserva.
  if (decision.out_of_scope === true) {
    const handoff = isDecisionRecord(decision.handoff) ? decision.handoff : {};
    const quoteRequest = isDecisionRecord(decision.quote_request) ? decision.quote_request : {};
    const ignoredReason = outOfScopeIgnoredReason(
      {
        handoffRequested: handoff.requested,
        handoffReasonCode: handoff.reason_code,
        proposedAction: decision.proposed_action,
        quoteItem: quoteRequest.item,
      },
      context,
    );
    if (ignoredReason) {
      decision.out_of_scope = false;
      console.warn(
        JSON.stringify({ event: 'sales_decision_out_of_scope_ignored', reason: ignoredReason }),
      );
    } else {
      decision.proposed_action = 'REPLY_ONLY';
      decision.handoff = { requested: false, reason: null, reason_code: null };
      delete decision.quote_request;
      delete decision.agendaAction;
      decision.chasing_pending_subject = false;
    }
  }
  // Handoff fechado sem `reply_parts`: fala fixa do motivo. A leitura é do
  // valor bruto: um texto solto de Handoff fechado não vira resposta.
  const fixedHandoffReply = needsFixedHandoffReply(decision);
  if (fixedHandoffReply) applyFixedHandoffReply(decision);
  // O formato bruto é ajustado ao schema estrito (texto solto vira lista, bolha
  // longa é dividida) antes de decidir se falta resposta: o schema da Eve não
  // repete esses limites, senão a Eve descartaria a decisão inteira.
  normalizeReplyParts(decision, clamped);
  // Sem fala do modelo, a ação que o backend sabe compor vence o fallback
  // genérico. Qualquer outra decisão sem resposta continua recusada pelo
  // schema estrito, sem texto inventado aqui. Nenhuma chamada extra ao modelo.
  if (!fixedHandoffReply && !hasUsableReplyParts(decision.reply_parts)) {
    if (decision.out_of_scope === true) {
      decision.reply_parts = outOfScopeDeclineReplyParts(context);
    } else if (decision.chasing_pending_subject === true && context.open_pendencies?.[0]) {
      decision.reply_parts = [waitingMessageForSubject(context.open_pendencies[0].subject)];
    } else if (!fillAgendaReply(decision, context)) fillQuoteReply(decision);
  }
  if (Object.hasOwn(decision, 'agendaAction')) {
    decision.agendaAction = normalizeAgendaAction(decision.agendaAction);
  }
  for (const [key, max] of Object.entries(DECISION_ARRAY_LIMITS)) {
    const items = decision[key];
    if (Array.isArray(items) && items.length > max) decision[key] = items.slice(0, max);
  }
  normalizeKnowledgeSources(decision, context);
  return decision;
}

/**
 * Loga uma linha com o caminho e o código de cada problema do schema. O valor
 * recebido nunca entra no log: pode conter texto do cliente.
 */
function logDecisionSchemaIssues(
  issues: ReadonlyArray<{ path: readonly PropertyKey[]; code: string }>,
  input: unknown,
): void {
  console.warn(
    JSON.stringify({
      event: 'sales_decision_schema_rejected',
      issues: issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code })),
      ...(issues.some((issue) => issue.path[0] === 'reply_parts')
        ? replyShapeLogFields(input)
        : {}),
    }),
  );
}

/**
 * Tipo de `reply_parts` e nomes de chave desconhecidos, nunca o valor recebido.
 * Sem `replyShape` no log, o modelo só omitiu o campo.
 */
function replyShapeLogFields(input: unknown): Record<string, unknown> {
  if (!isDecisionRecord(input)) return {};
  const value = input.reply_parts;
  const type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  const unknownKeys = Object.keys(input)
    .filter((key) => !DECISION_KEYS.includes(key) && /^[a-z_]{1,40}$/i.test(key))
    .slice(0, 8);
  if (type === 'undefined' && unknownKeys.length === 0) return {};
  return { replyShape: { type, unknownKeys } };
}

/**
 * Resumo dos problemas do schema para a mensagem da recusa: o worker loga
 * `sales_decision_rejected` só com `error.message`. Caminho e código bastam
 * para corrigir o formato e nunca carregam texto do cliente.
 */
function schemaIssueSummary(
  issues: ReadonlyArray<{ path: readonly PropertyKey[]; code: string }>,
): string {
  const shown = issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join('.') || '(root)'}:${issue.code}`);
  if (issues.length > shown.length) shown.push(`+${issues.length - shown.length}`);
  return shown.join(',');
}

/**
 * Abertura da IA que sobrevive ao template da agenda. O worker mantém no
 * máximo uma fala curta (A11); é só ela que precisa passar pelas travas de
 * conteúdo, porque o resto do texto vem do backend.
 */
function survivingAgendaLeadIn(
  replyParts: readonly string[],
  template: readonly string[],
): string | null {
  const composed = agendaTemplateReplyParts({ template, aiParts: replyParts });
  return composed.length > template.length ? composed[0]! : null;
}

/**
 * Resposta sem o dia ou a hora que nenhuma vaga da agenda sustenta. O pedido
 * completo repetido ao cliente é uma pergunta para o dono: um Handoff sem motivo
 * da lista fechada trocaria essa fala pela espera genérica.
 */
function withConfirmableTime(decision: SalesTurnDecision, context: ContextPack): SalesTurnDecision {
  const bookingRequest = bookingRequestReply(decision, context);
  const reply_parts = withoutUnconfirmedTime(
    decision,
    context,
    (text) => guardedReplyText(text, context),
    bookingRequest,
  );
  if (reply_parts === decision.reply_parts) return decision;
  const requestRepeated = bookingRequest !== null && reply_parts.includes(bookingRequest);
  console.warn(
    JSON.stringify({ event: 'sales_decision_unconfirmed_time_removed', requestRepeated }),
  );
  const needsReason =
    requestRepeated &&
    decision.proposed_action === 'HANDOFF' &&
    !decision.agendaAction &&
    !handoffCustomerMessage(decision.handoff.reason_code);
  return {
    ...decision,
    reply_parts,
    handoff: needsReason
      ? { ...decision.handoff, reason_code: 'UNANSWERED_QUESTION' }
      : decision.handoff,
  };
}

/** O texto fala de preço, condição, pagamento, promessa ou Pix sem fonte aprovada. */
function statesUnsourcedClaim(text: string, context: ContextPack): boolean {
  const commercial = commercialReplyValues(text, context);
  if (commercial.policy.violation || grantsCondition(text, context)) return true;
  if (commercial.values && !commercial.values.authorized) return true;
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (unauthorizedPaymentConfirmation.test(normalized)) return true;
  if (unsupportedCommitment.test(normalized)) return true;
  const pixKey = context.payment.pix?.key;
  return statesPixData(text, context) && (!pixKey || !text.includes(pixKey));
}

const paidOrderPattern =
  /\b(?:pedido|compra|fatura)\b[^.!?\n]{0,40}\b(?:pago|paga|quitado|quitada)\b/i;

/**
 * O texto passa em todas as travas de conteúdo de uma resposta da IA. O Handoff
 * deixa o assunto com o dono neste turno, então decidi-lo é barrado mesmo sem
 * Pendência anterior.
 */
function passesReplyGuards(text: string, context: ContextPack): boolean {
  if (statesUnsourcedClaim(text, context) || internalDecisionFieldPattern.test(text)) return false;
  const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (paidOrderPattern.test(normalized) || pendingSubjectDecisionPattern.test(normalized)) {
    return false;
  }
  return !offersUnavailableTime(text, context);
}

/**
 * "Estacionamento gratuito" e "taxa de R$ 20 pra remarcar" recusariam o turno
 * inteiro como preço sem fonte. Quando só a frase inventada tem a violação, ela
 * sai e o resto responde ao cliente.
 */
function withoutInventedFee(decision: SalesTurnDecision, context: ContextPack): SalesTurnDecision {
  const reply = decision.reply_parts.join('\n');
  const plainReply = reply.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (
    !statesUnsourcedClaim(reply, context) ||
    unauthorizedPaymentConfirmation.test(plainReply) ||
    paidOrderPattern.test(plainReply)
  ) {
    return decision;
  }
  const rest = withoutUnpublishedClaims(decision, context);
  return statesUnsourcedClaim(rest.reply_parts.join('\n'), context) ? decision : rest;
}

/**
 * Resposta sem as partes que citam um preço sem fonte, quando o resto responde ao
 * cliente sozinho. Um pagamento dado como confirmado continua recusando a
 * resposta inteira: o fallback leva a conferência ao dono, e a sobra a esconderia.
 */
function withoutUnapprovedPrices(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (decision.proposed_action === 'HANDOFF' || decision.handoff.requested) return decision;
  if (decision.agendaAction) return decision;
  const plainText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const reply = plainText(decision.reply_parts.join('\n'));
  if (unauthorizedPaymentConfirmation.test(reply) || paidOrderPattern.test(reply)) return decision;

  const result = withoutUnapprovedPriceParts(
    decision.reply_parts,
    currentCustomerTurnText(context),
    {
      readPrice: (text) => commercialReplyValues(text, context),
      canStandAlone: (text) =>
        passesReplyGuards(text, context) && !waitingPromisePattern.test(plainText(text)),
    },
  );
  if (!result) return decision;
  console.warn(
    JSON.stringify({
      event: 'sales_decision_price_parts_dropped',
      reason: result.reason,
      dropped: decision.reply_parts.length - result.parts.length,
      kept: result.parts.length,
    }),
  );
  return { ...decision, reply_parts: result.parts };
}

/**
 * Resposta do modelo num Handoff de pergunta: as partes que passam nas travas
 * de conteúdo chegam ao cliente, que lê o próprio pedido anotado. `null` quando
 * não sobra uma frase: a fala fixa do motivo continua. No conflito entre fontes
 * o texto do modelo pode afirmar a versão errada e nunca sai. Cancelar ou
 * devolver dinheiro é decisão do dono, e a fala fixa também fica.
 */
function questionHandoffReplyParts(
  decision: SalesTurnDecision,
  modelReplyParts: readonly string[],
  context: ContextPack,
): string[] | null {
  if (
    decision.proposed_action !== 'HANDOFF' ||
    decision.handoff.reason_code !== 'UNANSWERED_QUESTION' ||
    decision.knowledge_status === 'CONFLICT' ||
    decision.agendaAction ||
    asksForCancellation(context)
  ) {
    return null;
  }
  const parts = withoutRepeatedGreeting(modelReplyParts, context)
    .map((part) => withoutFixedWaitingText(softenColdTechnicalLanguage(part)))
    .map((part) =>
      passesReplyGuards(part, context)
        ? part
        : sentencesOf(part)
            .filter(
              (sentence, index, sentences) =>
                passesReplyGuards(sentence, context) &&
                // "Ele te responde por aqui" fala de quem a frase barrada nomeou.
                !(
                  /^(?:ele|ela|isso|ess[ae])\b/i.test(sentence.trim()) &&
                  index > 0 &&
                  !passesReplyGuards(sentences[index - 1]!, context)
                ),
            )
            .join(' '),
    )
    .filter(
      (part) =>
        part && part !== CONTINUATION_WITHOUT_GREETING_REPLY && passesReplyGuards(part, context),
    );
  const text = parts.join('\n');
  if ((text.match(/\p{L}{2,}/gu) ?? []).length < 3 || !passesReplyGuards(text, context)) {
    return null;
  }
  return rebalanceReplyParts({ ...decision, reply_parts: parts }).reply_parts;
}

/** Assunto do Handoff que só o dono resolve; `null` quando o catálogo pode responder. */
function ownerHandoffSubject(decision: SalesTurnDecision): PendingSubject | null {
  switch (handoffCustomerMessage(decision.handoff.reason_code)) {
    case HANDOFF_CUSTOMER_MESSAGES.PERSON:
      return 'atendimento';
    case HANDOFF_CUSTOMER_MESSAGES.CONDITION:
      return 'condição';
    case HANDOFF_CUSTOMER_MESSAGES.RECEIPT:
      return 'comprovante';
    default:
      return null;
  }
}

/**
 * Assuntos em espera que não mudam um preço publicado. Orçamento e condição
 * decidem valor, e `atendimento` inclui o conflito entre fontes aprovadas.
 */
const PRICE_NEUTRAL_SUBJECTS: readonly PendingSubject[] = ['pergunta', 'comprovante'];

/**
 * O turno passaria a pergunta para o dono ou repetiria a espera. Pedido de
 * pessoa, reclamação, comprovante, condição comercial e conflito entre fontes
 * nunca entram aqui, nem a cobrança de um assunto que pode mudar o preço.
 */
function leavesQuestionWaiting(decision: SalesTurnDecision, context: ContextPack): boolean {
  if (decision.knowledge_status === 'CONFLICT' || ownerHandoffSubject(decision)) return false;
  if (decision.chasing_pending_subject === true || isWaitingMessageReply(decision.reply_parts)) {
    return (context.open_pendencies ?? []).every(({ subject }) =>
      PRICE_NEUTRAL_SUBJECTS.includes(subject),
    );
  }
  return decision.proposed_action === 'HANDOFF' || decision.handoff.requested;
}

/**
 * Porta única de toda fala ao cliente. Numa emergência com o pet o backend
 * responde sozinho; nas mensagens seguintes a fala do modelo só sai sem promessa
 * de atendimento, diagnóstico ou remédio, e a espera genérica nunca sai. Fora da
 * emergência, a empresa de animais também não interpreta sintoma nem indica
 * tratamento. Uma frase que perdeu a anterior numa trava sai sem o conectivo que
 * a ligava a ela.
 */
export function validateSalesDecision(input: unknown, context: ContextPack): SalesTurnDecision {
  const emergency = emergencyDecision(context);
  if (emergency) return emergency;
  const decision = withFittingFixedText(
    withReturnPromise(
      withPendencyForPromise(
        withIgnoredQuestionForwarded(
          withAcceptedBooking(
            withOfferedSlots(
              withOwnerAnswerForDenial(
                withPetSafety(validateOrdinaryDecision(input, context), context),
                context,
              ),
              context,
            ),
            context,
          ),
          context,
        ),
        context,
      ),
      context,
    ),
    context,
  );
  const written = isDecisionRecord(input)
    ? [...replyTexts(input.reply_parts), ...aliasedReplyTexts(input)]
    : [];
  const saidLastTurn = lastReplyBodies(context).join('\n').includes(FORWARDED_QUESTION_REPLY);
  return {
    ...decision,
    reply_parts: withoutRepeatedSentence(
      withoutDanglingConnectives(decision.reply_parts, written.map(softenColdTechnicalLanguage)),
    ).map((part) =>
      saidLastTurn ? part.replace(FORWARDED_QUESTION_REPLY, FORWARDED_QUESTION_AGAIN) : part,
    ),
  };
}

function withPetSafety(decision: SalesTurnDecision, context: ContextPack): SalesTurnDecision {
  if (!caresForAnimals(context)) return decision;
  if (!emergencyGoesOn(context)) return withoutClinicalAdvice(decision, context);
  const text = decision.reply_parts.join('\n');
  const genericWait =
    isWaitingMessageReply(decision.reply_parts) ||
    text === HANDOFF_CUSTOMER_MESSAGES.QUESTION ||
    text === CONTINUATION_WITHOUT_GREETING_REPLY;
  return genericWait
    ? emergencyFollowUp(context)
    : withoutEmergencyRisk(decision, context, clinicalAdviceCheck(context));
}

/**
 * O modelo levou uma pergunta ao dono e errou a outra metade do par: pediu o Handoff
 * com `REQUEST_QUOTE` (bateria de 23/12/2026) ou propôs `HANDOFF` sem marcar o
 * pedido. O motivo fechado diz o que ele quis. `null` quando o par já é coerente,
 * quando o motivo é outro (a fala fixa dele apagaria a resposta) ou quando há uma
 * ação de agenda, que o worker aplicaria junto com o Handoff.
 */
function asQuestionHandoff(input: unknown, decision: SalesTurnDecision): unknown {
  if (!isDecisionRecord(input) || !isDecisionRecord(input.handoff)) return null;
  if (decision.handoff.reason_code !== 'UNANSWERED_QUESTION' || decision.agendaAction) return null;
  if (input.proposed_action === 'HANDOFF' && input.handoff.requested === true) return null;
  return {
    ...input,
    proposed_action: 'HANDOFF',
    handoff: { ...input.handoff, requested: true },
  };
}

/** "não tenho aqui, viu?" não pede nada ao cliente. */
const TAG_QUESTION_PATTERN = /,?\s*\b(?:viu|ta|ne|ok|ta bom)\s*\?/g;
const RETURN_BY_TEAM_PATTERN =
  /\b(?:equipe|pessoal|time|responsavel|don[oa]|alguem|pessoa|meninas)\b|\b(?:vou|vamos|deixa eu)\b.{0,60}\b(?:confirm|verific|pergunt|pass|encaminh|avis|chec|ver|pedir)\w*/;

/**
 * O dono recebe a pergunta, mas o cliente leu só "não sei" e nenhum próximo passo: a
 * resposta diz que alguém vai retornar.
 */
function withReturnPromise(decision: SalesTurnDecision, context: ContextPack): SalesTurnDecision {
  const text = decision.reply_parts.join(' ').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (
    decision.proposed_action !== 'HANDOFF' ||
    decision.handoff.reason_code !== 'UNANSWERED_QUESTION' ||
    decision.agendaAction ||
    (caresForAnimals(context) && emergencyGoesOn(context)) ||
    ASKING_PATTERN.test(text.replace(TAG_QUESTION_PATTERN, '')) ||
    waitingPromisePattern.test(text) ||
    RETURN_BY_TEAM_PATTERN.test(text) ||
    !leavesUnanswered(text)
  ) {
    return decision;
  }
  return { ...decision, reply_parts: [...decision.reply_parts, FORWARDED_QUESTION_REPLY] };
}

/** Variações da fala fixa: a mesma duas vezes seguidas parece um robô que não leu. */
export const FITTING_FIXED_TEXTS = {
  COMPLAINT:
    'Sinto muito por isso. Já deixei seu caso com o responsável, ele te responde por aqui em breve.',
  COMPLAINT_AGAIN:
    'Sinto muito por isso. Passei essa parte pro responsável também, ele te responde por aqui.',
  LATE: 'Sinto muito pela demora. O responsável já está com o seu pedido e te responde por aqui.',
  PERSON_AGAIN: 'Certo, passei isso pro responsável também. Ele te responde por aqui.',
  QUOTE_AGAIN: 'Vou ver esse valor com a equipe também e já te retorno.',
} as const;
const LATE_ANSWER_PATTERN =
  /\b(?:ngm|ninguem|demor\w*|descaso|cade|ate agora|esperando|sem resposta|nao respond\w*)\b/;
const CANCELLATION_REQUEST_PATTERN = /\b(?:cancel|desmarc)\w*/;

const REFUND_REQUEST_PATTERN = /\b(?:dinheiro de volta|reembols\w*|devol\w*|estorn\w*)\b/;
const UPSET_PATTERN = /\b(?:descaso|absurdo|palhacada|vergonha|falta de respeito)\b/;
const PAYMENT_CHECK_PATTERN = /\b(?:pix|comprovante|pag\w*|paguei|confirmad[oa]|caiu)\b/;

/**
 * "Ainda estou cuidando do seu pedido" não responde a quem pede reembolso, reclama do
 * descaso ou pergunta do Pix. Cada fala sai uma vez; depois volta a espera do assunto.
 */
function fittingWait(turn: string, context: ContextPack): string | null {
  const subjects = (context.open_pendencies ?? []).map(({ subject }) => subject);
  if (subjects.includes('comprovante') && PAYMENT_CHECK_PATTERN.test(turn)) {
    return waitingMessageForSubject('comprovante');
  }
  if (!subjects.includes('atendimento')) return null;
  const fitting = REFUND_REQUEST_PATTERN.test(turn)
    ? FITTING_FIXED_TEXTS.COMPLAINT_AGAIN
    : UPSET_PATTERN.test(turn)
      ? FITTING_FIXED_TEXTS.LATE
      : null;
  const repeated = context.recent_messages.some(
    ({ direction, body }) => direction === 'OUTBOUND' && fitting && body?.includes(fitting),
  );
  return repeated ? null : fitting;
}

/**
 * "Claro!" não responde a quem reclama, e o cliente que ouviu a fala fixa não a ouve de
 * novo igual. Só o texto muda; o motivo e a Pendência ficam.
 */
function withFittingFixedText(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (decision.reply_parts.length !== 1) return decision;
  const [text] = decision.reply_parts;
  const said = lastReplyBodies(context).join('\n');
  const reply = (replyText: string) => ({ ...decision, reply_parts: [replyText] });
  if (text === HANDOFF_CUSTOMER_MESSAGES.QUOTE) {
    return said.includes(text) ? reply(FITTING_FIXED_TEXTS.QUOTE_AGAIN) : decision;
  }
  const turn = currentCustomerTurnText(context)
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
  if (isWaitingMessageReply(decision.reply_parts)) {
    const fitting = fittingWait(turn, context);
    return fitting ? reply(fitting) : decision;
  }
  if (text !== HANDOFF_CUSTOMER_MESSAGES.PERSON) return decision;
  const again = said.includes(text) || said.includes(FITTING_FIXED_TEXTS.COMPLAINT);
  const cancels = CANCELLATION_REQUEST_PATTERN.test(turn);
  const complains = decision.handoff.reason_code === 'COMPLAINT_OR_REFUND' && !cancels;
  if ((again || complains) && !cancels && LATE_ANSWER_PATTERN.test(turn)) {
    return reply(FITTING_FIXED_TEXTS.LATE);
  }
  if (complains) {
    return reply(FITTING_FIXED_TEXTS[again ? 'COMPLAINT_AGAIN' : 'COMPLAINT']);
  }
  return again ? reply(FITTING_FIXED_TEXTS.PERSON_AGAIN) : decision;
}

const PERSON_NOUN_PATTERN =
  /\b(?:don[oa]|responsavel|equipe|alguem|pessoa|pessoal|veterinari[oa]|banhista|atendente|gerente)\b/;

/** O backend e o modelo às vezes dizem a mesma frase: a segunda sai. */
function withoutRepeatedSentence(replyParts: readonly string[]): string[] {
  const seen = new Set<string>();
  let named = false;
  const kept = replyParts.map((part) => {
    const sentences = sentencesOf(part);
    const fresh = sentences.filter((sentence) => {
      const key = sentence
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/\b(?:ao|pro|para o|no)\b/g, 'o')
        .replace(/[^\p{L}\d]+/gu, ' ')
        .trim();
      // "Ele te responde por aqui" sem a frase que dizia quem é "ele".
      if (!named && /^el[ae] (?:ja )?(?:vai )?te\b/.test(key)) return false;
      named ||= PERSON_NOUN_PATTERN.test(key);
      if (key.split(' ').length < 4) return true;
      return !seen.has(key) && seen.add(key);
    });
    return fresh.length === sentences.length ? part : joinSentences(fresh);
  });
  return kept.filter(Boolean);
}

function validateOrdinaryDecision(input: unknown, context: ContextPack): SalesTurnDecision {
  const parsed = salesTurnDecisionSchema.safeParse(normalizeDecisionForParse(input, context));
  if (!parsed.success) {
    logDecisionSchemaIssues(parsed.error.issues, input);
    throw new SchemaRejectedDecisionError(
      `SalesTurnDecision failed schema validation [${schemaIssueSummary(parsed.error.issues)}]`,
    );
  }

  const plainText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const answered = withoutRepeatedHandoff(
    parsed.data,
    context,
    parsed.data.handoff.reason_code === 'UNCATALOGUED_QUOTE'
      ? 'orçamento'
      : ownerHandoffSubject(parsed.data),
    {
      withoutFixedText: withoutFixedWaitingText,
      decidesHeldSubject: (text) => pendingSubjectDecisionPattern.test(plainText(text)),
      promisesReturn: (text) => waitingPromisePattern.test(plainText(text)),
    },
  );
  const readValues = (text: string) => commercialReplyValues(text, context).values;
  const customerMessages = context.recent_messages
    .filter(({ direction }) => direction === 'INBOUND')
    .map(({ body }) => body ?? '');
  const priced = withPaymentReason(
    withoutUnapprovedPrices(
      withoutInventedFee(
        {
          ...answered,
          reply_parts: withoutUnpublishedTotal(
            withoutRefusedComplements(answered.reply_parts, customerMessages, readValues),
            readValues,
          ),
        },
        context,
      ),
      context,
    ),
    context,
  );
  const proposed = customerRecentlyRequestedPix(context)
    ? withPixKeyFromTeam(priced, context)
    : priced;
  // Preço, pagamento, promessa ou Pix sem fonte recusa o turno inteiro abaixo:
  // tirar a frase do horário antes esconderia a violação dessas travas. O
  // Handoff de pergunta não recusa o turno: ele tira só a parte barrada e por
  // isso parte sempre da resposta sem o horário que ninguém confirmou.
  const hasUnsourcedClaim = statesUnsourcedClaim(proposed.reply_parts.join('\n'), context);
  const confirmable = withRescheduleForOwner(withConfirmableTime(proposed, context), context);
  // Um Handoff que o modelo também marcou fora do escopo continua com o dono: a
  // recusa dele ao cliente contradiria a Pendência, e a fala fixa fica.
  const questionReplyParts = (question: SalesTurnDecision) =>
    isDecisionRecord(input) && input.out_of_scope === true
      ? null
      : questionHandoffReplyParts(question, confirmable.reply_parts, context);
  let decision = repairStyleDeterministically(
    withoutUnaskedPerson(
      {
        ...(hasUnsourcedClaim ? proposed : confirmable),
        owner_summary: sanitizeOwnerSummary(proposed.owner_summary),
      },
      context,
      (question) => questionReplyParts(question) !== null,
    ),
  );
  // No meio da conversa a abertura não se repete: a saudação e a
  // autoapresentação saem da primeira bolha (o resto da resposta fica) e uma
  // resposta que era só saudação vira uma continuação neutra. Na primeira
  // resposta da conversa, a saudação continua valendo.
  decision = { ...decision, reply_parts: withoutRepeatedGreeting(decision.reply_parts, context) };
  // Pedido fora do ramo da empresa ou número errado: nenhuma pendência nasce
  // deste turno e a Etapa não muda. A recusa boa do modelo fica; fala vazia
  // ou com promessa de retorno ("vou avaliar com a equipe e já te retorno")
  // vira a recusa curta do backend. Vale antes da repetição do orçamento
  // enviado, para um pedido alheio nunca repetir o valor de outro escopo; o
  // mesmo escopo já orçado volta ao caminho normal e à repetição abaixo.
  if (decision.out_of_scope === true) {
    const ignoredReason = outOfScopeIgnoredReason(
      {
        handoffRequested: decision.handoff.requested,
        handoffReasonCode: decision.handoff.reason_code,
        proposedAction: decision.proposed_action,
        quoteItem: decision.quote_request?.item,
      },
      context,
    );
    if (ignoredReason) {
      decision = { ...decision, out_of_scope: false };
      console.warn(
        JSON.stringify({ event: 'sales_decision_out_of_scope_ignored', reason: ignoredReason }),
      );
    } else {
      decision = withOutOfScopeDecline(decision, context);
      console.warn(JSON.stringify({ event: 'sales_decision_out_of_scope' }));
    }
  }
  // O modelo pode pedir um novo orçamento para o mesmo escopo que já foi
  // orçado, enviado e continua válido (jornada real de 11/12/2026, Blessing).
  // O backend repete o valor do dono e o turno não abre pedido nem Pendência:
  // outra inferência é desnecessária e o dono não decide duas vezes o mesmo
  // escopo. Item ou quantidade diferentes seguem o caminho de sempre.
  const repeatedSentQuote = sentQuoteRepeatReply(decision, context);
  if (repeatedSentQuote) {
    decision = {
      ...decision,
      reply_parts: sentQuoteRepeatReplyParts(
        withConfirmableTime(decision, context).reply_parts,
        repeatedSentQuote,
        context,
      ),
      proposed_action: 'REPLY_ONLY',
      contact_stage: sentQuoteContactStage(context.contact.stage),
      handoff: { requested: false, reason: null, reason_code: null },
      quote_request: null,
      agendaAction: undefined,
      missing_required_fields: [],
    };
    console.warn(JSON.stringify({ event: 'sales_decision_sent_quote_repeated' }));
  }
  // Um reconhecimento não pede nada e não abre Handoff: o cliente confirma a
  // resposta que o dono já deu ("Fica sim, obrigado!") e recebe de volta só uma
  // despedida curta, sem Pendência repetida nem nova promessa (jornada real r5
  // de 11/12/2026). O assunto em espera continua com o dono; a IA não confirma
  // nem decide nada sobre ele.
  //
  // A regra é estreita de propósito (revisão de 11/12/2026): só vale para texto
  // puro, sem mídia, depois de uma resposta da empresa — nunca para comprovante
  // ou qualquer caminho de pagamento. Legenda "Obrigado!" numa imagem de
  // comprovante é evidência de pagamento, não despedida: a Pendência de
  // conferência precisa nascer.
  const acknowledgementInbound = lastInboundMessage(context);
  const acknowledgementWithoutHandoff =
    decision.handoff.reason_code !== 'PAYMENT_RECEIPT' &&
    acknowledgementInbound?.media == null &&
    answeredBeforeThisTurn(context) &&
    isPlainAcknowledgement(currentCustomerTurnText(context));
  if (
    (decision.proposed_action === 'HANDOFF' || decision.handoff.requested === true) &&
    acknowledgementWithoutHandoff
  ) {
    decision = {
      ...decision,
      reply_parts: [ACKNOWLEDGEMENT_REPLY],
      proposed_action: 'REPLY_ONLY',
      handoff: { requested: false, reason: null, reason_code: null },
      agendaAction: undefined,
      missing_required_fields: [],
    };
    console.warn(JSON.stringify({ event: 'sales_decision_acknowledgement_without_handoff' }));
  }
  // Comprovante com reserva provisória aberta: o horário continua preso e o
  // cliente recebe o texto que garante a vaga (#462, jornada de 02/12/2026).
  // O texto genérico de conferência só vale quando não há reserva aberta.
  const receiptReservationTemplate =
    decision.proposed_action === 'HANDOFF' &&
    decision.handoff.reason_code === 'PAYMENT_RECEIPT' &&
    context.agenda?.openReservation?.status === 'AGUARDANDO_PIX';
  if (receiptReservationTemplate) {
    decision = { ...decision, reply_parts: [RESERVATION_RECEIPT_REPLY] };
  }
  const catalogReply = leavesQuestionWaiting(decision, context)
    ? catalogReplyInsteadOfWaiting(context)
    : null;
  if (catalogReply) {
    decision = {
      ...decision,
      reply_parts: [catalogReply],
      proposed_action: 'REPLY_ONLY',
      handoff: { requested: false, reason: null, reason_code: null },
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
      quote_request: null,
      agendaAction: undefined,
      chasing_pending_subject: false,
    };
    console.warn(JSON.stringify({ event: 'sales_decision_catalog_reply' }));
  }
  // O Handoff continua: o dono recebe o pedido e o cliente, a pergunta (#539).
  const schedulingQuestion = missingSchedulingDataQuestion(
    decision,
    withoutRepeatedGreeting(proposed.reply_parts, context).map(softenColdTechnicalLanguage),
    context,
    (text) => guardedReplyText(text, context),
  );
  const handoffReplyParts = questionReplyParts(decision);
  // O cliente pediu outra coisa (a chave Pix) e o modelo a respondeu antes de
  // pedir os dados: só a pergunta deixaria o pedido dele sem resposta.
  const asksAnotherThing = schedulingQuestion !== null && !turnIsAboutScheduling(context);
  const answersBeforeAsking =
    asksAnotherThing &&
    (handoffReplyParts?.join(' ').includes(schedulingQuestion) ||
      (handoffReplyParts !== null &&
        currentCustomerTurnText(context).includes('?') &&
        !isWaitingMessageReply(handoffReplyParts)));
  if (schedulingQuestion && !answersBeforeAsking) {
    decision = { ...decision, reply_parts: [schedulingQuestion] };
    console.warn(JSON.stringify({ event: 'sales_decision_scheduling_question' }));
  } else if (handoffReplyParts) {
    decision = { ...decision, reply_parts: handoffReplyParts };
  }
  // Com preço, promessa ou Pix sem fonte o turno já é recusado abaixo, e a frase
  // inventada não pode sair antes: ela esconderia a violação.
  if (!hasUnsourcedClaim || decision.proposed_action === 'HANDOFF') {
    decision = withUnpublishedQuestionForOwner(
      withoutUnpublishedClaims(decision, context),
      context,
    );
  }
  decision = withChangeForOwner(
    decision,
    context,
    HANDOFF_CUSTOMER_MESSAGES.PERSON,
    isWaitingMessageReply(decision.reply_parts) ? '' : decision.reply_parts.join(' '),
  );
  let replyText = decision.reply_parts.join('\n');
  let normalizedReply = replyText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

  const allowedSources = new Set([
    `playbook:${context.playbook.version}`,
    ...context.approved_sources,
  ]);
  if (decision.knowledge_sources_used.some((source) => !allowedSources.has(source))) {
    throw new RejectedDecisionError(
      'AI decision cited a knowledge source outside the Context Pack',
    );
  }
  // Cobrança do assunto em espera: o backend responde com a espera fixa do
  // assunto mais antigo. O texto do modelo é descartado e nenhuma nova
  // Pendência nasce deste turno (#459). Uma pergunta nova sobre outro assunto
  // não é cobrança: a espera nunca a responde, e uma trava de conteúdo a leva
  // ao mesmo fallback de fatos publicados de um turno sem Pendência.
  const anotherSubject = asksAnotherSubject(
    context,
    decision.proposed_action === 'HANDOFF' &&
      decision.handoff.reason_code === 'UNANSWERED_QUESTION',
  );
  const openPendencyWaiting =
    context.open_pendencies && context.open_pendencies.length > 0 && !anotherSubject
      ? waitingMessageForSubject(context.open_pendencies[0]!.subject)
      : null;
  const waitingTurn =
    decision.chasing_pending_subject === true || isWaitingMessageReply(decision.reply_parts);
  const newQuestionOnHold =
    anotherSubject &&
    waitingTurn &&
    decision.proposed_action !== 'HANDOFF' &&
    decision.reply_parts.every((part) =>
      waitingPromisePattern.test(part.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()),
    );
  // Um Handoff de outro assunto do dono (pedido de pessoa com uma pergunta em
  // espera) ainda não tem Pendência: a espera fixa o faria sumir.
  const ownerSubject = ownerHandoffSubject(decision);
  const opensAnotherSubject =
    decision.proposed_action === 'HANDOFF' &&
    ownerSubject !== null &&
    !context.open_pendencies?.some(({ subject }) => subject === ownerSubject);
  if (newQuestionOnHold || (openPendencyWaiting && !opensAnotherSubject && waitingTurn)) {
    // O assunto em espera é outro: se o cliente acabou de pedir o preço de um
    // item publicado no catálogo, a espera não pode engolir essa resposta
    // (r8 de 09/12/2026). O valor vem do catálogo, nunca de uma inferência.
    const catalogPrice = leavesQuestionWaiting(decision, context)
      ? catalogPriceAnswerForInbound(context)
      : null;
    if (catalogPrice) {
      decision = {
        ...decision,
        reply_parts: [catalogPrice],
        proposed_action: 'REPLY_ONLY',
        handoff: { requested: false, reason: null, reason_code: null },
        agendaAction: undefined,
      };
      replyText = decision.reply_parts.join('\n');
      normalizedReply = replyText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    } else if (openPendencyWaiting) {
      return withWaitingReply(decision, openPendencyWaiting);
    } else {
      throw new RejectedDecisionError('AI reply put a new question on hold', { decision });
    }
  }
  // O aviso do orçamento sai uma vez por orçamento (#461): com o assunto já em
  // espera, um novo pedido de orçamento vira a espera fixa, que é limitada a uma
  // mensagem a cada 30 minutos. O Handoff continua para o backend atualizar o
  // escopo (o cliente pode ter corrigido medidas). Outro item não é cobrança: a
  // espera falaria do orçamento antigo e, dentro da janela, nem sairia.
  const quoteAlreadyPending = (context.open_pendencies ?? []).some(
    (pendency) => pendency.subject === 'orçamento',
  );
  const asksAnotherQuote = anotherSubject && answeredBeforeThisTurn(context);
  if (
    quoteAlreadyPending &&
    !asksAnotherQuote &&
    decision.handoff.reason_code === 'UNCATALOGUED_QUOTE' &&
    decision.proposed_action === 'HANDOFF'
  ) {
    decision = {
      ...decision,
      reply_parts: [waitingMessageForSubject('orçamento')],
      agendaAction: undefined,
    };
    replyText = decision.reply_parts.join('\n');
    normalizedReply = replyText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  }
  const handoffAction = decision.proposed_action === 'HANDOFF';
  // O orçamento fora do catálogo é a exceção: a ação continua `REQUEST_QUOTE`
  // para o worker abrir o pedido do dono, e `handoff.requested` marca que a
  // fala fixa do motivo é um Handoff de verdade.
  const quoteRequestHandoff =
    decision.proposed_action === 'REQUEST_QUOTE' &&
    decision.handoff.reason_code === 'UNCATALOGUED_QUOTE' &&
    decision.handoff.requested === true;
  if (handoffAction !== decision.handoff.requested && !quoteRequestHandoff) {
    // A resposta passa de novo por todas as travas, agora como o Handoff que ela é.
    const question = asQuestionHandoff(input, decision);
    if (question) {
      console.warn(JSON.stringify({ event: 'sales_decision_question_handoff_repaired' }));
      return validateOrdinaryDecision(question, context);
    }
    throw new RejectedDecisionError('AI decision has inconsistent handoff state');
  }
  // Handoff só por motivo fechado. Sem motivo conhecido, o backend troca por
  // uma resposta de venda determinística, sem Pendência (#458). O conflito de
  // conhecimento bloqueante é a exceção: não é motivo comercial e já tem o
  // próprio caminho crítico.
  if (
    handoffAction &&
    decision.knowledge_status === 'SUFFICIENT' &&
    !handoffCustomerMessage(decision.handoff.reason_code) &&
    // A ação de agenda é validada contra a oferta do backend; quando ela exige
    // uma pessoa, o motivo é remarcar ou cancelar depois de pago.
    !decision.agendaAction
  ) {
    throw new UnrecognizedHandoffReasonError(
      'AI proposed a handoff reason outside the closed list',
    );
  }

  // O texto do comprovante de reserva é um template do backend: ele promete o
  // horário e por isso é enviado sem passar pelos guards de promessa da IA.
  if (receiptReservationTemplate) {
    return {
      ...decision,
      memory_updates: sanitizePersistentMemoryUpdates(decision.memory_updates),
    };
  }

  // Com agenda no Context Pack, uma agendaAction é validada contra a oferta do
  // backend, e o texto do turno vira o template determinístico (preço do
  // catálogo, chave Pix padrão, horário oferecido) ou o aviso de Handoff. O
  // texto do modelo é descartado, mas uma abertura curta da IA sobrevive no
  // worker (A11): ela passa pelas mesmas travas de conteúdo, e um preço,
  // pagamento, promessa ou Pix sem fonte derruba só a abertura.
  if (decision.agendaAction && context.agenda && !handoffAction) {
    const template = agendaActionReplyParts(context.agenda, decision.agendaAction);
    const leadIn = template ? survivingAgendaLeadIn(decision.reply_parts, template) : null;
    return {
      ...decision,
      reply_parts:
        leadIn !== null && statesUnsourcedClaim(leadIn, context) ? [] : decision.reply_parts,
      memory_updates: sanitizePersistentMemoryUpdates(decision.memory_updates),
    };
  }
  // Política comercial: a resposta pode repetir exatamente desconto,
  // parcelamento e sinal do Meu Assistente. Acima disso (ou quando a resposta
  // foi "não"), o turno vira Handoff por condição fora da política, com a
  // mensagem fixa ao cliente e a Pendência do dono. Nenhuma segunda inferência.
  const commercial = commercialReplyValues(replyText, context);
  if (commercial.policy.violation) {
    return commercialPolicyExceptionDecision(decision);
  }
  if (internalDecisionFieldPattern.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to expose an internal decision field', {
      decision,
    });
  }

  // Cada valor precisa da própria fonte: o orçamento aprovado nesta conversa
  // (#461) ou o preço publicado do item citado. Misturar as duas fontes vale;
  // qualquer valor sem fonte continua barrado.
  if (commercial.values && !commercial.values.authorized) {
    if (openPendencyWaiting) return withWaitingReply(decision, openPendencyWaiting);
    throw new RejectedDecisionError('AI reply attempted to state an unapproved price or discount', {
      decision,
      logFields: priceCheckLogFields(commercial.values),
    });
  }

  const unauthorizedPayment =
    unauthorizedPaymentConfirmation.test(normalizedReply) || paidOrderPattern.test(normalizedReply);
  if (unauthorizedPayment) {
    if (openPendencyWaiting) return withWaitingReply(decision, openPendencyWaiting);
    throw new RejectedDecisionError('AI reply attempted to confirm payment without authorization', {
      decision,
    });
  }

  // The runtime has no structured warranty, delivery commitment or stock
  // authorization. Those promises require a human, unlike catalog course duration.
  if (unsupportedCommitment.test(normalizedReply)) {
    if (openPendencyWaiting) return withWaitingReply(decision, openPendencyWaiting);
    throw new RejectedDecisionError(
      'AI reply attempted an unapproved warranty, deadline or availability commitment',
      { decision },
    );
  }

  // Aprovar, reembolsar, remarcar, cancelar ou conceder a condição pedida é
  // decisão do dono. Com um assunto em espera, o modelo nunca promete isso: o
  // cliente recebe a espera fixa (#459). O guard não julga o pedido nem muda a
  // Pendência do turno.
  if (
    context.open_pendencies?.length &&
    (pendingSubjectDecisionPattern.test(normalizedReply) || grantsCondition(replyText, context))
  ) {
    if (openPendencyWaiting) return withWaitingReply(decision, openPendencyWaiting);
    throw new RejectedDecisionError('AI reply attempted to decide a subject on hold', { decision });
  }

  // Um horário na resposta precisa existir na oferta do backend; com ação de
  // agenda o texto é substituído pelo template, então o guard só vale sem ação.
  if (!decision.agendaAction && offersUnavailableTime(replyText, context)) {
    if (openPendencyWaiting) return withWaitingReply(decision, openPendencyWaiting);
    throw new AgendaTimeRejectedError('AI reply mentioned a time outside the offered agenda slots');
  }

  const attemptedPixData = statesPixData(replyText, context);
  if (attemptedPixData && !context.payment.pix) {
    throw new RejectedDecisionError('AI reply attempted to send Pix data without an approved key', {
      decision,
    });
  }
  if (attemptedPixData && context.payment.pix && !replyText.includes(context.payment.pix.key)) {
    throw new RejectedDecisionError(
      'AI reply attempted to send Pix data different from the approved key',
      { decision },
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
      { decision },
    );
  }
  if (customerRequestedPixData && !context.payment.pix && decision.proposed_action !== 'HANDOFF') {
    throw new RejectedDecisionError('AI must hand off when requested Pix data is not configured', {
      decision,
    });
  }

  const lastCustomerMessage =
    [...context.recent_messages].reverse().find((message) => message.direction === 'INBOUND')
      ?.body ?? '';
  // Estilo nunca barra: a resposta reparada é enviada e os códigos ficam no log
  // (`sales_decision_style_warning`). Só as travas de conteúdo acima barram.
  styleWarningsFor(decision, lastCustomerMessage, commercial.values?.authorized === true);

  const forOwner = withQuoteForOwner(decision, context, HANDOFF_CUSTOMER_MESSAGES.QUOTE);
  decision =
    forOwner === decision
      ? withPublishedAnswerBeforeQuote(
          decision,
          proposed.reply_parts,
          HANDOFF_CUSTOMER_MESSAGES.QUOTE,
          (sentence) => {
            const { values } = commercialReplyValues(sentence, context);
            return (
              values?.authorized === true &&
              values.fromCatalog > 0 &&
              passesReplyGuards(sentence, context)
            );
          },
        )
      : rebalanceReplyParts(forOwner);
  // `Orçamento enviado` é do orçamento que o dono mandou. Um preço do catálogo não
  // é orçamento, e o card ficaria com o valor de um assunto e o resumo de outro.
  if (
    decision.contact_stage === 'Orçamento enviado' &&
    (commercial.values
      ? commercial.values.fromCatalog > 0 && commercial.values.fromQuote === 0
      : !context.approved_quote && !context.quote_state)
  ) {
    decision = { ...decision, contact_stage: 'Em atendimento' };
  }

  return {
    ...decision,
    memory_updates: sanitizePersistentMemoryUpdates(decision.memory_updates),
  };
}

/**
 * Códigos de estilo que o turno apresentou depois do reparo determinístico.
 * São registrados no log e nunca recusam a resposta (issue #457).
 */
export function styleWarningsFor(
  decision: SalesTurnDecision,
  lastCustomerMessage: string,
  hasValidatedCatalogPrice: boolean,
): string[] {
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
  if (decision.proposed_action === 'HANDOFF' && decision.reply_parts.length !== 1) {
    styleWarnings.push('handoff_must_be_one_short_message');
  }
  if (
    decision.proposed_action === 'HANDOFF' &&
    /\b(?:pode|consegue)\s+(?:assumir|atender|organizar|responder|trabalhar|entender|manter)\b/i.test(
      decision.reply_parts.join('\n'),
    )
  ) {
    styleWarnings.push('handoff_repeated_product_pitch');
  }
  return styleWarnings;
}

export async function acceptSalesDecision(
  decide: SalesExternalAdapters['decide'],
  context: ContextPack,
): Promise<{ decision: SalesTurnDecision; styleWarnings: readonly string[] | null }> {
  const rawDecision = await decide(context);
  const decision = validateSalesDecision(rawDecision, context);
  const lastCustomerMessage =
    [...context.recent_messages].reverse().find((message) => message.direction === 'INBOUND')
      ?.body ?? '';
  const { values } = commercialReplyValues(decision.reply_parts.join('\n'), context);
  const warnings = styleWarningsFor(decision, lastCustomerMessage, values?.authorized === true);
  return {
    decision,
    styleWarnings: warnings.length > 0 ? warnings : null,
  };
}
