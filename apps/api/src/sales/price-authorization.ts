import type { ApprovedQuote, ContextPack } from './contracts.js';

/**
 * Valor comercial no texto da resposta: preço, percentual, parcela, desconto
 * ou "grátis". Escrever a moeda não autoriza nada: cada valor encontrado
 * precisa de uma fonte aprovada.
 */
export const commercialValuePattern =
  /(?:R\$\s*\d|\breais\b|\bBRL\b|\b(?:custa|custam|custara|custaram|preco|valor)\s+(?:(?:e|de|sera|apenas|so)\s+)*\d|\bdesconto\s+(?:de|e|sera)\b|\b\d+(?:[.,]\d+)?\s*%|\b\d+\s*(?:x|vezes|parcelas)\b|\b(?:gratis|gratuit[oa]s?|sem\s+custo)\b)/i;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Tira da resposta as condições aprovadas do orçamento, repetidas ao pé da
 * letra. Elas são do dono ("Entrada de 50% no Pix"), não um valor novo.
 *
 * A remoção exige limite de palavra e de número: "5% de desconto no Pix" não
 * pode apagar o "15%" de "15% de desconto no Pix", nem "600 reais de entrada"
 * pode apagar o "1.600 reais de entrada". Parte de um número maior não é a
 * condição aprovada.
 */
