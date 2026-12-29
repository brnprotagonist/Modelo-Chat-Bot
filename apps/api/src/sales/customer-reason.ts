import { demandsRefund, mentionsRefund, saysOnlyPaid } from '@pulso/database';
import type { ContextPack, HandoffReasonCode, SalesTurnDecision } from './contracts.js';
import { leavesPixKeyToTeam } from './pix-data.js';
import { currentCustomerTurnText } from './price-authorization.js';
import { ASKING_PATTERN, plain } from './scheduling-question.js';
import { promisesBookingConfirmation, sentencesOf } from './unconfirmed-time.js';

/** Remarcação que só a equipe pode fazer: o cliente lê que o pedido foi anotado. */
export const RESCHEDULE_REPLY =
  'Anotei a mudança que você pediu; a equipe confirma o horário com você.';

/** Motivos em que o cliente já lê que uma pessoa vai responder. */
export const PERSON_REASONS: ReadonlyArray<string | null | undefined> = [
  'COMPLAINT_OR_REFUND',
  'CUSTOMER_ASKED_PERSON',
  'PAID_RESCHEDULE_OR_CANCEL',
];

const NEW_DAY = String.raw`(?:pra|para|pro)\s+(?:[oa]\s+)?(?:(?:segunda|terca|quarta|quinta|sexta)(?!\s+(?:dose|opcao|via|parcela))|sabado|domingo|hoje|amanha|dia|outr[oa]s?\s+(?:dia|data|horario|hora|semana|mes|momento|periodo|turno))`;
/** "Trocar o tecido" e "passar o Pix" não mudam um horário. */
const NOT_BOOKED = String.raw`(?:pix|pagamento|sinal|valor|dinheiro|preco|cartao|boleto|conta|comprovante|orcamento|racao|tecido|produto|peca|cor|marca|modelo|tamanho|endereco|numero|contato|foto|lista|dados)`;
export const RESCHEDULE_PATTERN = new RegExp(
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
    !context.agenda?.openReservation &&
    RESCHEDULE_PATTERN.test(text) &&
    !RESCHEDULE_FEE_PATTERN.test(text)
  );
}

const EXPLICIT_PERSON_PATTERN =
  /\b(?:falar|conversar|atendimento|atendente)\b[^.!?\n]{0,30}\b(?:pessoa|humano|responsavel|atendente|gerente|dono)\b|\b(?:pessoa|humano)\b[^.!?\n]{0,20}\b(?:falar|conversar|atender)\b/;
const PAID_RESCHEDULE_PATTERN =
  /\b(?:remarc\w*|reagend\w*|cancel\w*|trocar|mudar)\b[^.!?\n]{0,20}\b(?:dia|data|horario|reserva|agendamento)\b|\b(?:remarc\w*|reagend\w*|cancel\w*)\b/;
const COMPLAINT_PATTERN =
  /\b(?:reclama\w*|reembols\w*|devolu\w*|procon|advogad\w*|processo|pessim\w*|horrivel|errado|defeito|quebrad\w*|nao funciona|nao chegou)\b/;

/** Motivo que só uma pessoa resolve, quando a mensagem o pede explicitamente. */
export function personReasonFor(text: string, context: ContextPack): HandoffReasonCode | null {
  if (EXPLICIT_PERSON_PATTERN.test(text)) return 'CUSTOMER_ASKED_PERSON';
  const paid =
    awaitsPayment(context) ||
    context.contact.stage === 'Comprou' ||
    context.agenda?.openReservation?.status === 'CONFIRMADA';
  if (paid && PAID_RESCHEDULE_PATTERN.test(text)) return 'PAID_RESCHEDULE_OR_CANCEL';
  if (COMPLAINT_PATTERN.test(text) || mentionsRefund(text)) return 'COMPLAINT_OR_REFUND';
  return null;
}

const STAFF = String.raw`(?:alguem|pessoas?|atendentes?|gerente|don[oa]|responsave(?:l|is)|vendedor\w*|funcionari\w*)`;
const PERSON_HINT_PATTERN = new RegExp(
  [
    String.raw`\b(?:fal(?:ar|o|a)|convers(?:ar|o|a))\s+(?:\p{L}+\s+){0,3}?(?:com|c)\b(?!\W+(?:meus?|minhas?|voces?|vcs?|vc)\b)|\bfal\w+\s+comigo\b|\bcom\s+quem\b`,
    String.raw`\balguem\b(?:[^.,!?\n]{0,30}\b(?:ai|fal\w*|convers\w*|respond\w*|ajud\w*|lig\w*|me\s+atend\w*)\b|\s*(?:[.,!?\n]|$))`,
    String.raw`\b(?:cade|kd|cham(?:a|e|ar|em)|pass\w+|transf\w+|encaminh\w+)\s+(?:\p{L}+\s+){0,3}?${STAFF}\b|\b(?:cade|kd|chama)\s+(?:ele|ela)\b`,
    String.raw`\b(?:quero|queria|preciso|gostaria|prefiro)\s+(?:(?:de|do|da|ser|um|uma|o|a)\s+)*(?!alguem\b)${STAFF}\b|\batendid[oa]\s+por\b`,
    String.raw`\b(?:don[oa]|gerente|responsavel|atendente)\s+(?:ta|esta|pode|vai|nao)\b`,
    String.raw`\bhuman[oa]s?\b|\brobos?\b|\b(?:chat\s?)?bots?\b|\b(?:gente|pessoa)\s+(?:de verdade|real)\b`,
    String.raw`\bme\s+(?:\p{L}+\s+){0,2}?lig\w+|\blig(?:a|ar|ue|uem)\s+(?:aqui|(?:pra|para)\s+(?:mim|ca|gente|esse|este))\b|\b(?:posso|podemos|queria|quero|da pra)\s+(?:te\s+)?ligar\b|\bpor\s+(?:telefone|ligacao)\b`,
  ].join('|'),
  'u',
);
const RECENT_CUSTOMER_MESSAGES = 3;

function recentlyAsksForPerson({ recent_messages: messages }: ContextPack): boolean {
  return messages
    .filter(({ direction }) => direction === 'INBOUND')
    .slice(-RECENT_CUSTOMER_MESSAGES)
    .map(({ body, media }) => plain(`${body ?? ''}\n${media?.transcript ?? ''}`))
    .some((text) => EXPLICIT_PERSON_PATTERN.test(text) || PERSON_HINT_PATTERN.test(text));
}

/**
 * O modelo levou o turno ao dono como pedido de pessoa, mas o cliente não pediu
 * uma: a fala fixa apagaria a resposta que ele escreveu. O pedido de horário e a
 * pergunta de disponibilidade viram pergunta para o dono, com o motivo do modelo.
 * Sem uma boa resposta, com reclamação ou depois do pagamento, nada muda.
 */
export function withoutUnaskedPerson(
  decision: SalesTurnDecision,
  context: ContextPack,
  hasGoodReply: (question: SalesTurnDecision) => boolean,
): SalesTurnDecision {
  if (
    decision.proposed_action !== 'HANDOFF' ||
    decision.handoff.reason_code !== 'CUSTOMER_ASKED_PERSON' ||
    recentlyAsksForPerson(context) ||
    personReasonFor(plain(currentCustomerTurnText(context)), context)
  ) {
    return decision;
  }
  const question: SalesTurnDecision = {
    ...decision,
    handoff: { ...decision.handoff, reason_code: 'UNANSWERED_QUESTION' },
  };
  return hasGoodReply(question) ? question : decision;
}

export function handoffFor(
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
