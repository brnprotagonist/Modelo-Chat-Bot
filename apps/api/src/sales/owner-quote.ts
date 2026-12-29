import { lastReplyBodies } from './booking-acceptance.js';
import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { currentCustomerTurnText, isPlainAcceptance } from './price-authorization.js';
import { plain } from './scheduling-question.js';
import { joinSentences } from './reply-bubbles.js';
import { asksAnotherSubject } from './pending-chase.js';
import { promisesTeamReturn, sentencesOf } from './unconfirmed-time.js';

const TEAM = '(?:equipe|responsavel|don[oa]|pessoal)';
const VALUE = '(?:valor(?:es)?|precos?)';
const LIST = '(?:catalogo|tabela|lista)';
/** A empresa não publicou o preço, ou é a equipe que diz o valor. */
const GAP_PATTERN = new RegExp(
  [
    String.raw`\bnao\b.{0,40}\b${LIST}\b|\bfora d[oa] (?:noss[oa] )?${LIST}\b`,
    String.raw`\bnao\s+(?:tem|tenho|temos|ha|encontrei|achei|consta)\b.{0,25}\b${VALUE}\b`,
    String.raw`\b${TEAM}\b.{0,40}\b${VALUE}\b|\b${VALUE}\b.{0,50}\b${TEAM}\b`,
  ].join('|'),
);
/** Assuntos com regra própria: "não temos desconto, o valor é o do catálogo". */
const OTHER_SUBJECT_PATTERN =
  /\b(?:descont\w*|parcel\w*|condic\w*|pagament\w*|pix|horarios?|agend\w*|vagas?|entregas?|prazos?|taxas?|garantia|cobr(?:ir|imos|e)|igual\w*|concorren\w*)\b/;
/** Dado da empresa que não tem preço: a equipe responde a pergunta, não um valor. */
const COMPANY_FACT_PATTERN =
  /\b(?:enderecos?|ruas?|numero|estacionament\w*|feriados?|telefones?|e-?mail|site|instagram)\b/;
/** "Quer que eu faça isso, ou prefere outra opção?" fala da frase que já saiu. */
const FORWARD_OFFER_TAIL_PATTERN = /^\W*quer que eu (?:faca|mande|passe|encaminhe) isso\b/;
/** "Só um instante", "já te trago aqui": repetem a espera que o backend escreveu. */
const REPEATED_WAIT_PATTERN =
  /^\W*(?:(?:so )?um (?:instante|momento|minutinho)|ja te (?:trago|retorno|falo|aviso|respondo)|vou te (?:avisar|retornar)|te (?:aviso|retorno)|(?:ja )?(?:vou|deixa eu|deixo|passo) (?:confirmar|verificar|a pergunta|seu pedido)|vou pedir pr[ao] (?:alguem|equipe|pessoal)\b.{0,40}\bconfirmar)\b(?!.*r\$)/;
/** "Quer que eu já passe seu pedido pra eles?": o pedido vai sem perguntar. */
const ASKS_TO_FORWARD_PATTERN = new RegExp(
  String.raw`\b(?:quer|posso|gostaria|prefere|pode ser)\b.{0,40}\b(?:pass|encaminh|mand|envi|lev|consult|confirm|verific|perguntar|pedir|peca)\w*\b.{0,60}\b(?:${TEAM}|eles|elas|${VALUE})\b`,
);
/** Quem quer marcar escolhe se o pedido vai: a oferta de horário continua. */
const BOOKING_PATTERN = /\b(?:horarios?|agend\w*|marc\w*|reserv\w*|dia)\b/;
const ASKS_PRICE_PATTERN = /\b(?:quanto|qto|valor(?:es)?|precos?|custa)\b/;
const PRICE_PATTERN = /r\$\s*\d|\b\d+\s*reais\b/i;
/** Pede um dado ao cliente: fica depois da fala sobre a equipe. */
const ASKING_PATTERN = /\?|\bme (?:confirma|passa|diz|fala|informa|manda|conta)\b/;

