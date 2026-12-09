import type { ApprovedQuote, ContextPack } from './contracts.js';

/**
 * Valor comercial no texto da resposta: preço, percentual, parcela, desconto
 * ou "grátis". Escrever a moeda não autoriza nada: cada valor encontrado
 * precisa de uma fonte aprovada.
 */
export const commercialValuePattern =
  /(?:R\$\s*\d|\breais\b|\bBRL\b|\b(?:custa|custam|custara|custaram|preco|valor)\s+(?:(?:e|de|sera|apenas|so)\s+)*\d|\bdesconto\s+(?:de|e|sera)\b|\b\d+(?:[.,]\d+)?\s*%|\b\d+\s*(?:x|parcelas)\b|\b(?:gratis|gratuit[oa]s?|sem\s+custo)\b)/i;

function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function hasCommercialValue(text: string): boolean {
  return commercialValuePattern.test(plain(text));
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
 * Tira da resposta as condições aprovadas do orçamento, repetidas ao pé da
 * letra. Elas são do dono ("Entrada de 50% no Pix"), não um valor novo.
 */
export function withoutApprovedQuoteConditions(text: string, context: ContextPack): string {
  const conditions = usableApprovedQuote(context)?.conditions?.trim();
  return conditions ? text.split(conditions).join(' ') : text;
}

type PriceForm = 'symbol' | 'reais' | 'words' | 'keyword';

type PriceMention = { start: number; end: number; cents: number | null; form: PriceForm };

const AMOUNT = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;

const NUMBER_WORD = String.raw`(?:um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|quatorze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzent[oa]s|trezent[oa]s|quatrocent[oa]s|quinhent[oa]s|seiscent[oa]s|setecent[oa]s|oitocent[oa]s|novecent[oa]s|mil)`;

/** As quatro formas de escrever um preço; a forma de menor índice vence a sobreposição. */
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
      String.raw`\b(?:custa|custam|custar[aá]|custaram|pre[cç]o|valor)\s+(?:(?:[eé]|de|ser[aá]|apenas|s[oó])\s+)*(?<![\d.,])(?<amount>${AMOUNT})(?<thousand>\s*mil\b)?`,
      'gi',
    ),
  ],
];

const FORM_ORDER: Readonly<Record<PriceForm, number>> = {
  symbol: 0,
  reais: 1,
  words: 2,
  keyword: 3,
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

/** Preços escritos na resposta, em ordem e sem sobreposição. */
function priceMentions(text: string): PriceMention[] {
  const found: PriceMention[] = [];
  for (const [form, pattern] of mentionPatterns) {
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      const groups = match.groups ?? {};
      if (form === 'words') {
        found.push({ start, end, cents: centsFromWords(groups.words ?? ''), form });
        continue;
      }
      const amount = groups.amount ?? '';
      const thousand = groups.thousand ?? '';
      const cents = centsFromAmount(amount, thousand.trim() !== '');
      // Na forma "valor é 1.200", só o número é o valor; a palavra fica no texto.
      const valueStart = form === 'keyword' ? end - amount.length - thousand.length : start;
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

/** Um valor por pessoa, mês ou parcela não é o total que o dono aprovou. */
const perUnitClause =
  /\bpor\s+(?:dia|pessoa|funcionario|colaborador|participante|aluno|cabeca|mes|hora|sessao|unidade|curso|parcela)\b/u;

function quoteAuthorizes(
  text: string,
  mention: PriceMention,
  quote: ApprovedQuote | null,
): boolean {
  if (!quote || mention.cents !== quote.amountCents) return false;
  const rest = text.slice(mention.end).split(/[.!?;\n]/u)[0] ?? '';
  return !perUnitClause.test(plain(rest));
}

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
  const label = (value: string) =>
    plain(value)
      .replace(/[(),]/g, ' ')
      .replace(/\bde\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const clause = label(
    text
      .slice(0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '',
  );
  const priceTail = plain(text.slice(mention.start, mentions[index + 1]?.start ?? text.length));
  const catalog = [
    ...(context.approved_catalog ?? []),
    ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
  ];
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
      !/\bpor\s+(?:dia|pessoa|funcionario|colaborador|participante)\b/u.test(priceTail) &&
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
    if (quoteAuthorizes(text, mention, quote)) fromQuote += 1;
    else if (catalogAllowed && catalogAuthorizes(text, mentions, index, context)) fromCatalog += 1;
    else unauthorized += 1;
    remainder += text.slice(cursor, mention.start) + ' ';
    cursor = mention.end;
  });
  remainder += text.slice(cursor);
  const residue = commercialValuePattern.test(plain(remainder));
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
