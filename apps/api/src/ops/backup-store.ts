import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { createReadStream } from 'node:fs';
import { open, stat, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import {
  BACKUP_PREFIX,
  BACKUP_MAX_BYTES,
  BackupError,
  verifyBackupMetadata,
  type BackupStore,
} from './backup.js';

export type BackupStorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
};
export function createBackupStore(config: BackupStorageConfig) {
  if (new URL(config.endpoint).protocol !== 'https:')
    throw new BackupError('STORAGE_CONFIGURATION');
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const bucket = config.bucket;
  const head = async (key: string, versionId: string) => {
    const result = await client.send(
      new HeadObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId }),
    );
    return { bytes: result.ContentLength ?? -1, metadata: result.Metadata ?? {} };
  };
  const body = async (key: string, versionId: string) => {
    const result = await client.send(
      new GetObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId }),
    );
    if (!result.Body) throw new BackupError('DOWNLOAD_EMPTY');
    return result.Body as AsyncIterable<Uint8Array>;
  };
  const store: BackupStore = {
    async put(key, file, metadata) {
      const stream = createReadStream(file);
      try {
        const result = await client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: stream,
            ContentLength: (await stat(file)).size,
            ContentType: 'application/pgp-encrypted',
            Metadata: metadata,
          }),
        );
        return { versionId: result.VersionId ?? '' };
      } finally {
        stream.destroy();
      }
    },
    head,
    async hash(key, versionId) {
      const hash = createHash('sha256');
      let bytes = 0;
      for await (const chunk of await body(key, versionId)) {
        bytes += chunk.byteLength;
        if (bytes > BACKUP_MAX_BYTES) throw new BackupError('DOWNLOAD_SIZE_LIMIT');
        hash.update(chunk);
      }
      return hash.digest('hex');
    },
    async *versions() {
      let keyMarker: string | undefined, versionMarker: string | undefined;
      const seen = new Set<string>();
      for (let page = 0; page < 100; page++) {
        const result = await client.send(
          new ListObjectVersionsCommand({
            Bucket: bucket,
            Prefix: BACKUP_PREFIX,
            ...(keyMarker ? { KeyMarker: keyMarker } : {}),
            ...(versionMarker ? { VersionIdMarker: versionMarker } : {}),
          }),
        );
        // This routine deletes exact versions and never creates delete markers.
        // Unknown markers and objects outside its namespace are left untouched.
        for (const item of result.Versions ?? []) {
          if (item.Key && item.VersionId && item.LastModified)
            yield { key: item.Key, versionId: item.VersionId, lastModified: item.LastModified };
        }
        if (!result.IsTruncated) return;
        keyMarker = result.NextKeyMarker;
        versionMarker = result.NextVersionIdMarker;
        const cursor = JSON.stringify([keyMarker, versionMarker]);
        if (!keyMarker || seen.has(cursor)) throw new BackupError('RETENTION_PAGINATION');
        seen.add(cursor);
      }
      throw new BackupError('RETENTION_SCAN_LIMIT');
    },
    async remove(key, versionId) {
      if (!key.startsWith(BACKUP_PREFIX) || !versionId) throw new BackupError('RETENTION_SCOPE');
      await client.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: key, VersionId: versionId }),
      );
    },
  };
  return {
    ...store,
    async download(key: string, versionId: string, file: string, pinnedPublicKey: string) {
      const info = await head(key, versionId);
      if (!verifyBackupMetadata(key, info, pinnedPublicKey))
        throw new BackupError('DOWNLOAD_SIGNATURE');
      let created = false;
      try {
        const handle = await open(file, 'wx', 0o600);
        created = true;
        const hash = createHash('sha256');
        let bytes = 0;
        try {
          for await (const chunk of await body(key, versionId)) {
            bytes += chunk.byteLength;
            if (bytes > info.bytes || bytes > BACKUP_MAX_BYTES)
              throw new BackupError('DOWNLOAD_SIZE_LIMIT');
            hash.update(chunk);
            await handle.writeFile(chunk);
          }
          await handle.sync();
        } finally {
          await handle.close();
        }
        if (bytes !== info.bytes || hash.digest('hex') !== info.metadata.sha256)
          throw new BackupError('DOWNLOAD_INTEGRITY');
        return { key, versionId, bytes, sha256: info.metadata.sha256 };
      } catch (error) {
        if (created) await unlink(file).catch(() => {});
        throw error instanceof BackupError ? error : new BackupError('DOWNLOAD_FAILED');
      }
    },
    close() {
      client.destroy();
    },
  };
}
