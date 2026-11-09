import { open, readFile, rename, stat, unlink, mkdir, chmod } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const BACKUP_MAX_AGE_MS = 26 * 60 * 60 * 1000;
const stateSchema = z
  .object({
    version: z.literal(1),
    status: z.enum(['ok', 'failed', 'running']),
    lastSuccessAt: z.iso.datetime({ offset: true }).optional(),
    lastAttemptAt: z.iso.datetime({ offset: true }).optional(),
    artifactKey: z.string().max(256).optional(),
    artifactVersion: z.string().max(1024).optional(),
    sha256: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    bytes: z.number().int().nonnegative().optional(),
    sourceCommit: z
      .string()
      .regex(/^[0-9a-f]{40}$/)
      .optional(),
    errorCode: z
      .string()
      .regex(/^[A-Z0-9_]{1,80}$/)
      .optional(),
  })
  .strict();
export type BackupState = z.infer<typeof stateSchema>;
export type BackupHealth = 'ok' | 'missing' | 'failed' | 'stale' | 'invalid';

export async function readBackupState(file: string): Promise<BackupState> {
  if ((await stat(file)).size > 8192) throw new Error('BACKUP_STATE_INVALID');
  return stateSchema.parse(JSON.parse(await readFile(file, 'utf8')));
}
export async function writeBackupState(file: string, state: BackupState) {
  const content = JSON.stringify(stateSchema.parse(state)) + '\n';
  await mkdir(dirname(file), { recursive: true, mode: 0o755 });
  const temporary = join(dirname(file), '.' + basename(file) + '.' + randomUUID());
  try {
    const handle = await open(temporary, 'wx', 0o644);
    try {
      await handle.writeFile(content);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await chmod(temporary, 0o644);
    await rename(temporary, file);
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
export async function backupHealth(file: string, now = new Date()): Promise<BackupHealth> {
  let state: BackupState;
  try {
    state = await readBackupState(file);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'invalid';
  }
  if (state.status === 'failed') return 'failed';
  if (!state.lastSuccessAt) return 'missing';
  const age = now.getTime() - Date.parse(state.lastSuccessAt);
  if (!Number.isFinite(age) || age < -5 * 60 * 1000) return 'invalid';
  return age > BACKUP_MAX_AGE_MS ? 'stale' : 'ok';
}
