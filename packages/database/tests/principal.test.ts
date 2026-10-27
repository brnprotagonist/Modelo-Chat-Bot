import { afterAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { setTenantPrincipal } from '../src/principal.js';

const url = process.env.TEST_DATABASE_URL;
const withDb = url ? describe : describe.skip;
withDb('transaction-local tenant principal', () => {
  const pool = new Pool({ connectionString: url, max: 1 });
  afterAll(() => pool.end());
  it.each(['TENANT', 'PLATFORM_SUPPORT'] as const)(
    'sets every authorization flag and does not leak %s to the next transaction',
    async (scope) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          "SELECT set_config('app.platform_catalog','true',true), set_config('app.platform_support','true',true)",
        );
        await setTenantPrincipal(
          client,
          'principal-fixture',
          '28000000-0000-4000-8000-000000000001',
          scope,
        );
        const current = await client.query(
          "SELECT current_setting('app.auth_subject') AS subject, current_setting('app.tenant_id') AS tenant, current_setting('app.platform_support') AS support, current_setting('app.platform_catalog') AS catalog",
        );
        expect(current.rows[0]).toEqual({
          subject: 'principal-fixture',
          tenant: '28000000-0000-4000-8000-000000000001',
          support: String(scope === 'PLATFORM_SUPPORT'),
          catalog: 'false',
        });
        await client.query('ROLLBACK');
        const clean = await client.query(
          "SELECT NULLIF(current_setting('app.auth_subject',true),'') AS subject, NULLIF(current_setting('app.tenant_id',true),'') AS tenant",
        );
        expect(clean.rows[0]).toEqual({ subject: null, tenant: null });
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    },
  );
});
