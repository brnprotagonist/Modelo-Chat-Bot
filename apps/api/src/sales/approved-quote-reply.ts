import type { ContextPack } from './contracts.js';
import { usableApprovedQuote } from './price-authorization.js';

const connectives = new Set([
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

function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * Resposta com o orçamento que o dono enviou pelo painel (#461), sem segunda
 * inferência. Vale quando a pergunta de preço cita o item orçado, com todas as
 * palavras dele ("treinamento nr 35" não casa com "treinamento nr 10"), ou não
 * cita item algum. Pergunta de outro item, orçamento vencido ou ausente devolve
 * `null`, e o fallback segue o caminho de sempre.
 */
export function approvedQuoteReply(
  context: ContextPack,
  question: { text: string; bare: boolean },
): string | null {
  const quote = usableApprovedQuote(context);
  if (!quote) return null;
  const itemWords = words(quote.item ?? '').filter((word) => !connectives.has(word));
  const asked = new Set(words(question.text));
  const namesItem = itemWords.length > 0 && itemWords.every((word) => asked.has(word));
  if (!namesItem && !question.bare) return null;
  const value = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    quote.amountCents / 100,
  );
  const conditions = quote.conditions?.trim();
  return [`O orçamento que te enviamos ficou em ${value}.`, conditions, 'Quer seguir?']
    .filter(Boolean)
    .join(' ');
}
