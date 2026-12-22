import { businessFactForRequest } from './business-facts.js';
import {
  beneficiaryWords,
  commercialWords,
  itemNameWords,
  missingAttribute,
  mostSpecificItem,
  withoutAttributeLabel,
} from './catalog-specificity.js';
import type { ContextPack } from './contracts.js';
import { currentCustomerTurnText } from './price-authorization.js';

type CatalogItem = NonNullable<ContextPack['approved_catalog']>[number];

export const priceRequestPattern =
  /\b(?:quanto|preco|precos|valor|valores|orcamento|custa|custam|custo)\b/;

/**
 * Assunto que pede uma pessoa: condição de pagamento, desconto, prazo, data,
 * entrega, modalidade ou quantidade. As palavras valem para as 3 últimas
 * mensagens do cliente; o número solto (`\b\d+\b`) só vale para a última (F6).
 * Um número colado no nome, como "NR17", não conta como quantidade.
 */
export const humanPricingWordsPattern =
  /\b(?:descontos?|parcel\w*|negoci\w*|barat\w*|abaix\w*|em conta|vista|vezes|cartao|credito|debito|boleto|pix|prazo|tempo|demora|quando|data|hoje|amanha|semana|mes|sabado|domingo|segunda|terca|quarta|quinta|sexta|horario|agenda\w*|frete|entrega|online|presencial|remoto|distancia|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|quinze|vinte|trinta|quarenta|cinquenta|cem|cento|mil|condic\w*|pagament\w*|pag(?:ar|ando|o|a)|promo\w*|cupo\w*|juros|entrada|mensal\w*|por mes|assinatur\w*|sinal|adiantad\w*|reembols\w*|garantia|contrato)\b|%/;

const humanPricingQuantityPattern = /\b\d+\b/;

/** Palavras de um pedido de preço sem assunto próprio, como "e aí, quanto custa?". */
const bareQuestionWord =
  /^(?:e|ai|oi|ola|entao|me|diz|fala|passa|qual|quais|o|a|os|as|um|uma|eh|e|fica|ficou|ficar|foi|era|vai|sai|saiu|sair|seria|ficaria|quanto|custa|custam|custo|preco|precos|valor|valores|orcamento|isso|ele|dele|desse|nesse|so|mesmo|mais|ou|menos|por|favor|pf|pfv|gostaria|queria|quero|saber|ter|ideia|de|do|da|pode|poderia|informar|vc|voce|vcs|voces|tudo|bem|bom|boa|dia|tarde|noite|cabeca)$/;

/** Pedido de preço sem assunto próprio: nenhuma palavra identifica um item. */
export function isBarePriceQuestion(text: string): boolean {
  const words = text.split(' ').filter(Boolean);
  return words.length > 0 && words.every((word) => bareQuestionWord.test(word));
}

export function normalize(text: string) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .trim();
}

/** Catálogo desta rodada: o publicado e, no simulador isolado, o rascunho. */
export function catalogFor(context: ContextPack): CatalogItem[] {
  return [
    ...(context.approved_catalog ?? []),
    ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
  ];
}

