import type {
  ApprovedQuote,
  ContextPack,
  QuoteRequestDetails,
  SalesTurnDecision,
} from './contracts.js';
import {
  asksOnlyFor,
  beneficiaryWords,
  commercialWords,
  includedScopeWords,
  itemNameWords,
  mostSpecificItem,
  withoutAttributeLabel,
} from './catalog-specificity.js';
import { priceIsForItem, statesPublishedPrice } from './catalog-price-match.js';
import { itemTermsCover } from './catalog-terms.js';
import { catalogFor, FILLER, isVerb } from './catalog-vocabulary.js';
import { lastPricedReply, repeatsPrice } from './stated-price.js';
import { CLOSE_SALE_QUESTION, priceNextStep } from './sale-next-step.js';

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
  // Só remove a condição quando ela não é estendida logo depois: uma condição
  // extra ("5% de desconto no Pix e no cartão") fica no texto para a política
  // comercial ver o acréscimo, em vez de pegar carona na condição aprovada. A
  // condição aprovada pode aparecer no meio da resposta, seguida de outra frase
  // ("Posso fechar pra você?") ou de uma nova bolha.
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}.,])${escaped}(?![\\p{L}\\p{N}])(?!\\s*(?:e|ou|mas|tamb[eé]m)\\b)`,
    'giu',
  );
  return text.replace(pattern, ' ');
}

type PriceForm =
  | 'symbol'
  | 'reais'
  | 'words'
  | 'keyword'
  | 'commerce'
  | 'commerceTotal'
  | 'colon'
  | 'valueAfter'
  | 'installment';

type PriceMention = {
  start: number;
  end: number;
  cents: number | null;
  form: PriceForm;
  /** Número de parcelas quando o valor é a parcela ("3x de 400"). */
  count?: number;
};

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
      String.raw`\b(?:est[aá]|est[aã]o|t[aá]|t[aã]o|vai\s+(?:ficar|sair|ser|custar))\s+(?:(?:em|por|de|a|apenas|so|só)\s+)*${BARE_AMOUNT}(?<thousand>\s*mil\b)?(?!\s*${UNIT_GUARD}\b)`,
      'gi',
    ),
  ],
  ['colon', new RegExp(String.raw`:\s+${BARE_AMOUNT}(?<thousand>\s*mil\b)?`, 'gi')],
  [
    'valueAfter',
    new RegExp(
      String.raw`${BARE_AMOUNT}(?<thousand>\s*mil\b)?\s+(?:[eé]|eh)\s+(?:o\s+)?(?:valor|pre[cç]o|total|investimento|custo)\b`,
      'gi',
    ),
  ],
  [
    'installment',
    new RegExp(
      String.raw`\b(?<count>\d{1,2})\s*(?:x|vezes|parcelas?|presta[cç][oõ]es)\s+(?:de\s+)?(?:R\$\s*)?(?<amount>${AMOUNT})(?<thousand>\s*mil\b)?(?!\s*${UNIT_GUARD}\b)`,
      'gi',
    ),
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
  colon: 4,
  valueAfter: 4,
  installment: 3,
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
      const count = groups.count === undefined ? undefined : Number(groups.count);
      // Nas formas com palavra antes ("valor é 1.200", "fica em 990"), só o
      // número é o valor; a palavra fica no texto.
      const valueStart =
        form === 'keyword' || form === 'commerce' || form === 'colon'
          ? end - amount.length - thousand.length
          : start;
      found.push({ start: valueStart, end, cents, form, ...(count ? { count } : {}) });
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

/** Os valores escritos no texto, em centavos e na ordem; `null` no que não se lê. */
export function statedCents(text: string): Array<number | null> {
  return priceMentions(text).map(({ cents }) => cents);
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

function scopeWords(value: string | null | undefined): string[] {
  return plain(value ?? '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** Mesmas palavras dos dois lados, sem sobra de nenhum deles. */
function sameWords(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const remaining = [...right];
  for (const word of left) {
    const index = remaining.indexOf(word);
    if (index === -1) return false;
    remaining.splice(index, 1);
  }
  return true;
}

/**
 * O texto que o cliente escreveu no turno atual: mensagens INBOUND depois da
 * última resposta enviada. É a única fonte para decidir se ele escreveu uma
 * quantidade; o que o modelo preencheu em `quote_request` não conta.
 */
export function currentCustomerTurnText(context: {
  recent_messages: ReadonlyArray<{ direction: 'INBOUND' | 'OUTBOUND'; body: string | null }>;
}): string {
  const messages = context.recent_messages;
  let lastOutbound = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.direction === 'OUTBOUND') {
      lastOutbound = index;
      break;
    }
  }
  const turn = messages
    .slice(lastOutbound + 1)
    .filter((message) => message.direction === 'INBOUND')
    .map((message) => message.body ?? '')
    .join('\n');
  if (turn) return turn;
  // Ordem de `sent_at` fora do comum (o teste usa carimbo antigo): o turno do
  // cliente é a última mensagem INBOUND da lista.
  return [...messages].reverse().find((message) => message.direction === 'INBOUND')?.body ?? '';
}

/** O que o cliente escreveu antes do turno atual. */
export function customerTextsBeforeTurn(
  messages: ReadonlyArray<{ direction: 'INBOUND' | 'OUTBOUND'; body: string | null }>,
): string[] {
  const directions = messages.map(({ direction }) => direction);
  const previousReply = directions.lastIndexOf('OUTBOUND', directions.lastIndexOf('INBOUND'));
  return messages
    .slice(0, Math.max(0, previousReply))
    .filter(({ direction }) => direction === 'INBOUND')
    .map(({ body }) => body ?? '');
}

/** Qualificadores entre parênteses do nome do item ("PGR (NR-35)" → "nr 35"). */
function itemQualifiers(value: string | null | undefined): string[] {
  return [...(value ?? '').matchAll(/\(([^)]*)\)/g)]
    .map((match) => scopeWords(match[1] ?? '').join(' '))
    .filter(Boolean);
}

/**
 * Mesmo item de orçamento, comparando o nome sem o qualificador entre
 * parênteses dos dois lados ("PGR" e "PGR (Programa de Gerenciamento de
 * Riscos)" são o mesmo item). Qualificadores diferentes ("NR-35" e "NR-10")
 * continuam sendo itens diferentes, e um nome com palavra a mais ("PGR e
 * PCMSO", "Laudo PGR") nunca casa com o nome sozinho: pode ser outro escopo.
 */
export function sameQuoteItem(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const leftWords = scopeWords((left ?? '').replace(/\([^)]*\)/g, ' '));
  const rightWords = scopeWords((right ?? '').replace(/\([^)]*\)/g, ' '));
  if (leftWords.length === 0 || rightWords.length === 0) return false;
  const leftQualifiers = itemQualifiers(left);
  const rightQualifiers = itemQualifiers(right);
  if (
    leftQualifiers.length > 0 &&
    rightQualifiers.length > 0 &&
    leftQualifiers.join(' ') !== rightQualifiers.join(' ')
  ) {
    return false;
  }
  return sameWords(leftWords, rightWords);
}

/**
 * Números que claramente não são contagem: dinheiro, data, hora, prazo,
 * parcela ou porcentagem. Todo o resto pode ser a quantidade do item.
 */
const notCountPatterns: readonly RegExp[] = [
  /R\$\s*[\d.,]+/gu,
  /\b\d[\d.,]*\s*(?:reais|mil\s+reais)\b/gu,
  /\b\d{1,2}[/:.]\d{1,2}(?:[/.]\d{2,4})?\b/gu,
  /\b\d{1,2}\s*(?:h|hs)\b/gu,
  /\b\d{1,4}\s*(?:x|vezes)\b/gu,
  /\b\d{1,3}\s*(?:%|por\s*cento)\b/gu,
  /\b(?:dia)\s+\d{1,2}\b/gu,
  /\b\d{1,4}\s*(?:horas?|minutos?|segundos?|dias?|semanas?|meses|anos?|parcelas?)\b/gu,
];

/**
 * Números que o cliente escreveu no turno e que podem ser a quantidade do item:
 * dígitos ou por extenso, com unidade ou não, inclusive depois de "somos",
 * "temos", "equipe de" e "contamos com". Códigos colados em letras ("NR-35") e
 * os números claramente fora de contagem (dinheiro, data, hora, prazo, parcela,
 * porcentagem) ficam de fora.
 */
export function customerCountValues(text: string): number[] {
  let remaining = plain(text);
  for (const pattern of notCountPatterns) remaining = remaining.replace(pattern, ' ');
  const values: number[] = [];
  for (const match of remaining.matchAll(/(?<![\p{L}\d.,/+-])(\d{1,6})(?![\d.,%])/gu)) {
    values.push(Number(match[1]));
  }
  const wordsPattern = new RegExp(
    String.raw`(?<![\p{L}])(?:${NUMBER_WORD})(?:\s+(?:e\s+)?(?:${NUMBER_WORD}))*(?![\p{L}])`,
    'gu',
  );
  for (const match of remaining.matchAll(wordsPattern)) {
    const cents = centsFromWords(match[0]);
    if (cents !== null) values.push(cents / 100);
  }
  return values;
}

/**
 * O turno escreveu alguma quantidade do item diferente da orçada? Qualquer
 * número que possa ser contagem conta, inclusive depois de "somos 80
 * funcionários" (jornada real r5 de 11/12/2026) — o lado seguro é não repetir
 * o valor de outro escopo e abrir um pedido novo. Sem número nenhum, o valor
 * enviado cobre a pergunta.
 */
export function customerCountDiffers(text: string, quotedQuantity: number | null): boolean {
  return customerCountValues(text).some((value) => value !== quotedQuantity);
}

/**
 * O pedido do turno repete o escopo do orçamento já enviado somente quando o
 * item é o mesmo (sem o qualificador entre parênteses) e a quantidade não
 * muda.
 *
 * A quantidade é a que o cliente escreveu neste turno, nunca a que o modelo
 * completou sozinho: no orçamento aprovado sem quantidade, o modelo propôs
 * `quantity: "1"` e abriu outro pedido para o mesmo PGR (jornada real r5 de
 * 11/12/2026). Sem quantidade escrita pelo cliente, o que o modelo escreveu é
 * ignorado. Com qualquer quantidade escrita que não seja a orçada — inclusive
 * "somos 80 funcionários" — o valor antigo não é repetido.
 *
 * A regra do item continua conservadora de propósito (revisão de 11/12/2026):
 * "PGR e PCMSO", "Laudo PGR" e "PCMSO e PGR completo" com orçamento de "PGR"
 * abrem pedido novo, e "Laudo" não usa o valor de "Laudo de insalubridade",
 * porque o pedido genérico pode nomear outro item ou outro laudo do catálogo.
 */
function sameQuoteScope(
  request: QuoteRequestDetails,
  quote: ApprovedQuote,
  customerText: string,
): boolean {
  if (!sameQuoteItem(request.item, quote.item)) return false;
  return !customerCountDiffers(customerText, quantityFromText(quote.quantity));
}

/**
 * Um turno que pediria um novo orçamento para o mesmo escopo de um orçamento já
 * enviado e ainda válido recebe o valor autorizado, em vez de abrir outro
 * pedido e outra Pendência. O cliente pode repetir a pergunta quantas vezes
 * quiser; a IA nunca cria um valor e o dono não volta a decidir o mesmo escopo.
 */
export function sentQuoteRepeatReply(
  decision: SalesTurnDecision,
  context: ContextPack,
): string | null {
  if (
    decision.proposed_action !== 'REQUEST_QUOTE' &&
    decision.handoff.reason_code !== 'UNCATALOGUED_QUOTE'
  ) {
    return null;
  }
  const quote = usableApprovedQuote(context);
  const request = decision.quote_request;
  if (!quote || !request || !sameQuoteScope(request, quote, currentCustomerTurnText(context))) {
    return null;
  }
  const value = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    quote.amountCents / 100,
  );
  const conditions = quote.conditions?.trim();
  return [`O orçamento que te enviamos ficou em ${value}.`, conditions, CLOSE_SALE_QUESTION]
    .filter(Boolean)
    .join(' ');
}

/**
 * Quantidade em unidades citada no texto ("100 funcionários", "duas salas").
 * Prazo, hora e data não são quantidade.
 */
export function quantityMention(text: string): number | null {
  const normalized = plain(text);
  // "Temos 3 horários" e "equipe de 12 funcionários" descrevem a operação,
  // não a quantidade do item orçado; não invalidam o valor aprovado.
  const notOperationalQuantity = String.raw`(?<!\btemos\s+)(?<!\batendemos\s+)(?<!\bsomos\s+)(?<!\bcontamos\s+com\s+)(?<!\bequipe\s+de\s+)(?<!\btime\s+de\s+)(?<!\bficam\s+)`;
  const digit = normalized.match(
    new RegExp(String.raw`\b${notOperationalQuantity}(\d{1,5})\s*${COUNT_UNIT}\b`, 'u'),
  );
  if (digit) return Number(digit[1]);
  const word = normalized.match(
    new RegExp(String.raw`\b${notOperationalQuantity}(${NUMBER_WORD})\s+${COUNT_UNIT}\b`, 'u'),
  );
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
  /\b(?:por|cada|ao)\s+(?:\d+\s+)?(?:dia|pessoa|pessoas|funcionario[as]?|funcionaria|colaborador(?:a)?s?|participantes?|alunas?|alunos?|cabeca|cabecas|mes|meses|hora|horas|sessao|sessoes|unidade|unidades|curso|cursos|parcela|parcelas|semana|semanas|ano|anos|trimestre|trimestres|semestre|semestres|turma|turmas)\b|\b(?:mensal|mensais?|bimestral|bimestrais?|trimestral|trimestrais?|semestral|semestrais?|anual|anuais?|semanal|semanais?)\b|\ba\s+cada\s+(?:\d+\s+)?(?:dias?|semanas?|meses|anos?)\b/u;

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
  return (
    plain(value)
      // Pontuação de frase não faz parte do nome: sem isto, "Treinamento?" não
      // casa com o item "Treinamento" do catálogo (r8 de 09/12/2026).
      .replace(/[(),?!.;:]/g, ' ')
      .replace(/\bde\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/**
 * Formas de nomear o item: o nome completo, o nome sem o qualificador entre
 * parênteses e o próprio qualificador. "PGR (NR-35)" responde a "PGR" e a
 * "NR-35", sem perder o nome exato quando o cliente escreve os dois.
 */
function catalogNameVariants(name: string): string[] {
  const base = label(name.replace(/\([^)]*\)/g, ' '));
  const qualifiers = [...name.matchAll(/\(([^)]*)\)/g)]
    .map((match) => label(match[1] ?? ''))
    .filter(Boolean);
  return [...new Set([label(name), base, ...qualifiers].filter(Boolean))];
}

/** Itens do catálogo citados no texto, por nome exato ou palavras distintivas. */
function catalogItemsNamedIn(text: string, context: ContextPack) {
  const catalog = catalogFor(context);
  const full = ` ${label(text)} `;
  const exact = catalog.filter((item) =>
    catalogNameVariants(item.name).some((name) => full.includes(` ${name} `)),
  );
  if (exact.length > 0) return exact;
  return catalog.filter((item) => {
    const words = withoutAttributeLabel(
      label(item.name)
        .split(' ')
        .filter((word) => word.length >= 3 && !catalogConnectives.has(word)),
    );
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

/** Palavras que descrevem o valor, não o item orçado. */
const genericSubjectWords = new Set([
  'valor',
  'valores',
  'preco',
  'precos',
  'total',
  'investimento',
  'custo',
  'orcamento',
  'proposta',
  'pagamento',
  'parcela',
  'parcelas',
  'sinal',
  'entrada',
  'desconto',
  'condicao',
  'condicoes',
  'taxa',
  'prazo',
  'servico',
  'produto',
  'item',
  'kit',
  'pacote',
  'combo',
  'plano',
  'atendimento',
  'trabalho',
  'projeto',
  'tudo',
  'isso',
  'esse',
  'essa',
  'este',
  'esta',
  'ele',
  'ela',
]);

/**
 * Moldura de quem repete o orçamento ("o orçamento que te enviamos ficou em",
 * "consegui confirmar pra você: o valor final fica em"): fala da conversa, não
 * o item orçado. Outro item nomeado ("o laudo") continua restringindo o valor.
 */
const quoteFrameWords = new Set([
  'te',
  'lhe',
  'vos',
  'eu',
  'voce',
  'voces',
  'vc',
  'vcs',
  'enviamos',
  'enviei',
  'enviado',
  'enviada',
  'mandamos',
  'mandei',
  'passamos',
  'passei',
  'consegui',
  'consigo',
  'conseguimos',
  'confirmar',
  'confirmo',
  'confirmei',
  'confirmamos',
  'verifiquei',
  'vi',
  'final',
  'combinado',
  'combinamos',
  'acordado',
  'aprovado',
  'aprovada',
  'mesmo',
  'mesma',
]);

const subjectStopwords = new Set([
  'a',
  'o',
  'as',
  'os',
  'um',
  'uma',
  'uns',
  'umas',
  'de',
  'do',
  'da',
  'dos',
  'das',
  'em',
  'no',
  'na',
  'nos',
  'nas',
  'para',
  'pra',
  'por',
  'com',
  'e',
  'ou',
  'ao',
  'aos',
  'que',
  'qual',
  'quais',
  'seu',
  'sua',
  'seus',
  'suas',
  'eh',
  'e',
]);

const subjectQuantityUnit = new RegExp(String.raw`^(?:${COUNT_UNIT})$`, 'u');

const priceSubjectPredicate =
  /^(?<subject>.+?)\s+(?:custa|custam|custar[aá]?|custaram|fica|ficam|ficou|ficaram|sai|saem|saiu|sairam|sairia|seria|vale|valem|est[aá]|est[aã]o|t[aá]|t[aã]o|vai(?:\s+(?:ficar|sair|ser|custar))?|é|eh|e)\s*(?:(?:em|por|de|a|apenas|so|só)\s*)*$/u;

/** Palavras significativas de um sujeito, sem conectivos nem palavras genéricas. */
function subjectWords(subject: string): string[] {
  return plain(subject)
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(
      (word) =>
        word !== '' &&
        !subjectStopwords.has(word) &&
        !genericSubjectWords.has(word) &&
        !quoteFrameWords.has(word) &&
        !subjectQuantityUnit.test(word) &&
        !/^\d/u.test(word) &&
        !/^\d+[-/.]/u.test(word),
    );
}

/**
 * Palavras do sujeito que recebe o preço na oração ("o laudo fica em"). O
 * sujeito nomeado precisa ser o item do orçamento; "o valor do PGR" continua
 * sendo o PGR, e "fica em" sem sujeito não restringe nada.
 */
function namedSubjectWords(head: string): string[] | null {
  // Só a oração que recebe o preço importa: "Temos 3 horários e o PGR fica em"
  // tem sujeito "o PGR", não a quantidade da operação (achado 8 de 09/12/2026).
  const segment = head.split(/(?:[,;]|\s+e\s+|\s+mas\s+)/u).at(-1) ?? head;
  const trimmed = segment.trim();
  const colon = /^(?<subject>[^:]+):$/u.exec(trimmed);
  const match = colon ?? priceSubjectPredicate.exec(trimmed);
  const subject = match?.groups?.subject;
  if (subject === undefined) return null;
  return subjectWords(subject);
}

/**
 * Sujeito nomeado depois do valor: "é o valor do laudo", "para o laudo". Sem
 * isto, o valor do orçamento do PGR passava como repetição em "R$ 1.200,00 é o
 * valor do laudo" (achado 1 de 09/12/2026, #489).
 */
const tailSubjectPatterns = [
  /\b(?:valor|preco|investimento|total|custo|orcamento)\s+(?:d[eo]s?|d[ao]s?)\s+(?<subject>[^.!?;\n]+?)[.!?…]*\s*$/u,
  /\b(?:para|referente\s+a[oa]?|destinado\s+a[oa]?)\s+(?<subject>[^.!?;\n]+?)[.!?…]*\s*$/u,
];

function namedSubjectAfterValue(tail: string): string[] | null {
  const normalized = plain(tail);
  for (const pattern of tailSubjectPatterns) {
    const match = pattern.exec(normalized);
    if (match?.groups?.subject) return subjectWords(match.groups.subject);
  }
  return null;
}

function quoteItemWords(quote: ApprovedQuote): string[] {
  return label(quote.item ?? '')
    .split(' ')
    .filter((word) => word !== '' && !catalogConnectives.has(word));
}

/**
 * O sujeito nomeado na oração, antes ou depois do valor, é o item orçado (ou
 * não há sujeito nomeado).
 */
function quoteNamesSubject(head: string, tail: string, quote: ApprovedQuote): boolean {
  const itemWords = quoteItemWords(quote);
  if (itemWords.length === 0) return true;
  const subjects = [namedSubjectWords(head), namedSubjectAfterValue(tail)].filter(
    (subject): subject is string[] => subject !== null,
  );
  return subjects.every((subject) =>
    subject.every(
      (word) =>
        itemWords.some((itemWord) => itemWord === word) ||
        itemWords.some((itemWord) => itemWord.includes(word) || word.includes(itemWord)),
    ),
  );
}

/** Embalagem do produto orçado: "o saco de ração" é a própria "Ração Maximum". */
const PACKAGE_WORD =
  /^(?:sac(?:o|os|ao|oes)|pacot(?:e|es|ao)|embalage(?:m|ns)|caixas?|fardos?|latas?|potes?|frascos?|kg|kilos?|quilos?)$/;
const PACKAGE_COUNT = new RegExp(
  String.raw`\b(\d{1,4}|${NUMBER_WORD})\s+(?:sacos?|pacotes?|embalagens|embalagem|caixas?|fardos?|latas?|potes?|frascos?)\b`,
  'u',
);
const CLAUSE_SEPARATOR = /[,+]|\s(?:e|mas|mais|junto|juntos|al[eé]m)(?=\s)/u;

/** A oração do preço: do último separador até o valor, e dele até o próximo. */
function priceClause(text: string, mentions: readonly PriceMention[], index: number): string {
  const mention = mentions[index]!;
  const before =
    text
      .slice(mentions[index - 1]?.end ?? 0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '';
  const after =
    text.slice(mention.end, mentions[index + 1]?.start ?? text.length).split(/[.!?;\n]/u)[0] ?? '';
  // "A ração, separada, fica R$ 80,00": um trecho só com o verbo não é o assunto.
  const pieces = before.split(CLAUSE_SEPARATOR);
  const subjectAt = pieces
    .map((piece) => commercialWords(piece).some((word) => !FILLER.has(word) && !isVerb(word)))
    .lastIndexOf(true);
  const head = pieces.slice(Math.max(subjectAt, 0)).join(' ');
  return `${head} ${after.split(CLAUSE_SEPARATOR)[0] ?? ''}`.trim();
}

/** Nomes ditos na conversa para quem é o pedido: "Thor" em "o banho do Thor". */
function namesInConversation(context: ContextPack, itemWords: readonly string[]): Set<string> {
  const pattern = /(\p{L}+)\s+(?:d[oa]|pr[oa]|para\s+[oa])\s+(\p{Lu}\p{Ll}+)/gu;
  return new Set(
    context.recent_messages.flatMap(({ body }) =>
      [...(body ?? '').matchAll(pattern)]
        // "A ração da Golden" nomeia outra marca, não o pet.
        .filter(([, owned]) => !itemWords.includes(plain(owned!)))
        .map(([, , name]) => plain(name!)),
    ),
  );
}

/**
 * A oração do preço fala do item que o dono orçou e de mais nada: "o saco de ração
 * Maximum fica R$ 80,00". Um item publicado sem preço ("Ração") é o próprio pedido que
 * o dono respondeu, então citar o nome dele não recusa o valor; recusar calava toda
 * tentativa de fechar a venda (produção de 29/12/2026). Outra marca, outro item do
 * catálogo, sinal, taxa ou outra quantidade continuam fora.
 */
function clauseNamesOnlyQuotedItem(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  quote: ApprovedQuote,
  context: ContextPack,
): boolean {
  const itemWords = quoteItemWords(quote);
  const clause = priceClause(text, mentions, index);
  const words = commercialWords(clause);
  const isItem = (word: string) => itemWords.includes(word);
  const first = words.findIndex(isItem);
  if (first < 0 || notItemPrice.test(plain(clause))) return false;
  if (catalogItemsNamedIn(clause, context).some(({ priceCents }) => priceCents !== null)) {
    return false;
  }
  const otherItems = new Set(
    catalogFor(context)
      .flatMap(({ name }) => itemNameWords(name))
      .filter((word) => !isItem(word)),
  );
  if (words.some((word) => otherItems.has(word))) return false;
  const counted = PACKAGE_COUNT.exec(plain(clause))?.[1];
  if (counted) {
    const cents = /^\d/.test(counted) ? Number(counted) * 100 : centsFromWords(counted);
    if (cents !== (scopeQuantity(quote) ?? 1) * 100) return false;
  }
  const names = namesInConversation(context, itemWords);
  const explains = (word: string) =>
    isItem(word) ||
    PACKAGE_WORD.test(word) ||
    genericSubjectWords.has(word) ||
    subjectStopwords.has(word) ||
    quoteFrameWords.has(word) ||
    FILLER.has(word) ||
    isVerb(word) ||
    names.has(word) ||
    /^\d+(?:kg)?$|(?:ad|id)[oa]s?$/.test(word);
  // "O petisco de ração": a palavra ligada por "de" antes do item é o produto.
  const owner = /^d[aeo]s?$/.test(words[first - 1] ?? '') ? words[first - 2] : undefined;
  return words.slice(first).every(explains) && (owner === undefined || explains(owner));
}

/**
 * Com orçamento em jogo, um preço publicado só vale quando a oração cita um item do
 * catálogo que não tem nada a ver com o item orçado ("o banho do Thor" depois do
 * orçamento da ração). Fora disso continua a regra estrita.
 */
function quoteLeavesCatalogPrice(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  const quote = context.approved_quote;
  if (!quote) return true;
  const itemWords = quoteItemWords(quote);
  if (itemWords.length === 0) return false;
  // A frase desde o preço anterior: "O banho do Thor, porte grande, fica R$ 95,00".
  const head = priceHeads(text, mentions)[index]!;
  const words = commercialWords(`${head} ${priceClause(text, mentions, index)}`);
  const catalogWords = new Set(
    catalogFor(context)
      .filter(({ priceCents }) => priceCents !== null)
      .flatMap(({ name }) => itemNameWords(name)),
  );
  return (
    words.some((word) => catalogWords.has(word)) && !words.some((word) => itemWords.includes(word))
  );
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
  const totalCents = mention.cents === null ? null : mention.cents * (mention.count ?? 1);
  if (!quote || totalCents !== quote.amountCents) return false;
  const onlyQuotedItem = clauseNamesOnlyQuotedItem(text, mentions, index, quote, context);
  if (!onlyQuotedItem && catalogItemsNamedIn(sentenceScope(text, mention), context).length > 0) {
    return false;
  }
  const head =
    text
      .slice(0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '';
  const tail = valueScopeTail(text, mention.end, mentions[index + 1]?.start ?? text.length);
  if (!onlyQuotedItem && !quoteNamesSubject(head, tail, quote)) return false;
  const scope = `${head} ${tail}`;
  if (perUnitClause.test(plain(scope))) return false;
  // A quantidade pode estar na bolha anterior ("Para 100 funcionários," /
  // "o PGR fica em R$ 1.200,00"): o escopo do valor continua sendo ela.
  const previousSentence =
    text
      .slice(0, mention.start)
      .split(/[.!?;\n]/u)
      .slice(-2, -1)
      .at(0) ?? '';
  const quantity = quantityMention(scope) ?? quantityMention(previousSentence);
  const quoteQuantity = scopeQuantity(quote);
  if (quantity !== null && (quoteQuantity === null || quantity !== quoteQuantity)) return false;
  return true;
}

/** O preço precisa do item aprovado na mesma oração, com unidade e duração do catálogo. */
function catalogAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  const mention = mentions[index]!;
  const cents = mention.cents === null ? null : mention.cents * (mention.count ?? 1);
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
    const variants = catalogNameVariants(item.name);
    const positions = variants
      .map((variant) => ({
        variant,
        position: (' ' + clause + ' ').lastIndexOf(' ' + variant + ' '),
      }))
      .filter((candidate) => candidate.position >= 0)
      .sort((left, right) => right.position - left.position);
    const named = positions[0];
    if (!named) return false;
    const predicate = clause.slice(named.position + named.variant.length).trim();
    const name = variants[0] ?? label(item.name);
    return (
      item.priceCents === cents &&
      /^(?:(?:custa|custam|fica|ficam|sai|saem|tem|o|um|valor|preco|total|por|pelo|a|partir|esta|em|apenas|so|e)\s*)*$/u.test(
        predicate,
      ) &&
      !/\s+(?:e|mas|nao)\s+/u.test(clause.slice(named.position + named.variant.length)) &&
      !catalog.some((other) => {
        const otherName = label(other.name);
        const otherPositions = catalogNameVariants(other.name).map((variant) =>
          (' ' + clause + ' ').lastIndexOf(' ' + variant + ' '),
        );
        return otherName !== name && Math.max(...otherPositions) > named.position;
      }) &&
      itemTermsCover(item, clause, priceTail) &&
      priceIsForItem({ ...priceQuery(text, mentions, index, context), item, name: named.variant })
    );
  });
}

/** Termos que transformam o valor em outra coisa que não o preço do item. */
const notItemPrice =
  /\b(?:nao|nem|sem|sinal|entrada|taxa|multa|juros|parcel\w*|descont\w*|cada|total|tudo)\b/u;

/**
 * Preço do item que o cliente acabou de pedir quando a resposta não repete o
 * nome publicado ("Pra porte grande, fica R$ 160"). Só vale com um único item
 * identificado, o preço publicado exato e nenhuma palavra que aponte para outro
 * item ou assunto. Quantidade pedida e orçamento em jogo ficam na regra estrita.
 */
function requestedItemAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  const mention = mentions[index]!;
  if (mention.cents === null || mention.count !== undefined || context.approved_quote) return false;
  const request = currentCustomerTurnText(context);
  if (customerCountValues(request).some((value) => value !== 1)) return false;
  const head =
    text
      .slice(mentions[index - 1]?.end ?? 0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '';
  const tail = valueScopeTail(text, mention.end, mentions[index + 1]?.start ?? text.length);
  if (notItemPrice.test(plain(`${head} ${tail}`))) return false;

  const catalog = catalogFor(context);
  const sources = [head, request, `${head} ${request}`];
  const source = sources.find((candidate) => catalogItemsNamedIn(candidate, context).length > 0);
  if (source === undefined) return false;
  const item = mostSpecificItem(source, catalogItemsNamedIn(source, context));
  if (!item || item.priceCents !== mention.cents) return false;
  // A resposta que não nomeia o item responde ao pedido inteiro: "banho com
  // hidratação" não é o "Banho" publicado.
  if (source !== head && !asksOnlyFor(request, [item])) return false;

  const ownWords = new Set([
    ...commercialWords(item.name),
    ...includedScopeWords(item.scope ?? ''),
    ...commercialWords(item.chargedBy ?? ''),
  ]);
  const foreignWords = new Set(
    catalog.flatMap((other) => itemNameWords(other.name)).filter((word) => !ownWords.has(word)),
  );
  const statedWords = commercialWords(`${head} ${tail}`);
  const statesOtherTerm = (word: string) =>
    foreignWords.has(word) || (/\d/u.test(word) && !ownWords.has(word));
  if (statedWords.some(statesOtherTerm)) return false;
  const subject = namedSubjectWords(head) ?? [];
  const tailSubject = namedSubjectAfterValue(tail) ?? [];
  const beneficiaries = new Set(
    context.recent_messages
      .filter((message) => message.direction === 'INBOUND')
      .flatMap((message) => beneficiaryWords(message.body ?? '')),
  );
  if (![...subject, ...tailSubject].every((word) => ownWords.has(word) || beneficiaries.has(word)))
    return false;
  // "Banho fica R$ 160" para quem pediu banho e tosa atribui o preço a outro
  // serviço; só um complemento ("pra porte grande fica") dispensa o nome inteiro.
  const complement = /(?:^|[,:])\s*(?:pra|para|pro)\b/u.test(plain(head).trim());
  if (subject.length > 0 && source !== head && !complement) return false;
  return (
    itemTermsCover(item, label(head), plain(`${text.slice(mention.start, mention.end)}${tail}`)) &&
    priceIsForItem({ ...priceQuery(text, mentions, index, context), item, name: label(item.name) })
  );
}

/** O texto que apresenta cada preço: a frase dele, a partir do preço anterior. */
function priceHeads(text: string, mentions: readonly PriceMention[]): string[] {
  return mentions.map(
    (mention, index) =>
      text
        .slice(mentions[index - 1]?.end ?? 0, mention.start)
        .split(/[.!?;\n]/u)
        .at(-1) ?? '',
  );
}

/** Os textos que apresentaram os preços da última resposta que disse algum. */
function lastRepliedPriceHeads(context: ContextPack): string[] {
  const messages = context.recent_messages;
  const lastReply = messages.map(({ direction }) => direction).lastIndexOf('OUTBOUND');
  const stated = lastPricedReply(
    messages.slice(0, lastReply + 1),
    (body) => priceMentions(body).length > 0,
  );
  return stated ? priceHeads(stated.body, priceMentions(stated.body)) : [];
}

function priceQuery(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
) {
  return {
    earlierPriceHeads: () =>
      index > 0 ? priceHeads(text, mentions.slice(0, index)) : lastRepliedPriceHeads(context),
    reply: text,
    mentions,
    index,
    catalog: catalogFor(context),
    customerMessages: context.recent_messages
      .filter(({ direction }) => direction === 'INBOUND')
      .map(({ body }) => body ?? ''),
    currentTurn: currentCustomerTurnText(context),
  };
}

/** Preço publicado dito com outras palavras. */
function publishedPriceAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  if (mentions[index]!.count !== undefined) return false;
  if (!quoteLeavesCatalogPrice(text, mentions, index, context)) return false;
  return statesPublishedPrice(priceQuery(text, mentions, index, context));
}

/** A frase do preço sem o valor e sem a base de cobrança que o dono publicou. */
function sentenceAroundPrice(text: string, mention: PriceMention, context: ContextPack): string {
  const sentence = plain(
    sentenceScope(text, mention).replace(text.slice(mention.start, mention.end), ' '),
  );
  const basis = catalogFor(context)
    .filter(({ priceCents }) => priceCents === mention.cents)
    .map(({ chargedBy }) => plain(chargedBy ?? '').trim())
    .find((terms) => terms && sentence.includes(terms));
  return basis ? sentence.replace(basis, ' ') : sentence;
}

/**
 * "Aqui no Pix é o mesmo valor, R$ 120" e "Não temos desconto no Pix, o valor fica
 * R$ 120 por atendimento": o preço sem nome de serviço é o da última resposta com
 * preço, que ainda precisa ser o publicado no catálogo.
 */
function repeatedPriceAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  const mention = mentions[index]!;
  if (mention.cents === null || mention.count !== undefined || context.approved_quote) return false;
  if (!repeatsPrice(sentenceAroundPrice(text, mention, context))) return false;
  const stated = lastPricedReply(context.recent_messages, (body) => priceMentions(body).length > 0);
  if (!stated || priceMentions(stated.body).some(({ cents }) => cents !== mention.cents)) {
    return false;
  }
  const source = checkCommercialValues(
    stated.body,
    { ...context, recent_messages: stated.earlier },
    false,
  );
  return source.authorized && source.fromCatalog === source.values;
}

/** O cliente só aceitou ("sim, pode ser"), sem pedir outro item, dia ou quantidade. */
const ACCEPTANCE_WORD =
  /^(?:sim|s|ss|isso|quero|queria|pode|podemos|claro|ok|okay|beleza|blz|bora|vamos|perfeito|certo|combinado|fechado|show|top|otimo|ser|por|favor|pfv|pf|com|certeza|uhum|aham|obrigad[oa]|obg|vlw|valeu|ta|bom|boa|ja|marca|marcar|agenda|agendar|reserva|reservar|gostaria|e|a|o|gente|eu|vou|querer|mesmo|esse|essa|entao|ai)$/;
const ACCEPTANCE_CORE =
  /^(?:sim|s|ss|isso|quero|pode|podemos|claro|ok|okay|beleza|blz|bora|vamos|perfeito|certo|combinado|fechado|show|top|otimo|uhum|aham|gostaria|marca|marcar|agenda|agendar|reserva|reservar)$/;

export function isPlainAcceptance(text: string): boolean {
  if (text.includes('?')) return false;
  const words = commercialWords(text);
  return (
    words.length > 0 &&
    words.every((word) => ACCEPTANCE_WORD.test(word)) &&
    words.some((word) => ACCEPTANCE_CORE.test(word))
  );
}

/**
 * "O banho do Thor fica R$ 95,00" depois do "sim" a "O banho do Thor, porte grande,
 * fica R$ 95,00": o preço é o que a empresa acabou de dizer, para o mesmo item. Só
 * vale quando o cliente apenas aceitou, o valor continua publicado e a frase não cita
 * palavra de outro item nem assunto que a última resposta não tinha (29/12/2026).
 */
function acceptedPriceAuthorizes(
  text: string,
  mentions: readonly PriceMention[],
  index: number,
  context: ContextPack,
): boolean {
  const mention = mentions[index]!;
  if (mention.cents === null || mention.count !== undefined) return false;
  if (!isPlainAcceptance(currentCustomerTurnText(context))) return false;
  // Depois do orçamento da ração, "beleza" também aceita o banho dito antes: vale a
  // última resposta que disse só este valor.
  const said = context.recent_messages.slice(0, lastOutboundEnd(context));
  const statedAt = said
    .map(({ direction, body }) => {
      const prices = direction === 'OUTBOUND' ? priceMentions(body ?? '') : [];
      return (
        prices.length > 0 &&
        prices.every(({ cents, count }) => cents === mention.cents && count === undefined)
      );
    })
    .lastIndexOf(true);
  if (statedAt < 0) return false;
  const stated = { body: said[statedAt]!.body ?? '', earlier: said.slice(0, statedAt) };
  const source = checkCommercialValues(
    stated.body,
    { ...context, approved_quote: null, recent_messages: stated.earlier },
    false,
  );
  if (!source.authorized || source.fromCatalog !== source.values) return false;

  const head =
    text
      .slice(mentions[index - 1]?.end ?? 0, mention.start)
      .split(/[.!?;\n]/u)
      .at(-1) ?? '';
  const next = mentions[index + 1];
  const scope = valueScopeTail(text, mention.end, next?.start ?? text.length);
  // "R$ 95,00 e a ração R$ 80,00": depois do "e" começa o item do próximo preço.
  const tail = next ? (scope.split(CLAUSE_SEPARATOR)[0] ?? '') : scope;
  if (notItemPrice.test(plain(`${head} ${tail}`))) return false;
  const known = new Set(commercialWords(stated.body));
  const itemWords = new Set(catalogFor(context).flatMap((item) => itemNameWords(item.name)));
  if (
    commercialWords(`${head} ${tail}`).some(
      (word) => !known.has(word) && (itemWords.has(word) || /\d/u.test(word)),
    )
  ) {
    return false;
  }
  const subjects = [...(namedSubjectWords(head) ?? []), ...(namedSubjectAfterValue(tail) ?? [])];
  return subjects.every((word) => known.has(word));
}

/** Fim da última resposta da empresa: o que vem depois é o turno atual do cliente. */
function lastOutboundEnd(context: ContextPack): number {
  return context.recent_messages.map(({ direction }) => direction).lastIndexOf('OUTBOUND') + 1;
}

const priceQuestion = /\b(?:quanto|qto|qnto|qnt|qt|preco|valores?|custa|custam|custo|orcamento)\b/u;

const chargedBySuffix = (chargedBy: string | undefined) =>
  chargedBy?.trim() ? ` ${chargedBy.trim()}` : '';

/**
 * Preço publicado de um item que o cliente acabou de pedir. Resposta
 * determinística para o turno em que o modelo tentou apenas esperar: o assunto
 * em espera é outro e o catálogo já responde este.
 */
export function catalogPriceAnswerForInbound(context: ContextPack): string | null {
  const lastInbound = [...context.recent_messages]
    .reverse()
    .find((message) => message.direction === 'INBOUND');
  const text = plain(lastInbound?.body ?? '');
  if (!text || !priceQuestion.test(text)) return null;
  const item = mostSpecificItem(text, catalogItemsNamedIn(text, context));
  if (!item || !asksOnlyFor(text, [item])) return null;
  if (item.priceCents === null || !Number.isSafeInteger(item.priceCents) || item.priceCents <= 0) {
    return null;
  }
  const price = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    item.priceCents / 100,
  );
  return `${item.name} custa ${price}${chargedBySuffix(item.chargedBy)}. ${priceNextStep(item.name, context)}`;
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

const GIVES = String.raw`(?:temos|tenho|tem|h[aá]|oferecemos|ofere[cç]o|oferece|dou|damos|fa[cç]o|faz|fazemos|trabalhamos\s+com|(?:consigo|conseguimos|posso|podemos)\s+(?:te\s+)?(?:dar|fazer|oferecer|aplicar))`;
/** "Sem desconto", "não temos desconto" e "desconto no Pix a gente não faz, ...". */
const NEGATED_DISCOUNT_PATTERN = new RegExp(
  [
    String.raw`\bsem\s+desconto\b`,
    String.raw`\bn[aã]o\s+(?:te\s+)?${GIVES}\s+(?:nenhum\s+|um\s+|esse\s+)?desconto\b`,
    String.raw`\bdesconto(?:\s+(?:no|na|em|pra|pix|cart[aã]o|dinheiro|a|vista|gente|eu|aqui))*\s+n[aã]o\s+${GIVES}(?=\s*(?:[,.;!?\n]|$)|\s+(?:por\s+)?aqui\b)`,
  ].join('|'),
  'giu',
);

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
  // "Sem desconto" (ou "não temos desconto") é uma negativa: o preço do
  // catálogo continua autorizado. Só uma condição realmente afirmada bloqueia.
  const withoutNegatedDiscount = text.replace(NEGATED_DISCOUNT_PATTERN, ' ');
  const catalogAllowed =
    policyValuesApproved || !/desconto|parcelamento|parcelas|%/i.test(withoutNegatedDiscount);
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
    else if (
      catalogAllowed &&
      (requestedItemAuthorizes(text, mentions, index, context) ||
        publishedPriceAuthorizes(text, mentions, index, context) ||
        repeatedPriceAuthorizes(text, mentions, index, context) ||
        acceptedPriceAuthorizes(text, mentions, index, context))
    )
      fromCatalog += 1;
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
