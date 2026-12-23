/** Chaves em que um modelo escreve o texto de uma bolha quando ela vem como objeto. */
const PART_TEXT_KEYS = ['text', 'body', 'content', 'message', 'reply', 'value', 'part'] as const;

/** Chaves que trazem a lista de bolhas dentro de um objeto. */
const PART_LIST_KEYS = ['reply_parts', 'parts', 'items', 'messages', 'replies'] as const;

/**
 * Nomes alternativos da fala ao cliente na raiz da decisão: só variações de
 * `reply_parts`. Um nome genérico (`message`, `response`) pode trazer uma nota
 * interna, que nunca vai ao cliente.
 */
const REPLY_ALIAS_KEYS = [
  'reply_part',
  'replyParts',
  'reply',
  'replies',
  'reply_text',
  'reply_message',
  'reply_messages',
] as const;

const MAX_DEPTH = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Textos de `reply_parts` em qualquer formato que um modelo devolve: lista,
 * texto solto, lista de objetos (`{ text }`), objeto com a lista dentro ou texto
 * com JSON serializado. Só extrai o que o modelo escreveu; um JSON quebrado é
 * descartado para o cliente nunca receber colchetes e chaves.
 */
export function replyTexts(value: unknown, depth = 0): string[] {
  if (depth > MAX_DEPTH) return [];
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return [];
    if (!/^(?:\[\s*["{[\]]|\{\s*["}]|")/u.test(text)) return [text];
    try {
      return replyTexts(JSON.parse(text), depth + 1);
    } catch {
      return text.startsWith('"') ? [text] : [];
    }
  }
  if (Array.isArray(value)) return value.flatMap((item) => replyTexts(item, depth + 1));
  if (!isRecord(value)) return [];
  for (const key of [...PART_TEXT_KEYS, ...PART_LIST_KEYS]) {
    const texts = replyTexts(value[key], depth + 1);
    if (texts.length > 0) return texts;
  }
  return [];
}

/** Fala escrita na raiz com outro nome, quando `reply_parts` não trouxe texto. */
export function aliasedReplyTexts(raw: Record<string, unknown>): string[] {
  for (const key of REPLY_ALIAS_KEYS) {
    const texts = replyTexts(raw[key]);
    if (texts.length > 0) return texts;
  }
  return [];
}
