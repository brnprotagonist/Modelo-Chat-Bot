import type {
  ClaimedSalesJob,
  MediaObservation,
  MediaWorkItem,
  createDatabase,
} from '@pulso/database';

type Database = ReturnType<typeof createDatabase>;

export type MediaExternalAdapters = {
  downloadWhatsAppMedia(
    input: {
      mediaId: string;
      phoneNumberId: string;
    },
    accessToken?: string,
  ): Promise<{ bytes: Buffer; mimeType: string; sha256: string | null }>;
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
  transcribeAudio(input: {
    bytes: Buffer;
    mimeType: string;
    filename: string | null;
  }): Promise<string>;
  interpretMedia(input: {
    kind: 'IMAGE' | 'DOCUMENT';
    bytes: Buffer;
    mimeType: string;
    filename: string | null;
  }): Promise<MediaObservation>;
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
  const downloaded = await adapters.downloadWhatsAppMedia({
    mediaId: media.externalMediaId,
    phoneNumberId: job.phoneNumberId,
  });
  await adapters.storeRawMedia({
    tenantId: job.tenantId,
    key: media.storageKey,
    bytes: downloaded.bytes,
    mimeType: downloaded.mimeType,
  });
  await database.markMediaStored({
    tenantId: job.tenantId,
    mediaId: media.id,
    mimeType: downloaded.mimeType,
    sha256: downloaded.sha256,
  });

  if (media.kind === 'AUDIO') {
    const transcript = await adapters.transcribeAudio({
      bytes: downloaded.bytes,
      mimeType: downloaded.mimeType,
      filename: media.filename,
    });
    await database.markMediaProcessed({
      tenantId: job.tenantId,
      mediaId: media.id,
      transcript,
      observation: null,
    });
    return;
  }

  const observation = await adapters.interpretMedia({
    kind: media.kind,
    bytes: downloaded.bytes,
    mimeType: downloaded.mimeType,
    filename: media.filename,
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
): Promise<void> {
  const pending = await database.listPendingMediaForSalesJob(job);
  if (pending.length === 0) return;
  if (!adapters) throw new Error('Media adapters are unavailable for an incoming media message');
  for (const media of pending) await processOneMedia(database, adapters, job, media);
}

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

  const timer = setInterval(() => void tick(), 60_000);
  timer.unref();
  void tick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await activeTick;
    },
  };
}
