import {
  createHash,
  randomUUID,
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
} from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readBackupState, writeBackupState, type BackupState } from './backup-health.js';

export const BACKUP_PREFIX = 'pulso-ops-backups/v1/';
export const BACKUP_MAX_BYTES = 512 * 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;
export type BackupVersion = { key: string; versionId: string; lastModified: Date };
export interface BackupStore {
  put(key: string, file: string, metadata: Record<string, string>): Promise<{ versionId: string }>;
  head(
    key: string,
    versionId: string,
  ): Promise<{ bytes: number; metadata: Record<string, string> }>;
  hash(key: string, versionId: string): Promise<string>;
  versions(): AsyncIterable<BackupVersion>;
  remove(key: string, versionId: string): Promise<void>;
}
export class BackupError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'BackupError';
  }
}
export async function fileSha256(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function keyDate(key: string): number | null {
  const m =
    /^pulso-ops-backups\/v1\/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.tar\.gpg$/.exec(
      key,
    );
  if (!m) return null;
  const iso = m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + '.000Z';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) && date.toISOString() === iso ? date.getTime() : null;
}
export async function publishVerifiedBackup(input: {
  file: string;
  stateFile: string;
  store: BackupStore;
  now: Date;
  sourceCommit: string;
  signingKey: string;
}): Promise<{ key: string; versionId: string; sha256: string; bytes: number; pruned: number }> {
  const { file, stateFile, store, now, sourceCommit, signingKey } = input;
  if (resolve(file) === resolve(stateFile) || !/^[0-9a-f]{40}$/.test(sourceCommit))
    throw new BackupError('BACKUP_CONFIGURATION');
  let previous: BackupState | null = null;
  try {
    previous = await readBackupState(stateFile);
  } catch {
    /* A verified fresh copy repairs missing state. */
  }
  let current: BackupState = {
    version: 1,
    status: 'running',
    lastAttemptAt: now.toISOString(),
    ...(previous?.lastSuccessAt ? { lastSuccessAt: previous.lastSuccessAt } : {}),
    ...(previous?.artifactKey ? { artifactKey: previous.artifactKey } : {}),
    ...(previous?.artifactVersion ? { artifactVersion: previous.artifactVersion } : {}),
  };
  await writeBackupState(stateFile, current);
  try {
    const bytes = (await stat(file)).size;
    if (bytes <= 0 || bytes > BACKUP_MAX_BYTES) throw new BackupError('BACKUP_SIZE_LIMIT');
    const sha256 = await fileSha256(file);
    const stamp = now
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}Z$/, 'Z');
    const key = BACKUP_PREFIX + stamp + '-' + randomUUID() + '.tar.gpg';
    const privateKey = createPrivateKey(signingKey);
    if (privateKey.asymmetricKeyType !== 'ed25519') throw new BackupError('BACKUP_SIGNING_KEY');
    const publicKey = createPublicKey(privateKey);
    const signer = createHash('sha256')
      .update(publicKey.export({ type: 'spki', format: 'der' }))
      .digest('hex');
    const metadata = {
      sha256,
      managedby: 'pulso-backup-v1',
      createdat: now.toISOString(),
      sourcecommit: sourceCommit,
      signer,
      signature: sign(
        null,
        signaturePayload(key, sha256, bytes, sourceCommit),
        privateKey,
      ).toString('base64'),
    };
    const uploaded = await store.put(key, file, metadata);
    if (!uploaded.versionId) throw new BackupError('UPLOAD_VERSION_MISSING');
    const remote = await store.head(key, uploaded.versionId);
    if (
      remote.bytes !== bytes ||
      remote.metadata.sha256 !== sha256 ||
      remote.metadata.managedby !== 'pulso-backup-v1'
    )
      throw new BackupError('UPLOAD_INTEGRITY');
    if (
      !verifyBackupMetadata(
        key,
        remote,
        publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      )
    )
      throw new BackupError('UPLOAD_INTEGRITY');
    if ((await store.hash(key, uploaded.versionId)) !== sha256)
      throw new BackupError('UPLOAD_INTEGRITY');

    // From this point the newly uploaded version is recoverable even if pruning fails.
    current = {
      version: 1,
      status: 'running',
      lastAttemptAt: now.toISOString(),
      lastSuccessAt: now.toISOString(),
      artifactKey: key,
      artifactVersion: uploaded.versionId,
      sha256,
      bytes,
      sourceCommit,
    };
    await writeBackupState(stateFile, current);
    let pruned = 0;
    const cutoff = now.getTime() - 7 * DAY;
    const seen = new Set<string>();
    try {
      for await (const version of store.versions()) {
        const timestamp = keyDate(version.key);
        const identity = version.key + '\0' + version.versionId;
        if (seen.has(identity)) continue;
        seen.add(identity);
        if (seen.size > 10000) throw new BackupError('RETENTION_SCAN_LIMIT');
        if (
          timestamp === null ||
          timestamp >= cutoff ||
          version.key === key ||
          !version.versionId ||
          !Number.isFinite(version.lastModified.getTime()) ||
          version.lastModified.getTime() >= cutoff
        )
          continue;
        const old = await store.head(version.key, version.versionId);
        if (old.metadata.managedby !== 'pulso-backup-v1') continue;
        await store.remove(version.key, version.versionId);
        pruned++;
      }
    } catch {
      throw new BackupError('RETENTION_FAILED');
    }
    await writeBackupState(stateFile, { ...current, status: 'ok' });
    return { key, versionId: uploaded.versionId, sha256, bytes, pruned };
  } catch (error) {
    const code = error instanceof BackupError ? error.code : 'BACKUP_FAILED';
    await writeBackupState(stateFile, { ...current, status: 'failed', errorCode: code });
    throw new BackupError(code);
  }
}

function signaturePayload(key: string, sha256: string, bytes: number, commit: string) {
  return Buffer.from(['pulso-backup-v1', key, sha256, String(bytes), commit].join('\n'));
}
export function verifyBackupMetadata(
  key: string,
  head: { bytes: number; metadata: Record<string, string> },
  pinnedPublicKey: string,
): boolean {
  try {
    const m = head.metadata;
    if (
      keyDate(key) === null ||
      !Number.isInteger(head.bytes) ||
      head.bytes <= 0 ||
      head.bytes > BACKUP_MAX_BYTES ||
      m.managedby !== 'pulso-backup-v1' ||
      !/^[0-9a-f]{64}$/.test(m.sha256 ?? '') ||
      !/^[0-9a-f]{40}$/.test(m.sourcecommit ?? '')
    )
      return false;
    const publicKey = createPublicKey(pinnedPublicKey);
    if (publicKey.asymmetricKeyType !== 'ed25519') return false;
    const signer = createHash('sha256')
      .update(publicKey.export({ type: 'spki', format: 'der' }))
      .digest('hex');
    if (m.signer !== signer) return false;
    const signature = Buffer.from(m.signature ?? '', 'base64');
    if (signature.length !== 64 || signature.toString('base64') !== m.signature) return false;
    return verify(
      null,
      signaturePayload(key, m.sha256!, head.bytes, m.sourcecommit!),
      publicKey,
      signature,
    );
  } catch {
    return false;
  }
}
