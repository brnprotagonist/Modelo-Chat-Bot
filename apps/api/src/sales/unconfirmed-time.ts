import { mentionedTimes, mentionsUnavailableTime } from './agenda.js';
import { withoutBusinessHours } from './business-facts.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { currentCustomerTurnText } from './price-authorization.js';
import {
  ASKING_PATTERN,
  asksForScheduling,
  customerAsksForScheduling,
  plain,
  schedulingDataQuestion,
} from './scheduling-question.js';

/** Fala neutra para o horário que só a equipe confirma. */
export const TIME_PREFERENCE_REPLY =
  'Anotei sua preferência; a equipe confirma o horário com você.';

const TEAM = '(?:equipe|pessoal|dono|dona|responsavel|time)';
const WEEKDAY = String.raw`(?:(?:segunda|terca|quarta|quinta|sexta)(?:-feira)?|sabado|domingo)`;
const DAY = String.raw`\b(?:${WEEKDAY}(?!\s+(?:dose|opcao|vez|via|parcela|etapa|parte|sessao))|hoje|amanha|dia\s+\d{1,2}|(?!24/7)\d{1,2}/\d{1,2})\b`;
const CLOCK = String.raw`(?:\d{1,2}\s*(?:h(?:oras?)?(?:\s*\d{2})?|:\d{2})|meio[- ]dia|(?:uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|\d{1,2})\s+(?:horas|da\s+(?:manha|tarde|noite)))\b`;
const MOMENT_PATTERN = new RegExp(String.raw`${DAY}|\b${CLOCK}`);
/** Dia com hora, ou hora marcada ("às 14h"): um compromisso, não um período. */
const APPOINTMENT_PATTERN = new RegExp(
  String.raw`${DAY}.*\b${CLOCK}|\b${CLOCK}.*${DAY}|(?<!\bate )\b(?:as|pras|ao)\s+${CLOCK}`,
);
const WEEKDAY_RANGE_PATTERN = new RegExp(String.raw`\b${WEEKDAY}\s+(?:a|ate)\s+${WEEKDAY}\b`, 'g');
const TIME_RANGE_PATTERN =
  /\b(?:(?:das?|de)\s+\d{1,2}|\d{1,2}(?:\s*h(?:\s*\d{2})?|:\d{2}))(?:\s*h(?:\s*\d{2})?|:\d{2})?\s*(?:as|a|ate(?:\s+as)?|-)\s*\d{1,2}(?:\s*h|:\d{2})/;
const VACANCY_PATTERN = /\b(?:vagas?|disponi\w*|encaix\w*|livres?)\b/;
const OPENING_HOURS_PATTERN =
  /\b(?:abr(?:e|em|imos)|(?:estamos|ficamos|fica|esta|loja) (?:abert|fechad)[oa]s?|funciona(?:m|mos)?|fecha(?:m|mos)?|expediente|horario de (?:funcionamento|atendimento))\b/;

/** Agendamento dado como feito, mesmo sem dia ou hora na frase. */
const BOOKED_PATTERN =
  /\b(?:marquei|agendei|remarquei|reagendei|encaixei|(?:re)?(?:marcad|agendad|encaixad)[oa]s?|(?:ta|esta|coloquei|deixei|anotei|entrou)\b.{0,30}\bna agenda|(?:agendamento|horario|visita|vaga)\s+(?:(?:ja|ta|esta|foi|fica|ficou)\s+)*(?:confirmad|garantid|reservad|fechad|feit)[oa])\b/g;
/** Aceite que confirma o dia ou a hora em jogo na conversa. */
const AGREED_PATTERN = new RegExp(
  String.raw`\b(?:(?<!\b(?:estamos|ficamos|fica|esta|loja) )fechad[oa](?!\s+(?:aos?|n[ao]s?|de|depois)\b)|fechou|(?<!\be )combinad[oa]|confirmad[oa]|confirmei|(?:${TEAM}|gente)\s+(?:ja\s+)?confirm(?:ou|aram)|(?<!\b(?:te|lhe) )confirmo(?!\s+(?:com|se|quando)\b)|garantid[oa]|garanto|reservad[oa]s?|reservei|(?:espero|esperamos|aguardo|aguardamos)(?!\s+(?:que|ter|poder|(?:[oa]\s+)?(?:seu|sua)|retorno)\b)|te vejo|nos vemos|(?:vou|vamos)\s+(?:(?:ja|te)\s+)*(?:marcar|agendar|reservar|encaixar|esperar|aguardar))\b|^\s*(?:entao\s+)?ate\s+(?:la\b|${DAY})`,
  'g',
);
/**
 * "Consigo manter os 5% no Pix para fechar hoje": a condição comercial é o que se
 * oferece, e o dia é só até quando ela vale. As travas comerciais decidem o valor.
 */
