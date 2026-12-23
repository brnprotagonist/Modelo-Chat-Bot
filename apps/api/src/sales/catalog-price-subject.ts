import type { PricePlace } from './catalog-price-match.js';
import {
  COUNT_WORDS,
  FILLER,
  isVerb,
  NAME_CONNECTIVES,
  PET_WORDS,
  type PublishedItem,
  SPECIES,
  type Tokens,
  tokensOf,
  type Vocabulary,
} from './catalog-vocabulary.js';

/** Onde o item é citado: o trecho, as palavras antes do nome e a que vem depois dele. */
export type ItemMention = { chunkAt: number; before: Tokens; next?: string | undefined };

/** Cobrança que não é o preço do item: "sinal do banho", "taxa de cancelamento". */
const OTHER_CHARGES = new Set(tokensOf('sinal entrada adiantamento caucao taxa multa acrescimo'));
/** "Sem taxa", "com sinal de 50%" e "além do sinal" não dizem que o preço é a cobrança. */
const NOT_THE_CHARGE = new Set(tokensOf('sem nao nem com c alem'));
/** O que vem depois de "com" sem ser outro serviço: "com a nossa equipe". */
const COMPANIONS = new Set(
  tokensOf(`
    equipe profissional especialista veterinario veterinaria doutor doutora dr dra duracao hora
    horario agendamento certificado garantia retorno nota recibo qualidade seguranca cuidado
    carinho atencao pix cartao dinheiro juro desconto entrada sinal material atendimento tudo
  `),
);
/** "O pacote Banho e tosa" é o próprio item; "pacote de banhos" é outro preço. */
const PACKAGES = new Set(tokensOf('pacote combo kit'));
const DETERMINERS = new Set(
  tokensOf('a o as os um uma esse essa este esta nosso nossa seu sua cada todo toda qualquer'),
);
/** Prendem o determinante à palavra de trás: "metade de um banho". */
const LINKS = new Set(
  [...NAME_CONNECTIVES, ...tokensOf('pra pro c sem mais')].filter((word) => !DETERMINERS.has(word)),
);
const TARGETS = new Set(tokensOf('pra pro para'));
/** "Pros dois", "pelas duas": a quantidade sem o nome do que se conta. */
const PLURAL_LINKS = new Set(tokensOf('os pelos pelas pros pras aos'));
const PRONOUN_COUNTS = new Set(tokensOf('dois duas tres'));
/** Num atendimento cabem dois banhos: esta base não diz que o preço é de um só. */
const VISIT_BASES = new Set(tokensOf('atendimento visita servico pedido'));

const isCount = (token: string) =>
  COUNT_WORDS.has(token) || (/^\d{1,3}x?$/.test(token) && Number.parseInt(token, 10) !== 1);

const namesOtherSpecies = (tokens: Tokens, item: PublishedItem) =>
  tokens.some((token) => SPECIES.has(token) && !item.serves(token));

function otherChargeAt(tokens: Tokens, item: PublishedItem): number {
  return tokens.findIndex(
    (token, at) =>
      OTHER_CHARGES.has(token) &&
      !item.words.has(token) &&
      !tokens.slice(0, at).some((word) => NOT_THE_CHARGE.has(word)),
  );
}

/** "Sinal", "Valor do sinal": o trecho inteiro é o rótulo de outra cobrança. */
const labelsOtherCharge = (tokens: Tokens, item: PublishedItem) =>
  tokens.length > 0 && otherChargeAt(tokens, item) === tokens.length - 1;

/** "2 banhos": a quantidade é do próprio item. */
const countsItem = (tokens: Tokens, item: PublishedItem) =>
  tokens.some((token, at) => {
    const next = tokens[at + 1] ?? '';
    return (
      isCount(token) && !item.publishes(token, next) && item.isPricedBy(next) && !SPECIES.has(next)
    );
  });

/** "Pra 2 cachorros", "pros dois": para quantos é o preço. */
const countsCustomers = (tokens: Tokens, item: PublishedItem) =>
  tokens.some((token, at) => {
    const next = tokens[at + 1];
    if (!isCount(token) || item.publishes(token, next ?? '')) return false;
    if (next !== undefined && !DETERMINERS.has(next)) return PET_WORDS.has(next);
    return PRONOUN_COUNTS.has(token) && PLURAL_LINKS.has(tokens[at - 1] ?? '');
  });

/** "R$ 70 cada", "R$ 70 por banho": o preço é de um só, qualquer que seja a quantidade. */
const pricesOneUnit = (after: Tokens, item: PublishedItem) =>
  after.some((token, at) => {
    if (token === 'cada') return true;
    const unit = after[at + 1] ?? '';
    return (
      token === 'por' && (SPECIES.has(unit) || (item.isPricedBy(unit) && !VISIT_BASES.has(unit)))
    );
  });

/** "R$ 70 com hidratação": um serviço que o item não publica vem junto do preço. */
function addsService(after: Tokens, item: PublishedItem, vocabulary: Vocabulary): boolean {
  const link = after.findIndex((token) => token === 'com' || token === 'c');
  if (link < 0) return false;
  const followsPrice = after
    .slice(0, link)
    .every((token) => FILLER.has(token) || item.words.has(token));
  if (!followsPrice) return false;
  // "Com retorno" é outro serviço quando o catálogo vende um "Retorno".
  const isSold = (token: string) => vocabulary.families.some(({ core }) => core[0] === token);
  const words = after.slice(link + 1);
  const isPlain = (token: string) => NAME_CONNECTIVES.has(token) || DETERMINERS.has(token);
  const start = words.findIndex((token) => !isPlain(token));
  if (start < 0) return false;
  const length = words.slice(start).findIndex(isPlain);
  const phrase = words.slice(start, length < 0 ? undefined : start + length);
  return !phrase.some(
    (token) => item.words.has(token) || (COMPANIONS.has(token) && !isSold(token)),
  );
}

