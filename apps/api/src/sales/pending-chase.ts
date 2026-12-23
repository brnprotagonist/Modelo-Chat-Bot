import { mentionsRefund, type PendingSubject } from '@pulso/database';
import { businessFactForRequest } from './business-facts.js';
import {
  catalogFor,
  catalogItemsNamedIn,
  normalize,
  priceRequestPattern,
} from './catalog-price-request.js';
import { commercialWords, isNeutralQuestionWord, sameWord } from './catalog-specificity.js';
import {
  type BookingChange,
  mentionedChange,
  requestedChange,
  requestsNewChange,
  withoutChangeClauses,
} from './booking-change.js';
import { pricedRest } from './clinical-advice.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import {
  currentTurnHasFile,
  handoffFor,
  PERSON_REASONS,
  personReasonFor,
} from './customer-reason.js';
import {
  currentCustomerTurnText,
  customerTextsBeforeTurn,
  hasCommercialValue,
} from './price-authorization.js';
import { sentencesOf } from './unconfirmed-time.js';

type TurnMessage = { direction: 'INBOUND' | 'OUTBOUND'; body: string | null };

/** Palavras de quem cobra uma resposta ou o andamento, sem trazer assunto novo. */
const CHASE_WORD =
  /^(?:algu(?:em|m|ma)|respo(?:nd|st)\w*|retorn\w*|novidades?|previsao|demor\w*|aguard\w*|esper\w*|consegui\w*|confirm\w*|verific\w*|olh(?:ou|aram)|viu|viram|cade|ainda|andamento|pendente|esquec\w*|sumi(?:u|ram)|notici\w*)$/;

/** Palavras que não dizem qual é o assunto da mensagem. */
const FILLER_WORD =
  /^(?:para|pelo|pela|ess[ae]s?|est[ae]s?|aquel[ae]s?|aqui|agora|hoje|amanha|muito|tambem|obrigad[oa]|gente|pessoal|equipe|time|dono|dona|responsavel|minhas?|meus?|como|quando|porque|sobre|pedi|pedido|pergunt\w*|fal(?:ei|ou|ar)|disse|mandei|dizer|sabe|posso|podem|consig?o|consegue|preciso|estou|estava|esta|estao|tenho|temos|certo|deu|assunto)$/;

/** O assunto em espera, quando a própria mensagem o nomeia. */
const HELD_SUBJECT: Readonly<Record<PendingSubject, RegExp | null>> = {
  orçamento: /\borcamentos?\b(?!\s+(?:de|do|da|pra|para|pro|com)\b)/,
  condição:
    /\b(?:descont\w*|parcel\w*|juros|vezes|sinal|entrada|condic\w*|negoci\w*|barat\w*|abaix\w*|promo\w*|cupo\w*|vista|\d+\s*x)\b/,
  comprovante: /\b(?:comprovante|pix|pag\w*|caiu|receb\w*|transfer\w*|deposit\w*)\b/,
  atendimento:
    /\b(?:pessoa|humano|atendente|gerente|remarc\w*|reagend\w*|cancel\w*|reembols\w*|estorn\w*|devol\w*|dinheiro|desmarc\w*|reclam\w*)\b/,
  pergunta: null,
};

/** Pedido escrito sem interrogação ("Quero agendar um banho", "inclui a tosa"). */
const REQUEST =
  /\b(?:quer(?:o|ia)|gostaria|preciso|agend\w*|marcar|reservar|inclu[ai]\w*|adicion\w*|acrescent\w*|coloca\w*|troca\w*)\b/;