const COMMERCIAL_OFFER = String.raw`\s+(?:te\s+)?(?:manter|dar|aplicar|oferecer|fazer|parcelar)\b(?:(?!${DAY}|\b${CLOCK}|\be\b).)*?(?:%|\b(?:descontos?|parcel\w*|precos?|valor(?:es)?|condic\w*|\d+\s*x)\b)(?!.*\be\b.*(?:${DAY}|\b${CLOCK}))`;
/** Vaga ou atendimento oferecido para o dia ou a hora citados na frase. */
const OFFERED_PATTERN = new RegExp(
  String.raw`\b(?:(?:temos|tem|tenho|ha)\s+(?:sim\s+)?(?:vagas?|horarios?|espaco|disponibilidade|encaixe)|(?:consigo|conseguimos|a gente\s+consegue)(?!\s+(?:te\s+)?(?:(?:ajudar|ver|verificar|confirmar|explicar|passar)\b|(?:(?:manter|dar|fazer|aplicar|oferecer)\s+)?(?:(?:os?|um)\s+)?(?:\d+\s*%|desconto\b)))(?!${COMMERCIAL_OFFER})|(?:ta|esta|temos|tenho|fica)\s+(?:livre|disponivel|otimo|certo|ok)|podem?\s+(?:vir|trazer|levar|passar|ser|contar)|(?:atend|receb|busc|peg|encaix|marc|agend|reserv)(?:o|amos|emos)|a gente\s+(?:(?:te|ja)\s+)*(?:atende|recebe|busca|pega|encaixa|marca|agenda|espera)|(?:vou|vamos)\s+(?:(?:ja|te)\s+)*(?:deixar|atender|receber|buscar|pegar)|da\s+(?:certo|sim)|(?:fica|ficou|ficamos|sera|vai ser|vai ficar)\s+(?:pra|para|na|no|entao|assim|as))\b`,
  'g',
);

/** Antes do sinal, estas palavras o negam, condicionam ou pedem. */
const NOT_AFFIRMED_PREFIX =
  /\b(?:nao|nem|nunca|falta|faltam)\b.{0,40}$|\b(?:so|somente|apenas)\s+(?:fica|e|sera|vai)\b.{0,20}$|\b(?:pra|para|antes de|posso|podemos|quer|quiser|queria|prefere)\s+(?:(?:que|eu|a gente|ja|te)\s+)*(?:ficar|deixar|deixe|ser|estar|ter)\b.{0,15}$|\bse\s+(?:voce\s+)?(?:ja\s+)?(?:tem|esta|ta|ficou)\b.{0,20}$|\b(?:com|sem|por|mediante|ter)\s+(?:hora|horario|consulta)\s+$/;
const TEAM_CONDITION_PATTERN = new RegExp(
  String.raw`\b(?:quando|assim que|depois que|se|caso|apos|ate)\b.{0,40}\b(?:${TEAM}\b.{0,20}\b(?:confirm|respond|retorn|aprov|liber)|confirmacao d[aeo]s? ${TEAM}\b)`,
);
const OUTCOME_PATTERN = /\b(?:fica|ficar|ficara|sera|e|estara)\s+\S+$/;
/** O dia ou a hora citados como pedido ainda sem confirmação. */
const PENDING_PATTERN = new RegExp(
  String.raw`\bprefer\w*|\binteress\w*|\bpendentes?\b|\bconfirmar\b|\bconfirmacao\b|\bte confirm[oa]\b|\bem analise\b|\b${TEAM}\b.{0,40}\bconfirm(?!ou|aram|ad)|\bconfirma\b.{0,40}\b${TEAM}\b|\b(?:pass|lev|anot|registr|encaminh|mand|envi)\w*\b.{0,20}\bpedido\b|\bpedido\s+(?:de|pra|para|pro)\b`,
);
/** Espera sem pergunta: não sai quando há um dado a pedir. */
const RETURN_PROMISE_PATTERN = /\bja te (?:falo|retorno|respondo|aviso)\b/;
const NEGATION_PATTERN = /\b(?:nao|nem|nunca)\b/;
const ACKNOWLEDGED_PATTERN =
  /^\W*(?:boa|perfeito|otimo|beleza|blz|show|certo|ok|claro|sim|maravilha|legal|top|pronto|isso|anotado|anotei)\b/;
