import {
  includedScopeWords,
  isNeutralQuestionWord,
  isTransportItem,
} from './catalog-specificity.js';
import type { ContextPack } from './contracts.js';

export type CatalogItem = NonNullable<ContextPack['approved_catalog']>[number];
export type Tokens = readonly string[];

/** O catálogo publicado e, na simulação isolada, também o rascunho. */
export function catalogFor(context: ContextPack): CatalogItem[] {
  return [
    ...(context.approved_catalog ?? []),
    ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
  ];
}

/** Itens que só mudam no porte: "Banho porte pequeno", "médio" e "grande". */
export type Family = {
  /** Palavras do nome, sem o porte; a primeira é a mais genérica ("consulta"). */
  core: Tokens;
  /** "Banho e tosa" só é citado inteiro: "tosa" sozinha é outro serviço. */
  compound: boolean;
  items: Array<{ item: CatalogItem; size: string | null }>;
};

export const ATTRIBUTE_LABELS = new Set(['porte', 'tamanho']);
const SIZES = ['pequeno', 'medio', 'grande', 'mini', 'gigante', 'pp', 'p', 'm', 'g', 'gg'];
export const NAME_CONNECTIVES = new Set(
  'a o as os e ou de da do das dos em na no nas nos para por com ao'.split(' '),
);
/** "Praia Grande" é endereço e "em média" é cálculo: nenhum dos dois é porte. */
const NOT_A_SIZE_AFTER = new Set(['praia', 'campo', 'rio', 'varzea', 'vargem', 'em']);

/** Palavras que podem cercar o item na frase do preço sem mudar o serviço. */
export const FILLER = new Set(
  tokensOf(`
    a o as os um uma e ou de da do das dos em na no nas nos pra pro para por ao aos com
    que se mas ja la ai aqui so somente apenas mesmo msm tambem tb tbm entao assim agora
    eu ele ela eles elas voce vc voces vcs te me lhe gente dele dela deles delas seu sua seus
    suas meu minha nosso nossa nossos nossas esse essa este esta isso desse dessa outro outra
    oi ola opa oie bom boa dia tarde noite bem sim claro certo beleza show perfeito otimo legal
    maravilha entendi obrigado obrigada segue
    eh sao foi era seria ta esta estao fica ficam ficou ficaria sai saem saiu sairia custa custam
    custaria cobra cobram cobramos vai vao tem temos fazemos faz damos da dao oferecemos
    comeca varia variam depende dependem conforme acordo partir ate entre
    preco precos valor valores fixo tabelado custo investimento tabela servico servicos opcao opcoes
    normal comum simples tradicional avulso avulsa cada unidade carinho prazer
    pix cartao dinheiro debito credito
    pet pets bichinho animal raca
    quer quiser quiserem prefere preferir catalogo lista loja fechado
  `),
);
/** "Banho e tosa junto", "com tosa junto": só vale depois do nome do serviço. */
export const TOGETHER = 'junto';
/** Como o transporte é descrito: "busca e devolve em casa", "o Embaré tá dentro da área". */
const TRANSPORT_WORDS = tokensOf(`
  busca buscam buscar buscamos leva levam levar levamos traz trazem trazer trazemos pega pegam pegar
  pegamos devolve devolvem devolver devolvemos entrega entregam entregar entregamos volta casa porta
  endereco dentro area regiao cidade bairro
`);
/** Outros nomes da "ida e volta": "já com as duas pernas", "com os dois trajetos". */
const ROUND_TRIP_WORDS = new Set(tokensOf('perna trecho trajeto viagem percurso transporte'));
/** O preço do banho de cachorro não é o do gato: `stem` reduz cada bicho a um destes. */
export const SPECIES = new Set(['cachorro', 'gato']);
export const COUNT_WORDS = new Set(tokensOf('dois duas tres quatro cinco seis sete oito nove dez'));
const CUSTOMER_FILLER = new Set(
  tokensOf(`
    hoje amanha segunda terca quarta quinta sexta sabado domingo feira manha
    qto qnto qnt qt quero queria gostaria agendar marcar pfv blz
  `),
);
const ARTICLES = new Set(['a', 'o', 'os', 'um', 'uma']);
/** Depois delas, uma palavra desconhecida muda o serviço: "banho com hidratação". */
const MODIFIER_LINKS = new Set(tokensOf('com c de sem mais'));

