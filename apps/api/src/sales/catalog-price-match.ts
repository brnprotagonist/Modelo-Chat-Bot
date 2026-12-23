import { followUpOf, JOINERS } from './catalog-follow-up.js';
import {
  type ItemMention,
  nameStandsAlone,
  pricesAnotherSubject,
} from './catalog-price-subject.js';
import { itemTermsCover } from './catalog-terms.js';
import {
  ATTRIBUTE_LABELS,
  type CatalogItem,
  COUNT_WORDS,
  describedPet,
  FILLER,
  includesAll,
  isCustomerWord,
  isVerb,
  NAME_CONNECTIVES,
  petNames,
  petsOf,
  placesOf,
  plain,
  PublishedItem,
  SPECIES,
  TOGETHER,
  type Tokens,
  tokensOf,
  Vocabulary,
  WEIGHT_UNITS,
} from './catalog-vocabulary.js';

type Mention = { start: number; end: number; cents: number | null };

/** Trecho da resposta entre duas pausas. */
export type Chunk = {
  tokens: Tokens;
  /** 0 é a frase do preço; 1, a anterior. */
  sentence: number;
  /** O trecho acompanha outro preço da resposta e pode citar outro porte. */
  otherPrice?: boolean;
  /** "Hidratação + banho": o trecho soma um serviço ao seguinte. */
  addsToNext?: boolean;
};

/** Onde o preço aparece na resposta. */
export type PricePlace = {
  head: string;
  /** As palavras da oração do preço, antes e depois dele. */
  ownClauses: readonly [Tokens, Tokens];
  /** "R$ 50 por banho (porte pequeno)": os parênteses logo depois da oração. */
  aside: Tokens;
  /** O que vem depois dessa oração, até o próximo preço. */
  rest: string;
  /** A oração do preço e depois as anteriores, da mais próxima para a mais distante. */
  chunks: Chunk[];
  isLowest: boolean;
  isHighest: boolean;
  isOnlyPrice: boolean;
};

const ONLY = new Set(tokensOf('so somente apenas'));
/** "Banho com corte": aqui a palavra é um serviço, mesmo que o cliente diga "meu corte". */
const NEVER_BEFORE_A_NAME = new Set(tokensOf('com c sem mais e'));
/** "Dá pra fazer tudo em 3x sem juros?": o cliente fala de pagamento, não de outro serviço. */
const PAYMENT_WORDS = new Set(
  tokensOf(`
    pagar pago pagamento pix cartao credito debito dinheiro vista juro desconto parcela parcelar
    parcelado vez tudo td
  `),
);
/** "R$ 120, e não temos desconto": o que a resposta nega não entra no preço. */
const DENIED = /\b(?:nao|nem)\b(?:(?!\bmas\b)[^,:()+])*/g;

const AMOUNT = '\0';
const SEPARATOR = /[,:()–—+]|\s(?:e|ou|mais|mas)\s/;
const KEPT_SEPARATOR = new RegExp(`(${SEPARATOR.source})`);
const ADDITION = /^(?:\+|\s(?:e|mais)\s)$/;
const SENTENCE_END = /[.!?;\n]|\p{Extended_Pictographic}/u;
/** "de R$ 50 no porte pequeno a R$ 95": o "a" liga os dois preços da faixa. */
const RANGE_LINK = /^(.*?)\s*\b(?:a|ate)\s*$/;

function clausesOf(text: string): Tokens[] {
  return plain(text)
    .split(SENTENCE_END)
    .flatMap((sentence) => sentence.split(AMOUNT))
    .flatMap((piece) => piece.split(SEPARATOR))
    .map(tokensOf);
}

/** O "e" de um nome ou da base ("banho e tosa", "ida e volta") não separa itens. */
function withJoinedNames(text: string, catalog: readonly CatalogItem[]): string {
  return catalog
    .flatMap(({ name, chargedBy }) => [plain(name), plain(chargedBy ?? '')])
    .flatMap((name) => name.match(/\p{L}+ (?:e|ou) \p{L}+/gu) ?? [])
    .reduce(
      (result, name) => result.replaceAll(name, name.replaceAll(' ', '_')),
      plain(text).replace(/[^\S\n]+/g, ' '),
    );
}

