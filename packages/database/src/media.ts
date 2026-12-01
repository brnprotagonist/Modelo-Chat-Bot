import type { Pool } from 'pg';
import { BURST_WINDOW_MS, type ClaimedSalesJob } from './sales.js';
import { createTenantTransaction } from './tenant-transaction.js';

export type MediaObservation = {
  visibleFacts: string[];
  inferredFacts: string[];
  uncertainty: string[];
  needsMoreEvidence: boolean;
  suggestedQuestions: string[];
};

export type MediaWorkItem = {
  id: string;
  tenantId: string;
  messageId: string;
  externalMediaId: string;
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  mimeType: string | null;
  filename: string | null;
  caption: string | null;
  storageKey: string;
  /** Tentativas de download já registradas para esta mídia. */
  downloadAttempts: number;
};

/** Tentativas de download antes de deixar a mídia em estado de falha definitivo. */
export const MEDIA_DOWNLOAD_MAX_ATTEMPTS = 3;
/** Espera entre uma falha de download e a próxima tentativa. */
export const MEDIA_DOWNLOAD_RETRY_DELAY_MS = 60_000;

export type MediaContextItem = {
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  mimeType: string | null;
  filename: string | null;
  status: 'PENDING' | 'PROCESSED';
  transcript: string | null;
  observation: MediaObservation | null;
};

