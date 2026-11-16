import type { Pool } from 'pg';

// Test files run in parallel against one database. CREATE ROLE, GRANT and REVOKE
// all rewrite shared catalog rows (pg_authid, pg_namespace of public, pg_class),
// and PostgreSQL rejects two transactions updating the same tuple with
// "tuple concurrently updated". One fixed transaction-level lock serializes them.
const CATALOG_SETUP_LOCK = 'pulso-test-catalog-setup';

export async function runCatalogSetup(pool: Pool, statements: readonly string[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [CATALOG_SETUP_LOCK]);
    for (const statement of statements) await client.query(statement);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
