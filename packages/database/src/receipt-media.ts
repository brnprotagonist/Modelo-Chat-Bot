/** Arquivo do comprovante; o painel o abre pela rota de mídia da conversa. */
export type ReceiptMedia = {
  id: string;
  kind: 'IMAGE' | 'DOCUMENT';
  filename: string | null;
  storageStatus: string;
};

export type ReceiptMediaRow = {
  receipt_media_id: string | null;
  receipt_media_kind: 'IMAGE' | 'DOCUMENT' | null;
  receipt_media_filename: string | null;
  receipt_media_storage_status: string | null;
};

export const RECEIPT_MEDIA_COLUMNS = `receipt_media.id AS receipt_media_id,
                  receipt_media.kind AS receipt_media_kind,
                  receipt_media.filename AS receipt_media_filename,
                  receipt_media.storage_status AS receipt_media_storage_status`;

/**
 * A foto ou o PDF do cliente mais perto da hora do comprovante. O cliente manda
 * o arquivo e o texto em mensagens separadas, em qualquer ordem; um arquivo de
 * outra hora da conversa não é o comprovante.
 */
export function receiptMediaJoin(payments: string): string {
  return `LEFT JOIN LATERAL (
             SELECT media.id, media.kind, media.filename, media.storage_status
             FROM message_media AS media
             JOIN messages
               ON messages.tenant_id = media.tenant_id AND messages.id = media.message_id
             WHERE media.tenant_id = ${payments}.tenant_id
               AND messages.conversation_id = ${payments}.conversation_id
               AND messages.direction = 'INBOUND'
               AND media.kind IN ('IMAGE', 'DOCUMENT')
               AND media.raw_delete_requested_at IS NULL
               AND media.content_expired_at IS NULL
               AND messages.content_expired_at IS NULL
               AND messages.sent_at BETWEEN ${payments}.receipt_received_at - interval '30 minutes'
                                        AND ${payments}.receipt_received_at + interval '10 minutes'
             ORDER BY abs(extract(epoch FROM messages.sent_at - ${payments}.receipt_received_at))
             LIMIT 1
           ) AS receipt_media ON true`;
}

export function receiptMedia(row: ReceiptMediaRow): ReceiptMedia | null {
  return row.receipt_media_id && row.receipt_media_kind
    ? {
        id: row.receipt_media_id,
        kind: row.receipt_media_kind,
        filename: row.receipt_media_filename,
        storageStatus: row.receipt_media_storage_status ?? 'PENDING',
      }
    : null;
}
