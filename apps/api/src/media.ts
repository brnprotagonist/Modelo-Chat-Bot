import { runMeteredAiCall, type AiUsageReporter } from './ai-usage.js';
import { createIdleWorkerScheduler, untilNextRecoverySlot } from './idle-worker-scheduler.js';
import type {
  ClaimedSalesJob,
  MediaObservation,
  MediaWorkItem,
  createDatabase,
} from '@pulso/database';

type Database = ReturnType<typeof createDatabase>;

export type MediaExternalAdapters = {
  transcriptionModel?: string;
  interpretationModel?: string;
  downloadWhatsAppMedia(input: {
    mediaId: string;
    phoneNumberId: string;
  }): Promise<{ bytes: Buffer; mimeType: string; sha256: string | null }>;
  storeRawMedia(input: {
    tenantId: string;
    key: string;
    bytes: Buffer;
    mimeType: string;
  }): Promise<void>;
  deleteRawMedia(input: { tenantId: string; key: string }): Promise<void>;
  readRawMedia?(input: {
    tenantId: string;
    key: string;
  }): Promise<{ body: AsyncIterable<Uint8Array>; contentLength: number | null }>;
  transcribeAudio(
    input: {
      bytes: Buffer;
      mimeType: string;
      filename: string | null;
    },
    reportUsage?: AiUsageReporter,
  ): Promise<string>;
  interpretMedia(
    input: {
      kind: 'IMAGE' | 'DOCUMENT';
      bytes: Buffer;
      mimeType: string;
      filename: string | null;
    },
    reportUsage?: AiUsageReporter,
  ): Promise<MediaObservation>;
};

async function processOneMedia(
  database: Database,
  adapters: MediaExternalAdapters,
  job: ClaimedSalesJob,
  media: MediaWorkItem,
): Promise<void> {
  await database.markMediaProcessingAttempted({
    tenantId: job.tenantId,
    mediaId: media.id,
  });
  let downloaded: Awaited<ReturnType<MediaExternalAdapters['downloadWhatsAppMedia']>>;
  try {
    downloaded = await adapters.downloadWhatsAppMedia({
      mediaId: media.externalMediaId,
      phoneNumberId: job.phoneNumberId,
    });
    await adapters.storeRawMedia({
      tenantId: job.tenantId,
      key: media.storageKey,
      bytes: downloaded.bytes,
      mimeType: downloaded.mimeType,
    });
  } catch (error) {
    // Arquivo que a Meta/Kapso não entrega sai do PENDING para sempre: fica
    // FAILED, com motivo e contagem de tentativas, e o painel avisa em português
    // que não foi possível baixar. A conversa segue: a falha da mídia não pode
    // calar a resposta ao cliente.
    const reason = error instanceof Error ? error.message : 'media download failed';
    await database.markMediaDownloadFailed({
      tenantId: job.tenantId,
      mediaId: media.id,
      reason,
    });
    console.error(
      'whatsapp media download failed:',
      JSON.stringify({
        tenantId: job.tenantId,
        mediaId: media.id,
        kind: media.kind,
        attempt: media.downloadAttempts + 1,
        reason,
      }),
    );
    return;
  }
  await database.markMediaStored({
    tenantId: job.tenantId,
    mediaId: media.id,
    mimeType: downloaded.mimeType,
    sha256: downloaded.sha256,
  });

  if (media.kind === 'AUDIO') {
    const transcript = await runMeteredAiCall({
      database,
      tenantId: job.tenantId,
      source: 'MEDIA_TRANSCRIPTION',
      model: adapters.transcriptionModel ?? 'unreported:media-transcription',
      run: (reportUsage) =>
        adapters.transcribeAudio(
          {
            bytes: downloaded.bytes,
            mimeType: downloaded.mimeType,
            filename: media.filename,
          },
          reportUsage,
        ),
    });
    await database.markMediaProcessed({
      tenantId: job.tenantId,
      mediaId: media.id,
      transcript,
      observation: null,
    });
    return;
  }

  const observation = await runMeteredAiCall({
    database,
    tenantId: job.tenantId,
    source: 'MEDIA_INTERPRETATION',
    model: adapters.interpretationModel ?? 'unreported:media-interpretation',
    run: (reportUsage) =>
      adapters.interpretMedia(
        {
          kind: media.kind as 'IMAGE' | 'DOCUMENT',
          bytes: downloaded.bytes,
          mimeType: downloaded.mimeType,
          filename: media.filename,
        },
        reportUsage,
      ),
  });
  await database.markMediaProcessed({
    tenantId: job.tenantId,
    mediaId: media.id,
    transcript: null,
    observation,
  });
}

export async function processPendingMediaForSalesJob(
  database: Database,
  adapters: MediaExternalAdapters | undefined,
  job: ClaimedSalesJob,
  /** Listagem já começada pelo worker, para não somar mais uma ida ao banco. */
  listed?: ReturnType<Database['listPendingMediaForSalesJob']>,
): Promise<number> {
  const pending = await (listed ?? database.listPendingMediaForSalesJob(job));
  if (pending.length === 0) return 0;
  if (!adapters) throw new Error('Media adapters are unavailable for an incoming media message');
  for (const media of pending) await processOneMedia(database, adapters, job, media);
  return pending.length;
}

/** Janela quente de 5 s: retenção não precisa acordar o Neon a cada segundo. */
export const MEDIA_RETENTION_WARM_POLL_MS = 5_000;

export function startMediaRetentionWorker(database: Database, adapters: MediaExternalAdapters) {
  let stopped = false;
  let activeTick: Promise<void> | null = null;

  async function tick() {
    if (stopped || activeTick) return;
    activeTick = (async () => {
      const expired = await database.listExpiredRawMedia();
      for (const media of expired) {
        await adapters.deleteRawMedia({ tenantId: media.tenantId, key: media.key });
        await database.markRawMediaDeleted(media.tenantId, media.id);
      }
    })()
      .catch((error: unknown) => {
        console.error(
          'media retention worker failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
      })
      .finally(() => {
        activeTick = null;
      });
    await activeTick;
  }

  let warmUntil = Date.now() + 60_000;
  const scheduler = createIdleWorkerScheduler(
    async () => {
      await tick();
      return Date.now() < warmUntil ? MEDIA_RETENTION_WARM_POLL_MS : untilNextRecoverySlot();
    },
    (error) => console.error('media retention schedule failed:', error),
  );

  return {
    wake() {
      warmUntil = Date.now() + 60_000;
      scheduler.wake();
    },
    async stop() {
      stopped = true;
      scheduler.stop();
      await activeTick;
    },
  };
}
