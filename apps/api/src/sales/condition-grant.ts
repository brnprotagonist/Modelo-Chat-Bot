import type { ContextPack } from './contracts.js';
import { currentCustomerTurnText } from './price-authorization.js';

const DISCOUNT = String.raw`(?:descont\w*|abatimento|(?:preco|valor) especial|um (?:preco|precinho|valor) (?:melhor|menor|mais baixo)|um melhor (?:preco|valor))`;
const EXCEPTION = String.raw`(?:(?:ess|est|su)a condicao|condicao especial|excecao)`;
const GIVES = String.raw`\b(?:consigo|conseguimos|dou|damos|dar|faco|fazemos|faz|faca|fazer|tem|temos|tenho|ter|rola|(?:aplic|aceit|liber|aprov|autoriz|deix)(?:o|a|ou|amos|ar)|ofere(?:co|cemos|cer)|abr(?:o|iu|imos|ir)|ganha|garant(?:o|imos))`;
const SETTLED = String.raw`(?:sim|aprovad[oa]|liberad[oa]|garantid[oa]|confirmad[oa]|combinad[oa]|fechad[oa])\b`;

function grantOf(benefit: string): RegExp {
  return new RegExp(
    String.raw`${GIVES}(?:\s+\S+){0,4}?\s+${benefit}\b|\b${benefit}(?:\s+\S+){0,3}?\s+${SETTLED}`,
  );
}

const DISCOUNT_GRANT_PATTERN = grantOf(DISCOUNT);
const CHEAPER_ON_PIX_PATTERN =
  /\bpix\b.{0,20}\b(?:fica|sai)\b.{0,12}\bmais (?:barat\w+|em conta)\b|\bmais (?:barat\w+|em conta)\b.{0,12}\bno pix\b/;
const EXCEPTION_GRANT_PATTERN = grantOf(EXCEPTION);
/** "O dono liberou!": a decisão do dono chega pelo painel, nunca pela IA. */
const OWNER_AGREED_PATTERN =
  /\b(?:dono|dona|gerente|equipe|responsavel)\s+(?:ja\s+)?(?:liberou|aprovou|autorizou|aceitou|topou)\b/;
/** "Consigo sim!", "Fechado!": o aceite que responde ao pedido sem repeti-lo. */
const BARE_YES_PATTERN =
  /^[^\p{L}]*(?:(?:claro|sim|opa|perfeito)[^\p{L}]+)?(?:(?:consigo|conseguimos|da|faco|fazemos|tem|temos|tenho|rola|pode) (?:sim|ser)|consigo|faco|fazemos|fechado|combinado|feito)[^\p{L}]*$/u;
/** "No cartão não tem desconto, no Pix tem sim". */
const CONTRAST_YES_PATTERN =
  /\bdescont\w*\b.*[,;]\s*(?:mas\s+)?no \p{L}+ (?:tem|temos|da|faco) sim\b/u;

/** Recusa, ou assunto que a frase deixa com quem decide. */
const NOT_GIVEN_PATTERN =
  /\b(?:nao|nem|sem|nunca|nenhum|ver|vendo|avali\w*|verific\w*|confirmar|confirmando|consult\w*|pergunt\w*|analis\w*|decid\w*|decis\w*)\b/;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function hasClause(sentences: readonly string[], pattern: RegExp): boolean {
  return sentences
    .flatMap((sentence) => sentence.split(/[,;]|\s(?:mas|porem|e)\s/))
    .some((clause) => pattern.test(clause) && !NOT_GIVEN_PATTERN.test(clause));
}

/**
 * A resposta concede com palavras a condição que espera o dono, ou um desconto
 * que a política não publica ("consigo um desconto no Pix, sim"). Percentual,
 * parcela e preço têm as próprias travas, que conferem o número. Recusar o que a
 * política não oferece ("não tenho desconto") não concede nada. `breaksPolicy`
 * diz se um texto passa do que a política publica.
 */
export function grantsHeldCondition(
  text: string,
  context: ContextPack,
  breaksPolicy: (text: string) => boolean,
): boolean {
  if (!context.open_pendencies?.some(({ subject }) => subject === 'condição')) return false;
  const noDiscount = context.commercial_policy?.discount?.offered !== true;
  const sentences = plain(text)
    .split(/[.!?\n]+/)
    .filter((sentence) => /\p{L}/u.test(sentence));
  if (hasClause(sentences, EXCEPTION_GRANT_PATTERN) || hasClause(sentences, OWNER_AGREED_PATTERN)) {
    return true;
  }
  if (
    noDiscount &&
    (hasClause(sentences, DISCOUNT_GRANT_PATTERN) ||
      hasClause(sentences, CHEAPER_ON_PIX_PATTERN) ||
      sentences.some((sentence) => CONTRAST_YES_PATTERN.test(sentence)))
  ) {
    return true;
  }
  if (sentences.length !== 1 || !BARE_YES_PATTERN.test(sentences[0]!)) return false;
  const request = plain(currentCustomerTurnText(context));
  return breaksPolicy(request) || (noDiscount && /\bdescont/.test(request));
}
