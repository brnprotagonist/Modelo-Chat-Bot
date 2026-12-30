import { announcesPayment, mentionsRefund } from '@pulso/database';
import { agendaServiceName, agendaTimeFallbackDecision, offeredLabels } from './agenda.js';
import {
  acceptedBooking,
  bookingAcceptanceReplyParts,
  closingReplyParts,
  lastReplyBodies,
  lastReplyIsAboutBooking,
} from './booking-acceptance.js';
import { sentencesOf, turnIsAboutScheduling } from './unconfirmed-time.js';
import { approvedQuoteReply } from './approved-quote-reply.js';
import { closedHandoffReasonText } from './handoff.js';
import {
  AI_CONTACT_STAGES,
  type ContextPack,
  type HandoffReasonCode,
  type SalesTurnDecision,
} from './contracts.js';
import {
  answeredBeforeThisTurn,
  CONTINUATION_WITHOUT_GREETING_REPLY,
  customerOnlyGreets,
  customerRecentlyRequestedPix,
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from './decision.js';
import { businessFactForRequest } from './business-facts.js';
import {
  catalogFor,
  catalogItemsNamedIn,
  chargedBySuffix,
  formatPrice,
  humanPricingWordsPattern,
  isBarePriceQuestion,
  missingAttributeQuestion,
  normalize,
  priceRequestPattern,
  publishedPriceReply,
} from './catalog-price-request.js';
import { mostSpecificItem } from './catalog-specificity.js';
import {
  asksUnseenReschedule,
  awaitsPayment,
  currentTurnHasFile,
  personReasonFor,
  RESCHEDULE_REPLY,
} from './customer-reason.js';
import { currentCustomerTurnText } from './price-authorization.js';
import { speaksOfExistingBooking } from './scheduling-question.js';
import { customerWantsSlot, scheduleRequestPattern } from './slot-offer.js';
import { emergencyDecision, emergencyFollowUp, emergencyGoesOn } from './emergency.js';
import { asksAnotherSubject, isDirectQuestion } from './pending-chase.js';
import { receiptReservationOwnerState, RESERVATION_RECEIPT_REPLY } from './post-reservation.js';

/** Saudação isolada, sem pedido junto, como "Oi, tudo bem?". */
const greetingWords = new Set([
  'oi',
  'ola',
  'bom',
  'boa',
  'dia',
  'tarde',
  'noite',
  'tudo',
  'bem',
  'e',
  'ai',
  'opa',
]);

function isGreetingOnly(text: string): boolean {
  const words = normalize(text).split(' ').filter(Boolean);
  return words.length > 0 && words.every((word) => greetingWords.has(word));
}

type InboundMessage = ContextPack['recent_messages'][number];

/** Comprovante enviado como imagem, documento ou anunciado no próprio texto. */
function isReceiptMessage(message: InboundMessage): boolean {
  if (message.media?.kind === 'IMAGE' || message.media?.kind === 'DOCUMENT') return true;
  return /\bcomprovante\b/.test(normalize(message.body ?? ''));
}

/**
 * Evidência de pagamento na mensagem, a mesma que abre a verificação no
 * banco: texto, legenda, transcrição ou fato visível. Uma foto qualquer não é
 * comprovante.
 */
function isPaymentReceiptEvidence(message: InboundMessage, context: ContextPack): boolean {
  return announcesPayment(
    [
      message.body ?? '',
      message.media?.transcript ?? '',
      ...(message.media?.observation?.visible_facts ?? []),
    ].join('\n'),
    { paymentExpected: currentTurnHasFile(context) },
  );
}

/** O cliente perguntou sobre desconto; nenhuma chave Pix foi pedida por isso. */
const discountQuestionPattern = /\bdescont\w*|\bpromo\w*|\bcupo\w*|\babaix\w*|\bbarat\w*/;

/**
 * Resposta de desconto com a política do Meu Assistente. Sem política no
 * Context Pack, o assunto continua no Handoff de condição comercial.
 */
function discountPolicyReply(context: ContextPack): string | null {
  const discount = context.commercial_policy?.discount;
  if (!discount) return null;
  if (!discount.offered) return 'Não temos desconto.';
  if (discount.maxPercentPix === null) return null;
  return `No Pix, damos até ${discount.maxPercentPix}% de desconto.`;
}

const installmentQuestionPattern = /\bparcel\w*|\b\d{1,2}\s*x\b|\b(?:em|de)\s+\w+\s+vezes\b/;

/** Resposta de parcelamento com a política do Meu Assistente, sem calcular a parcela. */
function installmentPolicyReply(context: ContextPack, question: string): string | null {
  const policy = context.commercial_policy?.installments;
  if (!policy) return null;
  if (!policy.offered) return 'Não parcelamos.';
  if (policy.maxInstallments === null) return null;
  const asked = Number(/\b(\d{1,2})\s*(?:x|vezes)\b/.exec(question)?.[1] ?? 0);
  if (asked > policy.maxInstallments) return null;
  const interest = policy.withInterest === false ? ' sem juros' : '';
  return `Dá sim! A gente parcela em até ${policy.maxInstallments}x${interest}.`;
}

const thanksPattern = /\b(?:obrigad[oa]|obg|brigad[oa]|valeu|vlw|agradec\w*)\b/;
export const THANKS_REPLY = 'Por nada! Qualquer coisa, é só me chamar.';

/**
 * Pergunta de aderência: "Vocês fazem o treinamento?", "A empresa atende isso?".
 * A resposta existe no catálogo publicado quando o item citado é único.
 */
const fitQuestionPattern =
  /\b(?:voces|vcs|voce|empresa)\b[^?]{0,80}\b(?:fazem|faz|fazer|atendem|atende|atender|trabalham|trabalha|realizam|realiza|oferecem|oferece|teriam|ministram|ministra|d[aã]o|d[aá])\b/;

/**
 * Item do catálogo que responde a uma pergunta de aderência, com o preço
 * publicado. Devolve `null` em qualquer dúvida: outra pergunta (preço, agenda,
 * desconto) ou item ambíguo continua no fallback normal e pode virar Handoff.
 */
export function catalogFitForRequest(
  context: ContextPack,
): { name: string; price: string | null; chargedBy: string } | null {
  const inbound = [...context.recent_messages]
    .reverse()
    .filter((message) => message.direction === 'INBOUND')
    .slice(0, 3)
    .map((message) => normalize(message.body ?? ''));
  const lastInbound = inbound[0] ?? '';
  if (!fitQuestionPattern.test(lastInbound)) return null;
  // Preço, agenda e condição comercial têm o próprio caminho; não são aderência.
  if (
    priceRequestPattern.test(lastInbound) ||
    scheduleRequestPattern.test(lastInbound) ||
    humanPricingWordsPattern.test(lastInbound)
  ) {
    return null;
  }
  const item = mostSpecificItem(lastInbound, catalogItemsNamedIn(catalogFor(context), lastInbound));
  if (!item) return null;
  return {
    name: item.name,
    price: item.priceCents === null ? null : formatPrice(item.priceCents),
    chargedBy: chargedBySuffix(item.chargedBy),
  };
}

/** Novo, Comprou e Sem interesse voltam a Em atendimento; as outras Etapas ficam. */
function priceFallbackStage(stage: string): (typeof AI_CONTACT_STAGES)[number] {
  const kept = AI_CONTACT_STAGES.find((candidate) => candidate === stage);
  return kept && kept !== 'Novo' && kept !== 'Sem interesse' ? kept : 'Em atendimento';
}

/**
 * Resposta determinística curta validada pelas mesmas travas da IA. Se a
 * própria resposta determinística for barrada, o chamador cai no Handoff.
 */
function validatedFallbackReply(
  context: ContextPack,
  input: {
    reply: string;
    intent: string;
    commercial_stage: string;
    contact_stage: (typeof AI_CONTACT_STAGES)[number];
    signals: string[];
    classification_reason: string;
    source: string;
    next_best_action: string;
  },
): SalesTurnDecision | null {
  try {
    return validateSalesDecision(
      {
        reply_parts: [input.reply],
        intent: input.intent,
        commercial_stage: input.commercial_stage,
        contact_stage: input.contact_stage,
        temperature: 'MORNO',
        signals: input.signals,
        classification_reason: input.classification_reason,
        objection: null,
        facts_learned: [],
        media_observations: [],
        knowledge_sources_used: [input.source],
        knowledge_status: 'SUFFICIENT',
        missing_required_fields: [],
        next_best_action: input.next_best_action,
        proposed_action: 'REPLY_ONLY',
        handoff: { requested: false, reason: null },
        memory_updates: [],
        opportunity_updates: [],
      },
      context,
    );
  } catch {
    return null;
  }
}

/** Texto antigo, mantido quando o motivo real da rejeição não é conhecido. */
export const GENERIC_REJECTION_REASON = 'Resposta automática bloqueada por regra comercial.';

/** Condição comercial que só a política do Playbook pode responder. */
const commercialConditionPattern =
  /\b(?:descont\w*|parcel\w*|negocia\w*|barat\w*|abaix\w*|juros|entrada|sinal|mensal\w*|cupo\w*|promo\w*|condic\w*|pagamento|cartao|credito|debito|boleto|pix|vezes|vista)\b/;

/** Resposta de venda determinística quando o motivo do Handoff não é fechado. */
export const SALES_FALLBACK_REPLY =
  'Me conta um pouco mais do que você precisa, que eu te ajudo a seguir';

/** A mesma resposta para quem já respondeu a uma pergunta ou recebeu um preço. */
const BOOKED_CUSTOMER_REPLY = 'Certo! Quer confirmar, remarcar ou cancelar esse horário?';
export const ONGOING_SALE_FALLBACK_REPLY =
  'Certo! Quer que eu já feche pra você ou ficou alguma dúvida?';

/**
 * Motivo acionável que a Pendência de Handoff mostra ao dono. Só texto de
 * produto em português: códigos e mensagens internas nunca chegam ao painel.
 */
const rejectionOwnerReasons: ReadonlyArray<readonly [RegExp, string]> = [
  [/unapproved price or discount/i, 'A IA citou um preço fora do catálogo'],
  [
    /unapproved warranty, deadline or availability commitment/i,
    'A IA prometeu prazo ou condição sem fonte',
  ],
  [/confirm payment without authorization/i, 'A IA confirmou um pagamento sem autorização'],
  [
    /knowledge source outside the Context Pack/i,
    'A IA usou uma informação fora do que está aprovado',
  ],
  [
    /Pix data without an approved key|Pix data different from the approved key/i,
    'A IA tentou enviar uma chave Pix sem autorização',
  ],
  [/omitted the approved Pix key/i, 'A IA não enviou a chave Pix que o cliente pediu'],
  [
    /requested Pix data is not configured/i,
    'O cliente pediu a chave Pix, mas a empresa ainda não cadastrou uma',
  ],
  [/expose an internal decision field/i, 'A IA escreveu um termo interno na resposta'],
  [
    /period_heavy_bubble|long_bubble|long_total_reply|long_single_bubble/i,
    'A IA escreveu uma resposta longa demais para uma mensagem só',
  ],
  [/failed style guardrails/i, 'A IA escreveu uma resposta fora do padrão da conversa'],
  [/failed schema validation/i, 'A IA não conseguiu montar uma resposta válida'],
  [/conversation style guardrails/i, 'A IA escreveu uma resposta fora do padrão da conversa'],
];

/** Motivo legível da rejeição do guard; `null` quando a mensagem é desconhecida. */
export function ownerReasonForRejection(rejection: unknown): string | null {
  const message = rejection instanceof Error ? rejection.message : '';
  for (const [pattern, reason] of rejectionOwnerReasons) {
    if (pattern.test(message)) return reason;
  }
  return null;
}

/**
 * Motivo fechado que a última mensagem do cliente pede, depois de o guard ter
 * barrado a resposta da IA. Só o que a mensagem pede explicitamente entra; em
 * qualquer dúvida o turno vira resposta de venda, sem Pendência (#458).
 */
function closedReasonForCustomer(
  context: ContextPack,
): { reasonCode: HandoffReasonCode; message: string } | null {
  const lastInboundMessage = [...context.recent_messages]
    .reverse()
    .find((message) => message.direction === 'INBOUND');
  const lastInbound = normalize(lastInboundMessage?.body ?? '');
  if (!lastInbound) return null;

  const personReason = personReasonFor(lastInbound, context);
  if (personReason) {
    return { reasonCode: personReason, message: HANDOFF_CUSTOMER_MESSAGES.PERSON };
  }

  // Comprovante sem orçamento nem reserva abertos continua sendo conferência
  // humana, com o mesmo texto do fluxo do Pix.
  if (lastInboundMessage && isPaymentReceiptEvidence(lastInboundMessage, context)) {
    return {
      reasonCode: 'PAYMENT_RECEIPT',
      message: HANDOFF_CUSTOMER_MESSAGES.RECEIPT,
    };
  }

  // Status de pagamento não se confirma sem autorização: a IA vai conferir.
  if (
    /\bpaguei\b|\bcaiu\b|\brecebi\b|(?:\bpagamento\b|\bpix\b)[^.!?\n]{0,30}\b(?:caiu|confirmad\w*|recebid\w*|aprovad\w*)\b/.test(
      lastInbound,
    )
  ) {
    return {
      reasonCode: 'UNANSWERED_QUESTION',
      message: HANDOFF_CUSTOMER_MESSAGES.QUESTION,
    };
  }

  if (commercialConditionPattern.test(lastInbound)) {
    return {
      reasonCode: 'COMMERCIAL_POLICY_EXCEPTION',
      message: HANDOFF_CUSTOMER_MESSAGES.CONDITION,
    };
  }

  if (asksUnseenReschedule(context)) {
    return { reasonCode: 'UNANSWERED_QUESTION', message: RESCHEDULE_REPLY };
  }

  // Um horário sem agenda no Context Pack não pode ser confirmado: vira a
  // pergunta leve, e a IA continua a venda depois. "Amanhã às 10h" depois de a
  // empresa perguntar o dia é o mesmo pedido, sem a palavra "horário".
  if (
    !context.agenda &&
    (scheduleRequestPattern.test(lastInbound) ||
      (lastReplyIsAboutBooking(context) && turnIsAboutScheduling(context)))
  ) {
    return {
      reasonCode: 'UNANSWERED_QUESTION',
      message: HANDOFF_CUSTOMER_MESSAGES.QUESTION,
    };
  }

  // Um pedido de preço sem assunto próprio ("Quanto fica mesmo?") não nomeia
  // item algum: não há orçamento a pedir ao dono, e a conversa continua com a
  // IA. Só a mensagem que nomeia algo fora do catálogo vira pedido do dono.
  if (
    priceRequestPattern.test(lastInbound) &&
    catalogItemsNamedIn(catalogFor(context), lastInbound).length === 0 &&
    !isBarePriceQuestion(lastInbound)
  ) {
    return {
      reasonCode: 'UNCATALOGUED_QUOTE',
      message: HANDOFF_CUSTOMER_MESSAGES.QUOTE,
    };
  }

  return null;
}

/**
 * Decisão de Handoff com a mensagem fixa do motivo fechado. O texto do modelo
 * nunca chega ao cliente; o motivo legível fica com o dono na Pendência.
 */
function closedReasonDecision(
  context: ContextPack,
  reasonCode: HandoffReasonCode,
  message: string,
): SalesTurnDecision {
  return validateSalesDecision(
    {
      reply_parts: [message],
      intent: 'HUMAN_REVIEW',
      commercial_stage: 'HANDOFF',
      temperature: 'MORNO',
      signals: ['motivo fechado de Handoff reconhecido no backend'],
      classification_reason: 'Fallback determinístico pelo motivo fechado do Handoff.',
      objection: null,
      facts_learned: [],
      media_observations: [],
      knowledge_sources_used: [`playbook:${context.playbook.version}`],
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
      next_best_action: 'Responsável humano deve continuar a conversa.',
      proposed_action: 'HANDOFF',
      handoff: {
        requested: true,
        reason: closedHandoffReasonText(reasonCode) ?? reasonCode,
        reason_code: reasonCode,
      },
      memory_updates: [],
      opportunity_updates: [],
    },
    context,
  );
}

/**
 * Comprovante sem orçamento nem reserva abertos é sempre conferência humana:
 * a decisão do modelo é substituída pelo motivo fechado, com o texto fixo ao
 * cliente e a Pendência do dono, sem segunda inferência. Com orçamento enviado
 * ou reserva aguardando Pix, o fluxo próprio do comprovante continua valendo.
 */
export function receiptVerificationDecision(context: ContextPack): SalesTurnDecision | null {
  const lastInbound = [...context.recent_messages]
    .reverse()
    .find((message) => message.direction === 'INBOUND');
  if (!lastInbound || awaitsPayment(context)) return null;
  if (!isPaymentReceiptEvidence(lastInbound, context)) return null;
  return {
    ...closedReasonDecision(context, 'PAYMENT_RECEIPT', HANDOFF_CUSTOMER_MESSAGES.RECEIPT),
    contact_stage: 'Comprovante enviado',
  };
}

/**
 * Resposta de venda determinística quando a IA pediu Handoff fora da lista
 * fechada: a conversa continua com a IA, sem Pendência (#458). Nenhum preço,
 * prazo ou condição é inventado aqui.
 */
function salesReplyDecision(context: ContextPack): SalesTurnDecision {
  const booked = speaksOfExistingBooking(context);
  const lastReply = lastReplyBodies(context).join('\n');
  const ongoing =
    /\?|r\$/i.test(lastReply) &&
    !lastReply.includes(ONGOING_SALE_FALLBACK_REPLY) &&
    !priceRequestPattern.test(normalize(currentCustomerTurnText(context)));
  return validateSalesDecision(
    {
      reply_parts: [
        booked
          ? BOOKED_CUSTOMER_REPLY
          : ongoing
            ? ONGOING_SALE_FALLBACK_REPLY
            : SALES_FALLBACK_REPLY,
      ],
      intent: 'DISCOVERY',
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      temperature: 'MORNO',
      signals: ['a IA pediu Handoff fora dos motivos fechados'],
      classification_reason: 'Fallback determinístico de venda no lugar de um Handoff sem motivo.',
      objection: null,
      facts_learned: [],
      media_observations: [],
      knowledge_sources_used: [`playbook:${context.playbook.version}`],
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
      next_best_action: 'Aguardar o cliente contar o que precisa para seguir a venda.',
      proposed_action: 'REPLY_ONLY',
      handoff: { requested: false, reason: null, reason_code: null },
      memory_updates: [],
      opportunity_updates: [],
    },
    context,
  );
}

/** "Pode ser?" e "Fechamos por esse valor?" só fazem sentido com a frase recusada. */
const DEPENDENT_QUESTION_PATTERN =
  /\b(?:ess[ae]s?(?! (?:horario|dia|data|servico))|iss?o|ness[ae]s?|valor(?:es)?|precos?|pode ser|fech\w*|combinado)\b/;
const MIN_QUESTION_WORDS = 4;

/**
 * A trava recusa a resposta inteira por causa de uma frase. As outras frases ainda
 * respondem ao cliente: elas saem, cada uma aprovada pelas mesmas travas, desde que
 * terminem numa pergunta que se entende sozinha. A fala genérica ignoraria o que o
 * cliente acabou de dizer (produção de 29/12/2026).
 */
function approvedRemainder(context: ContextPack, rejection: unknown): SalesTurnDecision | null {
  const rejected = rejection instanceof RejectedDecisionError ? rejection.decision : undefined;
  if (rejected?.proposed_action !== 'REPLY_ONLY' || rejected.agendaAction) return null;
  if (priceRequestPattern.test(normalize(currentCustomerTurnText(context)))) return null;
  const approve = (reply: string) => {
    const decision = validatedFallbackReply(context, {
      reply,
      intent: rejected.intent,
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      signals: ['a trava retirou só a frase sem fonte'],
      classification_reason: 'Resposta da IA sem a frase recusada pela trava.',
      source: `playbook:${context.playbook.version}`,
      next_best_action: 'Aguardar a resposta do cliente à pergunta.',
    });
    return decision?.proposed_action === 'REPLY_ONLY' &&
      decision.reply_parts.join(' ').includes(reply)
      ? decision
      : null;
  };
  const kept = rejected.reply_parts
    .flatMap(sentencesOf)
    .map((sentence) => sentence.trim())
    .filter((sentence) => approve(sentence) !== null);
  const question = kept.at(-1) ?? '';
  if (
    !question.endsWith('?') ||
    question.split(/\s+/).length < MIN_QUESTION_WORDS ||
    DEPENDENT_QUESTION_PATTERN.test(normalize(question))
  ) {
    return null;
  }
  return approve(kept.join(' ')) ?? approve(question);
}

/**
 * Resposta determinística quando a decisão da IA foi rejeitada: dados Pix
 * aprovados, o preço publicado pedido, a mensagem fixa de um motivo fechado ou
 * uma resposta de venda. Nunca chama o modelo de novo (PM-20261110-970251c2) e
 * nunca manda o aviso genérico de Handoff (issues #457 e #458). O simulador usa
 * a mesma função para mostrar ao dono o que o WhatsApp vai responder.
 */
export function rejectedDecisionFallback(
  context: ContextPack,
  rejection?: unknown,
): SalesTurnDecision {
  const emergency = emergencyDecision(context);
  if (emergency) return emergency;
  const source = `playbook:${context.playbook.version}`;

  if (customerRecentlyRequestedPix(context) && context.payment.pix) {
    const depositRequired = context.commercial_policy?.deposit?.required === true;
    const nextStep = depositRequired ? 'Quando fizer o sinal' : 'Quando fizer o Pix';
    return validateSalesDecision(
      {
        reply_parts: [
          `Claro! A chave Pix é ${context.payment.pix.key}, em nome de ${context.payment.pix.recipient_name}. ${nextStep}, me manda o comprovante por aqui`,
        ],
        intent: 'PAYMENT',
        commercial_stage: 'CLOSING',
        temperature: 'QUENTE',
        signals: ['cliente pediu os dados de pagamento'],
        classification_reason: 'Fallback determinístico com dados Pix aprovados do tenant.',
        objection: null,
        facts_learned: [],
        media_observations: [],
        knowledge_sources_used: [source],
        knowledge_status: 'SUFFICIENT',
        missing_required_fields: [],
        next_best_action: 'Aguardar pagamento ou comprovante para verificação humana.',
        proposed_action: 'REPLY_ONLY',
        handoff: { requested: false, reason: null },
        memory_updates: [],
        opportunity_updates: [],
      },
      context,
    );
  }

  // O cliente aceitou agendar ("sim"): ele recebe os horários livres do serviço
  // oferecido ou, sem agenda para ele, a pergunta do dia. A fala genérica de
  // descoberta ignoraria o aceite (produção de 29/12/2026).
  if (acceptedBooking(context)) {
    const parts = bookingAcceptanceReplyParts(context);
    return {
      ...agendaTimeFallbackDecision(context),
      reply_parts: parts,
      signals: ['cliente aceitou agendar'],
      classification_reason: 'Fallback determinístico do aceite de agendamento.',
      next_best_action: 'Aguardar o dia e o horário do cliente.',
    };
  }

  // Um pedido de horário com agenda no Context Pack recebe os horários que o
  // backend calculou, no mesmo texto determinístico do guard de horário.
  const lastInboundMessage = [...context.recent_messages]
    .reverse()
    .find((message) => message.direction === 'INBOUND');
  const lastInbound = normalize(lastInboundMessage?.body ?? '');
  // Pergunta de desconto é respondida pela política publicada, nunca pela
  // chave Pix (jornada real de 02/12/2026, achado A).
  if (discountQuestionPattern.test(lastInbound)) {
    const reply = discountPolicyReply(context);
    if (reply) {
      const discountDecision = validatedFallbackReply(context, {
        reply,
        intent: 'NEGOCIACAO',
        commercial_stage: 'NEGOCIACAO',
        contact_stage: priceFallbackStage(context.contact.stage),
        signals: ['cliente perguntou sobre desconto'],
        classification_reason: 'Fallback determinístico com a política comercial publicada.',
        source,
        next_best_action: 'Aguardar a resposta do cliente sobre a política.',
      });
      if (discountDecision) return discountDecision;
    }
  }
  if (installmentQuestionPattern.test(lastInbound)) {
    const reply = installmentPolicyReply(context, lastInbound);
    const installmentDecision =
      reply === null
        ? null
        : validatedFallbackReply(context, {
            reply,
            intent: 'NEGOCIACAO',
            commercial_stage: 'NEGOCIACAO',
            contact_stage: priceFallbackStage(context.contact.stage),
            signals: ['cliente perguntou sobre parcelamento'],
            classification_reason: 'Fallback determinístico com a política comercial publicada.',
            source,
            next_best_action: 'Aguardar a resposta do cliente sobre o parcelamento.',
          });
    if (installmentDecision) return installmentDecision;
  }
  if (
    context.agenda &&
    offeredLabels(context.agenda).length > 0 &&
    scheduleRequestPattern.test(lastInbound) &&
    customerWantsSlot(context)
  ) {
    return {
      ...agendaTimeFallbackDecision(context),
      signals: ['cliente pediu um horário da agenda'],
    };
  }

  // Comprovante com orçamento enviado ou reserva aguardando Pix: acusa o
  // recebimento e deixa a conferência para o dono, sem confirmar o pagamento.
  // Na reserva, o texto é o fixo que garante o horário e pausa o prazo (#462);
  // ele é um template do backend, então não passa pelo guard de promessa da IA.
  if (
    lastInboundMessage &&
    awaitsPayment(context) &&
    isReceiptMessage(lastInboundMessage) &&
    !mentionsRefund(lastInbound)
  ) {
    const openReservation =
      context.agenda?.openReservation?.status === 'AGUARDANDO_PIX'
        ? context.agenda.openReservation
        : null;
    if (openReservation) {
      const state = receiptReservationOwnerState({
        serviceName: agendaServiceName(context.agenda!, openReservation.catalogItemId),
        label: openReservation.label,
      });
      return {
        reply_parts: [RESERVATION_RECEIPT_REPLY],
        intent: 'PAYMENT',
        commercial_stage: 'CLOSING',
        contact_stage: state.contact_stage,
        temperature: 'MORNO',
        signals: ['cliente enviou comprovante para conferência'],
        classification_reason:
          'Fallback determinístico acusa o comprovante da reserva sem confirmar o pagamento.',
        owner_summary: state.owner_summary,
        objection: null,
        facts_learned: [],
        media_observations: [],
        knowledge_sources_used: [source],
        knowledge_status: 'SUFFICIENT',
        missing_required_fields: [],
        next_best_action: state.next_best_action,
        proposed_action: 'REPLY_ONLY',
        handoff: { requested: false, reason: null },
        memory_updates: [],
        opportunity_updates: [],
      };
    }
    const receipt = validatedFallbackReply(context, {
      reply: HANDOFF_CUSTOMER_MESSAGES.RECEIPT,
      intent: 'PAYMENT',
      commercial_stage: 'CLOSING',
      contact_stage: 'Comprovante enviado',
      signals: ['cliente enviou comprovante para conferência'],
      classification_reason:
        'Fallback determinístico acusa o comprovante sem confirmar o pagamento.',
      source,
      next_best_action: 'Conferir o comprovante antes de confirmar o pagamento.',
    });
    if (receipt) return receipt;
  }

  // Orçamento enviado pelo painel (#461): a pergunta do valor recebe o valor
  // aprovado, e não o aviso de um orçamento novo (jornada real de 09/12/2026).
  const quoteReply =
    priceRequestPattern.test(lastInbound) && !commercialConditionPattern.test(lastInbound)
      ? approvedQuoteReply(context, { text: lastInbound, bare: isBarePriceQuestion(lastInbound) })
      : null;
  if (quoteReply) {
    const quoteDecision = validatedFallbackReply(context, {
      reply: quoteReply,
      intent: 'PRICE',
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      signals: ['cliente perguntou o valor do orçamento enviado'],
      classification_reason: 'Fallback determinístico com o orçamento aprovado pelo dono.',
      source,
      next_best_action: 'Aguardar a resposta do cliente ao orçamento enviado.',
    });
    if (quoteDecision) return quoteDecision;
  }

  const priceReply = publishedPriceReply(context);
  if (priceReply) {
    // O simulador isolado cita o catálogo do rascunho; o WhatsApp cita o aprovado.
    const catalogSource = context.approved_sources.includes('catalog:owner-draft-preview')
      ? 'catalog:owner-draft-preview'
      : 'catalog:owner-approved';
    try {
      // Sem segunda inferência: o backend repete o valor publicado no formato validado.
      return validateSalesDecision(
        {
          reply_parts: [priceReply],
          intent: 'PRICE',
          // Preço publicado não depende de pessoa: a conversa segue com a IA, e a
          // Etapa atual fica, para um reprocessamento nunca rebaixar o contato.
          commercial_stage: 'Em atendimento',
          contact_stage: priceFallbackStage(context.contact.stage),
          temperature: 'MORNO',
          signals: ['cliente pediu o preço de um item do catálogo publicado'],
          classification_reason: 'Fallback determinístico com o preço do catálogo publicado.',
          objection: null,
          facts_learned: [],
          media_observations: [],
          knowledge_sources_used: [catalogSource],
          knowledge_status: 'SUFFICIENT',
          missing_required_fields: [],
          next_best_action: 'Aguardar a resposta do cliente ao preço publicado.',
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: false, reason: null },
          memory_updates: [],
          opportunity_updates: [],
        },
        context,
      );
    } catch {
      // Se nem o preço publicado passar na validação, a equipe assume.
    }
  }

  const attributeQuestion = missingAttributeQuestion(context);
  if (attributeQuestion) {
    const questionDecision = validatedFallbackReply(context, {
      reply: attributeQuestion,
      intent: 'PRICE',
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      signals: ['cliente pediu preço sem dizer qual opção do catálogo'],
      classification_reason: 'Fallback determinístico que pede o dado que define o preço.',
      source,
      next_best_action: 'Aguardar o dado que falta para dizer o preço publicado.',
    });
    if (questionDecision) return questionDecision;
  }

  // Pergunta de aderência a um serviço que existe no catálogo publicado recebe
  // o nome e o preço do catálogo e uma pergunta de próximo passo, em vez de
  // Handoff (jornada real de 01/12/2026, #7).
  const fit = catalogFitForRequest(context);
  if (fit) {
    const catalogSource = context.approved_sources.includes('catalog:owner-draft-preview')
      ? 'catalog:owner-draft-preview'
      : 'catalog:owner-approved';
    const replyParts =
      fit.price === null
        ? [`Sim, fazemos ${fit.name}!`, 'Quer que eu te conte como funciona?']
        : [
            `Sim, fazemos! ${fit.name} custa ${fit.price}${fit.chargedBy}`,
            'Quer que eu te conte como funciona?',
          ];
    try {
      return validateSalesDecision(
        {
          reply_parts: replyParts,
          intent: 'FIT',
          commercial_stage: 'Em atendimento',
          contact_stage: priceFallbackStage(context.contact.stage),
          temperature: 'MORNO',
          signals: ['cliente perguntou se a empresa faz um item do catálogo publicado'],
          classification_reason: 'Fallback determinístico de aderência com o catálogo publicado.',
          objection: null,
          facts_learned: [],
          media_observations: [],
          knowledge_sources_used: [catalogSource],
          knowledge_status: 'SUFFICIENT',
          missing_required_fields: [],
          next_best_action: 'Aguardar a resposta do cliente sobre o serviço citado.',
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: false, reason: null },
          memory_updates: [],
          opportunity_updates: [],
        },
        context,
      );
    } catch {
      // Se a resposta de aderência não passar na validação, o Handoff continua.
    }
  }

  const fact = businessFactForRequest(context, lastInboundMessage?.body ?? '');
  if (fact) {
    const factDecision = validatedFallbackReply(context, {
      reply: fact,
      intent: 'BUSINESS_FACT',
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      signals: ['cliente perguntou um dado da empresa'],
      classification_reason: 'Fallback determinístico com a frase do dono sobre a empresa.',
      source,
      next_best_action: 'Aguardar a resposta do cliente ao dado informado.',
    });
    if (factDecision) return factDecision;
  }

  // Saudação isolada recebe uma saudação curta com um convite, na primeira
  // resposta e também quando o cliente volta só com um "oi". Nenhuma Etapa
  // silencia a IA.
  if (isGreetingOnly(lastInbound)) {
    const greeting = validatedFallbackReply(context, {
      reply: !answeredBeforeThisTurn(context)
        ? 'Oi! Tudo bem? Me conta, o que você tá procurando?'
        : customerOnlyGreets(context)
          ? 'Oi! Tudo bem? No que posso te ajudar hoje?'
          : CONTINUATION_WITHOUT_GREETING_REPLY,
      intent: 'GREETING',
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      signals: ['cliente cumprimentou sem pedido junto'],
      classification_reason: 'Fallback determinístico com saudação após rejeição de guardrail.',
      source,
      next_best_action: 'Aguardar o cliente contar o que procura.',
    });
    if (greeting) return greeting;
  }

  // O cliente pediu os dados Pix e a empresa não tem chave: a IA não pode
  // confirmar o que não existe. Vira a pendência leve de pergunta sem resposta.
  if (customerRecentlyRequestedPix(context) && !context.payment.pix) {
    return closedReasonDecision(context, 'UNANSWERED_QUESTION', HANDOFF_CUSTOMER_MESSAGES.QUESTION);
  }

  // Motivos fechados reconhecidos na mensagem do cliente: a mensagem fixa
  // substitui qualquer aviso genérico. Fora deles, o turno continua a venda.
  const closedReason = closedReasonForCustomer(context);
  if (closedReason) {
    return closedReasonDecision(context, closedReason.reasonCode, closedReason.message);
  }

  // Pergunta direta, ou pedido novo com outro assunto em espera ("inclui a
  // tosa"), que as fontes determinísticas não responderam. O aviso
  // genérico de descoberta finge que o cliente não perguntou nada; a fala fixa
  // de pergunta sem resposta reconhece a pergunta e a Pendência leve garante o
  // retorno prometido (jornada real de 09/12/2026, T3). Pedido de preço fica de
  // fora: sem item identificável, o backend segue a venda sem inventar valor.
  if (
    lastInboundMessage &&
    (isDirectQuestion(lastInboundMessage.body ?? '') || asksAnotherSubject(context, false)) &&
    !priceRequestPattern.test(lastInbound)
  ) {
    return closedReasonDecision(context, 'UNANSWERED_QUESTION', HANDOFF_CUSTOMER_MESSAGES.QUESTION);
  }
  if (emergencyGoesOn(context)) return emergencyFollowUp(context);
  if (thanksPattern.test(lastInbound) && answeredBeforeThisTurn(context)) {
    const thanks = validatedFallbackReply(context, {
      reply: THANKS_REPLY,
      intent: 'THANKS',
      commercial_stage: 'Em atendimento',
      contact_stage: priceFallbackStage(context.contact.stage),
      signals: ['cliente agradeceu'],
      classification_reason: 'Fallback determinístico para um agradecimento.',
      source,
      next_best_action: 'Aguardar o cliente voltar a falar.',
    });
    if (thanks) return thanks;
  }
  const remainder = approvedRemainder(context, rejection);
  if (remainder) return remainder;
  const closing = closingReplyParts(context);
  const reply = salesReplyDecision(context);
  if (!closing) return reply;
  return {
    ...reply,
    reply_parts: closing,
    signals: ['cliente aceitou'],
    classification_reason: 'Fallback determinístico que leva o aceite ao fechamento.',
    next_best_action: 'Aguardar a resposta do cliente para fechar.',
  };
}

