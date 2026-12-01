import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { MediaContextItem } from './media.js';

const timestamp = z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith('0000-'));
const cursorSchema = z
  .object({
    v: z.literal(1),
    tenantId: z.string().uuid(),
    conversationId: z.string().uuid(),
    sentAt: timestamp,
    receivedAt: timestamp,
    id: z.string().uuid(),
  })
  .strict();

export class InvalidConversationCursorError extends Error {
  constructor() {
    super('Invalid conversation history cursor');
    this.name = 'InvalidConversationCursorError';
  }
}

function decodeCursor(value: string, tenantId: string, conversationId: string) {
  try {
    if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value))
      throw new InvalidConversationCursorError();
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw new InvalidConversationCursorError();
    const cursor = cursorSchema.parse(JSON.parse(bytes.toString('utf8')));
    if (
      cursor.tenantId.toLowerCase() !== tenantId.toLowerCase() ||
      cursor.conversationId.toLowerCase() !== conversationId.toLowerCase()
    )
      throw new InvalidConversationCursorError();
    return cursor;
  } catch {
    throw new InvalidConversationCursorError();
  }
}

type Row = {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  message_type: string;
  text_body: string | null;
  sent_at: Date;
  cursor_sent_at: string;
  cursor_received_at: string;
  message_content_expired_at: Date | null;
  delivery_status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null;
  delivery_error_codes: number[];
  media_id: string | null;
  media_kind: MediaContextItem['kind'] | null;
  media_mime_type: string | null;
  media_filename: string | null;
  media_storage_status: 'PENDING' | 'STORED' | 'DELETED' | 'FAILED' | null;
  media_processing_status: 'PENDING' | 'PROCESSED' | null;
  media_transcript: string | null;
  media_observation: MediaContextItem['observation'];
  media_content_expired_at: Date | null;
};

// The caller owns the principal and transaction. Every page repeats both tenant
// and conversation predicates; cursor timestamps never pass through JS Date.
export async function readConversationMessagePage(
  client: PoolClient,
  tenantId: string,
  conversationId: string,
  before: string | null = null,
) {
  const cursor = before === null ? null : decodeCursor(before, tenantId, conversationId);
  const result = await client.query<Row>(
    `SELECT m.id,m.direction,m.message_type,m.text_body,m.sent_at,
      to_char(m.sent_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_sent_at,
      to_char(m.received_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_received_at,
      m.content_expired_at AS message_content_expired_at,
      m.delivery_status,m.delivery_error_codes,
      media.id AS media_id,media.kind AS media_kind,
      media.mime_type AS media_mime_type,media.filename AS media_filename,
      media.storage_status AS media_storage_status,media.processing_status AS media_processing_status,
      media.transcript AS media_transcript,media.observation AS media_observation,
      media.content_expired_at AS media_content_expired_at
     FROM messages m
     LEFT JOIN message_media media ON media.tenant_id=m.tenant_id AND media.message_id=m.id
     WHERE m.tenant_id=$1 AND m.conversation_id=$2
       ${cursor ? 'AND (m.sent_at,m.received_at,m.id)<($3::timestamptz,$4::timestamptz,$5::uuid)' : ''}
     ORDER BY m.sent_at DESC,m.received_at DESC,m.id DESC
     LIMIT 101`,
    cursor
      ? [tenantId, conversationId, cursor.sentAt, cursor.receivedAt, cursor.id]
      : [tenantId, conversationId],
  );
  const rows = result.rows.slice(0, 100);
  const oldest = rows.at(-1);
  const nextCursor =
    result.rows.length > 100 && oldest
      ? Buffer.from(
          JSON.stringify({
            v: 1,
            tenantId: tenantId.toLowerCase(),
            conversationId: conversationId.toLowerCase(),
            sentAt: oldest.cursor_sent_at,
            receivedAt: oldest.cursor_received_at,
            id: oldest.id,
          }),
        ).toString('base64url')
      : null;
  return {
    messages: rows.reverse().map((message) => ({
      id: message.id,
      direction: message.direction,
      type: message.message_type,
      body: message.message_content_expired_at ? null : message.text_body,
      deliveryStatus:
        message.direction === 'OUTBOUND' ? (message.delivery_status ?? 'ACCEPTED') : null,
      deliveryErrorCodes: message.direction === 'OUTBOUND' ? message.delivery_error_codes : [],
      media:
        message.media_kind && message.media_storage_status
          ? {
              id: message.media_id!,
              kind: message.media_kind,
              mimeType: message.media_mime_type,
              filename:
                message.message_content_expired_at || message.media_content_expired_at
                  ? null
                  : message.media_filename,
              contentExpired: Boolean(
                message.message_content_expired_at || message.media_content_expired_at,
              ),
              storageStatus: message.media_storage_status,
              status: message.media_processing_status ?? 'PENDING',
              transcript:
                message.message_content_expired_at || message.media_content_expired_at
                  ? null
                  : message.media_transcript,
              observation:
                message.message_content_expired_at || message.media_content_expired_at
                  ? null
                  : message.media_observation,
            }
          : null,
      sentAt: message.sent_at,
    })),
    nextCursor,
  };
}