const LEAD = String.raw`^\W*(?:(?:e|já|mas|agora|só)\s+)?`;
const ITEM_PATTERNS = [
  new RegExp(
    String.raw`${LEAD}(?:sobre|quanto\s+[aà]o?)\s+(?<item>.+?)(?:,|\s+(?:ela|ele|elas|eles|eu|não|o valor|o preço|a gente|quem)(?!\p{L}))`,
    'iu',
  ),
  new RegExp(
    String.raw`${LEAD}o\s+(?:valor|preço)\s+d(?<item>[aeo]s?\s+.+?)\s+(?:não|quem|é|eu|a equipe|precisa|depende|vou|fica)(?!\p{L})`,
    'iu',
  ),
  new RegExp(
    String.raw`${LEAD}(?<item>(?:a|o|as|os|essa|esse)\s+.+?),?\s+(?:(?:ela|ele|eu|a gente)\s+)?(?:também\s+)?(?:não|ainda não)(?!\p{L})`,
    'iu',
  ),
  // "Hidratação no pelo não tem na nossa tabela": até quatro palavras, sem artigo.
  new RegExp(
    String.raw`${LEAD}(?<item>\p{L}{4,}(?:\s+\p{L}+){0,3}?),?\s+(?:(?:eu|a gente)\s+)?(?:também\s+)?não(?!\p{L})`,
    'iu',
  ),
  new RegExp(
    String.raw`(?<!\p{L})não\s+(?:tenho|temos|tem|encontrei|achei)\s+(?<item>(?:a|o|as|os)\s+.+?)\s+(?:n[oa]s?|em)\s+(?:noss[oa]\s+)?(?:catálogo|tabela|lista)`,
    'iu',
  ),
];
const NOT_AN_ITEM =
  /\b(?:catalogo|tabela|lista|valor(?:es)?|precos?|equipe|isso|voce|eu|gente|instante|momento)\b|^ess[ae]s?$/;
const MAX_ITEM_CHARS = 60;
const MAX_OWNER_ITEM_CHARS = 80;

/** O item como a fala o nomeou: "a ração da Maximum". */
function namedItem(sentences: readonly string[]): string | null {
  for (const sentence of sentences) {
    for (const pattern of ITEM_PATTERNS) {
      const item = pattern
        .exec(sentence)
        ?.groups?.item?.trim()
        .replace(/[,;:]+$/u, '');
      if (item && item.length <= MAX_ITEM_CHARS && !NOT_AN_ITEM.test(plain(item))) {
        return item
          .replace(/^e\s+/iu, '')
          .replace(/^\p{Lu}(?=\s|s\s|\p{Ll})/u, (letter) => letter.toLowerCase());
      }
    }
  }
  return null;
}

function isGap(sentence: string): boolean {
  const text = plain(sentence);
  return GAP_PATTERN.test(text) && !OTHER_SUBJECT_PATTERN.test(text);
}

function asSentence(text: string): string {
  const trimmed = text.trim().replace(/[\s,;]+$/u, '');
  if (!trimmed) return '';
  const capitalized = trimmed.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
  return /[.!?…]$/u.test(capitalized) ? capitalized : `${capitalized}.`;
}

/** "O banho fica R$ 95,00 e a ração não está no catálogo": o preço continua. */
function pricedClauses(sentence: string): string {
  const clauses = sentence.split(/(?<=,)\s+|\s+(?=(?:e|mas|já)\s)/u);
  const lastPriced = clauses.map((clause) => PRICE_PATTERN.test(clause)).lastIndexOf(true);
  const firstGap = clauses.findIndex((clause) => isGap(clause));
  if (lastPriced < 0) return '';
  if (firstGap > lastPriced) return clauses.slice(0, lastPriced + 1).join(' ');
  // "Só tosa eu não tenho no catálogo, o que tem é banho e tosa, R$ 160": o fim continua.
  const rest = clauses
    .slice(clauses.map((clause) => isGap(clause)).lastIndexOf(true) + 1)
    .join(' ');
  return PRICE_PATTERN.test(rest) ? rest.replace(/^(?:e|mas)\s+/u, '') : '';
}

/** O que a frase ainda responde sem a parte que diz que o preço não existe. */
function answeredPart(sentence: string): string {
  if (!isGap(sentence)) return sentence;
  return sentence
    .split(/;\s+/u)
    .map((segment) => {
      if (isGap(segment)) return pricedClauses(segment);
      return PRICE_PATTERN.test(segment) ? segment : '';
    })
    .filter(Boolean)
    .map(asSentence)
    .join(' ');
}

export function quoteWaitingReply(item: string | null, fallback: string): string {
  return item ? `Sobre ${item}, vou ver com a equipe e já te retorno com o valor.` : fallback;
}

/** "Não tenho essa informação", "quem avalia é o veterinário" ou só um agradecimento. */
const UNANSWERED_REPLY_PATTERN =
  /\bnao\b.{0,60}\b(?:tenho|sei|consigo|tem|encontrei|aparece|consta|esta)\b|\bsem (?:a )?(?:rua|numero|informacao)\b|\bquem (?:avalia|define|orienta|confirma)\b|\bavaliar\b|^\W*(?:oi+|ola|obrigad[oa]|poxa|que bom|sem problema|tranquilo)\b[^.!?]{0,60}[.!]?[^.!?]{0,60}\W*$/;

/** A resposta admite que não sabe, ou não chegou a responder. `text` sem acento. */
export function leavesUnanswered(text: string): boolean {
  return UNANSWERED_REPLY_PATTERN.test(text);
}