/** De quem é o porte: "pet pequeno", "filhote grande". */
export const PET_WORDS = new Set([
  ...SPECIES,
  ...tokensOf('pet bicho bichinho animal filhote raca'),
]);
/** Palavras entre o dono do porte e o porte: "o porte dele é bem pequeno". */
const SIZE_LINKS = new Set(
  tokensOf(`
    e eh sao era ser seja seria ta esta fica deve acho creio que q so bem muito mto mais meio tipo
    um uma o a os as de do da dos no na em p pra pro para ele ela eles elas dele dela deles delas
    meu minha meus minhas seu sua tenho tem temos eu vc voce sim oi ola opa entao ai aqui
    quero queria qto quanto normal comum simples considerado considerada
  `),
);
const COPULAS = new Set(tokensOf('eh sao era ta esta bem muito mto mais meio'));
const LETTER_SIZES = new Set(['pp', 'p', 'm', 'g', 'gg']);
/** Depois de "banho P": em "banho p cachorro" e "banho p ele", o "p" é "para". */
const AFTER_LETTER_SIZE = new Set(
  tokensOf('e eh fica ficam sai saem custa custam por qto quanto pra pro para do da no na'),
);
/** "Minha casa é pequena" e "tenho uma pequena dúvida" não falam do pet. */
const NOT_A_PET = new Set(
  tokensOf(`
    duvida pergunta questao problema pedido interesse pressa urgencia horario orcamento plano nome
    casa apartamento ape ap predio quintal carro loja filho filha marido esposa mulher mae pai amigo
    amiga vizinho vizinha
  `),
);

/** Verbos que mostram uma oração própria: "a gente aceita Pix e o banho fica R$ 70". */
const VERBS = new Set(
  tokensOf(`
    eh sao era seria tem ta esta fica ficam sai saem custa custam vai vou pode posso consigo tenho
    temos vamos damos fazemos faz atende aceita abre funciona inclui precisa preciso confirmo vejo
    verifico recomendo indico sugiro vi conferi consegui
  `),
);
/** Palavras do valor que não mudam o que ele cobre: "o valor atual do banho". */
const PRICE_WORDS = new Set(tokensOf('total final atual cheio padrao unitario certinho'));
/** Palavra que só diz o tipo do item: "o curso de NR-35", "a aplicação de botox". */
const SERVICE_KINDS = new Set(
  tokensOf(`
    curso treinamento procedimento tratamento aplicacao exame programa plano atendimento reforma
  `),
);
const PRODUCT_KINDS = new Set(tokensOf('produto item modelo unidade'));

