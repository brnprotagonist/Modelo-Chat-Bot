import { normalize, priceRequestPattern } from './catalog-price-request.js';
import { sameWord } from './catalog-specificity.js';
import { topicWords } from './pending-chase.js';
import type { CommercialValueCheck } from './price-authorization.js';
import { sentencesOf } from './unconfirmed-time.js';

type PriceReading = {
  policy: { violation: string | null; approved: boolean };
  values: CommercialValueCheck | null;
};

export interface ReplyPartChecks {
  /** Condição e valores que o texto cita, conferidos contra as fontes aprovadas. */
  readPrice: (text: string) => PriceReading;
  /** O texto passa em todas as travas de conteúdo, inclusive a de preço. */
  canStandAlone: (text: string) => boolean;
}

const CONDITION_REQUEST_PATTERN =
  /\b(?:descont\w*|abat\w*|negoci\w*|barat\w*|abaix\w*|promo\w*|cupo\w*|condic\w*|parcel\w*|vezes|juros|sinal|entrada|\d+ ?x)\b/;

/** "Não tem desconto no Pix", "desconto não temos": a resposta a quem pediu a condição. */
const CONDITION_REFUSAL_PATTERN =
  /\b(?:nao|nem)\b(?:(?! mas\b).){0,40}\b(?:descont|abat|negoci|promo|cupo|parcel)|\b(?:descont|abat|negoci|promo|cupo|parcel)(?:(?! mas\b).){0,40}\bnao\b|\bsem (?:descont|parcel)/;