export const FORWARDED_QUESTION_REPLY = 'Vou ver com a equipe e já te retorno.';
/** A mesma frase em dois turnos seguidos parece um robô que não leu. */
export const FORWARDED_QUESTION_AGAIN = 'Vou ver isso com a equipe também e já te retorno.';

/** "Quer que eu já passe pra equipe avaliar?", fora de um pedido de horário. */
function asksToForward(sentence: string): boolean {
  const text = plain(sentence);
  return (
    ASKS_TO_FORWARD_PATTERN.test(text) &&
    (!BOOKING_PATTERN.test(text) || new RegExp(String.raw`\b${VALUE}\b`).test(text))
  );
}

/** "Quer que eu faça isso?" depois da oferta de passar o pedido adiante. */
const DEPENDENT_QUESTION_PATTERN =
  /^\W*(?:quer(?: que eu (?:faca|mande|passe|encaminhe)(?: isso)?)?|pode ser|tudo bem|ta bom|posso)\s*\?/;

function withoutForwardOffer(sentences: readonly string[]): string[] {
  return sentences.filter(
    (sentence, index) =>
      !asksToForward(sentence) &&
      !(
        index > 0 &&
        asksToForward(sentences[index - 1]!) &&
        DEPENDENT_QUESTION_PATTERN.test(plain(sentence))
      ),
  );
}

/**
 * "Quer que eu já passe pra equipe?" deixava o pedido parado até o cliente responder.
 * A pergunta vai ao dono neste turno (Brian, 29/12/2026); com ela já em espera, só a
 * frase sai.
 */
function withQuestionForwarded(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  const sentences = decision.reply_parts.flatMap(sentencesOf);
  const answers = withoutForwardOffer(sentences);
  if (answers.length === sentences.length) return decision;
  if (decision.proposed_action !== 'REPLY_ONLY' && decision.proposed_action !== 'NONE') {
    return answers.length > 0 ? { ...decision, reply_parts: answers } : decision;
  }
  if (
    (context.open_pendencies ?? []).length > 0 &&
    answers.length > 0 &&
    !leavesUnanswered(plain(answers.join(' ')))
  ) {
    return { ...decision, reply_parts: answers };
  }
  return asQuestionForOwner(
    {
      ...decision,
      reply_parts: [
        joinSentences([
          ...answers.filter((sentence) => !ASKING_PATTERN.test(plain(sentence))),
          FORWARDED_QUESTION_REPLY,
        ]),
        joinSentences(answers.filter((sentence) => ASKING_PATTERN.test(plain(sentence)))),
      ].filter(Boolean),
    },
    context,
  );
}

/**
 * "Preciso confirmar com a equipe" numa resposta comum: o cliente espera e o dono não
 * sabe. A Pendência nasce no mesmo turno da promessa (Brian, 29/12/2026).
 */
export function withPendencyForPromise(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (
    decision.proposed_action === 'HANDOFF' ||
    decision.handoff.requested ||
    decision.agendaAction ||
    decision.out_of_scope === true ||
    (decision.proposed_action === 'REQUEST_QUOTE' &&
      decision.missing_required_fields.length === 0) ||
    ((context.open_pendencies ?? []).length > 0 && !asksAnotherSubject(context, false)) ||
    !decision.reply_parts
      .flatMap(sentencesOf)
      .some((sentence) => promisesTeamReturn(plain(sentence)))
  ) {
    return decision;
  }
  console.warn(JSON.stringify({ event: 'sales_decision_promise_for_owner' }));
  return asQuestionForOwner(decision, context);
}

/** "Quero sim" sozinho não diz nada ao dono: vai junto a pergunta que o cliente aceitou. */
function questionForOwner(context: ContextPack): string {
  const turn = currentCustomerTurnText(context);
  const accepted = isPlainAcceptance(turn)
    ? lastReplyBodies(context)
        .flatMap(sentencesOf)
        .filter((sentence) => sentence.includes('?'))
        .at(-1)
    : undefined;
  return accepted
    ? `Cliente aceitou: ${accepted.trim().slice(0, MAX_OWNER_ITEM_CHARS)}`
    : `Cliente perguntou: ${turn.slice(0, MAX_OWNER_ITEM_CHARS)}`;
}

/** A pergunta do cliente nasce como Pendência do dono neste turno. */
export function asQuestionForOwner(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  return {
    ...decision,
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason: questionForOwner(context),
      reason_code: 'UNANSWERED_QUESTION',
    },
  };
}

/**
 * A resposta disse que o preço de um item não está publicado e só ofereceu passar o
 * pedido adiante. O pedido de orçamento nasce neste turno, sem esperar outro "sim",
 * e o cliente lê que a empresa vai ver o valor: "não está no catálogo" soa como "não
 * temos" (Brian, 29/12/2026). O preço publicado e as outras perguntas continuam.
 */
