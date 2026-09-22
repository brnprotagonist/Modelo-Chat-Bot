import { readdir } from 'node:fs/promises';
import { Pool } from 'pg';
import { migrate } from '@pulso/database';

const databaseUrl = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL or TEST_DATABASE_URL is required');

const expected = (await readdir(new URL('../packages/database/migrations/', import.meta.url)))
  .filter((name) => name.endsWith('.sql'))
  .map((name) => name.replace(/\.sql$/, ''))
  .sort();

await migrate(databaseUrl);
const pool = new Pool({ connectionString: databaseUrl });
try {
  await pool.query('SELECT 1');
  const applied = await pool.query<{ version: string }>(
    'SELECT version FROM schema_migrations ORDER BY version',
  );
  const actual = applied.rows.map((row) => row.version);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`migration mismatch: expected ${expected.length}, found ${actual.length}`);
  }
  console.log(
    `release-migrate-and-check: database migrated and ready; ${actual.length} migrations applied`,
  );
} finally {
  await pool.end();
}
