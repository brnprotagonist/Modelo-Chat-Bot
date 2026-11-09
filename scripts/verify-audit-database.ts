/** Administrative migration and runtime-role proof. Private configuration is read only from disk. */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { migrate } from '@pulso/database';
import { assertRuntimeDatabaseRole } from '../packages/database/src/runtime-role.js';

const mode = process.argv[2];
if (!['clone', 'production', 'verify'].includes(mode ?? '')) throw Error('INVALID_MODE');
const configFile = process.env.PULSO_AUDIT_DATABASE_CONFIG;
if (!configFile?.startsWith('/')) throw Error('PRIVATE_CONFIGURATION_REQUIRED');
const config = JSON.parse(readFileSync(configFile, 'utf8')) as {
  databaseUrl: string;
  runtimeFile: string;
  manifestFile?: string;
  reportFile: string;
};
const target = new URL(config.databaseUrl);
if (mode === 'clone' && (target.hostname !== '127.0.0.1' || target.port !== '65439'))
  throw Error('CLONE_TARGET_REQUIRED');
if (target.hostname.endsWith('.neon.tech')) {
  target.hostname = target.hostname.replace('-pooler.', '.');
  target.searchParams.set('sslmode', 'verify-full');
}
const admin = new Pool({ connectionString: target.toString(), max: 1 });
const identity = createHash('sha256')
  .update(target.hostname + target.pathname)
  .digest('hex');