const WANTED_PATTERN = /\b(?:quer|queria|gostaria|seria|qual|quais|se)\b/;
const INTERROGATIVE_PATTERN =
  /\b(?:qual|quais|quem|quanto|como|onde|me (?:passa|diz|fala|manda))\b/;
/** "Sexta às 14h, combinado?" pede o aceite do horário, não um dado. */
const AGREEMENT_TAG_PATTERN = /^\s*\p{L}+\s*\?/u;

/** A equipe vai confirmar, ou o pedido vai para ela. */
const TEAM_PROMISE_PATTERN = new RegExp(
  [
    String.raw`\b(?:${TEAM}|gente)\b(?:(?!\bnao\b).){0,40}\b(?:confirm(?:a|am|ar|ara|arao|e|em)|te\s+(?:respond|retorn|avis)(?:a|am|e|em)|(?:respond|retorn|avis)(?:ar|ara|arao|er|era|erao))\b`,
    String.raw`\b(?:confirmacao|analise)\b.{0,20}\b${TEAM}\b`,
    String.raw`\b(?:(?:vou|vamos)\s+(?:(?:ja|te|so)\s+)*\p{L}+r|(?:pass|deix|envi|encaminh|lev|mand)(?:o|ei))\b.{0,60}\b(?:com|pr[ao]|para|ao?)\s+(?:(?:[oa]|nosso|nossa)\s+)*${TEAM}\b`,
  ].join('|'),
  'u',
);
/** "Vou ver se dá e já te falo", sem pedir um dado: ninguém mais vai lembrar. */
const OWN_PROMISE_PATTERN =
  /\b(?:vou|vamos)\s+(?:(?:ja|te|so)\s+)*(?:confirmar|verificar|ver|checar|consultar)\b.{0,80}\bte\s+(?:falo|retorno|respondo|aviso|confirmo|digo)\b|\bte\s+confirmo\b/;
/** O cliente ainda escolhe se quer agendar: nada foi prometido. */
const BOOKING_OFFER_PATTERN =
  /\b(?:se|caso|quando)\s+(?:(?:voce|vc)\s+)?(?:quiser|preferir|decidir)\b|\bquerendo\b|^\W*posso\b|\be so\s+(?:(?:me|nos)\s+)?(?:falar|dizer|chamar|mandar|passar|avisar|informar|escolher|pedir)\b/;
const CLOSING_TAG_PATTERN = /,\s*(?:\p{L}+\s+)?\p{L}+\s*\?+\s*$/u;
const BOOKING_PATTERN = /\b(?:horarios?|agend\w*|encaix\w*|reserv\w*|visitas?)\b/;
const OTHER_SUBJECT_PATTERN =
  /\b(?:valor(?:es)?|precos?|orcamentos?|descontos?|parcel\w*|pagamentos?|pix|comprovante|prazos?|entregas?|estoque)\b/;

interface TurnState {
  context: ContextPack;
  scheduling: boolean;
  /** Um dia ou uma hora está em jogo: um "fechado" solto já o confirma. */
  momentInPlay: boolean;
  /** A mensagem atual cita o dia ou a hora: "é marcado, sim" responde por ele. */
  customerNamesMoment: boolean;
}

/** "Av. Ana Costa" e "Dra. Nina" não terminam a frase no ponto. */
const SENTENCE_BREAK =
  /(?<=[.!?…])(?<!(?<!\p{L})(?:av|r|al|rod|dr|dra|sr|sra|prof|profa|apto|ap|n|nº|tel)\.)\s+|(?<=\p{Extended_Pictographic}\uFE0F?)\s+|\n+/iu;