/**
 * Resposta pós-venda quando o modelo falha antes de decidir.
 *
 * Depois da venda o cliente continua falando com a empresa (CONTEXT.md: nenhuma
 * Etapa silencia a IA). Sem uma decisão do modelo, o turno não pode ficar em
 * silêncio (jornada real de 01/12/2026, #13): o cliente ouve a confirmação da
 * pergunta sem resposta e o dono recebe a Pendência leve, que não cala a IA.
 * Nenhum preço, prazo ou condição é inventado aqui.
 */
export function postSaleFallbackDecision(context: ContextPack): SalesTurnDecision | null {
  const postSale =
    context.contact.stage === 'Comprou' || context.agenda?.openReservation?.status === 'CONFIRMADA';
  if (!postSale) return null;
  try {
    return validateSalesDecision(
      {
        reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUESTION],
        intent: 'POST_SALE',
        commercial_stage: 'Em atendimento',
        temperature: 'MORNO',
        signals: ['cliente já comprou e o turno não teve resposta automática'],
        classification_reason:
          'Fallback determinístico pós-venda: a pergunta fica com o dono e a IA segue.',
        objection: null,
        facts_learned: [],
        media_observations: [],
        knowledge_sources_used: [`playbook:${context.playbook.version}`],
        knowledge_status: 'GAP',
        missing_required_fields: [],
        next_best_action: 'Responsável humano deve responder a pergunta pós-venda.',
        proposed_action: 'HANDOFF',
        handoff: {
          requested: true,
          reason: 'Cliente já comprou e perguntou algo que o Playbook não responde',
          reason_code: 'UNANSWERED_QUESTION',
        },
        memory_updates: [],
        opportunity_updates: [],
      },
      context,
    );
  } catch {
    return null;
  }
}