/** Pergunta curta sem interrogação ("aceita cartão", "me passa o telefone"). */
const INFORMATION_REQUEST = /\b(?:aceita\w*|vend(?:e|em)|me\s+passa|manda|envia)\b/;
/** Abertura interrogativa quando a mensagem chega sem o ponto de interrogação. */
const DIRECT_QUESTION_START =
  /^(?:qual|quais|quando|onde|como|por\s+que|porque|quem|quanto|qto|qnto|quantos|quantas|tem|teria|teriam|voces|vcs|voce|fazem|faz|atendem|atende|consegue|conseguem|da|pode|poderia|precisa|funciona|acontece|seria|existe|existem|e\s+(?:possivel|que))\b/;
const DISCOUNT_QUESTION = /\bdescont\w*/;
const INSTALLMENT_QUESTION = /\b(?:parcel\w*|juros|vezes|\d+\s*x)\b/;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Palavras que dizem de que assunto o texto trata. */
export function topicWords(text: string): string[] {
  const words = commercialWords(text).filter(
    (word) =>
      (word.length >= 4 || /\d/u.test(word)) &&
      !isNeutralQuestionWord(word) &&
      !CHASE_WORD.test(word) &&
      !FILLER_WORD.test(word),
  );
  return [...new Set(words)];
}

/** Palavras do turno atual que o cliente ainda não tinha dito, e as repetidas. */
function turnTopic(messages: readonly TurnMessage[]): { fresh: number; repeated: number } {
  const earlier = customerTextsBeforeTurn(messages).flatMap(commercialWords);
  const words = topicWords(currentCustomerTurnText({ recent_messages: messages }));
  const repeated = words.filter((word) => earlier.some((said) => sameWord(word, said))).length;
  return { fresh: words.length - repeated, repeated };
}

/**
 * O turno que a IA levou ao dono traz um pedido novo, e não a cobrança do que
 * já está em espera ("alguém pode me responder?").
 */
export function bringsNewRequest(messages: readonly TurnMessage[]): boolean {
  if (requestsNewChange(messages)) return true;
  const { fresh, repeated } = turnTopic(messages);
  if (fresh === 0) return false;
  const chases = commercialWords(currentCustomerTurnText({ recent_messages: messages })).some(
    (word) => CHASE_WORD.test(word),
  );
  return !chases || fresh >= repeated;
}

/**
 * Pergunta direta do cliente. Interrogação explícita ou abertura interrogativa:
 * é o que o aviso genérico de descoberta não pode ignorar (T3 de 09/12/2026).
 */
export function isDirectQuestion(text: string): boolean {
  return text.includes('?') || DIRECT_QUESTION_START.test(normalize(text));
}

/**
 * Sem interrogação, a abertura de pergunta também começa uma cobrança ("faz meia
 * hora que tô esperando"): só vale sem palavra de cobrança.
 */
function asksSomething(text: string): boolean {
  if (text.includes('?') || REQUEST.test(plain(text))) return true;
  return (
    (isDirectQuestion(text) || INFORMATION_REQUEST.test(plain(text))) &&
    !commercialWords(text).some((word) => CHASE_WORD.test(word))
  );
}

/** A política comercial publicada responde à pergunta do cliente. */
function asksPublishedPolicy(turn: string, policy: ContextPack['commercial_policy']): boolean {
  return (
    (DISCOUNT_QUESTION.test(turn) && Boolean(policy?.discount)) ||
    (INSTALLMENT_QUESTION.test(turn) && Boolean(policy?.installments))
  );
}

/**
 * O cliente perguntou algo que não é o assunto em espera. O modelo às vezes
 * marca `chasing_pending_subject` numa pergunta nova, e a espera fixa engoliria
 * a resposta. Cancelar ou remarcar também é pedido novo, mesmo sem interrogação:
 * a espera esconderia do cliente e do dono que o combinado mudou (23/12/2026). Na
 * dúvida devolve `false` e a espera continua valendo.
 *
 * `atendimento` também cobre o conflito entre fontes aprovadas: com ele aberto,
 * um fato publicado não basta, e só um assunto que o cliente ainda não tinha
 * citado conta como pergunta nova.
 */
