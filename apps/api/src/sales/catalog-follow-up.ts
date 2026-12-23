import { type Family, TOGETHER, type Tokens, tokensOf, Vocabulary } from './catalog-vocabulary.js';

/** "Com a tosa", "incluindo a tosa": a tosa soma ao serviço de que já se falava. */
export const JOINERS = new Set(tokensOf('com c mais junto incluir incluindo inclui'));
const ARTICLES = new Set(tokensOf('a o'));

/** O serviço destas palavras é dito como acréscimo: "com tosa", "a tosa junto". */
function addsToPrevious(tokens: Tokens, vocabulary: Vocabulary): boolean {
  const core = vocabulary.coreIn(tokens);
  if (core.length === 0) return false;
  const isCore = tokens.map((token) => core.includes(token));
  const link = tokens
    .slice(0, isCore.indexOf(true))
    .filter((token) => !ARTICLES.has(token))
    .at(-1);
  return JOINERS.has(link ?? '') || tokens[isCore.lastIndexOf(true) + 1] === TOGETHER;
}

export type FollowUp = {
  /** O serviço que junta os dois; `null` quando o catálogo não vende os dois juntos. */
  family: Family | null;
  /** Os portes ditos com o último preço. */
  sizes: string[];
};

/**
 * "Com tosa junto fica R$ 90", depois do preço do banho, é o "Banho e tosa". O
 * acréscimo sai da resposta ou, quando ela não cita serviço, do pedido ("e com tosa
 * junto?"). `priceHeads` são os textos que apresentaram os últimos preços.
 */
export function followUpOf(
  itemChunk: Tokens | undefined,
  turn: Tokens,
  priceHeads: readonly string[],
  vocabulary: Vocabulary,
): FollowUp | null {
  const adding = itemChunk ?? turn;
  if (!addsToPrevious(adding, vocabulary)) return null;
  const heads = priceHeads.map(tokensOf);
  const cores = heads.map((head) => vocabulary.coreIn(head)).filter((core) => core.length > 0);
  const previous = cores.length > 0 ? vocabulary.familyOf(cores.at(-1)!) : null;
  const added = vocabulary.coreIn(adding);
  if (!previous || vocabulary.familyNamed(added) === previous) return null;
  const words = [...new Set([...previous.core, ...added])];
  return { family: vocabulary.familyNamed(words) ?? null, sizes: vocabulary.sizesIn(heads) };
}