/** Conectivos que não identificam um item ("Curso de Espanhol"). */
const catalogNameStopwords = new Set([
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

/**
 * Palavras que identificam o item. Um qualificador curto como "NR-17" não
 * entra: "treinamento" continua casando com "Treinamento NR-17".
 */
function distinctiveNameWords(name: string): string[] {
  return withoutAttributeLabel(
    normalize(name)
      .split(' ')
      .filter((word) => word.length >= 3 && !catalogNameStopwords.has(word)),
  );
}

/** Itens do catálogo citados no texto; o nome exato vence a correspondência parcial. */
export function catalogItemsNamedIn(catalog: readonly CatalogItem[], text: string): CatalogItem[] {
  const full = ` ${normalize(text)} `;
  const exact = catalog.filter((item) => full.includes(` ${normalize(item.name)} `));
  if (exact.length > 0) return exact;
  // Correspondência parcial: o texto precisa conter todas as palavras que
  // identificam o item. "curso de inglês" nunca casa com "Curso de Espanhol",
  // porque falta "espanhol".
  return catalog.filter((item) => {
    const words = distinctiveNameWords(item.name);
    return words.length > 0 && words.every((word) => full.includes(` ${word} `));
  });
}

function recentInboundTexts(context: ContextPack): string[] {
  return [...context.recent_messages]
    .reverse()
    .filter((message) => message.direction === 'INBOUND')
    .slice(0, 3)
    .map((message) => normalize(message.body ?? ''));
}

/** O texto só tem o pedido de preço, os itens e para quem é ("pra um cachorro"). */
function asksOnlyFor(text: string, items: readonly CatalogItem[]): boolean {
  const known = new Set([
    ...items.flatMap((item) => commercialWords(`${item.name} ${item.scope ?? ''}`)),
    ...beneficiaryWords(text),
    ...['pra', 'para', 'pro', 'meu', 'minha'],
  ]);
  return commercialWords(text).every((word) => known.has(word) || bareQuestionWord.test(word));
}

/** "E banho e tosa de porte grande?" logo depois de um pedido de preço. */
function continuesPriceRequest(
  text: string,
  earlier: readonly string[],
  items: readonly CatalogItem[],
): boolean {
  if (!/^e\b/.test(text)) return false;
  const opening = earlier.find((message) => !/^e\b/.test(message));
  return opening !== undefined && priceRequestPattern.test(opening) && asksOnlyFor(text, items);
}

/**
 * Item publicado cujo preço a última mensagem pede. Vale só quando todas as
 * condições abaixo valem:
 *
 * - nenhum orçamento do painel está em jogo;
 * - a última mensagem pede preço ou continua o pedido anterior;
 * - nenhuma das 3 últimas mensagens traz condição, prazo ou data, e só a
 *   última mensagem é barrada por número (um "NR-17" anterior não é quantidade);
 * - a última mensagem cita um único item do catálogo, mesmo por nome parcial,
 *   ou não tem assunto próprio ("quanto custa?") e as mensagens anteriores
 *   citam um único item;
 * - esse item tem preço publicado.
 *
 * Em qualquer dúvida, o Handoff continua.
 */
function requestedPricedItem(context: ContextPack): CatalogItem | null {
  const [lastInbound = '', ...earlier] = recentInboundTexts(context);
  if (!allowsPublishedPrice(context, lastInbound, earlier)) return null;
  const catalog = catalogFor(context);
  const namedNow = catalogItemsNamedIn(catalog, lastInbound);
  let item = mostSpecificItem(lastInbound, namedNow);
  if (
    !priceRequestPattern.test(lastInbound) &&
    !(item && continuesPriceRequest(lastInbound, earlier, [item]))
  ) {
    return null;
  }
  if (namedNow.length === 0) {
    const namedBefore = catalogItemsNamedIn(catalog, earlier.join(' '));
    if (isBarePriceQuestion(lastInbound) && namedBefore.length === 1) item = namedBefore[0]!;
  }
  return item && item.priceCents !== null ? item : null;
}

function allowsPublishedPrice(
  context: ContextPack,
  lastInbound: string,
  earlier: readonly string[],
): boolean {
  if (context.quote_state && context.quote_state.status !== 'CANCELLED') return false;
  if (humanPricingWordsPattern.test(lastInbound) || humanPricingQuantityPattern.test(lastInbound))
    return false;
  // "Vocês abrem no sábado?" cita um dia, mas a empresa já respondeu a isso por
  // escrito: a pergunta anterior não põe condição no preço pedido agora.
  return !earlier.some(
    (text) => humanPricingWordsPattern.test(text) && businessFactForRequest(context, text) === null,
  );
}

/** Resposta com o preço publicado do item pedido; `null` em qualquer dúvida. */
export function publishedPriceReply(context: ContextPack): string | null {
  const item = requestedPricedItem(context);
  if (!item || item.priceCents === null) return null;
  return `${item.name} custa ${formatPrice(item.priceCents)}${chargedBySuffix(item.chargedBy)}. Quer seguir?`;
}

/**
 * Pergunta do dado que falta quando o pedido de preço serve a vários itens que
 * só mudam no porte ou no tamanho ("Quanto é o banho?").
 */
export function missingAttributeQuestion(context: ContextPack): string | null {
  const [lastInbound = '', ...earlier] = recentInboundTexts(context);
  if (!allowsPublishedPrice(context, lastInbound, earlier)) return null;
  const catalog = catalogFor(context);
  const said = new Set(commercialWords(lastInbound));
  const isSaid = (word: string) => said.has(word);
  const mentioned = new Set(catalog.flatMap((item) => itemNameWords(item.name).filter(isSaid)));
  if (mentioned.size === 0) return null;
  const candidates = catalog.filter((item) => {
    const words = itemNameWords(item.name);
    return item.priceCents !== null && [...mentioned].every((word) => words.includes(word));
  });
  const attribute = missingAttribute(lastInbound, candidates);
  if (!attribute || !asksOnlyFor(currentCustomerTurnText(context), candidates)) return null;
  if (
    !priceRequestPattern.test(lastInbound) &&
    !continuesPriceRequest(lastInbound, earlier, candidates)
  ) {
    return null;
  }
  return `Qual é o ${attribute}? Aí te passo o valor certinho`;
}

/**
 * O que o catálogo publicado já responde quando a IA ia passar o turno para uma
 * pessoa ou só pedir para esperar. Vale quando a mensagem inteira é o pedido de
 * preço: outro assunto junto ("com hidratação", "ele tem alergia") fica com a
 * decisão da IA.
 */
export function catalogReplyInsteadOfWaiting(context: ContextPack): string | null {
  const item = requestedPricedItem(context);
  if (item && asksOnlyFor(currentCustomerTurnText(context), [item])) {
    return publishedPriceReply(context);
  }
  return item ? null : missingAttributeQuestion(context);
}

/** Sufixo da base do dono, exatamente como ele escreveu; vazio quando não há base. */
export const chargedBySuffix = (chargedBy: string | undefined) =>
  chargedBy?.trim() ? ` ${chargedBy.trim()}` : '';

export function formatPrice(priceCents: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    priceCents / 100,
  );
}
