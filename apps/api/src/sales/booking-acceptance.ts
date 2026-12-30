import { agendaOfferReplyParts, agendaServiceInConversation } from './agenda.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import {
  currentCustomerTurnText,
  isPlainAcceptance,
  usableApprovedQuote,
} from './price-authorization.js';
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

/** "Pode ser sim, e a ração quanto custa?": o aceite abre a mensagem e outro assunto segue. */
export function startsWithAcceptance(text: string): boolean {
  const [first = '', ...rest] = text
    .split(/[,.!;\n]+|\s+(?:e|mas)\s+/iu)
    .filter((part) => part.trim());
  return (
    isPlainAcceptance(first) && !/\b(?:nao|depois|deixa|cancela\w*)\b/.test(plain(rest.join(' ')))
  );
}

const OFFERED_TIME_PATTERN = /\b\d{1,2}(?:h\d{0,2}|:\d{2})\b|\bhorarios? livres?\b/;
const WEEKDAY_PATTERN =
  /\b(?:segunda|terca|quarta|quinta|sexta|sabado|domingo|hoje|amanha|dia \d{1,2})\b/;

type OpenBooking = { question: string; context: ContextPack };

/**
 * O agendamento que o cliente aceitou e ninguém marcou ainda. O assunto seguinte ("e a
 * ração, quanto custa?") não pode apagar esse "sim": é uma venda já ganha.
 */
export function openBooking(context: ContextPack): OpenBooking | null {
  if (context.agenda?.openReservation) return null;
  const messages = context.recent_messages;
  for (let at = messages.length - 1; at >= 0; at -= 1) {
    const { direction, body } = messages[at]!;
    const text = plain(body ?? '');
    if (direction !== 'OUTBOUND') continue;
    // Os horários já foram oferecidos: a conversa segue dali.
    if (OFFERED_TIME_PATTERN.test(text)) return null;
    const question = (body ?? '')
      .split(/(?<=[.!?])\s+|\n+/u)
      .filter((sentence) => sentence.includes('?') && BOOKING_PATTERN.test(plain(sentence)))
      .at(-1);
    if (!question) continue;
    const answer: string[] = [];
    let next = at + 1;
    while (messages[next]?.direction === 'OUTBOUND') next += 1;
    while (messages[next]?.direction === 'INBOUND') answer.push(messages[next++]!.body ?? '');
    const later = messages
      .slice(next)
      .filter((message) => message.direction === 'INBOUND')
      .map((message) => plain(message.body ?? ''));
    if (!startsWithAcceptance(answer.join('\n'))) return null;
    if (later.some((reply) => /\b(?:nao|cancela\w*|desist\w*)\b/.test(reply))) return null;
    return { question, context: { ...context, recent_messages: messages.slice(0, at + 1) } };
  }
  return null;
}

/** O próximo passo do agendamento aceito: os horários livres ou a pergunta que falta. */
export function bookingStep({ question, context }: OpenBooking): string {
  const catalogItemId = agendaServiceInConversation(context);
  const slots = context.agenda?.services
    .find((service) => service.catalogItemId === catalogItemId)
    ?.offeredSlots.map(({ label }) => label);
  if (slots?.length) {
    return `Pro agendamento, tenho estes horários livres: ${slots.join('; ')}. Qual fica melhor pra você?`;
  }
  return WEEKDAY_PATTERN.test(plain(question))
    ? 'E pro agendamento, qual horário fica melhor pra você?'
    : 'E pro agendamento, qual dia e horário ficam melhor pra você?';
}

/**
 * O cliente aceitou agendar e perguntou outra coisa na mesma mensagem. A resposta que só
 * trata da outra coisa ganha o próximo passo do agendamento (Brian, 29/12/2026).
 */
export function withAcceptedBooking(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  const turn = currentCustomerTurnText(context);
  if (decision.agendaAction || decision.out_of_scope === true) return decision;
  if (isPlainAcceptance(turn) || !startsWithAcceptance(turn)) return decision;
  if (
    decision.handoff.requested &&
    decision.handoff.reason_code !== 'UNCATALOGUED_QUOTE' &&
    decision.handoff.reason_code !== 'UNANSWERED_QUESTION'
  ) {
    return decision;
  }
  const reply = plain(decision.reply_parts.join('\n'));
  if (reply.includes('?') || BOOKING_REPLY_PATTERN.test(reply)) return decision;
  const booking = openBooking(context);
  if (!booking || lastReplyBodies(context).every((body) => !body.includes(booking.question))) {
    return decision;
  }
  console.warn(JSON.stringify({ event: 'sales_decision_booking_kept' }));
  return { ...decision, reply_parts: [...decision.reply_parts, bookingStep(booking)] };
}

/**
 * O passo que fecha a venda quando a fala da IA foi recusada: o cliente disse "beleza"
 * para o orçamento do dono ou tem um agendamento aceito. `null` quando não há nada a
 * fechar. Nenhum valor, prazo ou condição entra aqui.
 */
export function closingReplyParts(context: ContextPack): string[] | null {
  if (!isPlainAcceptance(currentCustomerTurnText(context))) return null;
  const booking = openBooking(context);
  const quote = /r\$\s*\d/i.test(lastReplyBodies(context).join('\n'))
    ? usableApprovedQuote(context)
    : null;
  if (!quote && !booking) return null;
  const item = quote?.item?.trim();
  if (booking) {
    return [item ? `Fechado! ${item} já entra no seu pedido.` : 'Fechado!', bookingStep(booking)];
  }
  return [
    context.payment.pix
      ? 'Fechado! Posso te mandar a chave Pix pra garantir seu pedido?'
      : 'Fechado! Posso confirmar seu pedido?',
  ];
}
