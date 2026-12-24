const GREETING = '(?:oi+e*|ola+|opa+|alo+|hey|e ?ai+)';
const DAY_GREETING = '(?:bom dia|boa tarde|boa noite)';
const COURTESY =
  '(?:tudo (?:bem|bom|certo)|td (?:bem|bom)|como vai|blz|beleza|com (?:voces?|vcs?)|de novo|gente|pessoal)';

const greetingTurn = new RegExp(
  `^(?:${DAY_GREETING} )*${GREETING}(?: (?:${GREETING}|${DAY_GREETING}|${COURTESY}))*$`,
);
const dayGreetingTurn = new RegExp(`^${DAY_GREETING}(?: (?:${DAY_GREETING}|${COURTESY}))*$`);

/**
 * O turno inteiro do cliente é só um cumprimento? Então a empresa cumprimenta
 * de volta, mesmo com a conversa já começada. "Boa noite" sozinho também é
 * despedida, por isso só conta quando o cliente volta depois de uma pausa.
 */
export function isGreetingTurn(customerTurn: string, reentryAfterIdle: boolean): boolean {
  const text = customerTurn
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return greetingTurn.test(text) || (reentryAfterIdle && dayGreetingTurn.test(text));
}