const role = 'pulso_runtime';
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
const report: Record<string, unknown> = { mode };
async function published() {
  const value: Record<string, unknown> = {};
  for (const table of [
    'assistant_profile_active',
    'assistant_profile_versions',
    'assistant_catalog_active',
    'assistant_catalog_versions',
  ]) {
    value[table] = (
      await admin.query(
        "SELECT count(*)::int AS count,md5(COALESCE(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text)::text,'[]')) AS fingerprint FROM public." +
          quote(table) +
          ' x',
      )
    ).rows[0];
  }
  return value;
}
async function denied(pool: Pool, sql: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    try {
      await client.query(sql);
      return false;
    } catch (error) {
      return (error as { code?: string }).code === '42501';
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}
try {
  const before = await published();
  if (config.manifestFile && mode === 'clone') {
    const manifest = JSON.parse(readFileSync(config.manifestFile, 'utf8'));
    const tables = (
      await admin.query(
        "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",
      )
    ).rows;
    if (tables.length !== Object.keys(manifest.publicTableCounts).length)
      throw Error('RESTORED_TABLE_SET');
    for (const { tablename } of tables) {
      const count = Number(
        (await admin.query('SELECT count(*) AS n FROM public.' + quote(tablename))).rows[0].n,
      );
      if (count !== manifest.publicTableCounts[tablename]) throw Error('RESTORED_ROW_COUNT');
    }
    const migrations = (
      await admin.query('SELECT version FROM schema_migrations ORDER BY version')
    ).rows.map((x) => x.version);
    if (
      JSON.stringify(migrations) !== JSON.stringify(manifest.migrations) ||
      JSON.stringify(before) !== JSON.stringify(manifest.publishedBusinessFingerprints)
    ) {
      // JSON object property order is irrelevant; compare each published table explicitly.
      for (const [table, fingerprint] of Object.entries(before)) {
        if (
          JSON.stringify(fingerprint) !==
          JSON.stringify(manifest.publishedBusinessFingerprints[table])
        )
          throw Error('RESTORED_BUSINESS_FINGERPRINT');
      }
      if (JSON.stringify(migrations) !== JSON.stringify(manifest.migrations))
        throw Error('RESTORED_MIGRATIONS');
    }
    report.restoredTables = tables.length;
    report.restoredMigrations = migrations.length;
    report.restoredCountsMatch = true;
  }
  if (mode !== 'verify') await migrate(target.toString());
  const after = await published();
  if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('PUBLISHED_BUSINESS_CHANGED');
  report.publishedBusinessUnchanged = true;

  let privateRole: { identity: string; password: string; databaseUrl: string };
  const existing =
    (await admin.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount !== 0;
  if (existsSync(config.runtimeFile)) {
    privateRole = JSON.parse(readFileSync(config.runtimeFile, 'utf8'));
    if (privateRole.identity !== identity || !/^[a-f0-9]{64}$/.test(privateRole.password))
      throw Error('RUNTIME_CREDENTIAL_IDENTITY');
  } else {
    if (existing || mode === 'verify') throw Error('UNOWNED_EXISTING_RUNTIME_ROLE');
    const password = randomBytes(32).toString('hex');
    const runtime = new URL(target);
    runtime.username = role;
    runtime.password = password;
    privateRole = { identity, password, databaseUrl: runtime.toString() };
    writeFileSync(config.runtimeFile, JSON.stringify(privateRole) + '\n', {
      flag: 'wx',
      mode: 0o600,
    });
  }
  if (mode !== 'verify') {
    const client = await admin.connect();
    try {
      await client.query('BEGIN');
      if (!existing)
        await client.query(
          'CREATE ROLE pulso_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD ' +
            "'" +
            privateRole.password +
            "'",
        );
      await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
      await client.query('GRANT USAGE ON SCHEMA public TO pulso_runtime');
      await client.query(
        'GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO pulso_runtime',
      );
      await client.query('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_runtime');
      await client.query('REVOKE INSERT,UPDATE,DELETE ON schema_migrations FROM pulso_runtime');
      await client.query(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT,INSERT,UPDATE,DELETE ON TABLES TO pulso_runtime',
      );
      await client.query(
        'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE,SELECT ON SEQUENCES TO pulso_runtime',
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  const runtime = new Pool({ connectionString: privateRole.databaseUrl, max: 1 });
  try {
    await assertRuntimeDatabaseRole(runtime);
    report.roleGuardPassed = true;
    const attributes = (
      await runtime.query(
        'SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user',
      )
    ).rows[0];
    if (Object.values(attributes).some(Boolean)) throw Error('ELEVATED_RUNTIME');
    const empty = await runtime.query('SELECT count(*)::int AS n FROM contacts');
    if (empty.rows[0].n !== 0) throw Error('RLS_WITHOUT_CONTEXT');
    if (
      !(await denied(runtime, 'CREATE TABLE public.pulso_forbidden_probe(id int)')) ||
      !(await denied(runtime, 'CREATE ROLE pulso_forbidden_probe'))
    )
      throw Error('DDL_NOT_DENIED');
    report.ddlDenied = true;
    const owner = (
      await admin.query(
        "SELECT auth_subject,tenant_id FROM memberships WHERE role='OWNER' ORDER BY tenant_id LIMIT 1",
      )
    ).rows[0];
    if (!owner) throw Error('OWNER_CONTEXT_REQUIRED');
    const connection = await runtime.connect();
    try {
      await connection.query('BEGIN');
      await connection.query("SELECT set_config('app.auth_subject',$1,true)", [owner.auth_subject]);
      const visible = (await connection.query('SELECT id FROM tenants')).rows;
      if (visible.length !== 1 || visible[0].id !== owner.tenant_id)
        throw Error('OWN_TENANT_NOT_VISIBLE');
      const foreign = (
        await connection.query('SELECT id FROM contacts WHERE tenant_id<>$1', [owner.tenant_id])
      ).rows;
      if (foreign.length) throw Error('FOREIGN_TENANT_VISIBLE');
      report.ownerTenantAccessible = true;
      report.foreignTenantHidden = true;
    } finally {
      await connection.query('ROLLBACK');
      connection.release();
    }
    if (mode === 'clone') {
      const other = 'b3110000-0000-4000-8000-000000000001';
      await admin.query(
        "INSERT INTO tenants(id,slug,name) VALUES($1,'ops-311-isolation','Synthetic isolation probe')",
        [other],
      );
      await admin.query(
        "INSERT INTO contacts(id,tenant_id,whatsapp_user_id) VALUES('b3110000-0000-4000-8000-000000000002',$1,'ops-311-synthetic')",
        [other],
      );
      const c = await runtime.connect();
      try {
        await c.query('BEGIN');
        await c.query("SELECT set_config('app.auth_subject',$1,true)", [owner.auth_subject]);
        if (
          (await c.query('SELECT id FROM tenants WHERE id=$1', [other])).rowCount ||
          (await c.query('SELECT id FROM contacts WHERE tenant_id=$1', [other])).rowCount
        )
          throw Error('CROSS_TENANT_LEAK');
        report.syntheticForeignTenantHidden = true;
      } finally {
        await c.query('ROLLBACK');
        c.release();
      }
    }
  } finally {
    await runtime.end();
  }
  report.appliedMigrations = (
    await admin.query('SELECT count(*)::int AS n FROM schema_migrations')
  ).rows[0].n;
  report.publicTables = (
    await admin.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='public'")
  ).rows[0].n;
  report.status = 'passed';
  writeFileSync(config.reportFile, JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify(report));
} catch (error) {
  // Database error text can contain private values. Keep it in a private file, never stdout.
  writeFileSync(config.reportFile + '.private-error', String(error), { mode: 0o600 });
  console.error(
    JSON.stringify({
      status: 'failed',
      mode,
      code: (error as { code?: string }).code ?? 'AUDIT_DATABASE_FAILED',
    }),
  );
  process.exitCode = 1;
} finally {
  await admin.end();
}
