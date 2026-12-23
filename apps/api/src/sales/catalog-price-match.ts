import { includedScopeWords, isNeutralQuestionWord } from './catalog-specificity.js';
import { itemTermsCover } from './catalog-terms.js';
import type { ContextPack } from './contracts.js';

type CatalogItem = NonNullable<ContextPack['approved_catalog']>[number];
type Mention = { start: number; end: number; cents: number | null };
type Tokens = readonly string[];

/** Itens que só mudam no porte: "Banho porte pequeno", "médio" e "grande". */
type Family = {
  /** Palavras do nome, sem o porte; a primeira é a mais genérica ("consulta"). */
  core: Tokens;
  /** "Banho e tosa" só é citado inteiro: "tosa" sozinha é outro serviço. */
  compound: boolean;
  items: Array<{ item: CatalogItem; size: string | null }>;
};

const ATTRIBUTE_LABELS = new Set(['porte', 'tamanho']);
const SIZES = ['pequeno', 'medio', 'grande', 'mini', 'gigante', 'pp', 'p', 'm', 'g', 'gg'];
const NAME_CONNECTIVES = new Set(
  'a o as os e ou de da do das dos em na no nas nos para por com ao'.split(' '),
);
/** "Praia Grande" é endereço e "em média" é cálculo: nenhum dos dois é porte. */
const NOT_A_SIZE_AFTER = new Set(['praia', 'campo', 'rio', 'varzea', 'vargem', 'em']);

/** Palavras que podem cercar o item na frase do preço sem mudar o serviço. */
const FILLER = new Set(
  tokensOf(`
    a o as os um uma e ou de da do das dos em na no nas nos pra pro para por ao aos com
    que se mas ja la ai aqui so somente apenas mesmo msm tambem tb tbm entao assim agora
    eu ele ela eles elas voce vc voces vcs te me lhe gente dele dela deles delas seu sua seus
    suas meu minha nosso nossa nossos nossas esse essa este esta isso desse dessa outro outra
    oi ola opa oie bom boa dia tarde noite bem sim claro certo beleza show perfeito otimo legal
    maravilha entendi obrigado obrigada
    eh sao foi era seria ta esta estao fica ficam ficou ficaria sai saem saiu sairia custa custam
    custaria cobra cobram cobramos vai vao tem temos fazemos faz damos da dao oferecemos
    comeca varia variam depende dependem conforme acordo partir ate entre
    preco precos valor valores custo investimento tabela servico servicos opcao opcoes
    normal comum simples tradicional avulso avulsa cada unidade carinho prazer
    pix cartao dinheiro debito credito
    pet pets cachorro cachorra cachorros cachorras cachorrinho cachorrinha dog doguinho cao caes
    caozinho gato gata gatos gatas gatinho gatinha bichinho animal raca
  `),
);
const CUSTOMER_FILLER = new Set(
  tokensOf(`
    hoje amanha segunda terca quarta quinta sexta sabado domingo feira manha
    qto qnto qnt qt quero queria gostaria agendar marcar pfv blz
  `),
);
const ARTICLES = new Set(['a', 'o', 'os', 'um', 'uma']);
/** Depois delas, uma palavra desconhecida muda o serviço: "banho com hidratação". */
const MODIFIER_LINKS = new Set(tokensOf('com c de sem mais'));
const COUNT_WORDS = new Set(tokensOf('dois duas tres quatro cinco seis sete oito nove dez'));
const ONLY = new Set(tokensOf('so somente apenas'));

const AMOUNT = '\0';
const SEPARATOR = /[,:()–—+]|\s(?:e|ou|mais)\s/;
const SENTENCE_END = /[.!?;\n]/;
/** "de R$ 50 no porte pequeno a R$ 95": o "a" liga os dois preços da faixa. */
const RANGE_LINK = /^(.*?)\s*\b(?:a|ate)\s*$/;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function stem(word: string): string {
  if (word.length < 4) return word;
  if (/^pequen/.test(word)) return 'pequeno';
  if (/^medi[oa]s?$/.test(word)) return 'medio';
  if (/^grand(?:es?|ao|ona)$/.test(word)) return 'grande';
  const singular = word.replace(/(\p{L})\1/gu, '$1').replace(/s$/, '');
  // "Veterinário" e "veterinária"; em palavra curta a vogal separa "banho" de "banha".
  return singular.length >= 7 ? singular.replace(/[ao]$/, '') : singular;
}

