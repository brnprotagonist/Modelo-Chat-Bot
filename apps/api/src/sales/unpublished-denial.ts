import type { ContextPack, SalesTurnDecision } from './contracts.js';
import { lastReplyBodies } from './booking-acceptance.js';
import { caresForAnimals } from './emergency.js';
import {
  asQuestionForOwner,
  FORWARDED_QUESTION_AGAIN,
  FORWARDED_QUESTION_REPLY,
} from './owner-quote.js';
import { currentCustomerTurnText } from './price-authorization.js';
import { joinSentences } from './reply-bubbles.js';
import { plain } from './scheduling-question.js';
import { sentencesOf } from './unconfirmed-time.js';

/** "A gente não tem", "não fazemos", "não está entre os nossos serviços". */
const DENIAL_PATTERN =
  /\bnao\s+(?:temos|tem|fazemos|faz|vendemos|vende|trabalhamos|trabalha|trabalho|oferecemos|oferece)\b(?!\s+(?:como|problema|nada|certeza|jeito|pressa|ideia|ninguem|vaga|desconto|esse valor|essa inform\w*|essa info))|\bnao\s+(?:esta|fica|faz parte|e um?a?)\b.{0,20}\b(?:servicos?|produtos?)\b|\btambem nao\b\W*(?:$|[,.!?])/;
/** Quem perdeu o "não temos" também perde o empurrão para outro lugar. */
const SENDS_AWAY_PATTERN =
  /\b(?:outra opcao|outro lugar|outra empresa|nao consigo (?:te )?(?:ajudar|passar)|nao tenho (?:um )?(?:valor|diaria))\b/;
const ASKS_PRICE_PATTERN = /\b(?:quanto|qto|valor(?:es)?|precos?|custa|diaria)\b/;
/** Assuntos com regra própria ou palavras que não nomeiam um serviço nem um produto. */
const NOT_AN_OFFER = new Set(
  (
    'desconto valor preco taxa juros parcela parcelamento cartao pagamento horario horarios vaga vagas ' +
    'agenda problema certeza hoje amanha agora ainda alguem pessoa gente cachorro cachorra cachorrinho ' +
    'gato gata gatinho gatinha pets filhote voce voces aqui para mais menos muito muita seria sobre ' +
    'estacionamento endereco telefone email instagram site ' +
    'tudo tarde noite podem pode posso favor obrigado obrigada ' +
    'tambem quando onde como qual quanto quero queria preciso fazem fazer tenho temos esse essa isso ' +
    'nosso nossa outro outra coisa domingo sabado feriado segunda terca quarta quinta sexta natal'
  ).split(' '),
);

function words(text: string): Set<string> {
  return new Set(
    (plain(text).match(/[a-z]{4,}/g) ?? [])
      .map((word) => word.replace(/s$/, ''))
      .filter((word) => !NOT_AN_OFFER.has(word) && !NOT_AN_OFFER.has(`${word}s`)),
  );
}

const PRICE_PATTERN = /r\$\s*\d/i;
/** O que um cliente de pet shop pede e a loja pode ter sem ter publicado. */
const PET_OFFER_PATTERN =
  /\b(?:cachorr\w*|gat[oa]s?|pets?|filhotes?|hotel\w*|hosped\w*|diarias?|creche|adestra\w*|passea\w*|racao|coleiras?|petiscos?|brinquedos?|roupinhas?|castra\w*|cirurgias?|exames?|ultrassom|vermifug\w*|antipulgas?|vacinas?|tosa\w*|banhos?)\b/;

/** Tudo o que a empresa publicou: o que está aqui a IA pode afirmar ou negar. */
function publishedWords(context: ContextPack): Set<string> {
  return words(
    [
      context.playbook.runtime_content,
      JSON.stringify(context.approved_catalog ?? []),
      JSON.stringify(context.company_configuration ?? {}),
      JSON.stringify(context.simulation?.draft_catalog ?? []),
      context.assistant_profile?.instructions_text ?? '',
      context.approved_quote?.item ?? '',
    ].join(' '),
  );
}

/** Frases da resposta; "por aqui 🐾 Hotel a gente não tem" são duas. */
function spokenSentences(part: string): string[] {
  return sentencesOf(part).flatMap((sentence) =>
    sentence.split(/(?<=\p{Extended_Pictographic})\s+(?=\p{Lu})/u),
  );
}

/** "Não fazemos hidratação, mas o banho fica R$ 70": o preço publicado continua. */
function pricedClauses(sentence: string): string[] {
  const priced = sentence
    .split(/,\s+|\s+(?=mas\s)/u)
    .filter((clause) => PRICE_PATTERN.test(clause) && !DENIAL_PATTERN.test(plain(clause)))
    .join(', ')
    .replace(/^(?:mas|e)\s+/iu, '');
  return priced ? [priced.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase())] : [];
}

