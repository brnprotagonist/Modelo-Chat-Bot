import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  publishVerifiedBackup,
  verifyBackupMetadata,
  type BackupStore,
} from '../src/ops/backup.js';
import { backupHealth } from '../src/ops/backup-health.js';

const now = new Date('2026-11-09T06:15:00.000Z');
const prefix = 'pulso-ops-backups/v1/';
const oldKey = prefix + '20261001T061500Z-11111111-1111-4111-8111-111111111111.tar.gpg';
const recentKey = prefix + '20261108T061500Z-22222222-2222-4222-8222-222222222222.tar.gpg';
const unknownKey = prefix + '20261001T061500Z-33333333-3333-4333-8333-333333333333.tar.gpg';
const foreignKey = 'customer/20261001T061500Z-44444444-4444-4444-8444-444444444444.tar.gpg';
const signingKeys = generateKeyPairSync('ed25519');
const signingKey = signingKeys.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const verifyKey = signingKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const previousSuccess = '2026-11-08T06:15:00.000Z';
let dir: string;
let file: string;
let stateFile: string;
const bytes = Buffer.from('ciphertext fixture; GPG is verified in the operational restore drill');
const digest = createHash('sha256').update(bytes).digest('hex');

function storage() {
  let uploaded: { key: string; metadata: Record<string, string> } | null = null;
  const store: BackupStore = {
    put: vi.fn(async (key, _file, metadata) => {
      uploaded = { key, metadata };
      return { versionId: 'v-new' };
    }),
    head: vi.fn(async (key) => {
      if (uploaded && key === uploaded.key)
        return { bytes: bytes.length, metadata: uploaded.metadata };
      return {
        bytes: 20,
        metadata: key === unknownKey ? {} : { managedby: 'pulso-backup-v1' },
      };
    }),
    hash: vi.fn(async () => digest),
    async *versions() {
      for (const key of [oldKey, recentKey, unknownKey, foreignKey]) {
        yield { key, versionId: 'v-' + key, lastModified: new Date('2026-10-01T06:15:00Z') };
      }
    },
    remove: vi.fn(async () => {}),
  };
  return store;
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'pulso-backup-test-'));
  expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));
  file = join(dir, 'snapshot.tar.gpg');
  stateFile = join(dir, 'status.json');
  await writeFile(file, bytes);
  await writeFile(
    stateFile,
    JSON.stringify({ version: 1, status: 'ok', lastSuccessAt: previousSuccess }),
  );
});
afterEach(async () => {
  expect(dirname(resolve(dir))).toBe(resolve(tmpdir()));
  await rm(dir, { recursive: true, force: true });
});
const publish = (store: BackupStore) =>
  publishVerifiedBackup({
    file,
    stateFile,
    store,
    now,
    sourceCommit: 'a'.repeat(40),
    signingKey,
  });

describe('verified encrypted backup publication', () => {
  it('confirms bytes and remote hash before success and prunes only managed old exact versions', async () => {
    const store = storage();
    const result = await publish(store);
    expect(result.sha256).toBe(digest);
    expect(result.key).toMatch(/^pulso-ops-backups\/v1\/20261109T061500Z-[0-9a-f-]+\.tar\.gpg$/);
    expect(store.hash).toHaveBeenCalledWith(result.key, 'v-new');
    expect(store.remove).toHaveBeenCalledTimes(1);
    expect(store.remove).toHaveBeenCalledWith(oldKey, 'v-' + oldKey);
    expect(store.head).not.toHaveBeenCalledWith(foreignKey, expect.anything());
    const state = JSON.parse(await readFile(stateFile, 'utf8'));
    expect(state.status).toBe('ok');
    expect(state.lastSuccessAt).toBe(now.toISOString());
    expect(state.artifactKey).toBe(result.key);
  });

  it('rejects a corrupt remote object and preserves the prior recoverable success without pruning', async () => {
    const store = storage();
    store.hash = vi.fn(async () => '0'.repeat(64));
    await expect(publish(store)).rejects.toThrow(/integrity/i);
    expect(store.remove).not.toHaveBeenCalled();
    const state = JSON.parse(await readFile(stateFile, 'utf8'));
    expect(state.status).toBe('failed');
    expect(state.lastSuccessAt).toBe(previousSuccess);
    expect(state.errorCode).toBe('UPLOAD_INTEGRITY');
  });

  it('rejects mismatched HEAD size before GET or pruning', async () => {
    const store = storage();
    store.head = vi.fn(async () => ({
      bytes: 1,
      metadata: { sha256: digest, managedby: 'pulso-backup-v1' },
    }));
    await expect(publish(store)).rejects.toThrow(/integrity/i);
    expect(store.hash).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(stateFile, 'utf8')).status).toBe('failed');
  });

  it('keeps provider exception details and credentials out of the public status', async () => {
    const store = storage();
    store.put = vi.fn(async () => {
      throw new Error('postgres://secret-password@example.invalid private-provider-secret');
    });
    await expect(publish(store)).rejects.toThrow();
    const text = await readFile(stateFile, 'utf8');
    expect(JSON.parse(text).status).toBe('failed');
    expect(text).not.toContain('secret-password');
    expect(text).not.toContain('private-provider-secret');
    expect(store.remove).not.toHaveBeenCalled();
  });

  it('requires an exact uploaded version before trusting the object or deleting anything', async () => {
    const store = storage();
    store.put = vi.fn(async () => ({ versionId: '' }));
    await expect(publish(store)).rejects.toThrow();
    expect(store.head).not.toHaveBeenCalled();
    expect(store.remove).not.toHaveBeenCalled();
    expect(JSON.parse(await readFile(stateFile, 'utf8')).status).toBe('failed');
  });

  it('exposes a retention failure while retaining reference to the newly verified copy', async () => {
    const store = storage();
    store.remove = vi.fn(async () => {
      throw new Error('retention denied');
    });
    await expect(publish(store)).rejects.toThrow();
    const state = JSON.parse(await readFile(stateFile, 'utf8'));
    expect(state.status).toBe('failed');
    expect(state.lastSuccessAt).toBe(now.toISOString());
    expect(state.artifactKey).toMatch(/^pulso-ops-backups\/v1\//);
    expect(state.errorCode).toBe('RETENTION_FAILED');
  });
});

