import type { PendingSubject } from '@pulso/database';
import { businessFactForRequest } from './business-facts.js';
import { catalogFor, catalogItemsNamedIn, priceRequestPattern } from './catalog-price-request.js';
import { commercialWords, isNeutralQuestionWord, sameWord } from './catalog-specificity.js';
import type { ContextPack } from './contracts.js';
import { currentCustomerTurnText } from './price-authorization.js';

type TurnMessage = { direction: 'INBOUND' | 'OUTBOUND'; body: string | null };

/** Palavras de quem cobra uma resposta ou o andamento, sem trazer assunto novo. */
const CHASE_WORD =
  /^(?:algu(?:em|m|ma)|respo(?:nd|st)\w*|retorn\w*|novidades?|previsao|demor\w*|aguard\w*|esper\w*|consegui\w*|confirm\w*|verific\w*|olh(?:ou|aram)|viu|viram|cade|ainda|andamento|pendente)$/;

/** Palavras que não dizem qual é o assunto da mensagem. */
const FILLER_WORD =
  /^(?:para|pelo|pela|ess[ae]s?|est[ae]s?|aquel[ae]s?|aqui|agora|hoje|amanha|muito|tambem|obrigad[oa]|gente|pessoal|equipe|time|dono|dona|responsavel|minhas?|meus?|como|quando|onde|porque|sobre|pedi|pedido|pergunt\w*|fal(?:ei|ou|ar)|disse|mandei|dizer|sabe|posso|podem|consig?o|consegue|preciso|estou|estava|esta|estao|tenho|temos|certo|deu|assunto)$/;

/** O assunto em espera, quando a própria mensagem o nomeia. */
const HELD_SUBJECT: Readonly<Record<PendingSubject, RegExp | null>> = {
  orçamento: /\borcamentos?\b/,
  condição:
    /\b(?:descont\w*|parcel\w*|juros|vezes|sinal|entrada|condic\w*|negoci\w*|barat\w*|abaix\w*|promo\w*|cupo\w*|vista|\d+\s*x)\b/,
  comprovante: /\b(?:comprovante|pix|pag\w*|caiu|receb\w*|transfer\w*|deposit\w*)\b/,
  atendimento:
    /\b(?:pessoa|humano|atendente|gerente|remarc\w*|reagend\w*|cancel\w*|reembols\w*|estorn\w*|devol\w*|dinheiro|desmarc\w*|reclam\w*)\b/,
  pergunta: null,
};

/** Pedido escrito sem interrogação ("Quero agendar um banho"). */
const REQUEST = /\b(?:quer(?:o|ia)|gostaria|preciso|agend\w*|marcar|reservar)\b/;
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
  const directions = messages.map(({ direction }) => direction);
  const previousReply = directions.lastIndexOf('OUTBOUND', directions.lastIndexOf('INBOUND'));
  const earlier = messages
    .slice(0, Math.max(0, previousReply))
    .filter(({ direction }) => direction === 'INBOUND')
    .flatMap(({ body }) => commercialWords(body ?? ''));
  const words = topicWords(currentCustomerTurnText({ recent_messages: messages }));
  const repeated = words.filter((word) => earlier.some((said) => sameWord(word, said))).length;
  return { fresh: words.length - repeated, repeated };
}

/**
 * O turno que a IA levou ao dono traz um pedido novo, e não a cobrança do que
 * já está em espera ("alguém pode me responder?").
 */
export function bringsNewRequest(messages: readonly TurnMessage[]): boolean {
  const { fresh, repeated } = turnTopic(messages);
  if (fresh === 0) return false;
  const chases = commercialWords(currentCustomerTurnText({ recent_messages: messages })).some(
    (word) => CHASE_WORD.test(word),
  );
  return !chases || fresh >= repeated;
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
 * a resposta. Na dúvida devolve `false` e a espera continua valendo.
 *
 * `atendimento` também cobre o conflito entre fontes aprovadas: com ele aberto,
 * um fato publicado não basta, e só um assunto que o cliente ainda não tinha
 * citado conta como pergunta nova.
 */
export function asksAnotherSubject(context: ContextPack, handoffRequest: boolean): boolean {
  const subjects = (context.open_pendencies ?? []).map(({ subject }) => subject);
  if (subjects.length === 0) return false;
  const turn = plain(currentCustomerTurnText(context));
  if (subjects.some((subject) => HELD_SUBJECT[subject]?.test(turn))) return false;
  if (handoffRequest) return bringsNewRequest(context.recent_messages);
  if (!subjects.includes('atendimento')) {
    if (asksPublishedPolicy(turn, context.commercial_policy)) return true;
    if (businessFactForRequest(context, turn)) return true;
  }
  if (!turn.includes('?') && !REQUEST.test(turn)) return false;
  if (priceRequestPattern.test(turn)) {
    if (subjects.includes('condição') || subjects.includes('atendimento')) return false;
    const published = catalogItemsNamedIn(catalogFor(context), turn).length > 0;
    if (subjects.includes('orçamento') && !published) return false;
  }
  const { fresh, repeated } = turnTopic(context.recent_messages);
  return fresh > 0 && fresh >= repeated;
}
