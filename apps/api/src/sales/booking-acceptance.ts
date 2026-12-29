import { agendaOfferReplyParts, agendaServiceInConversation } from './agenda.js';
import type { ContextPack } from './contracts.js';
import { isPlainAcceptance, currentCustomerTurnText } from './price-authorization.js';
import { plain } from './scheduling-question.js';

/** Pergunta do backend quando nenhum horário calculado serve ao serviço aceito. */
export const BOOKING_DAY_QUESTION = 'Combinado! Qual dia e horário ficam melhor pra você?';

const BOOKING_PATTERN = /\b(?:agend\w*|marc(?:ar|o|amos|ad[oa]s?)|reserv\w*|encaix\w*)\b/;
const BOOKING_REPLY_PATTERN =
  /\b(?:agend\w*|marc(?:ar|o|amos|ad[oa]s?)|reserv\w*|encaix\w*|horarios?|(?:qual|que) (?:o melhor )?dia)\b/;

/** Última resposta da empresa, com todas as bolhas dela. */
export function lastReplyBodies(context: ContextPack): string[] {
  const messages = context.recent_messages;
  let end = messages.length;
  while (end > 0 && messages[end - 1]!.direction === 'INBOUND') end -= 1;
  let start = end;
  while (start > 0 && messages[start - 1]!.direction === 'OUTBOUND') start -= 1;
  return messages.slice(start, end).map(({ body }) => body ?? '');
}

export function lastReplyIsAboutBooking(context: ContextPack): boolean {
  return BOOKING_REPLY_PATTERN.test(plain(lastReplyBodies(context).join('\n')));
}

/** O cliente só disse "sim" e a última pergunta da empresa foi se queria agendar. */
export function acceptedBooking(context: ContextPack): boolean {
  if (context.agenda?.openReservation) return false;
  if (!isPlainAcceptance(currentCustomerTurnText(context))) return false;
  const lastQuestion = lastReplyBodies(context)
    .flatMap((body) => body.split(/(?<=[.!?])\s+|\n+/u))
    .filter((sentence) => sentence.includes('?'))
    .at(-1);
  return lastQuestion !== undefined && BOOKING_PATTERN.test(plain(lastQuestion));
}

export function bookingAcceptanceReplyParts(context: ContextPack): string[] {
  const catalogItemId = agendaServiceInConversation(context);
  if (!context.agenda || !catalogItemId) return [BOOKING_DAY_QUESTION];
  return [
    ...agendaOfferReplyParts(context.agenda, { catalogItemId }),
    'Qual fica melhor pra você?',
  ];
}