describe('backup freshness signal', () => {
  it.each([
    ['fresh', { version: 1, status: 'ok', lastSuccessAt: previousSuccess }, 'ok'],
    ['failed', { version: 1, status: 'failed', lastSuccessAt: previousSuccess }, 'failed'],
    [
      'running with usable copy',
      { version: 1, status: 'running', lastSuccessAt: previousSuccess },
      'ok',
    ],
    ['first attempt running', { version: 1, status: 'running' }, 'missing'],
    ['expired copy', { version: 1, status: 'ok', lastSuccessAt: '2026-11-07T00:00:00Z' }, 'stale'],
    [
      'future clock',
      { version: 1, status: 'ok', lastSuccessAt: '2030-01-01T00:00:00Z' },
      'invalid',
    ],
  ])(
    '%s is reported without exposing snapshot/configuration fields',
    async (_name, state, expected) => {
      await writeFile(stateFile, JSON.stringify(state));
      expect(await backupHealth(stateFile, now)).toBe(expected);
    },
  );
  it('reports missing and malformed state as degraded', async () => {
    expect(await backupHealth(join(dir, 'missing.json'), now)).toBe('missing');
    await writeFile(stateFile, '{not-json');
    expect(await backupHealth(stateFile, now)).toBe('invalid');
  });
});

describe('backup origin authentication', () => {
  it('refuses altered signing metadata even when uploaded bytes and checksum match', async () => {
    const store = storage();
    const head = store.head;
    store.head = vi.fn(async (key, versionId) => {
      const result = await head(key, versionId);
      return { ...result, metadata: { ...result.metadata, signature: 'tampered' } };
    });
    await expect(publish(store)).rejects.toThrow(/integrity/i);
    expect(store.remove).not.toHaveBeenCalled();
  });
  it('accepts the pinned signer and rejects replacement objects, identities and metadata', () => {
    const key = recentKey;
    const sourcecommit = 'a'.repeat(40);
    const signer = createHash('sha256')
      .update(signingKeys.publicKey.export({ type: 'spki', format: 'der' }))
      .digest('hex');
    const payload = Buffer.from(
      ['pulso-backup-v1', key, digest, String(bytes.length), sourcecommit].join('\n'),
    );
    const metadata = {
      managedby: 'pulso-backup-v1',
      sha256: digest,
      sourcecommit,
      signer,
      signature: sign(null, payload, signingKeys.privateKey).toString('base64'),
    };
    const head = { bytes: bytes.length, metadata };
    expect(verifyBackupMetadata(key, head, verifyKey)).toBe(true);
    expect(verifyBackupMetadata(oldKey, head, verifyKey)).toBe(false);
    expect(
      verifyBackupMetadata(
        key,
        { ...head, metadata: { ...metadata, sourcecommit: 'b'.repeat(40) } },
        verifyKey,
      ),
    ).toBe(false);
    const other = generateKeyPairSync('ed25519')
      .publicKey.export({ type: 'spki', format: 'pem' })
      .toString();
    expect(verifyBackupMetadata(key, head, other)).toBe(false);
  });
});
