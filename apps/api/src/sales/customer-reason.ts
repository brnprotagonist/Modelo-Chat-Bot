import { demandsRefund, saysOnlyPaid } from '@pulso/database';
import type { ContextPack, HandoffReasonCode, SalesTurnDecision } from './contracts.js';
import { leavesPixKeyToTeam } from './pix-data.js';
import { currentCustomerTurnText } from './price-authorization.js';
import { ASKING_PATTERN, plain } from './scheduling-question.js';
import { hasAgendaSlot, promisesBookingConfirmation, sentencesOf } from './unconfirmed-time.js';

/** Remarcação que só a equipe pode fazer: o cliente lê que o pedido foi anotado. */
export const RESCHEDULE_REPLY =
  'Anotei a mudança que você pediu; a equipe confirma o horário com você.';

/** Motivos em que o cliente já lê que uma pessoa vai responder. */
const PERSON_REASONS: ReadonlyArray<string | null | undefined> = [
  'COMPLAINT_OR_REFUND',
  'CUSTOMER_ASKED_PERSON',
  'PAID_RESCHEDULE_OR_CANCEL',
];

const NEW_DAY = String.raw`(?:pra|para|pro)\s+(?:[oa]\s+)?(?:(?:segunda|terca|quarta|quinta|sexta)(?!\s+(?:dose|opcao|via|parcela))|sabado|domingo|hoje|amanha|dia|outr[oa]s?\s+(?:dia|data|horario|hora|semana|mes|momento|periodo|turno))`;
/** "Trocar o tecido" e "passar o Pix" não mudam um horário. */
const NOT_BOOKED = String.raw`(?:pix|pagamento|sinal|valor|dinheiro|preco|cartao|boleto|conta|comprovante|orcamento|racao|tecido|produto|peca|cor|marca|modelo|tamanho|endereco|numero|contato|foto|lista|dados)`;
const RESCHEDULE_PATTERN = new RegExp(
  [
    String.raw`\b(?:remarc|reagend)\w*`,
    String.raw`\b(?:troc|mud|adi|antecip)ar?\s+(?:(?:de|[oa]|meu|minha|esse|essa|nosso|nossa)\s+)*(?:dia|data|horario|hora)\b`,
    String.raw`\b(?:(?:troc|mud|adi|antecip)ar?|passar?)\b(?:(?!\b${NOT_BOOKED}s?\b)[^,.;!?\n]){0,20}\b(?:${NEW_DAY}|de\s+(?:dia|data|horario))\b`,
  ].join('|'),
);
const RESCHEDULE_FEE_PATTERN = /\b(?:taxa|multa|cobra\w*|custa|paga\w*)\b/;

/** O cliente já tem um orçamento enviado ou uma reserva de agenda esperando Pix. */
export function awaitsPayment(context: ContextPack): boolean {
  return (
    context.quote_state?.status === 'SENT' ||
    context.agenda?.openReservation?.status === 'AGUARDANDO_PIX'
  );
}

/** O cliente mandou uma foto ou um documento neste turno. */
export function currentTurnHasFile({ recent_messages: messages }: ContextPack): boolean {
  const lastReply = messages.map(({ direction }) => direction).lastIndexOf('OUTBOUND');
  return messages
    .slice(lastReply + 1)
    .some(({ media }) => media?.kind === 'IMAGE' || media?.kind === 'DOCUMENT');
}

/** O cliente quer mudar um horário que o backend não vê em agenda nenhuma. */
export function asksUnseenReschedule(context: ContextPack): boolean {
  const text = plain(currentCustomerTurnText(context));
  return (
    !hasAgendaSlot(context) && RESCHEDULE_PATTERN.test(text) && !RESCHEDULE_FEE_PATTERN.test(text)
  );
}

function handoffFor(
  decision: SalesTurnDecision,
  reason_code: HandoffReasonCode,
  reason: string,
): SalesTurnDecision {
  return {
    ...decision,
    proposed_action: 'HANDOFF',
    handoff: { requested: true, reason, reason_code },
    quote_request: null,
    agendaAction: undefined,
    out_of_scope: false,
    chasing_pending_subject: false,
  };
}