export function withoutApprovedQuoteConditions(text: string, context: ContextPack): string {
  const conditions = usableApprovedQuote(context)?.conditions?.trim();
  if (!conditions) return text;
  const escaped = conditions.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}.,])${escaped}(?![\\p{L}\\p{N}])`, 'giu');
  return text.replace(pattern, ' ');
}

type PriceForm = 'symbol' | 'reais' | 'words' | 'keyword' | 'commerce' | 'commerceTotal';

type PriceMention = { start: number; end: number; cents: number | null; form: PriceForm };

const AMOUNT = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;

/** Montante sem moeda: nunca no meio de outro número, hora ou data. */
const BARE_AMOUNT = String.raw`(?<![\d.,:/+\-])(?<amount>${AMOUNT})(?![\d:/+\-º°])(?![.,]\d)`;

const NUMBER_WORD = String.raw`(?:um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|mil)`;

/** Unidades que transformam um número em quantidade, prazo ou parcela. */
const COUNT_UNIT = String.raw`(?:funcion[aá]ri[oa]s?|colaborador(?:a)?s?|participantes?|pessoas?|alunas?|alunos?|unidades?|itens?|pe[cç]as?|cabe[cç]as?|vidas?|turmas?|salas?|quartos?|apartamentos?|andares?|im[oó]veis?|ve[ií]culos?|m[aá]quinas?|equipamentos?|licen[cç]as?|hor[aá]rios?)`;

const UNIT_GUARD = String.raw`(?:${COUNT_UNIT}|horas?|minutos?|segundos?|dias?|semanas?|meses|anos?|vezes|parcelas?|x|km|quil[oô]metros?|metros?|cent[ií]metros?|mil[ií]metros?|m2|m²|kg|quilos?|gramas?|litros?|ml|graus?|p[aá]ginas?|aulas?|m[oó]dulos?)`;

/** As formas de escrever um preço; a forma de menor índice vence a sobreposição. */
const mentionPatterns: ReadonlyArray<readonly [PriceForm, RegExp]> = [
  [
    'symbol',
    new RegExp(String.raw`R\$\s*(?<amount>${AMOUNT})(?<thousand>\s*mil\b)?(?:\s*reais\b)?`, 'gi'),
  ],
  [
    'reais',
    new RegExp(String.raw`(?<![\d.,])(?<amount>${AMOUNT})(?<thousand>\s*mil)?\s*reais\b`, 'gi'),
  ],
  [
    'words',
    new RegExp(
      String.raw`(?<![\p{L}\p{N}])(?<words>${NUMBER_WORD}(?:\s+(?:e\s+)?${NUMBER_WORD})*)\s+(?:de\s+)?reais\b`,
      'giu',
    ),
  ],
  [
    'keyword',
    new RegExp(
      String.raw`\b(?:custa|custam|custar[aá]|custaram|investimento|pre[cç]o|valor|total)\s+(?:(?:[eé]|de|ser[aá]|apenas|s[oó])\s+)*(?<![\d.,])(?<amount>${AMOUNT})(?<thousand>\s*mil\b)?(?!\s*%)(?!\s*${UNIT_GUARD}\b)`,
      'gi',
    ),
  ],
  [
    'keyword',
    new RegExp(
      String.raw`\b(?:investimento|pre[cç]o|valor)\b[^.!?\n\d]{0,32}?(?<![\p{L}\p{N}])(?:e|é|eh|fica|sai|custa|custam)\s+(?:(?:em|por|de|a|apenas|so|só)\s+)*(?<![\d.,])(?<amount>${AMOUNT})(?<thousand>\s*mil\b)?(?!\s*%)(?!\s*${UNIT_GUARD}\b)`,
      'giu',
    ),
  ],
  [
    'keyword',
    new RegExp(
      String.raw`\b(?:investimento|pre[cç]o|valor)\b[^.!?\n\d]{0,32}?(?<![\p{L}\p{N}])(?:e|é|eh|fica|sai|custa|custam)\s+(?:(?:em|por|de|a|apenas|so|só)\s+)*(?<words>${NUMBER_WORD}(?:\s+(?:e\s+)?${NUMBER_WORD})*)(?!\s*${UNIT_GUARD}\b)`,
      'giu',
    ),
  ],
  [
    'commerce',
    new RegExp(
      String.raw`\b(?:fica|ficam|ficou|ficaram|sai|saem|saiu|sairam|sairia|seria)\s+(?:(?:em|por|de|a|apenas|so|só)\s+)*${BARE_AMOUNT}(?<thousand>\s*mil\b)?(?!\s*${UNIT_GUARD}\b)`,
      'gi',
    ),
  ],
  [
    'commerceTotal',
    new RegExp(String.raw`${BARE_AMOUNT}(?<thousand>\s*mil\b)?\s+(?:no\s+total|ao\s+todo)\b`, 'gi'),
  ],
  [
    'commerce',
    new RegExp(
      String.raw`\b(?:fica|ficam|ficou|ficaram|sai|saem|saiu|sairia|seria|investimento|valor|pre[cç]o|total)\s+(?:(?:em|por|de|a|apenas|so|só|e|é)\s+)*(?<words>${NUMBER_WORD}(?:\s+(?:e\s+)?${NUMBER_WORD})*)(?!\s*${UNIT_GUARD}\b)`,
      'giu',
    ),
  ],
  [
    'commerce',
    new RegExp(
      String.raw`(?<![\p{L}\p{N}])(?:e|é|eh)\s+de\s+${BARE_AMOUNT}(?<thousand>\s*mil\b)?(?!\s*%)(?!\s*${UNIT_GUARD}\b)`,
      'giu',
    ),
  ],
  [
    'commerce',
    new RegExp(
      String.raw`(?<![\p{L}\p{N}])(?:e|é|eh)\s+de\s+(?<words>${NUMBER_WORD}(?:\s+(?:e\s+)?${NUMBER_WORD})*)(?!\s*${UNIT_GUARD}\b)`,
      'giu',
    ),
  ],
];

const FORM_ORDER: Readonly<Record<PriceForm, number>> = {
  symbol: 0,
  reais: 1,
  words: 2,
  keyword: 3,
  commerce: 4,
  commerceTotal: 4,
};

const WORD_VALUES: Readonly<Record<string, number>> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
  cento: 100,
  duzentos: 200,
  duzentas: 200,
  trezentos: 300,
  trezentas: 300,
  quatrocentos: 400,
  quatrocentas: 400,
  quinhentos: 500,
  quinhentas: 500,
  seiscentos: 600,
  seiscentas: 600,
  setecentos: 700,
  setecentas: 700,
  oitocentos: 800,
  oitocentas: 800,
  novecentos: 900,
  novecentas: 900,
};

const MONEY_WORD_TOKENS = new Set([
  'mil',
  'cem',
  'cento',
  'duzentos',
  'duzentas',
  'trezentos',
  'trezentas',
  'quatrocentos',
  'quatrocentas',
  'quinhentos',
  'quinhentas',
  'seiscentos',
  'seiscentas',
  'setecentos',
  'setecentas',
  'oitocentos',
  'oitocentas',
  'novecentos',
  'novecentas',
]);

function centsFromAmount(amount: string, thousand: boolean): number | null {
  const grouped = /^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(amount);
  const decimal = grouped ? amount.replace(/\./g, '').replace(',', '.') : amount.replace(',', '.');
  const cents = Math.round(Number(decimal) * (thousand ? 1_000 : 1) * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** "mil e duzentos" → 120000 centavos; palavra fora da lista → `null`. */
function centsFromWords(words: string): number | null {
  let total = 0;
  let group = 0;
  for (const word of plain(words).split(/\s+/)) {
    if (word === '' || word === 'e') continue;
    if (word === 'mil') {
      total += (group || 1) * 1_000;
      group = 0;
      continue;
    }
    const value = WORD_VALUES[word];
    if (value === undefined) return null;
    group += value;
  }
  const reais = total + group;
  return reais > 0 ? reais * 100 : null;
}

/**
 * Um número por extenso só é valor quando parece dinheiro: "mil e duzentos",
 * "duzentos", "mil". "uma" ou "duas" sem unidade são texto comum.
 */
function wordsLookLikeMoney(words: string): boolean {
  const tokens = plain(words)
    .split(/\s+/)
    .filter((token) => token !== '' && token !== 'e');
  return tokens.length >= 3 || tokens.some((token) => MONEY_WORD_TOKENS.has(token));
}

/** Preços escritos na resposta, em ordem e sem sobreposição. */
function priceMentions(text: string): PriceMention[] {
  const found: PriceMention[] = [];
  for (const [form, pattern] of mentionPatterns) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      const groups = match.groups ?? {};
      if (groups.words !== undefined) {
        const words = groups.words;
        if (form !== 'words' && !wordsLookLikeMoney(words)) continue;
        // Nas formas com palavra antes ("fica em mil e duzentos"), só o número
        // é o valor; a palavra fica no texto.
        const valueStart = form === 'words' ? start : end - words.length;
        found.push({ start: valueStart, end, cents: centsFromWords(words), form });
        continue;
      }
      const amount = groups.amount ?? '';
      const thousand = groups.thousand ?? '';
      const cents = centsFromAmount(amount, thousand.trim() !== '');
      // Nas formas com palavra antes ("valor é 1.200", "fica em 990"), só o
      // número é o valor; a palavra fica no texto.
      const valueStart =
        form === 'keyword' || form === 'commerce' ? end - amount.length - thousand.length : start;
      found.push({ start: valueStart, end, cents, form });
    }
  }
  found.sort(
    (left, right) => left.start - right.start || FORM_ORDER[left.form] - FORM_ORDER[right.form],
  );
  const mentions: PriceMention[] = [];
  for (const mention of found) {
    const previous = mentions.at(-1);
    if (previous && mention.start < previous.end) continue;
    mentions.push(mention);
  }
  return mentions;
}

export function hasCommercialValue(text: string): boolean {
  return priceMentions(text).length > 0 || commercialValuePattern.test(plain(text));
}

/**
 * Orçamento aprovado que a IA pode repetir neste turno: valor positivo e ainda
 * dentro da validade. Vencido, o valor não é repetido (#461).
 */
export function usableApprovedQuote(context: ContextPack): ApprovedQuote | null {
  const quote = context.approved_quote;
  if (!quote || !Number.isSafeInteger(quote.amountCents) || quote.amountCents <= 0) return null;
  if (quote.expiresAt !== null && !(Date.parse(quote.expiresAt) > Date.now())) return null;
  return quote;
}

/**
 * Quantidade em unidades citada no texto ("100 funcionários", "duas salas").
 * Prazo, hora e data não são quantidade.
 */
export function quantityMention(text: string): number | null {
  const normalized = plain(text);
  const digit = normalized.match(new RegExp(String.raw`\b(\d{1,5})\s*${COUNT_UNIT}\b`, 'u'));
  if (digit) return Number(digit[1]);
  const word = normalized.match(new RegExp(String.raw`\b(${NUMBER_WORD})\s+${COUNT_UNIT}\b`, 'u'));
  if (word) {
    const cents = centsFromWords(word[1]!);
    return cents === null ? null : cents / 100;
  }
  const bare = normalized.match(
    new RegExp(
      String.raw`\bpara\s+(\d{1,5})\b(?!\s*(?:horas?|minutos?|dias?|semanas?|meses|anos|vezes|parcelas?|x)\b)`,
      'u',
    ),
  );
  return bare ? Number(bare[1]) : null;
}

/** Quantidade registrada no escopo do orçamento, em número. */
export function quantityFromText(value: string | null | undefined): number | null {
  if (!value) return null;
  const fromUnit = quantityMention(value);
  if (fromUnit !== null) return fromUnit;
  const normalized = plain(value);
  const digits = normalized.match(/\d{1,6}/);
  if (digits) return Number(digits[0]);
  const words = normalized.match(
    new RegExp(String.raw`\b${NUMBER_WORD}(?:\s+(?:e\s+)?${NUMBER_WORD})*\b`, 'u'),
  );
  if (!words) return null;
  const cents = centsFromWords(words[0]);
  return cents === null ? null : cents / 100;
}

/** Um valor por pessoa, mês ou parcela não é o total que o dono aprovou. */
const perUnitClause =
  /\b(?:por|cada|ao)\s+(?:dia|pessoa|pessoas|funcionari[oa]s?|funcionaria|colaborador(?:a)?s?|participantes?|alunas?|alunos?|cabeca|cabecas|mes|meses|hora|horas|sessao|sessoes|unidade|unidades|curso|cursos|parcela|parcelas|semana|semanas|ano|anos|trimestre|trimestres|semestre|semestres)\b/u;

const catalogConnectives = new Set([
  'a',
  'o',
  'as',
  'os',
  'de',
  'da',
  'das',
  'do',
  'dos',
  'em',
  'na',
  'nas',
  'no',
  'nos',
  'para',
  'por',
  'com',
  'e',
  'ou',
  'ao',
]);

function label(value: string): string {
  return plain(value)
    .replace(/[(),]/g, ' ')
    .replace(/\bde\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function catalogFor(context: ContextPack) {
  return [
    ...(context.approved_catalog ?? []),
    ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
  ];
}

/** Itens do catálogo citados no texto, por nome exato ou palavras distintivas. */
function catalogItemsNamedIn(text: string, context: ContextPack) {
  const catalog = catalogFor(context);
  const full = ` ${label(text)} `;
  const exact = catalog.filter((item) => full.includes(` ${label(item.name)} `));
  if (exact.length > 0) return exact;
  return catalog.filter((item) => {
    const words = label(item.name)
      .split(' ')
      .filter((word) => word.length >= 3 && !catalogConnectives.has(word));
    return words.length > 0 && words.every((word) => full.includes(` ${word} `));
  });
}

/** O contexto textual em que o item aparece decide se o orçamento cobre o valor. */
function sentenceScope(text: string, mention: PriceMention): string {
  const head =
    text
      .slice(0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '';
  const tail = text.slice(mention.end).split(/[.!?;\n]/u)[0] ?? '';
  return `${head} ${text.slice(mention.start, mention.end)} ${tail}`;
}

/**
 * Trecho depois do valor até o próximo valor. A cláusula de unidade pode vir na
 * mesma frase ("por mês") ou numa frase curta seguinte que retoma o valor
 * ("Esse valor é por funcionário"), nunca da frase que já introduz outro preço.
 */
function valueScopeTail(text: string, start: number, end: number): string {
  const sentences = text.slice(start, end).split(/[.!?]\s+|\n+/u);
  let tail = sentences[0] ?? '';
  for (const sentence of sentences.slice(1)) {
    if (!/\b(?:esse|essa|isso|este|esta|isto|ele|ela|nisso|nesse|nessa)\b/u.test(plain(sentence))) {
      break;
    }
    tail += ` ${sentence}`;
  }
  return tail;
}

function scopeQuantity(quote: ApprovedQuote): number | null {
  return quantityFromText(quote.quantity);
}

/**
 * O valor só pode vir do orçamento quando o escopo é o mesmo: item igual ao
 * orçado e nenhuma quantidade diferente. Item de catálogo citado usa o preço
 * publicado dele, nunca o valor de outro orçamento.
 */
function quoteAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  quote: ApprovedQuote | null,
  context: ContextPack,
): boolean {
  const mention = mentions[index]!;
  if (!quote || mention.cents !== quote.amountCents) return false;
  if (catalogItemsNamedIn(sentenceScope(text, mention), context).length > 0) return false;
  const head =
    text
      .slice(0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '';
  const tail = valueScopeTail(text, mention.end, mentions[index + 1]?.start ?? text.length);
  const scope = `${head} ${tail}`;
  if (perUnitClause.test(plain(scope))) return false;
  const quantity = quantityMention(scope);
  const quoteQuantity = scopeQuantity(quote);
  if (quantity !== null && (quoteQuantity === null || quantity !== quoteQuantity)) return false;
  return true;
}

/** Unidade de tempo ou pessoa que o catálogo publicado não expressa. */
const unsupportedCatalogUnit =
  /\b(?:por|cada|ao)\s+(?:dia|pessoa|pessoas|funcionari[oa]s?|funcionaria|colaborador(?:a)?s?|participantes?|alunas?|alunos?|cabeca|cabecas|mes|meses|hora|horas|parcela|parcelas|semana|semanas|ano|anos|trimestre|trimestres|semestre|semestres)\b/u;

/** O preço precisa do item aprovado na mesma oração, com unidade e duração do catálogo. */
function catalogAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  const mention = mentions[index]!;
  const cents = mention.cents;
  if (cents === null) return false;
  const clause = label(
    text
      .slice(0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '',
  );
  const priceTail = plain(text.slice(mention.start, mentions[index + 1]?.start ?? text.length));
  const catalog = catalogFor(context);
  return catalog.some((item) => {
    const name = label(item.name);
    const position = (' ' + clause + ' ').lastIndexOf(' ' + name + ' ');
    const predicate = clause.slice(position + name.length).trim();
    return (
      item.priceCents === cents &&
      position >= 0 &&
      /^(?:(?:custa|custam|fica|ficam|sai|saem|tem|o|um|valor|preco|total|por|pelo|a|partir|esta|em|apenas|so|e)\s*)*$/u.test(
        predicate,
      ) &&
      !/\s+(?:e|mas|nao)\s+/u.test(clause.slice(position + name.length)) &&
      !catalog.some((other) => {
        const otherName = label(other.name);
        return (
          otherName !== name && (' ' + clause + ' ').lastIndexOf(' ' + otherName + ' ') > position
        );
      }) &&
      !unsupportedCatalogUnit.test(priceTail) &&
      (!/\bpor\s+sessao\b/u.test(priceTail) || item.unit === 'SESSION') &&
      (!/\bpor\s+unidade\b/u.test(priceTail) || item.unit === 'UNIT') &&
      (!/\bpor\s+curso\b/u.test(priceTail) || item.unit === 'COURSE') &&
      (item.unit !== 'COURSE' ||
        [...(clause + ' ' + priceTail).matchAll(/\b(\d+)\s*dias\b/gu)].every(
          (duration) => Number(duration[1]) === item.durationDays,
        ))
    );
  });
}

export type CommercialValueCheck = {
  /** Todo valor tem fonte e nada comercial sobrou fora deles. */
  authorized: boolean;
  values: number;
  fromQuote: number;
  fromCatalog: number;
  unauthorized: number;
  /** Fora dos valores reconhecidos, sobrou percentual, parcela, "grátis" ou moeda. */
  residue: boolean;
  forms: PriceForm[];
};

/**
 * Autoriza cada valor da resposta por si: o orçamento aprovado nesta conversa
 * ou o preço publicado do item citado na mesma oração. A política comercial já
 * saiu do texto em `analyzeCommercialPolicyReply`. Um valor sem fonte, ou
 * qualquer outro valor comercial que sobre, recusa a resposta.
 */
export function checkCommercialValues(
  text: string,
  context: ContextPack,
  policyValuesApproved: boolean,
): CommercialValueCheck {
  const quote = usableApprovedQuote(context);
  const catalogAllowed = policyValuesApproved || !/desconto|parcelamento|parcelas|%/i.test(text);
  const mentions = priceMentions(text);
  let remainder = '';
  let cursor = 0;
  let fromQuote = 0;
  let fromCatalog = 0;
  let unauthorized = 0;
  mentions.forEach((mention, index) => {
    // O preço publicado do item citado vence: um item de catálogo nunca é
    // autorizado pelo valor de outro orçamento.
    if (catalogAllowed && catalogAuthorizes(text, mentions, index, context)) fromCatalog += 1;
    else if (quoteAuthorizes(text, mentions, index, quote, context)) fromQuote += 1;
    else unauthorized += 1;
    remainder += text.slice(cursor, mention.start) + ' ';
    cursor = mention.end;
  });
  remainder += text.slice(cursor);
  const residue =
    commercialValuePattern.test(plain(remainder)) || priceMentions(remainder).length > 0;
  return {
    authorized: unauthorized === 0 && !residue,
    values: mentions.length,
    fromQuote,
    fromCatalog,
    unauthorized,
    residue,
    forms: [...new Set(mentions.map((mention) => mention.form))],
  };
}