const ENDED_PATTERN = /(?:[.!?…)]|[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{FE0F}])\s*$/u;
const LEFT_OPEN_PATTERN =
  /(?:[,:;+=(–—-]|\b(?:total|juntos|juntas|tudo|valor|preco|ficam?|sai|saem|custam?|seria|sao|dao?|eh?|ou|mas|mais|com|por|pr[ao]|para|que|d?[ao]s?|n[ao]s?|de|em|uma?))\s*$/u;
const CONTINUES_PATTERN = /^[^\p{L}\p{N}]*(?:R\$|\p{N}|\p{Ll})/u;

/** Só faz sentido ao lado do preço dito antes: "Esse valor já inclui o leva e traz". */
const REFERS_BACK_PATTERN =
  /\b(?:[dn]?ess[ea]s?|[dn]?isso|(?:[dn]?est[ea]|mesm[oa]) (?:valor|preco)|junt[oa]s|no total|ao todo|ambos|ambas|os dois|as duas)\b|^(?:(?:e|ja|mas|tudo) )*(?:inclu\w*|com)\b/;

/**
 * Oração entre vírgulas, com o valor inteiro quando tem um. A que termina em "?" fica:
 * sem ela, a frase do preço viraria a pergunta.
 */
const CLAUSE_PATTERN = /,\s+(?:[^,.!?…\n]|[,.](?=\d))+(?=[,.!…\n]|$)/gu;

/** Uma frase cortada em duas bolhas: "No total fica" / "R$ 115". */
export function splitsSentence(before: string, after: string): boolean {
  if (ENDED_PATTERN.test(before)) return false;
  const open = before.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return CONTINUES_PATTERN.test(after) || LEFT_OPEN_PATTERN.test(open);
}

const sharesTopic = (words: readonly string[], asked: readonly string[]) =>
  words.some((word) => asked.some((said) => sameWord(word, said)));

/**
 * O que sobrou responde ao cliente: traz um preço ou uma condição com fonte, ou
 * afirma algo sobre o que ele perguntou. Quem pediu o preço precisa receber um
 * preço; sem isso, o fallback publicado responde melhor do que a sobra.
 */
function answersCustomer(
  parts: readonly string[],
  request: string,
  { readPrice }: ReplyPartChecks,
): boolean {
  const readings = parts.map(readPrice);
  if (readings.some(({ values }) => values?.authorized)) return true;
  if (priceRequestPattern.test(normalize(request))) return false;
  if (readings.some(({ policy }) => policy.approved)) return true;
  const asked = topicWords(request);
  return parts
    .flatMap(sentencesOf)
    .filter((sentence) => !sentence.includes('?'))
    .some((sentence) => sharesTopic(topicWords(sentence), asked));
}

/**
 * "R$ 95 por banho, já com hidratação, e o leva e traz R$ 20": o complemento sem
 * preço faz a trava recusar um preço publicado, e só ele sai. Vale quando outro preço
 * da resposta já tem fonte. O complemento que o cliente pediu, neste turno ou antes,
 * fica: o preço sem ele responderia outra pergunta.
 */
export function withoutRefusedComplements(
  replyParts: string[],
  customerMessages: readonly string[],
  check: (text: string) => CommercialValueCheck | null,
): string[] {
  const whole = check(replyParts.join('\n'));
  if (!whole || whole.unauthorized === 0 || whole.unauthorized === whole.values) return replyParts;
  const asked = customerMessages.flatMap(topicWords);
  for (const [partIndex, part] of replyParts.entries()) {
    for (const { 0: clause, index } of part.matchAll(CLAUSE_PATTERN)) {
      if (sharesTopic(topicWords(clause), asked)) continue;
      const shorter = part.slice(0, index) + part.slice(index + clause.length);
      const candidate = replyParts.map((other, at) => (at === partIndex ? shorter : other));
      const rest = check(candidate.join('\n'));
      if (rest?.values === whole.values && rest.unauthorized < whole.unauthorized) {
        return withoutRefusedComplements(candidate, customerMessages, check);
      }
    }
  }
  return replyParts;
}

/**
 * Tira da resposta as partes com preço, desconto, parcela ou total sem fonte e
 * mantém as que valem sozinhas. `null` quando nada muda: a resposta inteira tem
 * fonte ("O leva e traz é em Santos" / "R$ 20 por ida e volta"), a sobra não
 * responde ao cliente, a frase continua na bolha barrada, o "não temos desconto"
 * que o cliente esperava sairia junto ou ele pediu uma condição fora da política,
 * que é decisão do dono.
 */
export function withoutUnapprovedPriceParts(
  replyParts: readonly string[],
  request: string,
  checks: ReplyPartChecks,
): { parts: string[]; reason: string } | null {
  const refusal = (text: string) => {
    const { policy, values } = checks.readPrice(text);
    return policy.violation ?? (values?.authorized === false ? 'unapproved_price' : null);
  };
  if (refusal(replyParts.join('\n')) === null) return null;
  const refusals = replyParts.map(refusal).filter((reason) => reason !== null);
  const reason = refusals[0];
  if (reason === undefined) return null;
  const breaksPolicy = refusals.some((other) => other !== 'unapproved_price');
  const asksCondition = CONDITION_REQUEST_PATTERN.test(normalize(request));
  if (breaksPolicy && asksCondition) return null;

  const kept: boolean[] = [];
  for (const [index, part] of replyParts.entries()) {
    const orphan = kept[index - 1] === false && REFERS_BACK_PATTERN.test(normalize(part));
    kept.push(!orphan && checks.canStandAlone(part));
  }
  const cutsSentence = replyParts.some(
    (part, index) =>
      index > 0 && kept[index] !== kept[index - 1] && splitsSentence(replyParts[index - 1]!, part),
  );
  const parts = replyParts.filter((_, index) => kept[index]);
  if (cutsSentence || parts.length === 0) return null;
  const refusesCondition = (part: string) =>
    sentencesOf(part).some((sentence) => CONDITION_REFUSAL_PATTERN.test(normalize(sentence)));
  if (asksCondition && replyParts.some(refusesCondition) && !parts.some(refusesCondition)) {
    return null;
  }
  if (!checks.canStandAlone(parts.join('\n')) || !answersCustomer(parts, request, checks)) {
    return null;
  }
  return { parts, reason };
}