export function sentencesOf(part: string): string[] {
  return part.split(SENTENCE_BREAK).filter((sentence) => sentence.trim());
}

/** Orações da frase, sem os intervalos de dias ("segunda a sexta"). */
function clausesOf(sentence: string): string[] {
  return plain(sentence)
    .replace(WEEKDAY_RANGE_PATTERN, ' ')
    .split(/[,;:](?!\d)|\p{Extended_Pictographic}/u)
    .filter((clause) => clause.trim());
}

/** A oração afirma o sinal: não o nega, não o condiciona e não pergunta por ele. */
function affirms(pattern: RegExp, clause: string, sentence = clause): boolean {
  const teamDecides = TEAM_CONDITION_PATTERN.test(sentence);
  const asked = clause.includes('?') && !AGREEMENT_TAG_PATTERN.test(clause);
  return [...clause.matchAll(pattern)].some(({ 0: signal, index }) => {
    const before = clause.slice(0, index);
    if (NOT_AFFIRMED_PREFIX.test(before)) return false;
    if (teamDecides && OUTCOME_PATTERN.test(before + signal)) return false;
    return !asked || INTERROGATIVE_PATTERN.test(clause.slice(index));
  });
}

/** Expediente ("abrimos às 9h", "atendemos das 9h às 13h"), não um compromisso. */
function statesOpeningHours(clause: string, context: ContextPack): boolean {
  if (OPENING_HOURS_PATTERN.test(clause)) return true;
  if (!TIME_RANGE_PATTERN.test(clause)) return false;
  if (affirms(BOOKED_PATTERN, clause) || affirms(AGREED_PATTERN, clause)) return false;
  return (
    !affirms(OFFERED_PATTERN, clause) ||
    (!VACANCY_PATTERN.test(clause) && timesArePublished(clause, context))
  );
}

function outsideOpeningHours(clauses: readonly string[], context: ContextPack): string {
  return clauses.filter((clause) => !statesOpeningHours(clause, context)).join(' ');
}

function timesArePublished(text: string, context: ContextPack): boolean {
  const published = mentionedTimes(
    JSON.stringify([context.company_configuration, context.approved_catalog, context.playbook]),
  );
  const times = mentionedTimes(text);
  return times.length > 0 && times.every((time) => published.includes(time));
}

const BY_APPOINTMENT_PATTERN =
  /(?<!\p{L})(?:é|são|eh)\s+(?:(?:sempre|só|somente|apenas|tudo)\s+)*(?:agendad|marcad)[oa]s?(?!\p{L})/giu;

/**
 * Frase sem a regra de funcionamento "a consulta é agendada", que não marca nada
 * para ninguém. Com um dia ou uma hora na frase ("é marcada pra quinta") ela
 * fala de um compromisso e continua inteira.
 */
export function withoutAppointmentRule(sentence: string): string {
  return MOMENT_PATTERN.test(plain(sentence))
    ? sentence
    : sentence.normalize('NFC').replace(BY_APPOINTMENT_PATTERN, ' ');
}

/** A frase confirma, promete ou oferece um dia ou uma hora. */
function confirmsTime(written: string, state: TurnState): boolean {
  const sentence = state.customerNamesMoment ? written : withoutAppointmentRule(written);
  const text = plain(sentence);
  const clauses = clausesOf(sentence);
  const outside = outsideOpeningHours(clauses, state.context);
  const hasMoment = MOMENT_PATTERN.test(outside);
  const pending = PENDING_PATTERN.test(text);
  const cued = clauses.some(
    (clause) =>
      affirms(BOOKED_PATTERN, clause, text) ||
      ((hasMoment || state.momentInPlay) && affirms(AGREED_PATTERN, clause, text)) ||
      (hasMoment && !pending && affirms(OFFERED_PATTERN, clause, text)),
  );
  if (cued) return true;

  // Sem verbo de confirmação, o compromisso repetido ("Boa, sexta às 14h") já
  // soa como aceite.
  if (!APPOINTMENT_PATTERN.test(outside) || pending || NEGATION_PATTERN.test(text)) return false;
  if (!state.scheduling && timesArePublished(outside, state.context)) return false;
  if (!ASKING_PATTERN.test(text)) return true;
  return (
    ACKNOWLEDGED_PATTERN.test(text) &&
    clauses.some(
      (clause) =>
        APPOINTMENT_PATTERN.test(clause) && !clause.includes('?') && !WANTED_PATTERN.test(clause),
    )
  );
}

