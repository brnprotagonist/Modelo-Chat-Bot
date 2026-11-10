import { readFile, writeFile, mkdir, mkdtemp, rm, chmod, realpath } from 'node:fs/promises';
import { dirname, join, resolve, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import { Pool } from 'pg';
import { createBackupStore } from './backup-store.js';
import { BackupError, fileSha256, publishVerifiedBackup } from './backup.js';
import {
  backupHealth,
  readBackupState,
  writeBackupState,
  type BackupState,
} from './backup-health.js';

const execute = promisify(execFile);
const absolute = z.string().min(1).refine(isAbsolute);
const configSchema = z
  .object({
    storage: z.object({
      endpoint: z.url(),
      region: z.string().min(1),
      bucket: z.string().min(1),
      accessKeyId: z.string().min(1),
      secretAccessKey: z.string().min(1),
    }),
    stateFile: absolute,
    verifyKeyFile: absolute,
    databaseUrl: z.string().optional(),
    gpgHome: absolute.optional(),
    recipient: z
      .string()
      .regex(/^[0-9A-F]{40,64}$/)
      .optional(),
    signingKeyFile: absolute.optional(),
    activeReleaseDirectory: absolute.optional(),
    recoveryFiles: z.record(z.string().regex(/^[a-z0-9][a-z0-9_.-]{0,63}$/), absolute).optional(),
  })
  .strict();
type BackupConfig = z.infer<typeof configSchema>;

async function command(program: string, args: string[], env?: NodeJS.ProcessEnv) {
  try {
    return (
      await execute(program, args, {
        encoding: 'utf8',
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
        ...(env ? { env } : {}),
      })
    ).stdout;
  } catch {
    throw new BackupError('BACKUP_SUBPROCESS');
  }
}
function directDatabaseUrl(value: string) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol))
    throw new BackupError('DATABASE_CONFIGURATION');
  if (url.hostname.endsWith('.neon.tech')) {
    url.hostname = url.hostname.replace('-pooler.', '.');
    url.searchParams.set('sslmode', 'verify-full');
  }
  return url;
}
async function snapshot(config: BackupConfig, work: string, createdAt: Date) {
  if (!config.databaseUrl || !config.activeReleaseDirectory)
    throw new BackupError('BACKUP_CONFIGURATION');
  const url = directDatabaseUrl(config.databaseUrl);
  const pool = new Pool({ connectionString: url.toString() });
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query('SET LOCAL row_security=off');
    const snapshotId = (await client.query<{ id: string }>('SELECT pg_export_snapshot() AS id'))
      .rows[0]!.id;
    const tables = (
      await client.query<{ name: string }>(
        "SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      )
    ).rows;
    const counts: Record<string, number> = {};
    const fingerprints: Record<string, { count: number; fingerprint: string }> = {};
    for (const table of tables) {
      if (!/^[a-z_][a-z0-9_]*$/.test(table.name)) throw new BackupError('TABLE_IDENTIFIER');
      counts[table.name] = Number(
        (await client.query('SELECT count(*)::text AS n FROM public."' + table.name + '"')).rows[0]
          .n,
      );
      if (
        [
          'assistant_profile_active',
          'assistant_profile_versions',
          'assistant_catalog_active',
          'assistant_catalog_versions',
        ].includes(table.name)
      ) {
        fingerprints[table.name] = (
          await client.query(
            "SELECT count(*)::int AS count,md5(COALESCE(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text)::text,'[]')) AS fingerprint FROM public.\"" +
              table.name +
              '" x',
          )
        ).rows[0];
      }
    }
    const migrations = (
      await client.query<{ version: string }>(
        'SELECT version FROM public.schema_migrations ORDER BY version',
      )
    ).rows.map((r) => r.version);
    const active = await realpath(config.activeReleaseDirectory);
    const sourceCommit = (await readFile(join(active, '.pulso-source-commit'), 'utf8')).trim();
    if (!/^[0-9a-f]{40}$/.test(sourceCommit)) throw new BackupError('RELEASE_PROVENANCE');
    const panelIndexSha256 = await fileSha256(join(active, 'apps/web/dist/index.html'));
    const dumpEnv = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      PGPASSWORD: decodeURIComponent(url.password),
      PGSSLMODE: url.searchParams.get('sslmode') ?? 'require',
      ...(url.searchParams.get('sslmode')?.startsWith('verify') ? { PGSSLROOTCERT: 'system' } : {}),
    };
    const user = process.getuid?.() ?? 0,
      group = process.getgid?.() ?? 0;
    await command(
      'docker',
      [
        'run',
        '--rm',
        '--network',
        'host',
        '--user',
        String(user) + ':' + String(group),
        '-e',
        'PGPASSWORD',
        '-e',
        'PGSSLMODE',
        ...(dumpEnv.PGSSLROOTCERT ? ['-e', 'PGSSLROOTCERT'] : []),
        '-v',
        work + ':/backup',
        'postgres:18-alpine',
        'pg_dump',
        '-h',
        url.hostname,
        '-p',
        url.port || '5432',
        '-U',
        decodeURIComponent(url.username),
        '-d',
        decodeURIComponent(url.pathname.slice(1)),
        '--format=custom',
        '--no-owner',
        '--no-privileges',
        '--snapshot=' + snapshotId,
        '--file=/backup/database.dump',
      ],
      dumpEnv,
    );
    await client.query('COMMIT');
    await chmod(join(work, 'database.dump'), 0o600);
    const manifest = {
      version: 1,
      createdAt: createdAt.toISOString(),
      sourceCommit,
      release: active.split('/').at(-1),
      panelIndexSha256,
      migrations,
      publicTableCounts: counts,
      publishedBusinessFingerprints: fingerprints,
      databaseDumpSha256: await fileSha256(join(work, 'database.dump')),
    };
    await writeFile(join(work, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {
      mode: 0o600,
    });
    return manifest;
  } finally {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
}
async function recoveryFiles(config: BackupConfig, work: string) {
  const files = config.recoveryFiles;
  if (!files || Object.keys(files).length === 0) throw new BackupError('RECOVERY_CONFIGURATION');
  const folder = join(work, 'config');
  await mkdir(folder, { mode: 0o700 });
  for (const [alias, file] of Object.entries(files)) {
    const target = await realpath(file);
    if (
      !['/etc/pulso/', '/home/ubuntu/.config/pulso/', '/home/ubuntu/.cloudflared/'].some((p) =>
        target.startsWith(p),
      )
    )
      throw new BackupError('RECOVERY_FILE_SCOPE');
    const bytes = await readFile(target);
    if (bytes.length > 1024 * 1024) throw new BackupError('RECOVERY_FILE_SIZE');
    await writeFile(join(folder, alias), bytes, { mode: 0o600 });
  }
}
async function encrypt(config: BackupConfig, work: string) {
  if (!config.gpgHome || !config.recipient) throw new BackupError('ENCRYPTION_CONFIGURATION');
  const keys = await command('gpg', [
    '--homedir',
    config.gpgHome,
    '--batch',
    '--with-colons',
    '--list-keys',
    config.recipient,
  ]);
  const primary = keys
    .split('\n')
    .find((line) => line.startsWith('fpr:'))
    ?.split(':')[9];
  if (primary !== config.recipient) throw new BackupError('ENCRYPTION_RECIPIENT');
  const secret = await command('gpg', [
    '--homedir',
    config.gpgHome,
    '--batch',
    '--with-colons',
    '--list-secret-keys',
  ]);
  if (secret.split('\n').some((line) => line.startsWith('sec:')))
    throw new BackupError('DECRYPTION_KEY_ON_HOST');
  await command('tar', [
    '-cf',
    join(work, 'bundle.tar'),
    '-C',
    work,
    'database.dump',
    'manifest.json',
    'config',
  ]);
  await chmod(join(work, 'bundle.tar'), 0o600);
  const file = join(work, 'snapshot.tar.gpg');
  await command('gpg', [
    '--homedir',
    config.gpgHome,
    '--batch',
    '--yes',
    '--trust-model',
    'always',
    '--recipient',
    config.recipient,
    '--output',
    file,
    '--encrypt',
    join(work, 'bundle.tar'),
  ]);
  await chmod(file, 0o600);
  return file;
}
async function failedState(file: string, code: string) {
  let previous: BackupState | null = null;
  try {
    previous = await readBackupState(file);
  } catch {
    /* missing state */
  }
  await writeBackupState(file, {
    ...previous,
    version: 1,
    status: 'failed',
    lastAttemptAt: new Date().toISOString(),
    errorCode: code,
  });
}
export async function runBackupCli(args: string[]) {
  const mode = args[0];
  if (!['create', 'check', 'download'].includes(mode ?? ''))
    throw new BackupError('BACKUP_COMMAND');
  const configFile = process.env.PULSO_BACKUP_CONFIG;
  if (!configFile || !isAbsolute(configFile)) throw new BackupError('BACKUP_CONFIGURATION');
  const config = configSchema.parse(JSON.parse(await readFile(configFile, 'utf8')));
  if (mode === 'check') {
    const status = await backupHealth(config.stateFile);
    console.log(JSON.stringify({ backup: status }));
    if (status !== 'ok') process.exitCode = 1;
    return;
  }
  const store = createBackupStore(config.storage);
  try {
    if (mode === 'download') {
      if (args.length !== 4 || !args[1] || !args[2] || !args[3] || !isAbsolute(args[3]))
        throw new BackupError('DOWNLOAD_CONFIGURATION');
      const result = await store.download(
        args[1],
        args[2],
        args[3],
        await readFile(config.verifyKeyFile, 'utf8'),
      );
      console.log(JSON.stringify({ status: 'downloaded', ...result }));
      return;
    }
    if (args.length !== 1 || !config.signingKeyFile) throw new BackupError('BACKUP_CONFIGURATION');
    const parent = resolve(dirname(config.stateFile), 'work');
    await mkdir(parent, { recursive: true, mode: 0o700 });
    await chmod(parent, 0o700);
    const work = await mkdtemp(join(parent, 'snapshot-'));
    if (!resolve(work).startsWith(parent + sep)) throw new BackupError('WORK_DIRECTORY');
    const now = new Date();
    try {
      let previous: BackupState | null = null;
      try {
        previous = await readBackupState(config.stateFile);
      } catch {
        /* no prior copy */
      }
      await writeBackupState(config.stateFile, {
        ...previous,
        version: 1,
        status: 'running',
        lastAttemptAt: now.toISOString(),
      });
      const manifest = await snapshot(config, work, now);
      await recoveryFiles(config, work);
      const file = await encrypt(config, work);
      const result = await publishVerifiedBackup({
        file,
        stateFile: config.stateFile,
        store,
        now,
        sourceCommit: manifest.sourceCommit,
        signingKey: await readFile(config.signingKeyFile, 'utf8'),
      });
      console.log(
        JSON.stringify({
          status: 'backed-up',
          ...result,
          migrations: manifest.migrations.length,
          publicTables: Object.keys(manifest.publicTableCounts).length,
          asOf: manifest.createdAt,
        }),
      );
    } catch (error) {
      // publishVerifiedBackup has already persisted its safe failure state.
      const code = error instanceof BackupError ? error.code : 'SNAPSHOT_FAILED';
      await failedState(config.stateFile, code);
      throw new BackupError(code);
    } finally {
      if (resolve(work).startsWith(parent + sep) && work !== parent)
        await rm(work, { recursive: true, force: true });
    }
  } finally {
    store.close();
  }
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runBackupCli(process.argv.slice(2)).catch((error) => {
    const code = error instanceof BackupError ? error.code : 'BACKUP_CONFIGURATION';
    console.error(JSON.stringify({ status: 'failed', code }));
    process.exitCode = 1;
  });
}