/** Sem acento, o verbo "é" ficaria igual ao "e" que separa dois serviços. */
export function plain(text: string): string {
  return text
    .normalize('NFC')
    .replace(/(?<!\p{L})é(?!\p{L})/giu, 'eh')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

function stem(word: string): string {
  if (
    /^(?:cachorr(?:[oa]|inh[oa])|cadel(?:a|inha)|dog(?:u?inho)?|cao|cae|caozinho)s?$/.test(word)
  ) {
    return 'cachorro';
  }
  if (/^gat(?:[oa]|inh[oa])s?$/.test(word)) return 'gato';
  if (word.length < 4) return word;
  if (/^pequen/.test(word)) return 'pequeno';
  if (/^medi[oa]s?$/.test(word)) return 'medio';
  if (/^grand(?:es?|ao|ona)$/.test(word)) return 'grande';
  const singular = word.replace(/(\p{L})\1/gu, '$1').replace(/s$/, '');
  // "Veterinário" e "veterinária"; em palavra curta a vogal separa "banho" de "banha".
  return singular.length >= 7 ? singular.replace(/[ao]$/, '') : singular;
}

/** Palavras sem acento, plural nem hífen: "anti-rábicas" e "antirrábica" são iguais. */
export function tokensOf(text: string): string[] {
  const joined = plain(text)
    .replace(/\banti[\s-]+(?=r)/g, 'anti')
    .replace(/\bp\//g, 'pra ')
    .replace(/\b([b-df-hj-np-tv-z]{1,3})[\s-]+(?=\d)/g, '$1');
  return (joined.match(/[\p{L}\p{N}]+/gu) ?? []).map(stem);
}

export const includesAll = (words: Tokens, wanted: Tokens) =>
  wanted.every((word) => words.includes(word));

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
export function petNames(text: string): string[] {
  const pattern = /(?<!\p{L})(?:d[oa]|pr[oa]|para)\s+(?:[oa]\s+)?(\p{Lu}\p{Ll}+)/gu;
  return [...text.matchAll(pattern)].flatMap((match) => tokensOf(match[1]!));
}

/** A raça ou o bicho que o cliente disse ter: "do meu shih tzu", "tenho um golden". */
export function petsOf(customerText: string, catalog: readonly CatalogItem[]): string[] {
  const services = new Set(catalog.flatMap(({ name }) => tokensOf(name)));
  const pattern =
    /\b(?:meu|minha|tenho uma?) (?:(?:pequeno|medio|grande) )?(\p{L}+)(?: (\p{L}+))?/gu;
  return [...tokensOf(customerText).join(' ').matchAll(pattern)].flatMap(([, pet, breed]) =>
    (services.has(pet!) && !SPECIES.has(pet!)) || NOT_A_PET.has(pet!)
      ? []
      : [pet!, breed ?? ''].filter((word) => !services.has(word) && !SIZES.includes(word)),
  );
}

export const WEIGHT_UNITS = new Set(tokensOf('kg quilo kilo'));
const PET_WEIGHT = /\b(\d{1,3}) ?(?:kg|kgs|quilos?|kilos?)\b/g;
/** Numa mensagem com uma destas palavras, o que sobra pode ser um pedido ou um produto. */
const NOT_A_PET_DESCRIPTION = new Set(
  tokensOf(`
    quero queria gostaria preciso fazer faz incluir inclui colocar com c sem mais tambem tb tbm
    saco pacote caixa fardo kit combo unidade
  `),
);

/**
 * "É grande, um golden de 32kg": a mensagem só diz como é o pet, e as palavras que
 * não são porte nem palavra comum são a raça e o peso dele.
 */
export function describedPet(customerText: string, vocabulary: Vocabulary): string[] {
  const tokens = tokensOf(customerText);
  const weights = [...plain(customerText).matchAll(PET_WEIGHT)].map(([, kilos]) => kilos!);
  if (weights.length === 0 && !tokens.some((token) => vocabulary.isSize(token))) return [];
  if (vocabulary.coreIn(tokens).some((word) => !SPECIES.has(word))) return [];
  if (tokens.some((token) => NOT_A_PET_DESCRIPTION.has(token) || NOT_A_PET.has(token))) return [];
  return [
    ...tokens.filter((token) => !vocabulary.isKnown(token) && !isCustomerWord(token)),
    // O cliente escreve "32kg" e a resposta, "32 kg" ou "32 quilos".
    ...weights.flatMap((kilos) => [`${kilos}kg`, kilos, ...WEIGHT_UNITS]),
  ];
}

/** Onde o cliente está: "moro no embaré", "em são vicente". */
export function placesOf(customerText: string): string[] {
  const pattern =
    /\b(?:mor(?:o|a|amos|am) (?:aqui )?(?:em|no|na|nos|nas) (\p{L}+)|(?:em|no|na) (sao|santo|santa|praia|vila|jardim|ponta) (\p{L}+))/gu;
  return [...plain(customerText).matchAll(pattern)].flatMap(([, ...words]) =>
    words.flatMap((word) => tokensOf(word ?? '')),
  );
}

/** Palavra comum numa mensagem do cliente, que não cita um serviço. */
export function isCustomerWord(token: string): boolean {
  return CUSTOMER_FILLER.has(token) || isNeutralQuestionWord(token);
}

/** "Confirmei" e a primeira pessoa do plural, que `stem` reduz: "atendemos" vira "atendem". */
export function isVerb(token: string): boolean {
  return (
    VERBS.has(token) ||
    (!FILLER.has(token) && /(?:ei|[aei]mo|\p{L}{2}[aei]m)$/u.test(token) && !token.endsWith('gem'))
  );
}

/** O que o dono publicou sobre um item. */
export class PublishedItem {
  /** Palavras do nome, da base de cobrança e do que o escopo inclui. */
  readonly words: ReadonlySet<string>;
  private readonly kindWords: ReadonlySet<string>;
  private readonly name: Tokens;
  private readonly basis: Tokens;
  private readonly scope: Tokens;
  private readonly isForSomeSpecies: boolean;

  constructor(item: CatalogItem) {
    this.name = tokensOf(item.name);
    this.basis = tokensOf(item.chargedBy ?? '');
    this.scope = tokensOf(item.scope ?? '');
    this.words = new Set([
      ...this.name,
      ...this.basis,
      ...includedScopeWords(item.scope ?? '').flatMap(tokensOf),
      ...(isTransportItem(item) ? TRANSPORT_WORDS : []),
    ]);
    this.kindWords = item.kind === 'PRODUCT' ? PRODUCT_KINDS : SERVICE_KINDS;
    this.isForSomeSpecies = [...this.words].some((word) => SPECIES.has(word));
  }

  /** Depois de "com", a palavra fala do próprio item, e não de um serviço a mais. */
  covers(word: string): boolean {
    const isRoundTrip = this.basis.includes('ida') && this.basis.includes('volta');
    return this.words.has(word) || (isRoundTrip && ROUND_TRIP_WORDS.has(word));
  }

  /** O que o preço cobra; os "alunos" do escopo "Turma de até 20 alunos" não contam. */
  isPricedBy(word: string): boolean {
    return !NAME_CONNECTIVES.has(word) && [...this.name, ...this.basis].includes(word);
  }

  /** "Sofá 3 lugares" publica "3 lugares"; em "3 sofás" o número é a quantidade. */
  publishes(count: string, unit: string): boolean {
    return [this.name, this.scope].some((words) =>
      words.some((word, at) => word === count && words[at + 1] === unit),
    );
  }

  serves(species: string): boolean {
    return this.words.has(species) || (!this.isForSomeSpecies && !this.scope.includes(species));
  }

  /** A palavra pode acompanhar o nome sem mudar o que o preço cobre. */
  explains(token: string): boolean {
    if (SPECIES.has(token)) return this.serves(token);
    return (
      this.words.has(token) ||
      this.kindWords.has(token) ||
      PRICE_WORDS.has(token) ||
      ATTRIBUTE_LABELS.has(token) ||
      FILLER.has(token) ||
      isCustomerWord(token) ||
      isVerb(token)
    );
  }
}

/** O que cada palavra quer dizer neste catálogo. */
export class Vocabulary {
  readonly families: Family[];
  private readonly coreWords: ReadonlySet<string>;
  private readonly sizeWords: ReadonlySet<string>;
  private readonly known: ReadonlySet<string>;

  constructor(
    catalog: readonly CatalogItem[],
    private readonly names: Tokens,
  ) {
    this.families = familiesOf(catalog);
    this.coreWords = new Set(this.families.flatMap(({ core }) => core));
    this.sizeWords = new Set([
      ...SIZES,
      ...this.families.flatMap(({ items }) => items.flatMap(({ size }) => size ?? [])),
    ]);
    this.known = new Set([
      TOGETHER,
      ...FILLER,
      ...SPECIES,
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

  isSize(token: string): boolean {
    return this.sizeWords.has(token);
  }

  isKnown(token: string): boolean {
    return this.known.has(token);
  }

  /** Os portes ditos nas orações: "porte médio", "cachorro pequeno", "é grande". */
  sizesIn(clauses: readonly Tokens[]): string[] {
    const sizes = clauses.flatMap((clause) =>
      clause.filter((token, at) => this.isSize(token) && this.isSizeOfPet(clause, at)),
    );
    return [...new Set(sizes)];
  }

  /** "Uma pequena dúvida", "preço médio" e "banho p cachorro" não dizem o porte. */
  private isSizeOfPet(clause: Tokens, at: number): boolean {
    const previous = clause[at - 1] ?? '';
    const next = clause[at + 1];
    if (NOT_A_SIZE_AFTER.has(previous)) return false;
    const owner = clause
      .slice(0, at)
      .filter((token) => !SIZE_LINKS.has(token) && !this.isSize(token))
      .at(-1);
    if (ATTRIBUTE_LABELS.has(owner ?? '') || ATTRIBUTE_LABELS.has(next ?? '')) return true;
    if (LETTER_SIZES.has(clause[at]!) && next && !AFTER_LETTER_SIZE.has(next)) return false;
    const qualifiesNext = next !== undefined && !this.isKnown(next) && !isCustomerWord(next);
    if (owner === undefined) return !qualifiesNext || COPULAS.has(previous);
    const describesPet =
      PET_WORDS.has(owner) || this.names.includes(owner) || this.coreWords.has(owner);
    return describesPet && !(qualifiesNext && ARTICLES.has(previous));
  }

  /** O serviço com exatamente estas palavras no nome. */
  familyNamed(words: Tokens): Family | undefined {
    return this.families.find(
      ({ core }) => core.length === words.length && includesAll(core, words),
    );
  }

  /** O único serviço que estas palavras citam; `null` em qualquer dúvida. */
  familyOf(words: Tokens): Family | null {
    const exact = this.familyNamed(words);
    if (exact) return exact;
    const partial = this.families.filter(
      ({ core, compound }) => !compound && includesAll(core, words),
    );
    if (partial.length === 1) return partial[0]!;
    // "Banho pro cachorro" cita o banho mesmo num catálogo com "Ração para cachorro".
    const specific = words.filter((word) => !FILLER.has(word) && !SPECIES.has(word));
    return specific.length > 0 && specific.length < words.length ? this.familyOf(specific) : null;
  }

  /** "Banho medicinal", "banho com hidratação", "banho e hidratação". */
  changesService(tokens: Tokens, alsoKnown: (token: string) => boolean = () => false): boolean {
    return tokens.some((token, at) => {
      if (this.isKnown(token) || MODIFIER_LINKS.has(token) || alsoKnown(token)) return false;
      if (this.coreWords.has(tokens[at - 1] ?? '')) return true;
      const link = at - (ARTICLES.has(tokens[at - 1] ?? '') ? 2 : 1);
      return (
        MODIFIER_LINKS.has(tokens[link] ?? '') ||
        (/^eh?$/.test(tokens[link] ?? '') && this.coreWords.has(tokens[link - 1] ?? ''))
      );
    });
  }
}
