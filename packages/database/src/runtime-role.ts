import type { Pool } from 'pg';

/** Production API credentials must not own the data or bypass tenant policies. */
export async function assertRuntimeDatabaseRole(pool: Pool): Promise<void> {
  const result = await pool.query<{
    unsafe_role: boolean;
    unsafe_schema: boolean;
    unprotected_tables: boolean;
  }>(
    `SELECT
      EXISTS (
        SELECT 1 FROM pg_roles role
        WHERE pg_has_role(current_user,role.oid,'MEMBER')
          AND (role.rolsuper OR role.rolbypassrls OR role.rolcreatedb OR role.rolcreaterole
            OR EXISTS (
              SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
              WHERE n.nspname=current_schema() AND c.relowner=role.oid
                AND c.relkind IN ('r','p','v','m','S','f')
            ))
      ) AS unsafe_role,
      has_schema_privilege(current_user,current_schema(),'CREATE') AS unsafe_schema,
      EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=current_schema() AND c.relkind IN ('r','p')
          AND c.relname<>'schema_migrations'
          AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
      ) AS unprotected_tables`,
  );
  const row = result.rows[0];
  if (!row || row.unsafe_role || row.unsafe_schema || row.unprotected_tables) {
    throw new Error(
      'Unsafe runtime database role: use a separate unprivileged application identity with active tenant RLS',
    );
  }
}