/** O backend vê uma reserva do cliente ou vagas para oferecer. */
export function hasAgendaSlot({ agenda }: ContextPack): boolean {
  if (!agenda) return false;
  return (
    Boolean(agenda.openReservation) ||
    agenda.services.some((service) => service.offeredSlots.length > 0)
  );
}

function namesMoment(context: ContextPack): boolean {
  return MOMENT_PATTERN.test(plain(currentCustomerTurnText(context)));
}

/** A própria mensagem do cliente pede a marcação ou cita um dia ou uma hora. */
export function turnIsAboutScheduling(context: ContextPack): boolean {
  return customerAsksForScheduling(context) || namesMoment(context);
}

function wordCount(text: string): number {
  return (text.match(/\p{L}{2,}/gu) ?? []).length;
}

const TEAM_DECIDES_PATTERN = new RegExp(
  [
    String.raw`\bquem\s+(?:confirma|responde|decide|define|sabe)\b.{0,20}\b${TEAM}\b`,
    String.raw`\bpreciso\s+(?:confirmar|ver|verificar|consultar)\b.{0,20}\bcom\b.{0,12}\b${TEAM}\b`,
  ].join('|'),
);

/** A frase, sem acento, diz ao cliente que uma pessoa da empresa vai responder. */
export function promisesTeamReturn(sentence: string): boolean {
  const text = sentence.replace(CLOSING_TAG_PATTERN, '');
  return (
    !text.includes('?') &&
    !BOOKING_OFFER_PATTERN.test(text) &&
    (TEAM_PROMISE_PATTERN.test(text) || TEAM_DECIDES_PATTERN.test(text))
  );
}

/**
 * A resposta diz ao cliente que a equipe ainda vai confirmar o agendamento. O
 * dono precisa saber, mesmo quando o turno não é um Handoff.
 */
export function promisesBookingConfirmation({
  reply_parts,
  intent,
}: Pick<SalesTurnDecision, 'reply_parts' | 'intent'>): boolean {
  const turn = plain([...reply_parts, intent].join(' '));
  const bookingTurn = BOOKING_PATTERN.test(turn) || MOMENT_PATTERN.test(turn);
  return reply_parts.flatMap(sentencesOf).some((sentence) => {
    const text = plain(sentence).replace(CLOSING_TAG_PATTERN, '');
    if (text.includes('?') || BOOKING_OFFER_PATTERN.test(text)) return false;
    if (
      !TEAM_PROMISE_PATTERN.test(text) &&
      (!OWN_PROMISE_PATTERN.test(text) || ASKING_PATTERN.test(text))
    ) {
      return false;
    }
    return BOOKING_PATTERN.test(text) || (bookingTurn && !OTHER_SUBJECT_PATTERN.test(text));
  });
}

/** Promete confirmar o horário, sem falar de outro assunto. */
function promisesOnlyBooking(sentence: string): boolean {
  return (
    !OTHER_SUBJECT_PATTERN.test(plain(sentence)) &&
    (RETURN_PROMISE_PATTERN.test(plain(sentence)) ||
      promisesBookingConfirmation({ reply_parts: [sentence], intent: 'agendamento' }))
  );
}

/** "Vou passar seu pedido pro dono confirmar sexta às 14h": o modelo já repetiu o pedido. */
function forwardsBooking(sentence: string): boolean {
  return APPOINTMENT_PATTERN.test(plain(sentence)) && promisesOnlyBooking(sentence);
}

/** Sem a promessa de confirmar o horário, que o pedido repetido já traz. */
function withoutBookingWait(parts: readonly string[]): string[] {
  return parts
    .map((part) => {
      const sentences = sentencesOf(part);
      const rest = sentences.filter((sentence) => !promisesOnlyBooking(sentence));
      return rest.length === sentences.length ? part : rest.join(' ');
    })
    .filter((part) => wordCount(part) >= 2);
}

/**
 * Resposta do modelo sem a frase que confirma um dia ou uma hora que nenhuma
 * vaga do Context Pack sustenta. O que sobra sai sozinho quando já conduz o
 * cliente; senão, o backend pede os dados que faltam, repete o pedido completo
 * (`bookingRequest`) ou diz que a equipe confirma. Com vaga real, a trava de
 * horário da agenda decide.
 */