export function asksAnotherSubject(context: ContextPack, handoffRequest: boolean): boolean {
  const subjects = (context.open_pendencies ?? []).map(({ subject }) => subject);
  if (subjects.length === 0) return false;
  if (mentionedChange(context.recent_messages)) return true;
  const turn = plain(currentCustomerTurnText(context));
  if (subjects.some((subject) => HELD_SUBJECT[subject]?.test(turn))) return false;
  if (handoffRequest) return bringsNewRequest(context.recent_messages);
  if (!subjects.includes('atendimento')) {
    if (asksPublishedPolicy(turn, context.commercial_policy)) return true;
    if (businessFactForRequest(context, turn)) return true;
  }
  if (!asksSomething(turn)) return false;
  // Sem mensagem anterior não há como saber se o preço pedido já está em espera.
  const firstTurn = customerTextsBeforeTurn(context.recent_messages).length === 0;
  if (firstTurn && priceRequestPattern.test(turn)) {
    if (subjects.includes('condição') || subjects.includes('atendimento')) return false;
    const published = catalogItemsNamedIn(catalogFor(context), turn).length > 0;
    if (subjects.includes('orçamento') && !published) return false;
  }
  const { fresh, repeated } = turnTopic(context.recent_messages);
  return fresh > 0 && fresh >= repeated;
}

/** Refazer o serviço ou devolver o dinheiro é o que a reclamação espera do dono. */
const REDRESS = /\b(?:refaz\w*|refac\w*|refeit\w*|ressarc\w*|indeniz\w*)\b/;

/**
 * O modelo repete o Handoff de um assunto que já está com o dono e o cliente
 * perguntou outra coisa ("qto é a consulta?" com a reclamação aberta, bateria de
 * 23/12/2026). A Pendência já existe e a fala fixa esconderia a resposta: o turno
 * segue como uma resposta comum, com todas as travas dela, sem a frase que decide
 * o assunto em espera. O orçamento em espera continua atualizado; a lacuna de
 * conhecimento e a pessoa que o cliente não pediu vão ao dono como pergunta. Nada
 * muda quando nenhuma frase responde ao cliente ou quando a mensagem dele também
 * traz algo para o dono: com o orçamento em espera, só um fato ou uma condição
 * publicada conta como outro assunto, porque "e com hidratação?" muda o pedido.
 */
export function withoutRepeatedHandoff(
  decision: SalesTurnDecision,
  context: ContextPack,
  handoffSubject: PendingSubject | null,
  reads: {
    withoutFixedText: (text: string) => string;
    decidesHeldSubject: (text: string) => boolean;
    promisesReturn: (text: string) => boolean;
  },
): SalesTurnDecision {
  const turn = plain(currentCustomerTurnText(context));
  const decides = (text: string) =>
    reads.decidesHeldSubject(text) || mentionsRefund(text) || REDRESS.test(plain(text));
  if (
    decision.proposed_action !== 'HANDOFF' ||
    decision.knowledge_status === 'CONFLICT' ||
    decision.agendaAction ||
    !context.open_pendencies?.some(({ subject }) => subject === handoffSubject) ||
    mentionedChange(context.recent_messages) ||
    !asksAnotherSubject(context, false) ||
    decides(turn) ||
    (handoffSubject !== 'atendimento' && personReasonFor(turn, context)) ||
    (handoffSubject === 'comprovante' && currentTurnHasFile(context)) ||
    (handoffSubject === 'orçamento' &&
      !asksPublishedPolicy(turn, context.commercial_policy) &&
      !businessFactForRequest(context, turn))
  ) {
    return decision;
  }
  const reply_parts = decision.reply_parts
    .map((part) =>
      sentencesOf(reads.withoutFixedText(part))
        .map((sentence) => (decides(sentence) ? pricedRest(sentence, decides) : sentence))
        .filter(Boolean)
        .join(' '),
    )
    .filter(Boolean);
  const answers = reply_parts.flatMap(sentencesOf).some((sentence) => {
    if (/\d/.test(sentence) && hasCommercialValue(sentence)) return true;
    return !reads.promisesReturn(sentence) && (sentence.match(/\p{L}{2,}/gu) ?? []).length >= 3;
  });
  if (!answers) return decision;
  console.warn(
    JSON.stringify({ event: 'sales_decision_repeated_handoff_answered', subject: handoffSubject }),
  );
  const answered = { ...decision, reply_parts, chasing_pending_subject: false };
  if (handoffSubject === 'orçamento') return { ...answered, proposed_action: 'REQUEST_QUOTE' };
  if (
    decision.knowledge_status !== 'SUFFICIENT' ||
    decision.handoff.reason_code === 'CUSTOMER_ASKED_PERSON'
  ) {
    return {
      ...answered,
      handoff: { ...decision.handoff, reason_code: 'UNANSWERED_QUESTION' },
    };
  }
  return {
    ...answered,
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
  };
}

