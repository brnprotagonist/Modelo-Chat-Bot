import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Pool } from 'pg';

const sourceValue = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const targetValue = process.env.BACKUP_RESTORE_TARGET_DATABASE_URL;
if (!sourceValue) throw new Error('DATABASE_URL or TEST_DATABASE_URL is required');
if (!targetValue) throw new Error('BACKUP_RESTORE_TARGET_DATABASE_URL is required');

const source = new URL(sourceValue);
const target = new URL(targetValue);
if (
  source.hostname === target.hostname &&
  (source.port || '5432') === (target.port || '5432') &&
  decodeURIComponent(source.pathname) === decodeURIComponent(target.pathname)
) {
  throw new Error('backup restore target must be different from the source database');
}
const dockerImage = process.env.BACKUP_RESTORE_DOCKER_IMAGE;
const reportPath =
  process.env.BACKUP_RESTORE_REPORT_PATH ?? 'test-results/backup-restore-drill.json';
let tempDir = '';

function pgEnv(url: URL) {
  const sslmode = url.searchParams.get('sslmode');
  const sslRootCert =
    process.env.PGSSLROOTCERT ??
    (sslmode === 'verify-full' || sslmode === 'verify-ca' ? 'system' : undefined);
  return {
    ...process.env,
    PGPASSWORD: decodeURIComponent(url.password),
    ...(sslmode ? { PGSSLMODE: sslmode } : {}),
    ...(sslRootCert ? { PGSSLROOTCERT: sslRootCert } : {}),
  };
}

function pgArgs(url: URL) {
  return [
    '-h',
    url.hostname,
    '-p',
    url.port || '5432',
    '-U',
    decodeURIComponent(url.username),
    '-d',
    decodeURIComponent(url.pathname.replace(/^\//, '')),
  ];
}

function runPg(tool: 'pg_dump' | 'pg_restore', url: URL, extra: string[]) {
  const env = pgEnv(url);
  const result = dockerImage
    ? spawnSync(
        'docker',
        [
          'run',
          '--rm',
          '--network',
          'host',
          '--env',
          'PGPASSWORD',
          ...(url.searchParams.get('sslmode') ? ['--env', 'PGSSLMODE'] : []),
          ...(env.PGSSLROOTCERT ? ['--env', 'PGSSLROOTCERT'] : []),
          '-v',
          `${tempDir}:/backup`,
          dockerImage,
          tool,
          ...pgArgs(url),
          ...extra,
        ],
        { encoding: 'utf8', env },
      )
    : spawnSync(tool, [...pgArgs(url), ...extra], { encoding: 'utf8', env });
  if (result.status !== 0) throw new Error(`${tool} failed: ${result.stderr.trim()}`);
}

async function tableCounts(url: string) {
  const pool = new Pool({ connectionString: url });
  try {
    const tables = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
       ORDER BY table_name`,
    );
    const counts: Record<string, number> = {};
    for (const { table_name: table } of tables.rows) {
      if (!/^[a-z0-9_]+$/.test(table)) throw new Error(`unexpected table name: ${table}`);
      const result = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM "${table}"`,
      );
      counts[table] = Number(result.rows[0]!.count);
    }
    return counts;
  } finally {
    await pool.end();
  }
}

const targetBefore = await tableCounts(target.toString());
if (Object.keys(targetBefore).length !== 0) {
  throw new Error('backup restore target must be an empty disposable database');
}

tempDir = await mkdtemp(join(tmpdir(), 'pulso-backup-drill-'));
try {
  const hostDump = join(tempDir, 'backup.dump');
  const dumpPath = dockerImage ? '/backup/backup.dump' : hostDump;
  runPg('pg_dump', source, ['--format=custom', '--file', dumpPath]);
  runPg('pg_restore', target, ['--no-owner', '--no-privileges', dumpPath]);

  const [sourceCounts, restoredCounts] = await Promise.all([
    tableCounts(source.toString()),
    tableCounts(target.toString()),
  ]);
  if (JSON.stringify(sourceCounts) !== JSON.stringify(restoredCounts)) {
    throw new Error('restored table counts do not match source');
  }

  const report = {
    status: 'passed',
    executedAt: new Date().toISOString(),
    environment: process.env.CONTROLLED_ENVIRONMENT_NAME ?? (process.env.CI ? 'ci' : 'controlled'),
    tablesVerified: Object.keys(sourceCounts).length,
    migrationsVerified: sourceCounts.schema_migrations ?? 0,
    commit: process.env.GITHUB_SHA ?? null,
    runId: process.env.GITHUB_RUN_ID ?? null,
  };
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(
    `backup-restore-drill: passed; ${report.tablesVerified} tables verified; report=${reportPath}`,
  );
} finally {
  await rm(tempDir, { recursive: true, force: true });
}