/**
 * As palavras da frase dão ao preço outro assunto: uma espécie que o item não atende,
 * mais de uma unidade, uma cobrança à parte ou um serviço junto.
 */
export function pricesAnotherSubject(
  place: PricePlace,
  { chunkAt, before }: ItemMention,
  item: PublishedItem,
  vocabulary: Vocabulary,
): boolean {
  const [head, tail] = place.ownClauses;
  const rest = tokensOf(place.rest);
  const oneUnit = pricesOneUnit([...tail, ...rest], item);
  const clause = [
    before,
    head,
    tail,
    ...place.chunks
      .slice(1, chunkAt)
      .filter(({ otherPrice }) => !otherPrice)
      .map(({ tokens }) => tokens),
  ];
  if (
    clause.some(
      (tokens) =>
        namesOtherSpecies(tokens, item) ||
        otherChargeAt(tokens, item) >= 0 ||
        (!oneUnit &&
          (countsItem(tokens, item) || (place.isOnlyPrice && countsCustomers(tokens, item)))),
    )
  ) {
    return true;
  }
  // "R$ 70 (sinal)"; em "R$ 70 (50% de sinal)" a política já tirou o percentual aprovado.
  const aside = tokensOf(/^\s*\(([^():]*)\)/.exec(place.rest)?.[1] ?? '');
  if (aside[0] !== 'de' && labelsOtherCharge(aside, item)) return true;
  if (addsService(tail, item, vocabulary) || addsService(rest, item, vocabulary)) return true;

  const earlier = place.chunks
    .slice(chunkAt + 1)
    .filter(({ sentence, otherPrice }) => sentence === 0 && !otherPrice)
    .map(({ tokens }) => tokens);
  // "Atendemos cães, gatos e coelhos, e o banho...": a lista é de outra oração.
  const hasOwnVerb = earlier.some((tokens) => tokens.some(isVerb));
  return earlier.some(
    (tokens) =>
      !tokens.some((token) => isVerb(token) || token === 'nao') &&
      ((namesOtherSpecies(tokens, item) &&
        (!hasOwnVerb || tokens.some((token) => TARGETS.has(token)))) ||
        labelsOtherCharge(tokens, item) ||
        (!oneUnit && place.isOnlyPrice && countsCustomers(tokens, item))),
  );
}

/** Palavras presas ao nome: "sinal do banho"; em "confirmei que o banho" não há nenhuma. */
function tiedToName(before: Tokens): Tokens {
  if (before.includes('nao')) return [];
  const lastFree = before
    .map(
      (token, at) =>
        token === 'que' ||
        isVerb(token) ||
        (DETERMINERS.has(token) && !LINKS.has(before[at - 1] ?? '')),
    )
    .lastIndexOf(true);
  return before.slice(lastFree + 1);
}

/**
 * Nome publicado dito inteiro: cada palavra presa a ele, e cada parcela somada antes
 * dele ("Hidratação + banho"), precisa falar do próprio item.
 */
export function nameStandsAlone(
  place: PricePlace,
  { chunkAt, before, next }: ItemMention,
  item: PublishedItem,
): boolean {
  const oneUnit = pricesOneUnit([...place.ownClauses[1], ...tokensOf(place.rest)], item);
  const allExplained = (tokens: Tokens) =>
    tokens.every((token) =>
      isCount(token) ? oneUnit : item.explains(token) || /^1x?$/.test(token),
    );

  const tied = tiedToName(before);
  const beforeName = PACKAGES.has(tied.at(-1) ?? '') ? tied.slice(0, -1) : tied;
  // "Pra Mel banho porte médio" diz para quem é; em "pra tosa com banho" o "com" soma.
  const saysForWhom =
    TARGETS.has(tied[0] ?? '') && !LINKS.has(tied.at(-1) ?? '') && !tied.some(isCount);
  if (!saysForWhom && !allExplained(beforeName)) return false;

  const earlier = place.chunks.slice(chunkAt + 1);
  const end = earlier.findIndex(({ addsToNext, otherPrice }) => !addsToNext || otherPrice);
  const addends = earlier.slice(0, end < 0 ? undefined : end).map(({ tokens }) => tokens);
  // "Fazemos hidratação e o banho fica R$ 70": o banho começa outra oração.
  const startsClause =
    chunkAt === 0 &&
    before.some((token) => DETERMINERS.has(token)) &&
    /^(?:fica|sai|custa|eh|ta|esta|seria|tem|vale)$/.test(next ?? '') &&
    addends.some((tokens) => tokens.some(isVerb));
  // "Pra Mel e pro Thor o banho": o "e" liga os dois pets, não outro serviço ao banho.
  const joinsPets = before.some((token) => !DETERMINERS.has(token) && !LINKS.has(token));
  return (
    startsClause ||
    addends.every((tokens) => (joinsPets && TARGETS.has(tokens[0] ?? '')) || allExplained(tokens))
  );
}