export function createMediaStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);
  return {
    async listPendingMediaForSalesJob(job: ClaimedSalesJob): Promise<MediaWorkItem[]> {
      return transactions.asWorker('sales', job.tenantId, async (client) => {
        const result = await client.query<{
          id: string;
          message_id: string;
          external_media_id: string;
          kind: MediaWorkItem['kind'];
          mime_type: string | null;
          filename: string | null;
          caption: string | null;
          storage_key: string;
          download_attempts: number;
        }>(
          `SELECT media.id, media.message_id, media.external_media_id, media.kind,
                  media.mime_type, media.filename, media.caption, media.storage_key,
                  media.download_attempts
           FROM message_media AS media
           JOIN messages
             ON messages.tenant_id = media.tenant_id
            AND messages.id = media.message_id
           WHERE media.tenant_id = $1
             AND messages.conversation_id = $2
             AND media.processing_status = 'PENDING'
             AND media.storage_status <> 'DELETED'
             AND (
               media.download_failed_at IS NULL
               OR (
                 media.download_attempts < $5
                 AND media.download_failed_at <= now() - ($6 * interval '1 millisecond')
               )
             )
             AND (
               media.processing_attempted_at IS NULL
               OR messages.received_at >= (
                 SELECT target.received_at - ($4 * interval '1 millisecond')
                 FROM messages AS target
                 WHERE target.tenant_id = $1
                   AND target.conversation_id = $2
                   AND target.external_message_id = $3
               )
             )
             AND messages.received_at <= (
               SELECT target.received_at
               FROM messages AS target
               WHERE target.tenant_id = $1
                 AND target.conversation_id = $2
                 AND target.external_message_id = $3
             )
           ORDER BY messages.sent_at, messages.received_at`,
          [
            job.tenantId,
            job.conversationId,
            job.latestExternalMessageId,
            BURST_WINDOW_MS,
            MEDIA_DOWNLOAD_MAX_ATTEMPTS,
            MEDIA_DOWNLOAD_RETRY_DELAY_MS,
          ],
        );
        return result.rows.map((row) => ({
          id: row.id,
          tenantId: job.tenantId,
          messageId: row.message_id,
          externalMediaId: row.external_media_id,
          kind: row.kind,
          mimeType: row.mime_type,
          filename: row.filename,
          caption: row.caption,
          storageKey: row.storage_key,
          downloadAttempts: row.download_attempts,
        }));
      });
    },

    async markMediaProcessingAttempted(input: {
      tenantId: string;
      mediaId: string;
    }): Promise<void> {
      await transactions.asWorker('sales', input.tenantId, async (client) => {
        await client.query(
          `UPDATE message_media
           SET processing_attempted_at = now(),
               download_attempts = download_attempts + 1,
               updated_at = now()
           WHERE tenant_id = $1
             AND id = $2
             AND processing_status = 'PENDING'`,
          [input.tenantId, input.mediaId],
        );
      });
    },

    /**
     * Registra a falha de download do provedor. A mídia sai do limbo: fica
     * `FAILED`, com o motivo legível e a contagem de tentativas que o retry usa.
     */
    async markMediaDownloadFailed(input: {
      tenantId: string;
      mediaId: string;
      reason: string;
    }): Promise<void> {
      await transactions.asWorker('sales', input.tenantId, async (client) => {
        await client.query(
          `UPDATE message_media
           SET storage_status = 'FAILED',
               download_failed_at = now(),
               download_error = $3,
               processing_attempted_at = now(),
               updated_at = now()
           WHERE tenant_id = $1
             AND id = $2
             AND processing_status = 'PENDING'`,
          [input.tenantId, input.mediaId, input.reason.slice(0, 500)],
        );
      });
    },

    async markMediaStored(input: {
      tenantId: string;
      mediaId: string;
      mimeType: string;
      sha256: string | null;
    }): Promise<void> {
      await transactions.asWorker('sales', input.tenantId, async (client) => {
        await client.query(
          `UPDATE message_media
           SET mime_type = $3,
               source_sha256 = COALESCE(source_sha256, $4),
               storage_status = 'STORED',
               stored_at = COALESCE(stored_at, now()),
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [input.tenantId, input.mediaId, input.mimeType, input.sha256],
        );
      });
    },

    async markMediaProcessed(input: {
      tenantId: string;
      mediaId: string;
      transcript: string | null;
      observation: MediaObservation | null;
    }): Promise<void> {
      await transactions.asWorker('sales', input.tenantId, async (client) => {
        await client.query(
          `UPDATE message_media
           SET transcript = $3,
               observation = $4::jsonb,
               processing_status = 'PROCESSED',
               processed_at = now(),
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND storage_status = 'STORED'`,
          [
            input.tenantId,
            input.mediaId,
            input.transcript,
            input.observation ? JSON.stringify(input.observation) : null,
          ],
        );
      });
    },

    async listExpiredRawMedia(
      limit = 100,
    ): Promise<Array<{ id: string; tenantId: string; key: string }>> {
      return transactions.asWorker('media', null, async (client) => {
        const result = await client.query<{ id: string; tenant_id: string; storage_key: string }>(
          `SELECT media.id, media.tenant_id, media.storage_key
           FROM message_media AS media
           JOIN messages
             ON messages.tenant_id = media.tenant_id
            AND messages.id = media.message_id
           LEFT JOIN LATERAL (
             SELECT candidate.result, candidate.won_at, candidate.lost_at
             FROM opportunities AS candidate
             WHERE candidate.tenant_id = messages.tenant_id
               AND candidate.conversation_id = messages.conversation_id
             ORDER BY
               CASE WHEN candidate.started_at <= messages.received_at THEN 0 ELSE 1 END,
               CASE WHEN candidate.started_at <= messages.received_at THEN candidate.started_at END DESC,
               CASE WHEN candidate.started_at > messages.received_at THEN candidate.started_at END ASC
             LIMIT 1
           ) AS opportunity ON true
           WHERE media.storage_status = 'STORED'
             AND (
               media.raw_delete_requested_at IS NOT NULL
               OR (
                 opportunity.result IS NOT NULL
                 AND CASE
                   WHEN opportunity.result = 'WON' THEN opportunity.won_at
                   ELSE opportunity.lost_at
                 END <= now() - interval '30 days'
               )
             )
           ORDER BY media.created_at
           LIMIT $1`,
          [limit],
        );
        return result.rows.map((row) => ({
          id: row.id,
          tenantId: row.tenant_id,
          key: row.storage_key,
        }));
      });
    },

    async markRawMediaDeleted(tenantId: string, mediaId: string): Promise<void> {
      await transactions.asWorker('media', tenantId, async (client) => {
        await client.query(
          `UPDATE message_media
           SET storage_status = 'DELETED', raw_deleted_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND storage_status = 'STORED'`,
          [tenantId, mediaId],
        );
      });
    },
  };
}