/** O que foi negado, na palavra que a resposta usou: "hotel", "adestramento". */
function deniedItem(
  sentence: string,
  asked: ReadonlySet<string>,
  published: ReadonlySet<string>,
): string | null {
  const unknown = (sentence.match(/\p{L}{4,}/gu) ?? []).filter((token) =>
    [...words(token)].some((word) => asked.has(word) && !published.has(word)),
  );
  return unknown.length === 1 ? unknown[0]!.toLowerCase() : null;
}

/**
 * A resposta nega um serviço ou produto que o cliente pediu e que a empresa nunca
 * publicou. Só o dono sabe se tem: a pergunta vai a ele neste turno e o cliente lê
 * que a equipe vai ver. O que a empresa publicou que não faz continua sendo dito.
 */
export function withOwnerAnswerForDenial(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  if (decision.agendaAction) return decision;
  if (!decision.reply_parts.some((part) => DENIAL_PATTERN.test(plain(part)))) return decision;
  const asked = words(
    context.recent_messages
      .filter(({ direction }) => direction === 'INBOUND')
      .slice(-3)
      .map(({ body, media }) => `${body ?? ''} ${media?.transcript ?? ''}`)
      .join(' '),
  );
  const published = publishedWords(context);
  const turn = currentCustomerTurnText(context);
  // "Vende carro?" num pet shop é fora do ramo; "tem hotel pra cachorro?" não é.
  if (
    decision.out_of_scope === true &&
    ![...words(turn)].some((word) => published.has(word)) &&
    !(caresForAnimals(context) && PET_OFFER_PATTERN.test(plain(turn)))
  ) {
    return decision;
  }
  const denies = (sentence: string): boolean => {
    if (!DENIAL_PATTERN.test(plain(sentence))) return false;
    const denied = sentence
      .split(/[,;]|(?<!\p{L})(?:mas|só|apenas)(?!\p{L})/iu)
      .filter((clause) => DENIAL_PATTERN.test(plain(clause)))
      .join(' ');
    return (
      [...words(sentence)].some((word) => asked.has(word) && !published.has(word)) &&
      ![...words(denied)].some((word) => published.has(word))
    );
  };
  const spoken = decision.reply_parts.map(spokenSentences);
  const first = spoken.flat().find(denies);
  if (!first) return decision;

  const item = deniedItem(first, asked, published);
  const withPrice = ASKS_PRICE_PATTERN.test(plain(turn)) ? ' com o valor' : '';
  const plainWait = item
    ? `Sobre ${item}, vou ver com a equipe e já te retorno${withPrice}.`
    : FORWARDED_QUESTION_REPLY;
  const waiting = lastReplyBodies(context).join('\n').includes(plainWait)
    ? FORWARDED_QUESTION_AGAIN
    : plainWait;
  let waits = false;
  const reply_parts = spoken
    .map((sentences) =>
      joinSentences(
        sentences.flatMap((sentence) => {
          if (denies(sentence)) {
            const answered = pricedClauses(sentence);
            if (waits) return answered;
            waits = true;
            return [...answered, waiting];
          }
          return DENIAL_PATTERN.test(plain(sentence)) || SENDS_AWAY_PATTERN.test(plain(sentence))
            ? []
            : [sentence];
        }),
      ),
    )
    .filter(Boolean);
  console.warn(JSON.stringify({ event: 'sales_decision_unpublished_denial' }));
  const answered = { ...decision, reply_parts, out_of_scope: false };
  return decision.proposed_action === 'HANDOFF' || decision.handoff.requested
    ? answered
    : asQuestionForOwner(answered, context);
}

/** "Oi! Que bom te ver aqui 🐾": simpatia que não responde nada. */
const ONLY_SOCIAL_PATTERN =
  /^\W*(?:o+i+e?|ola|bom dia|boa (?:tarde|noite)|que (?:bom|fof[oa]|legal|delicia|carinho|lind[oa])|tudo bem|obrigad[oa]|imagina|entendi|haha\w*|kk\w*)\b(?!.*(?:r\$|\d|\?|equipe|responsavel|retorn))[^.!]{0,60}\W*$/;

/** O cliente perguntou algo e só recebeu simpatia: a pergunta vai ao dono neste turno. */
export function withIgnoredQuestionForwarded(
  decision: SalesTurnDecision,
  context: ContextPack,
): SalesTurnDecision {
  const turn = currentCustomerTurnText(context);
  if (
    decision.proposed_action !== 'REPLY_ONLY' ||
    decision.handoff.requested ||
    decision.agendaAction ||
    decision.out_of_scope === true ||
    !sentencesOf(turn).some((sentence) => sentence.includes('?') && words(sentence).size > 0) ||
    !decision.reply_parts
      .flatMap(spokenSentences)
      .every((sentence) => ONLY_SOCIAL_PATTERN.test(plain(sentence)))
  ) {
    return decision;
  }
  console.warn(JSON.stringify({ event: 'sales_decision_ignored_question' }));
  return asQuestionForOwner(
    { ...decision, reply_parts: [...decision.reply_parts, FORWARDED_QUESTION_REPLY] },
    context,
  );
}