export function withQuoteForOwner(
  decision: SalesTurnDecision,
  context: ContextPack,
  fallbackReply: string,
): SalesTurnDecision {
  if (
    decision.agendaAction ||
    decision.out_of_scope === true ||
    decision.knowledge_status === 'CONFLICT'
  ) {
    return decision;
  }
  const sentences = decision.reply_parts.flatMap(sentencesOf);
  const quotePending = (context.open_pendencies ?? []).some(
    ({ subject }) => subject === 'orçamento',
  );
  // "Quer que eu passe pro dono confirmar o valor?" com o pedido já na fila do dono
  // não é um pedido novo: a frase só sai.
  const gaps = sentences.filter(
    (sentence) =>
      sentence.trim() !== fallbackReply &&
      isGap(sentence) &&
      !(quotePending && asksToForward(sentence)),
  );
  if (gaps.length === 0) return withQuestionForwarded(decision, context);

  const customerTurn = currentCustomerTurnText(context);
  const aboutCompany =
    COMPANY_FACT_PATTERN.test(plain(customerTurn)) && !ASKS_PRICE_PATTERN.test(plain(customerTurn));
  const spokenItem = aboutCompany ? null : namedItem(gaps);
  const waiting = aboutCompany
    ? FORWARDED_QUESTION_REPLY
    : quoteWaitingReply(spokenItem, fallbackReply);
  const kept = new Set(withoutForwardOffer(sentences));
  // Cada frase fica na bolha dela: a espera entra onde estava a primeira frase sem preço.
  let waits = false;
  const rewritten = (sentence: string): string[] => {
    if (isGap(sentence)) {
      if (waits || sentence !== gaps[0]) return [answeredPart(sentence)];
      waits = true;
      return [answeredPart(sentence), waiting];
    }
    if (FORWARD_OFFER_TAIL_PATTERN.test(plain(sentence))) return [];
    if (!PRICE_PATTERN.test(sentence) && REPEATED_WAIT_PATTERN.test(plain(sentence))) return [];
    return kept.has(sentence) ? [sentence] : [];
  };
  const parts = decision.reply_parts
    .map((part) => sentencesOf(part).flatMap(rewritten).filter(Boolean))
    .filter((sentences) => sentences.length > 0);
  // Numa bolha só, a resposta sai antes e a espera abre a segunda.
  const at = parts.length === 1 ? parts[0]!.indexOf(waiting) : 0;
  const reply_parts = (at > 0 ? [parts[0]!.slice(0, at), parts[0]!.slice(at)] : parts).map(
    joinSentences,
  );
  // O dono já recebe este turno: só a fala muda.
  if (
    decision.proposed_action === 'HANDOFF' ||
    decision.handoff.requested ||
    (decision.proposed_action === 'REQUEST_QUOTE' && decision.missing_required_fields.length === 0)
  ) {
    return { ...decision, reply_parts };
  }
  if (aboutCompany) return asQuestionForOwner({ ...decision, reply_parts }, context);
  const ownerItem =
    decision.quote_request?.item ??
    spokenItem?.replace(/^(?:a|o|as|os|essa|esse)\s+/iu, '') ??
    currentCustomerTurnText(context).replace(/\s+/g, ' ').trim().slice(0, MAX_OWNER_ITEM_CHARS);
  if (!ownerItem) return decision;
  console.warn(JSON.stringify({ event: 'sales_decision_quote_for_owner' }));
  return {
    ...decision,
    reply_parts,
    proposed_action: 'REQUEST_QUOTE',
    contact_stage: 'Aguardando orçamento',
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    handoff: {
      requested: true,
      reason: `Cliente pediu o valor: ${ownerItem}`,
      reason_code: 'UNCATALOGUED_QUOTE',
    },
    quote_request: decision.quote_request ?? {
      item: ownerItem,
      quantity: null,
      measurements: null,
      photo_received: false,
      desired_date: null,
    },
  };
}

/**
 * O modelo levou o orçamento ao dono e, na mesma resposta, disse um preço publicado.
 * A fala fixa do motivo apagaria esse preço: ele sai antes dela.
 */
export function withPublishedAnswerBeforeQuote(
  decision: SalesTurnDecision,
  modelReplyParts: readonly string[],
  fixedReply: string,
  statesPublishedPrice: (sentence: string) => boolean,
): SalesTurnDecision {
  if (
    decision.handoff.reason_code !== 'UNCATALOGUED_QUOTE' ||
    decision.reply_parts.length !== 1 ||
    decision.reply_parts[0] !== fixedReply
  ) {
    return decision;
  }
  const answers = modelReplyParts
    .flatMap(sentencesOf)
    .filter((sentence) => !isGap(sentence) && statesPublishedPrice(sentence));
  return answers.length > 0
    ? { ...decision, reply_parts: [joinSentences(answers), fixedReply] }
    : decision;
}