/** Os trechos de uma frase, do mais próximo do preço para o mais distante. */
function chunksOf(text: string, sentence: number): Chunk[] {
  const segments = text.split(/\0+/);
  return segments
    .flatMap((segment, index) => {
      // Texto e separador alternados: "banho", " e ", "tosa".
      const pieces = segment.split(KEPT_SEPARATOR);
      return pieces.flatMap((piece, at): Chunk[] => {
        if (at % 2 === 1) return [];
        // "R$ 50 por banho (porte pequeno), R$ 70": os parênteses são do primeiro preço.
        const tailOfOtherPrice = index > 0 && (at === 0 || (at === 2 && pieces[1] === '('));
        return [
          {
            tokens: tokensOf(piece),
            sentence,
            otherPrice: index < segments.length - 1 || tailOfOtherPrice,
            addsToNext: ADDITION.test(pieces[at + 1] ?? ''),
          },
        ];
      });
    })
    .reverse();
}

/** Onde o preço aparece: a oração dele, o que veio antes e o resto da frase. */
function surroundingsOf(
  reply: string,
  mentions: readonly Mention[],
  { start, end }: Mention,
  catalog: readonly CatalogItem[],
): PricePlace {
  const masked = mentions.reduce(
    (text, mention) =>
      text.slice(0, mention.start) +
      AMOUNT.repeat(mention.end - mention.start) +
      text.slice(mention.end),
    reply,
  );
  const sentences = masked.slice(0, start).split(SENTENCE_END);
  const before = withJoinedNames(sentences.pop()!, catalog);
  const after = withJoinedNames(masked.slice(end).split(SENTENCE_END)[0]!, catalog);

  const ownSegment = before.split(AMOUNT).at(-1)!;
  const closesRange = before.includes(AMOUNT) && RANGE_LINK.test(ownSegment);
  const head = closesRange ? '' : ownSegment.split(SEPARATOR).at(-1)!;

  const untilNextPrice = after.split(AMOUNT)[0]!;
  const separator = untilNextPrice.search(SEPARATOR);
  const untilSeparator = separator < 0 ? untilNextPrice : untilNextPrice.slice(0, separator);
  const tail =
    separator < 0 && after.includes(AMOUNT)
      ? (RANGE_LINK.exec(untilNextPrice)?.[1] ?? '')
      : untilSeparator;

  const ownClauses = [tokensOf(head), tokensOf(tail)] as const;
  const ownChunk: Chunk = { tokens: ownClauses.flat(), sentence: 0 };
  const untilNextClause = untilNextPrice.slice(untilSeparator.length);
  // "R$ 95 e com tosa R$ 160": a última oração apresenta o próximo preço.
  const rest = after.includes(AMOUNT)
    ? untilNextClause.slice(
        0,
        untilNextClause.length - untilNextClause.split(SEPARATOR).at(-1)!.length,
      )
    : untilNextClause;
  return {
    head,
    ownClauses,
    aside: tokensOf(/^\(([^()]*)\)/.exec(rest)?.[1] ?? ''),
    rest,
    chunks: [
      ownChunk,
      ...chunksOf(before, 0).slice(1),
      ...sentences
        .reverse()
        .flatMap((sentence, index) => chunksOf(withJoinedNames(sentence, catalog), index + 1)),
    ],
    isLowest:
      /\ba partir de\s*$/.test(head) ||
      (/\b(?:de|entre)\s*$/.test(head) && /^\s*(?:a|ate|e)\s*$/.test(untilNextPrice)),
    isHighest: /\b(?:de|entre)\s*\0+\s*(?:a|ate|e)\s*$/.test(before),
    isOnlyPrice: mentions.length === 1,
  };
}

const countsMoreThanOne = (token: string) =>
  COUNT_WORDS.has(token) || (/^\d{1,2}$/.test(token) && Number(token) !== 1);

/** Procura o nome publicado da oração do preço para trás, na mesma frase. */
function findName({ chunks, ownClauses }: PricePlace, name: Tokens): ItemMention | null {
  // O nome chega sem "de": "Limpeza de pele" também é dita "limpeza pele".
  const wanted = name.filter((word) => word !== 'de');
  let words: Tokens = [];
  for (const [chunkAt, { tokens, sentence }] of chunks.entries()) {
    if (sentence > 0) break;
    words = [...(chunkAt === 0 ? ownClauses[0] : tokens), ...words];
    const kept = words.flatMap((word, at) => (word === 'de' ? [] : [{ word, at }]));
    const start = kept
      .map((_, from) => wanted.every((word, offset) => kept[from + offset]?.word === word))
      .lastIndexOf(true);
    if (start >= 0) {
      return {
        chunkAt,
        before: words.slice(0, kept[start]!.at),
        next: kept[start + wanted.length]?.word,
      };
    }
  }
  return null;
}