const CHANGE_REASONS: Readonly<Record<BookingChange, string>> = {
  cancelar: 'Cliente pediu para cancelar',
  manter: 'Cliente pediu para não cancelar',
  desistir: 'Cliente desistiu do pedido',
  remarcar: 'Cliente pediu para remarcar',
};

/**
 * O cliente cancela, mantém ou larga um pedido que está com o dono: só o dono
 * muda o que ficou combinado, então o turno leva o pedido a ele e o cliente lê
 * `acknowledgement`, sem cancelamento confirmado. Sem um motivo de pessoa, o
 * pedido vai para a Pendência de pergunta, que mostra o texto novo: com outro item
 * de pessoa aberto, um segundo Handoff de pessoa não muda o item e o dono não
 * ficaria sabendo. `answer` é a resposta do modelo a outra pergunta que veio na
 * mesma mensagem.
 */
export function withChangeForOwner(
  decision: SalesTurnDecision,
  context: ContextPack,
  acknowledgement: string,
  answer: string,
): SalesTurnDecision {
  const subjects = (context.open_pendencies ?? []).map(({ subject }) => subject);
  const change = requestedChange(context.recent_messages);
  const reasonCode = decision.handoff.reason_code;
  if (
    !change ||
    subjects.length === 0 ||
    decision.knowledge_status === 'CONFLICT' ||
    reasonCode === 'PAYMENT_RECEIPT' ||
    (decision.agendaAction && context.agenda)
  ) {
    return decision;
  }
  const handsOff = decision.proposed_action === 'HANDOFF';
  const forPerson = handsOff && PERSON_REASONS.includes(reasonCode);
  const forCondition = handsOff && reasonCode === 'COMMERCIAL_POLICY_EXCEPTION';
  const personItemOpen = subjects.includes('atendimento') || subjects.includes('condição');
  if ((forPerson || forCondition) && !personItemOpen) return decision;
  if (change === 'remarcar' && !forPerson) return decision;

  const turn = currentCustomerTurnText(context);
  const rest = withoutChangeClauses(turn);
  const asksMore = asksSomething(rest) && topicWords(rest).length > 0;
  const asksForQuote = decision.proposed_action === 'REQUEST_QUOTE' || decision.quote_request;
  const givesUpOnRequest = subjects.some(
    (subject) => subject !== 'condição' && subject !== 'comprovante',
  );
  if (asksMore && (asksForQuote || change === 'desistir')) return decision;
  if (change === 'desistir' && !givesUpOnRequest) return decision;
  const personReason =
    personItemOpen || change === 'manter' ? null : personReasonFor(plain(turn), context);
  return {
    ...handoffFor(decision, personReason ?? 'UNANSWERED_QUESTION', CHANGE_REASONS[change]),
    reply_parts:
      asksMore && answer && decision.proposed_action === 'REPLY_ONLY'
        ? [answer, acknowledgement]
        : [acknowledgement],
  };
}
