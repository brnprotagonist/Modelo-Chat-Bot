import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';

export type TenantMembership = {
  id: string;
  slug: string;
  name: string;
  role: 'OWNER' | 'MEMBER';
};

async function withPrincipal<T>(
  pool: Pool,
  authSubject: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export function createDatabase(connectionString: string) {
  const pool = new Pool({ connectionString });

  async function listVisibleTenants(authSubject: string): Promise<TenantMembership[]> {
    return withPrincipal(pool, authSubject, async (client) => {
      const result = await client.query<TenantMembership>(
        `SELECT tenants.id, tenants.slug, tenants.name, memberships.role
         FROM memberships
         JOIN tenants ON tenants.id = memberships.tenant_id
         WHERE memberships.auth_subject = $1
         ORDER BY tenants.name`,
        [authSubject],
      );
      return result.rows;
    });
  }

  return {
    async ready() {
      const result = await pool.query('SELECT 1 AS ok');
      return result.rows[0]?.ok === 1;
    },
    listVisibleTenants,
    async resolveTenantForAuthSubject(authSubject: string) {
      const tenants = await listVisibleTenants(authSubject);
      if (tenants.length === 0) return null;
      if (tenants.length > 1)
        throw new Error(
          'Authenticated identity has multiple memberships but tenant selection is not implemented',
        );
      return tenants[0] ?? null;
    },
    async close() {
      await pool.end();
    },
  };
}

const migrationFile = fileURLToPath(
  new URL('../migrations/0001_tenant_membership.sql', import.meta.url),
);

export async function migrate(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('pulso_schema_migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = await client.query<{ version: string }>(
      'SELECT version FROM schema_migrations WHERE version = $1',
      ['0001_tenant_membership'],
    );
    if (applied.rowCount === 0) {
      await client.query(await readFile(migrationFile, 'utf8'));
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [
        '0001_tenant_membership',
      ]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