/** A espécie na última mensagem do cliente que cita uma. */
function latestSpecies(customerMessages: readonly string[]): Tokens {
  return (
    [...customerMessages]
      .reverse()
      .map((message) => tokensOf(message).filter((token) => SPECIES.has(token)))
      .find((species) => species.length > 0) ?? []
  );
}

/**
 * Trechos que dizem o que o preço cobre: do item até o valor, mais o serviço somado
 * antes do item ("Hidratação + banho: R$ 70") e o rótulo do valor ("Sinal: R$ 70").
 */
function chunksAboutPrice(chunks: readonly Chunk[], itemAt: number, head: string): Chunk[] {
  const [, label] = chunks;
  const added = chunks[itemAt + 1];
  return [
    ...chunks.slice(0, itemAt + 1),
    ...(added?.addsToNext && !added.otherPrice ? [added] : []),
    ...(itemAt === 0 && !head.trim() && label && !label.otherPrice && label.sentence === 0
      ? [label]
      : []),
  ];
}

/** "Qto é a consulta e o retorno?" pede dois serviços, não a "Consulta retorno". */
function asksApart(customerText: string, said: Tokens, omitted: Tokens): boolean {
  return plain(customerText)
    .split(SENTENCE_END)
    .some((sentence) => {
      const pieces = sentence.split(/\+|\s(?:e|ou|mais|com)\s/).map(tokensOf);
      const pieceWith = (words: Tokens) =>
        pieces.findIndex((piece) => words.some((word) => piece.includes(word)));
      return (
        pieceWith(said) >= 0 && pieceWith(omitted) >= 0 && pieceWith(said) !== pieceWith(omitted)
      );
    });
}

/** "Quem define é a veterinária, na consulta": a resposta já disse o nome inteiro. */
function namesWhole(reply: string, core: Tokens): boolean {
  return plain(reply)
    .split(SENTENCE_END)
    .flatMap((sentence) =>
      sentence.split(/\+|,(?!\s*(?:n[ao]s?|em|d[aeo]s?)\s)|\s(?:e|ou|mais|com)\s/),
    )
    .some((piece) => includesAll(tokensOf(piece), core));
}

export type PublishedPriceQuery = {
  reply: string;
  mentions: readonly Mention[];
  index: number;
  catalog: readonly CatalogItem[];
  /** Mensagens do cliente, da mais antiga para a mais nova. */
  customerMessages: readonly string[];
  currentTurn: string;
  /** Os textos que apresentaram os preços ditos antes deste, na resposta ou na conversa. */
  earlierPriceHeads: () => readonly string[];
};

export type ItemPriceQuery = PublishedPriceQuery & {
  item: CatalogItem;
  /** O nome do item, inteiro, como a resposta pode dizer. */
  name: string;
};

/**
 * O valor é o preço publicado do item; falta saber se a frase fala só dele. "Sinal do
 * banho porte médio: R$ 70", "Hidratação + banho porte médio: R$ 70" e "Pro seu gato,
 * banho cachorro: R$ 70" dão o preço certo a outro assunto.
 */
export function priceIsForItem(query: ItemPriceQuery): boolean {
  const { reply, mentions, index, catalog, customerMessages, name } = query;
  const place = surroundingsOf(reply, mentions, mentions[index]!, catalog);
  const item = new PublishedItem(query.item);
  const named = findName(place, tokensOf(name));
  const mention = named ?? { chunkAt: 0, before: [] };
  if (pricesAnotherSubject(place, mention, item, new Vocabulary(catalog, []))) return false;
  if (named && !nameStandsAlone(place, named, item)) return false;
  const saysSpecies = [
    ...place.chunks.slice(0, mention.chunkAt + 1).flatMap(({ tokens }) => tokens),
    ...tokensOf(place.rest),
  ].some((token) => SPECIES.has(token));
  const customerSpecies = latestSpecies(customerMessages);
  return (
    saysSpecies ||
    customerSpecies.length === 0 ||
    customerSpecies.some((species) => item.serves(species))
  );
}

