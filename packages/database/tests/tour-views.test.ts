import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'b3900000-0000-4000-8000-000000000001';
const tenantB = 'b3900000-0000-4000-8000-000000000002';

withDatabase('tour views store', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO tenants(id,slug,name) VALUES
       ($1,'tour-store-a','Empresa A'),($2,'tour-store-b','Empresa B')
       ON CONFLICT (id) DO NOTHING`,
      [tenantA, tenantB],
    );
    await admin.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('store-owner-a','store-owner-a@example.test'),
      ('store-member-a','store-member-a@example.test'),
      ('store-owner-b','store-owner-b@example.test')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await admin.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
       ($1,'store-owner-a','OWNER'),($1,'store-member-a','MEMBER'),($2,'store-owner-b','OWNER')
       ON CONFLICT (tenant_id,auth_subject) DO NOTHING`,
      [tenantA, tenantB],
    );
    await admin.query('DELETE FROM tour_views');
    database = createDatabase(databaseUrl!);
  });

  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  it('stores seen screens per tenant, user and screen', async () => {
    expect(await database.listTourViews('store-owner-a', tenantA)).toEqual([]);
    expect(await database.markTourSeen('store-owner-a', tenantA, 'hoje')).toEqual(['hoje']);
    expect(await database.markTourSeen('store-owner-a', tenantA, 'hoje')).toEqual(['hoje']);
    expect(await database.markTourSeen('store-owner-a', tenantA, 'crm')).toEqual(['hoje', 'crm']);
    expect(await database.listTourViews('store-owner-a', tenantA)).toEqual(['hoje', 'crm']);

    expect(await database.listTourViews('store-member-a', tenantA)).toEqual([]);
    expect(await database.markTourSeen('store-member-a', tenantA, 'conversas')).toEqual([
      'conversas',
    ]);
    expect(await database.listTourViews('store-owner-a', tenantA)).toEqual(['hoje', 'crm']);

    expect(await database.listTourViews('store-owner-b', tenantB)).toEqual([]);
  });

  it('resets only one screen for the current user', async () => {
    expect(await database.resetTourView('store-owner-a', tenantA, 'hoje')).toEqual(['crm']);
    expect(await database.listTourViews('store-member-a', tenantA)).toEqual(['conversas']);
    expect(await database.listTourViews('store-owner-b', tenantB)).toEqual([]);
  });

  it('keeps row level security forced on the table', async () => {
    const table = await admin.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT relrowsecurity, relforcerowsecurity
       FROM pg_class WHERE oid = 'tour_views'::regclass`,
    );
    expect(table.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
    const policy = await admin.query<{ cmd: string }>(
      `SELECT cmd FROM pg_policies
       WHERE schemaname = current_schema() AND tablename = 'tour_views'`,
    );
    expect(policy.rows).toEqual([{ cmd: 'ALL' }]);
  });
});