export function withoutUnconfirmedTime(
  decision: SalesTurnDecision,
  context: ContextPack,
  guard: (text: string) => string | null,
  bookingRequest: string | null,
): string[] {
  const parts = decision.reply_parts;
  if (
    hasAgendaSlot(context) ||
    mentionsUnavailableTime(withoutBusinessHours(parts.join('\n'), context), context)
  ) {
    return parts;
  }
  const scheduling = asksForScheduling(decision, context);
  const momentInPlay =
    (scheduling &&
      context.recent_messages.some(
        ({ direction, body }) => direction === 'INBOUND' && MOMENT_PATTERN.test(plain(body ?? '')),
      )) ||
    parts
      .flatMap(sentencesOf)
      .some((sentence) =>
        APPOINTMENT_PATTERN.test(outsideOpeningHours(clausesOf(sentence), context)),
      );
  const customerNamesMoment = namesMoment(context);
  const state: TurnState = { context, scheduling, momentInPlay, customerNamesMoment };

  let blocked = false;
  const kept = parts.flatMap((part) => {
    const sentences = sentencesOf(part);
    const safe = sentences.filter((sentence) => !confirmsTime(sentence, state));
    if (safe.length === sentences.length) return [part];
    blocked = true;
    return safe.length > 0 ? [safe.join(' ')] : [];
  });
  if (!blocked) return parts;

  const question = scheduling ? schedulingDataQuestion(decision, context, guard) : null;
  const useful = kept.filter(
    (part) => wordCount(part) >= 2 && !(question && RETURN_PROMISE_PATTERN.test(plain(part))),
  );
  if (useful.some((part) => ASKING_PATTERN.test(plain(part)) && wordCount(part) >= 3)) {
    return useful;
  }
  if (question) return [...useful, question];
  if (bookingRequest && !useful.flatMap(sentencesOf).some(forwardsBooking)) {
    return [bookingRequest, ...withoutBookingWait(useful)];
  }
  return useful.some((part) => PENDING_PATTERN.test(plain(part)))
    ? useful
    : [TIME_PREFERENCE_REPLY, ...useful];
}

/** "Sábado a gente fica até as 13h", "às 9h abre": o expediente publicado. */
const HOURS_WORD_PATTERN =
  /\b(?:ate|a partir d[aeo]s?|abr(?:e|imos)|fecha(?:mos)?|atendemos|funciona(?:mos)?|comeca(?:mos)?)\b/;

function statesPublishedHours(sentence: string, context: ContextPack): boolean {
  const text = plain(sentence);
  return (
    HOURS_WORD_PATTERN.test(text) &&
    !BOOKING_PATTERN.test(text) &&
    !VACANCY_PATTERN.test(text) &&
    timesArePublished(sentence, context)
  );
}

/**
 * A resposta oferece ou confirma um horário que a agenda não tem. Repetir o horário
 * que o cliente disse ("vou ver quinta às 15h com a equipe") e dizer o expediente
 * ("sábado até as 13h") não oferecem vaga nenhuma.
 */
export function offersUnavailableTime(reply: string, context: ContextPack): boolean {
  const text = withoutBusinessHours(reply, context);
  if (!mentionsUnavailableTime(text, context)) return false;
  const fromCustomer = new Set(
    context.recent_messages
      .filter(({ direction }) => direction === 'INBOUND')
      .flatMap(({ body }) => mentionedTimes(body ?? '')),
  );
  const state: TurnState = {
    context,
    scheduling: true,
    momentInPlay: true,
    customerNamesMoment: namesMoment(context),
  };
  return sentencesOf(text)
    .filter(
      (sentence) =>
        mentionsUnavailableTime(sentence, context) && !statesPublishedHours(sentence, context),
    )
    .some((sentence) => {
      if (confirmsTime(sentence, state)) return true;
      const unavailable = mentionedTimes(sentence).filter((time) =>
        mentionsUnavailableTime(time, context),
      );
      if (unavailable.every((time) => fromCustomer.has(time))) return false;
      return BOOKING_PATTERN.test(plain(sentence)) || !timesArePublished(sentence, context);
    });
}