/**
 * Preço publicado dito com as palavras da conversa: "O banho normal porte médio
 * fica R$ 70", "Pequeno R$ 50, médio R$ 70 e grande R$ 95", "a antirrábica R$ 80".
 * O item sai sempre da própria resposta; do cliente vêm só o porte e a palavra do
 * nome que a resposta omitiu. Uma palavra entre o item e o preço que o catálogo não
 * explica ("com hidratação", "leão", outra espécie) recusa o preço.
 */
export function statesPublishedPrice(query: PublishedPriceQuery): boolean {
  const { reply, mentions, index, catalog, customerMessages, currentTurn } = query;
  const mention = mentions[index]!;
  const place = surroundingsOf(reply, mentions, mention, catalog);
  const { chunks } = place;
  const catalogOnly = new Vocabulary(catalog, []);
  const names = [
    ...petNames(reply),
    ...customerMessages.flatMap((message) => [
      ...petsOf(message, catalog),
      ...describedPet(message, catalogOnly),
      ...placesOf(message),
    ]),
  ];
  const vocabulary = new Vocabulary(catalog, names);
  const turn = tokensOf(currentTurn);
  const customerWord = (token: string) =>
    isCustomerWord(token) || PAYMENT_WORDS.has(token) || /^\d/.test(token);
  const newestFirst = [...customerMessages].reverse();
  const customerSpecies = latestSpecies(customerMessages);

  const namedAt = chunks.findIndex(({ tokens }) => vocabulary.coreIn(tokens).length > 0);
  const followUp = followUpOf(chunks[namedAt]?.tokens, turn, query.earlierPriceHeads(), vocabulary);
  if (namedAt < 0 && (!followUp || vocabulary.changesService(turn, customerWord))) return false;
  if (followUp && turn.some(countsMoreThanOne)) return false;
  const itemAt = Math.max(namedAt, 0);
  // "Em até 3x sem juros" já passou pela política comercial antes daqui.
  const rest = tokensOf(place.rest.replace(DENIED, ' '));
  if (vocabulary.changesService(rest, (token) => token === 'juro')) return false;
  // Uma frase anterior que cita dois serviços não diz de qual deles é o preço.
  const itemSentence = chunks[itemAt]!.sentence;
  const said = vocabulary.coreIn(
    itemSentence === 0
      ? chunks[itemAt]!.tokens
      : chunks.filter(({ sentence }) => sentence === itemSentence).flatMap(({ tokens }) => tokens),
  );
  const family = followUp ? followUp.family : vocabulary.familyOf(said);
  if (!family) return false;
  const omitted = followUp ? [] : family.core.filter((word) => !said.includes(word));
  if (omitted.length > 0 && vocabulary.changesService(turn, customerWord)) return false;
  if (omitted.length > 0 && !namesWhole(reply, family.core)) {
    // "A antirrábica" só existe numa vacina. "A consulta" vale quando o pedido
    // inteiro também é só isso; "o treinamento" pode ser qualquer um.
    const onlyGeneric = said.every((word) => word === family.core[0]);
    const askedJustThat =
      omitted.length === 1 &&
      !/\d/.test(omitted[0]!) &&
      turn.every((token) => vocabulary.isKnown(token) || customerWord(token));
    if (onlyGeneric && !askedJustThat) return false;
    // "A tosa fica R$ 40" com só "Tosa higiênica" no catálogo: a palavra que
    // separa um serviço do outro precisa estar na resposta ou no pedido.
    const distinguishing = omitted.filter((word) => word !== family.core[0]);
    const askedByName =
      distinguishing.every((word) => (SPECIES.has(word) ? customerSpecies : turn).includes(word)) &&
      !asksApart(
        currentTurn,
        said,
        distinguishing.filter((word) => !SPECIES.has(word)),
      );
    if (!askedByName) return false;
  }

  const aboutPrice = chunksAboutPrice(chunks, itemAt, place.head);
  const accepts = (item: CatalogItem | null | undefined): boolean => {
    if (!item || item.priceCents === null || item.priceCents !== mention.cents) return false;
    const published = new PublishedItem(item);
    const itemPlace = {
      chunkAt: itemAt,
      before: itemAt === 0 ? place.ownClauses[0] : chunks[itemAt]!.tokens,
    };
    if (pricesAnotherSubject(place, itemPlace, published, vocabulary)) return false;
    const servesSpecies = (species: string) => published.serves(species);
    const namesOtherService = (token: string) =>
      vocabulary.families.some(({ core }) => includesAll(core, [...family.core, token]));

    const explains = (chunk: Chunk) =>
      chunk.tokens.every((token, at) => {
        const previous = chunk.tokens[at - 1] ?? '';
        if (published.words.has(token) || (chunk.otherPrice && vocabulary.isSize(token))) {
          return true;
        }
        if (ATTRIBUTE_LABELS.has(token)) return true;
        if (previous === 'por') return ONLY.has(token);
        if (SPECIES.has(token)) return servesSpecies(token);
        if (FILLER.has(token) || isVerb(token)) return !namesOtherService(token);
        if (followUp && JOINERS.has(token)) return true;
        if (token === TOGETHER) {
          return family.compound && vocabulary.coreIn(chunk.tokens.slice(0, at)).length > 0;
        }
        // Em "o valor da Hidratação + banho", a palavra depois de "da" não é um pet.
        if (names.includes(token) && chunk !== chunks[itemAt + 1]) {
          return !NEVER_BEFORE_A_NAME.has(previous);
        }
        return chunk !== chunks[0] && isCustomerWord(token);
      });
    const replyNamesSpecies = aboutPrice.some(({ tokens }) =>
      tokens.some((token) => SPECIES.has(token)),
    );
    const statedTerms = plain(reply.slice(mention.start, mentions[index + 1]?.start));
    return (
      aboutPrice.every(explains) &&
      (replyNamesSpecies || customerSpecies.every(servesSpecies)) &&
      itemTermsCover(item, place.head, statedTerms)
    );
  };
  const itemOfSize = (size: string | undefined) => {
    const items = family.items.filter((entry) => size === undefined || entry.size === size);
    const prices = new Set(items.map(({ item }) => item.priceCents));
    return prices.size === 1 ? items[0]!.item : null;
  };

  const asideIsSize = place.aside.every(
    (token) => vocabulary.isSize(token) || ATTRIBUTE_LABELS.has(token) || FILLER.has(token),
  );
  const sizes = vocabulary.sizesIn([...place.ownClauses, ...(asideIsSize ? [place.aside] : [])]);
  if (sizes.length > 1) return false;
  const dependsOnSize = family.items.some(({ size }) => size !== null);
  const direct = dependsOnSize && sizes.length === 0 ? null : itemOfSize(sizes[0]);
  if (direct || sizes.length === 1) return accepts(direct);

  if (place.isLowest || place.isHighest) {
    const published = family.items
      .map(({ item }) => item)
      .filter((item) => item.priceCents !== null)
      .sort((left, right) => left.priceCents! - right.priceCents!);
    return accepts(place.isLowest ? published[0] : published.at(-1));
  }

  const earlier = chunks.slice(1);
  const sizedChunk = earlier.find(({ tokens }) => vocabulary.sizesIn([tokens]).length > 0);
  if (sizedChunk) {
    const sameSentence = earlier.filter(({ sentence }) => sentence === sizedChunk.sentence);
    const replySizes = vocabulary.sizesIn(sameSentence.map(({ tokens }) => tokens));
    return replySizes.length === 1 && accepts(itemOfSize(replySizes[0]));
  }

  const sized = newestFirst.find((message) => vocabulary.sizesIn(clausesOf(message)).length > 0);
  // Sem porte na conversa, só vale o preço que é o mesmo em todos os portes.
  if (sized === undefined) {
    if (followUp?.sizes.length === 1) return accepts(itemOfSize(followUp.sizes[0]));
    return family.items.length > 1 && accepts(itemOfSize(undefined));
  }
  const [customerSize, ...otherSizes] = vocabulary.sizesIn(clausesOf(sized));
  if (otherSizes.length > 0) return false;
  // O porte do cliente só completa o item quando o pedido dele é este item.
  const asksThisItem = [turn, tokensOf(sized)].every((tokens) => {
    const asked = vocabulary.coreIn(tokens);
    const asksLarger = vocabulary.families.some(
      ({ core }) =>
        core.length > family.core.length &&
        includesAll(core, family.core) &&
        includesAll(asked, core),
    );
    const asksSeveral = tokens.some((token, at) => {
      const next = tokens[at + 1] ?? '';
      return (
        countsMoreThanOne(token) &&
        vocabulary.isKnown(next) &&
        !NAME_CONNECTIVES.has(next) &&
        !WEIGHT_UNITS.has(next)
      );
    });
    return !asksLarger && !asksSeveral && !vocabulary.changesService(tokens, customerWord);
  });
  return asksThisItem && accepts(itemOfSize(customerSize));
}
