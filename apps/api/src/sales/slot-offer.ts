import {
  agendaServiceInConversation,
  mentionedTimes,
  slotLabelsForTurn,
  slotOfferReplyParts,
} from './agenda.js';
import { acceptedBooking, lastReplyBodies, lastReplyIsAboutBooking } from './booking-acceptance.js';
import { businessFactForRequest } from './business-facts.js';
import { normalize } from './catalog-price-request.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { asksUnseenReschedule } from './customer-reason.js';
import { currentCustomerTurnText } from './price-authorization.js';
import { joinSentences } from './reply-bubbles.js';
import {
  ASKING_PATTERN,
  customerAsksForScheduling,
  plain,
  speaksOfExistingBooking,
  TIME_PROMISE_PATTERN,
} from './scheduling-question.js';
import { promisesTeamReturn, sentencesOf, turnIsAboutScheduling } from './unconfirmed-time.js';

export const scheduleRequestPattern =
  /\b(?:horarios?|agenda\w*|marca\w*|reserva\w*|vagas?|disponi\w*)\b/;

const PRICE_PATTERN = /r\$\s*\d/i;
/** Falas sobre o pedido parado com a equipe, que a lista de horários substitui. */
const FORWARDED_BOOKING_PATTERN =
  /\b(?:confirm\w*|encaminh\w*|anot\w*|te aviso|te retorno|pedido|vagas?|fechad[oa]|fechou)\b/;

/** O cliente quer um horário novo; quem fala de um já marcado não recebe a lista. */
export function customerWantsSlot(context: ContextPack): boolean {
  if (acceptedBooking(context)) return true;
  const turn = currentCustomerTurnText(context);
  if (asksUnseenReschedule(context) || speaksOfExistingBooking(context)) return false;
  return (
    customerAsksForScheduling(context) ||
    (scheduleRequestPattern.test(normalize(turn)) && !businessFactForRequest(context, turn)) ||
    (lastReplyIsAboutBooking(context) && turnIsAboutScheduling(context))
  );
}

/** O turno só leva o agendamento ao dono, que a agenda resolve sozinha. */
function onlyForwardsBooking(decision: SalesTurnDecision, turn: string): boolean {
  return (
    (decision.handoff.reason_code === 'UNANSWERED_QUESTION' ||
      // O preço do serviço já saiu publicado: o orçamento só carregava o horário.
      (decision.handoff.reason_code === 'UNCATALOGUED_QUOTE' &&
        decision.reply_parts.some((part) => PRICE_PATTERN.test(part)))) &&
    decision.knowledge_status !== 'CONFLICT' &&
    !turn.includes('?')
  );
}

/**
 * O cliente pediu para marcar e a agenda tem vagas do serviço: ele lê os horários
 * livres neste turno. "Fechado, quinta de manhã" ou "vou passar pra equipe" o deixariam
 * esperando por uma lista que o backend já tem (Brian, 29/12/2026). O que a resposta
 * disse além do horário, como o preço, continua antes da lista.
 */
export function withOfferedSlots(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (!context.agenda || context.agenda.openReservation) return decision;
  if (decision.agendaAction || decision.out_of_scope === true) return decision;
  const turn = currentCustomerTurnText(context);
  const ordinary = decision.proposed_action !== 'HANDOFF' && !decision.handoff.requested;
  if (!ordinary && !onlyForwardsBooking(decision, turn)) return decision;
  if (!customerWantsSlot(context) || !agendaServiceInConversation(context)) return decision;
  const labels = slotLabelsForTurn(context);
  if (labels.length === 0) return decision;
  const reply = decision.reply_parts.join('\n');
  const said = lastReplyBodies(context).join('\n');
  const offeredTimes = new Set(labels.flatMap((label) => mentionedTimes(label)));
  if (
    labels.some((label) => reply.includes(label) || said.includes(label)) ||
    (mentionedTimes(turn).length === 0 &&
      mentionedTimes(reply).some((time) => offeredTimes.has(time)))
  ) {
    return decision;
  }
  const kept = decision.reply_parts.flatMap(sentencesOf).filter((sentence) => {
    const text = plain(sentence);
    return (
      !ASKING_PATTERN.test(text) &&
      !TIME_PROMISE_PATTERN.test(text) &&
      !promisesTeamReturn(text) &&
      (PRICE_PATTERN.test(text) || !FORWARDED_BOOKING_PATTERN.test(text))
    );
  });
  console.warn(JSON.stringify({ event: 'sales_decision_offered_slots' }));
  return {
    ...decision,
    reply_parts: [joinSentences(kept), ...slotOfferReplyParts(context)].filter(Boolean),
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    quote_request: null,
    missing_required_fields: [],
    ...(decision.contact_stage === 'Aguardando orçamento'
      ? { contact_stage: 'Em atendimento' as const }
      : {}),
  };
}