/** Palavras sem acento, plural nem hífen: "anti-rábicas" e "antirrábica" são iguais. */
function tokensOf(text: string): string[] {
  const joined = plain(text)
    .replace(/\banti[\s-]+(?=r)/g, 'anti')
    .replace(/\bp\//g, 'pra ')
    .replace(/\b([b-df-hj-np-tv-z]{1,3})[\s-]+(?=\d)/g, '$1');
  return (joined.match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
}

const includesAll = (words: Tokens, wanted: Tokens) => wanted.every((word) => words.includes(word));

function familiesOf(catalog: readonly CatalogItem[]): Family[] {
  const families = new Map<string, Family>();
  for (const item of catalog) {
    const words = tokensOf(item.name);
    const label = words.findIndex((word) => ATTRIBUTE_LABELS.has(word));
    const size =
      (label < 0 ? undefined : words[label + 1]) ??
      words.find((word) => SIZES.includes(word)) ??
      null;
    const core = words.filter(
      (word) => word !== size && !ATTRIBUTE_LABELS.has(word) && !NAME_CONNECTIVES.has(word),
    );
    const key = [...core].sort().join(' ');
    const compound = /\s(?:e|ou)\s|[+/]/.test(plain(item.name));
    const family = families.get(key) ?? { core, compound, items: [] };
    family.items.push({ item, size });
    families.set(key, family);
  }
  return [...families.values()];
}

/** Nome do pet na resposta: "pro Thor", "do Paçoca". */
function petNames(text: string): string[] {
  const pattern = /(?<!\p{L})(?:d[oa]|pr[oa]|para)\s+(?:[oa]\s+)?(\p{Lu}\p{Ll}+)/gu;
  return [...text.matchAll(pattern)].flatMap((match) => tokensOf(match[1]!));
}

/** A raça ou o bicho que o cliente disse ter: "do meu shih tzu", "tenho um golden". */
function petsOf(customerText: string, catalog: readonly CatalogItem[]): string[] {
  const services = new Set(catalog.flatMap(({ name }) => tokensOf(name)));
  const pattern = /\b(?:meu|minha|tenho uma?) (\p{L}+)(?: (\p{L}+))?/gu;
  return [...tokensOf(customerText).join(' ').matchAll(pattern)].flatMap(([, pet, breed]) =>
    services.has(pet!) ? [] : [pet!, breed ?? ''].filter((word) => !services.has(word)),
  );
}

/** O que cada palavra quer dizer neste catálogo. */
class Vocabulary {
  readonly families: Family[];
  private readonly coreWords: ReadonlySet<string>;
  private readonly sizeWords: ReadonlySet<string>;
  private readonly known: ReadonlySet<string>;

  constructor(catalog: readonly CatalogItem[], names: Tokens) {
    this.families = familiesOf(catalog);
    this.coreWords = new Set(this.families.flatMap(({ core }) => core));
    this.sizeWords = new Set([
      ...SIZES,
      ...this.families.flatMap(({ items }) => items.flatMap(({ size }) => size ?? [])),
    ]);
    this.known = new Set([
      ...FILLER,
      ...ATTRIBUTE_LABELS,
      ...this.coreWords,
      ...this.sizeWords,
      ...names,
      ...catalog.flatMap(({ chargedBy }) => tokensOf(chargedBy ?? '')),
    ]);
  }

  coreIn(tokens: Tokens): string[] {
    return [...new Set(tokens.filter((token) => this.coreWords.has(token)))];
  }

  sizesIn(tokens: Tokens): string[] {
    const sizes = tokens.filter(
      (token, at) => this.sizeWords.has(token) && !NOT_A_SIZE_AFTER.has(tokens[at - 1] ?? ''),
    );
    return [...new Set(sizes)];
  }

  isKnown(token: string): boolean {
    return this.known.has(token);
  }

  /** O único serviço que estas palavras citam; `null` em qualquer dúvida. */
  familyOf(words: Tokens): Family | null {
    const exact = this.families.find(
      ({ core }) => core.length === words.length && includesAll(core, words),
    );
    if (exact) return exact;
    const partial = this.families.filter(
      ({ core, compound }) => !compound && includesAll(core, words),
    );
    if (partial.length === 1) return partial[0]!;
    // "Banho pro cachorro" cita o banho mesmo num catálogo com "Ração para cachorro".
    const specific = words.filter((word) => !FILLER.has(word));
    return specific.length > 0 && specific.length < words.length ? this.familyOf(specific) : null;
  }

  /** "Banho medicinal", "banho com hidratação", "banho e hidratação". */
  changesService(tokens: Tokens, alsoKnown: (token: string) => boolean = () => false): boolean {
    return tokens.some((token, at) => {
      if (this.isKnown(token) || alsoKnown(token)) return false;
      if (this.coreWords.has(tokens[at - 1] ?? '')) return true;
      const link = at - (ARTICLES.has(tokens[at - 1] ?? '') ? 2 : 1);
      return (
        MODIFIER_LINKS.has(tokens[link] ?? '') ||
        (tokens[link] === 'e' && this.coreWords.has(tokens[link - 1] ?? ''))
      );
    });
  }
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

/** Onde o preço aparece: a oração dele, o que veio antes e o resto da frase. */
function surroundingsOf(
  reply: string,
  mentions: readonly Mention[],
  { start, end }: Mention,
  catalog: readonly CatalogItem[],
) {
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

  const earlier = before.split(AMOUNT).flatMap((piece) => piece.split(SEPARATOR));
  const lastPiece = earlier.pop()!;
  const closesRange = before.includes(AMOUNT) && RANGE_LINK.test(before.split(AMOUNT).at(-1)!);
  const head = closesRange ? '' : lastPiece;

  const untilNextPrice = after.split(AMOUNT)[0]!;
  const separator = untilNextPrice.search(SEPARATOR);
  const untilSeparator = separator < 0 ? untilNextPrice : untilNextPrice.slice(0, separator);
  const tail =
    separator < 0 && after.includes(AMOUNT)
      ? (RANGE_LINK.exec(untilNextPrice)?.[1] ?? '')
      : untilSeparator;

  return {
    head,
    described: [...tokensOf(head), ...tokensOf(tail)],
    rest: tokensOf(untilNextPrice.slice(untilSeparator.length)),
    /** Da mais próxima do preço para a mais distante. */
    earlier: [
      ...earlier.reverse(),
      ...sentences.map((sentence) => withJoinedNames(sentence, catalog)).reverse(),
    ].map(tokensOf),
    isLowest:
      /\ba partir de\s*$/.test(head) ||
      (/\b(?:de|entre)\s*$/.test(head) && /^\s*(?:a|ate|e)\s*$/.test(untilNextPrice)),
    isHighest: /\b(?:de|entre)\s*\0+\s*(?:a|ate|e)\s*$/.test(before),
  };
}

export type PublishedPriceQuery = {
  reply: string;
  mentions: readonly Mention[];
  index: number;
  catalog: readonly CatalogItem[];
  /** Mensagens do cliente, da mais antiga para a mais nova. */
  customerMessages: readonly string[];
  currentTurn: string;
};

/**
 * Preço publicado dito com as palavras da conversa: "O banho normal porte médio
 * fica R$ 70", "Pequeno R$ 50, médio R$ 70 e grande R$ 95", "a antirrábica R$ 80".
 * O item sai sempre da própria resposta; do cliente vem só o porte. Uma palavra
 * que o catálogo não explica ("com hidratação", "leão") recusa o preço.
 */
export function statesPublishedPrice(query: PublishedPriceQuery): boolean {
  const { reply, mentions, index, catalog, customerMessages, currentTurn } = query;
  const mention = mentions[index]!;
  const place = surroundingsOf(reply, mentions, mention, catalog);
  const { described, earlier } = place;
  const names = [
    ...petNames(reply),
    ...customerMessages.flatMap((message) => petsOf(message, catalog)),
  ];
  const vocabulary = new Vocabulary(catalog, names);
  const turn = tokensOf(currentTurn);
  const customerWord = (token: string) =>
    CUSTOMER_FILLER.has(token) || isNeutralQuestionWord(token) || /^\d/.test(token);

  const named = [described, ...earlier].find((tokens) => vocabulary.coreIn(tokens).length > 0);
  if (!named || vocabulary.changesService(named)) return false;
  // "Em até 3x sem juros" já passou pela política comercial antes daqui.
  if (vocabulary.changesService(place.rest, (token) => token === 'juro')) return false;
  const said = vocabulary.coreIn(named);
  const family = vocabulary.familyOf(said);
  if (!family) return false;
  const omitted = family.core.filter((word) => !said.includes(word));
  if (omitted.length > 0) {
    if (vocabulary.changesService(turn, customerWord)) return false;
    // "A antirrábica" só existe numa vacina. "A consulta" vale quando o pedido
    // inteiro também é só isso; "o treinamento" pode ser qualquer um.
    const onlyGeneric = said.every((word) => word === family.core[0]);
    const askedJustThat =
      omitted.length === 1 &&
      !/\d/.test(omitted[0]!) &&
      turn.every((token) => vocabulary.isKnown(token) || customerWord(token));
    if (onlyGeneric && !askedJustThat) return false;
  }

  const accepts = (item: CatalogItem | null | undefined): boolean => {
    if (!item || item.priceCents === null || item.priceCents !== mention.cents) return false;
    const own = new Set([
      ...tokensOf(item.name),
      ...tokensOf(item.chargedBy ?? ''),
      ...includedScopeWords(item.scope ?? '').flatMap(tokensOf),
    ]);
    const namesOtherService = (token: string) =>
      vocabulary.families.some(({ core }) => includesAll(core, [...family.core, token]));
    const explained = described.every((token, at) => {
      if (own.has(token)) return true;
      if (described[at - 1] === 'por') return ONLY.has(token);
      if (ATTRIBUTE_LABELS.has(token) || names.includes(token)) return true;
      return FILLER.has(token) && !namesOtherService(token);
    });
    const statedTerms = plain(reply.slice(mention.start, mentions[index + 1]?.start));
    return explained && itemTermsCover(item, place.head, statedTerms);
  };
  const itemOfSize = (size: string | undefined) => {
    const items = family.items.filter((entry) => size === undefined || entry.size === size);
    const prices = new Set(items.map(({ item }) => item.priceCents));
    return prices.size === 1 ? items[0]!.item : null;
  };

  const sizes = vocabulary.sizesIn(described);
  if (sizes.length > 1) return false;
  const direct = itemOfSize(sizes[0]);
  if (direct || sizes.length === 1) return accepts(direct);

  if (place.isLowest || place.isHighest) {
    const published = family.items
      .map(({ item }) => item)
      .filter((item) => item.priceCents !== null)
      .sort((left, right) => left.priceCents! - right.priceCents!);
    return accepts(place.isLowest ? published[0] : published.at(-1));
  }

  const replySizes = earlier
    .map((tokens) => vocabulary.sizesIn(tokens))
    .find((found) => found.length > 0);
  if (replySizes) return replySizes.length === 1 && accepts(itemOfSize(replySizes[0]));

  const sized = customerMessages
    .map(tokensOf)
    .reverse()
    .find((tokens) => vocabulary.sizesIn(tokens).length > 0);
  const [customerSize, ...otherSizes] = sized ? vocabulary.sizesIn(sized) : [];
  if (!sized || otherSizes.length > 0) return false;
  // O porte do cliente só completa o item quando o pedido dele é este item.
  const asksThisItem = [turn, sized].every((tokens) => {
    const asked = vocabulary.coreIn(tokens);
    const asksLarger = vocabulary.families.some(
      ({ core }) =>
        core.length > family.core.length &&
        includesAll(core, family.core) &&
        includesAll(asked, core),
    );
    const asksSeveral = tokens.some((token, at) => {
      const next = tokens[at + 1] ?? '';
      const count = COUNT_WORDS.has(token) || (/^\d{1,2}$/.test(token) && Number(token) !== 1);
      return count && vocabulary.isKnown(next) && !NAME_CONNECTIVES.has(next);
    });
    return !asksLarger && !asksSeveral && !vocabulary.changesService(tokens, customerWord);
  });
  return asksThisItem && accepts(itemOfSize(customerSize));
}