/**
 * Pedido de reembolso é reclamação do dono, e "paguei" sozinho não é comprovante:
 * o que o cliente escreveu vence o motivo que o modelo escolheu.
 */
export function withPaymentReason(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  const turn = currentCustomerTurnText(context);
  const reasonCode = decision.handoff.reason_code;
  const opensHandoff = decision.proposed_action === 'HANDOFF' || decision.handoff.requested;
  const waitsForOwner =
    context.open_pendencies?.some(({ subject }) => subject === 'atendimento') &&
    (!opensHandoff || decision.chasing_pending_subject === true);
  if (demandsRefund(turn) && !PERSON_REASONS.includes(reasonCode) && !waitsForOwner) {
    return handoffFor(decision, 'COMPLAINT_OR_REFUND', 'Cliente pediu o dinheiro de volta');
  }
  if (
    reasonCode === 'PAYMENT_RECEIPT' &&
    saysOnlyPaid(turn) &&
    !currentTurnHasFile(context) &&
    !awaitsPayment(context)
  ) {
    return handoffFor(decision, 'UNANSWERED_QUESTION', 'Cliente diz que já pagou');
  }
  return decision;
}

/**
 * O cliente pediu a chave Pix que a empresa não cadastrou e a resposta diz que a
 * equipe a envia: o turno abre a Pendência que a própria resposta anuncia, mesmo
 * quando o modelo o marcou como cobrança de outro assunto em espera.
 */
export function withPixKeyFromTeam(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (
    context.payment.pix ||
    decision.proposed_action !== 'REPLY_ONLY' ||
    decision.handoff.requested ||
    decision.agendaAction ||
    !leavesPixKeyToTeam(decision.reply_parts.join('\n'))
  ) {
    return decision;
  }
  return handoffFor(decision, 'UNANSWERED_QUESTION', 'Cliente pediu a chave Pix');
}

/** "Dá sim!" e "remarco sim" respondem pela equipe, que ainda não mudou nada. */
const GRANTED_PATTERN =
  /^\W*(?:(?:claro|sim|com certeza)\W+)?(?:da|pode|podemos|consigo|conseguimos|feito|resolvido)(?:\s+(?:sim|ser))?\W*$|^[^?]*\b(?:remarc|reagend)\w*[^?]*$/;

/**
 * Pedido de remarcação sem agenda: só o dono pode mudar o horário. O turno abre a
 * mesma Pendência de um horário que a equipe confirma, e a fala do backend entra
 * antes da primeira pergunta do modelo. Um pedido de orçamento já leva o turno ao
 * dono e nunca é trocado pela remarcação.
 */
export function withRescheduleForOwner(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (
    decision.proposed_action === 'HANDOFF' ||
    decision.proposed_action === 'REQUEST_QUOTE' ||
    decision.quote_request ||
    decision.handoff.requested ||
    decision.agendaAction ||
    !asksUnseenReschedule(context)
  ) {
    return decision;
  }
  const sentences = decision.reply_parts
    .flatMap(sentencesOf)
    .filter((sentence) => !GRANTED_PATTERN.test(plain(sentence)))
    .map((sentence) => sentence.trim().replace(/[\p{L}\p{N}]$/u, '$&.'));
  const asked = sentences.findIndex((sentence) => ASKING_PATTERN.test(plain(sentence)));
  const statements = asked < 0 ? sentences : sentences.slice(0, asked);
  const promised = promisesBookingConfirmation({ ...decision, reply_parts: sentences });
  return {
    ...handoffFor(decision, 'UNANSWERED_QUESTION', 'Cliente pediu para remarcar'),
    reply_parts: [
      [...statements, ...(promised ? [] : [RESCHEDULE_REPLY])].join(' '),
      sentences.slice(statements.length).join(' '),
    ].filter(Boolean),
  };
}
