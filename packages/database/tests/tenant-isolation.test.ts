import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '../src/bootstrap-pilot.js';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('tenant membership resolution', () => {
  let admin: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await bootstrapRobinsonOwner(databaseUrl!, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await admin.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES ('auth-other', 'other@example.test', 'Outro Usuário') ON CONFLICT (auth_subject) DO NOTHING`);
    await admin.query(`INSERT INTO tenants (id, slug, name)
      VALUES ('22222222-2222-4222-8222-222222222222', 'outro-tenant', 'Outro Tenant') ON CONFLICT (id) DO NOTHING`);
    await admin.query(`INSERT INTO memberships (tenant_id, auth_subject, role)
      VALUES ('22222222-2222-4222-8222-222222222222', 'auth-other', 'OWNER') ON CONFLICT (tenant_id, auth_subject) DO NOTHING`);
  });

  afterAll(async () => {
    if (admin) await admin.end();
  });

  it('resolves Daniel to Robinson & Robinson only', async () => {
    const db = createDatabase(databaseUrl!);
    await expect(db.resolveTenantForAuthSubject('auth-daniel')).resolves.toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      slug: 'robinson-robinson',
      name: 'Robinson & Robinson Tapeçaria',
      role: 'OWNER',
    });
    await expect(db.listVisibleTenants('auth-daniel')).resolves.toHaveLength(1);
    await db.close();
  });

  it('migrates global platform admin authority outside tenant memberships', async () => {
    const result = await admin.query<{ relation: string | null }>(
      `SELECT to_regclass('public.platform_admins')::text AS relation`,
    );
    expect(result.rows[0]?.relation).toBe('platform_admins');
  });
});
