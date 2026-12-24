import type { PoolClient } from 'pg';

export type RequestMessage = { direction: 'INBOUND' | 'OUTBOUND'; body: string | null };

function joined(messages: readonly RequestMessage[]): string {
  // Quem manda a mesma mensagem duas vezes fez um pedido só.
  return [...new Set(messages.map(({ body }) => body?.trim()).filter(Boolean))].join('\n');
}

function isShortAnswer(text: string): boolean {
  return !text.includes('?') && text.trim().split(/\s+/u).length <= 3;
}

/**
 * O pedido do cliente que o dono lê no item, em qualquer tipo de Pendência.
 * Resposta curta a uma pergunta da IA ("Bryan", "porte grande") completa o
 * pedido anterior: o item mostra o pedido e a resposta, não só a resposta.
 */
export function customerRequestText(messages: readonly RequestMessage[]): string {
  // O WhatsApp corta os milissegundos: a resposta da IA pode ficar depois da
  // fala que ela respondeu. O pedido atual é a última fala do cliente.
  if (messages.at(-1)?.direction === 'OUTBOUND') {
    return joined(messages.filter(({ direction }) => direction === 'INBOUND').slice(-1));
  }
  let end = messages.length;
  while (end > 0 && messages[end - 1]!.direction === 'INBOUND') end -= 1;
  const current = joined(messages.slice(end));
  if (!current || !isShortAnswer(current)) return current;
  let asked = end;
  while (asked > 0 && messages[asked - 1]!.direction === 'OUTBOUND') asked -= 1;
  if (!messages.slice(asked, end).some(({ body }) => body?.includes('?'))) return current;
  let start = asked;
  while (start > 0 && messages[start - 1]!.direction === 'INBOUND') start -= 1;
  const request = joined(messages.slice(start, asked));
  return request ? `${request}\n${current}` : current;
}

/** Lê o pedido da conversa até a última fala do cliente (ou até `upTo`). */
export async function readCustomerRequestText(
  client: PoolClient,
  input: { tenantId: string; conversationId: string; upTo?: Date | null },
): Promise<string | null> {
  const result = await client.query<RequestMessage>(
    `SELECT messages.direction, COALESCE(messages.text_body, media.transcript) AS body
     FROM messages
     LEFT JOIN message_media AS media
       ON media.tenant_id = messages.tenant_id AND media.message_id = messages.id
     WHERE messages.tenant_id = $1 AND messages.conversation_id = $2
       AND ($3::timestamptz IS NULL OR messages.sent_at <= $3)
     ORDER BY messages.sent_at DESC
     LIMIT 20`,
    [input.tenantId, input.conversationId, input.upTo ?? null],
  );
  const messages = result.rows.reverse();
  while (messages.at(-1)?.direction === 'OUTBOUND') messages.pop();
  return customerRequestText(messages) || null;
}

/**
 * Item gravado antes desta regra, sem texto ou só com a resposta curta: devolve
 * o pedido que o abriu. Nunca usa uma mensagem posterior à abertura.
 */
export async function withFullRequestText(
  client: PoolClient,
  input: { tenantId: string; conversationId: string; openedAt: Date; text: string | null },
): Promise<string | null> {
  if (input.text && !isShortAnswer(input.text)) return input.text;
  const full = await readCustomerRequestText(client, {
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    upTo: input.openedAt,
  });
  return !input.text || full?.endsWith(input.text.trim()) ? full : input.text;
}
