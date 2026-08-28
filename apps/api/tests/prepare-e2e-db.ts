import { Pool } from 'pg';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { migrate } from '@pulso/database';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');

await migrate(databaseUrl);
const pool = new Pool({ connectionString: databaseUrl });
await bootstrapRobinsonOwner(databaseUrl, {
  authSubject: 'auth-daniel',
  email: 'daniel@example.test',
  displayName: 'Daniel Prado',
});
await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
  VALUES ('auth-other', 'other@example.test', 'Outro Usuário') ON CONFLICT (auth_subject) DO NOTHING`);
await pool.query(`INSERT INTO tenants (id, slug, name)
  VALUES ('22222222-2222-4222-8222-222222222222', 'outro-tenant', 'Outro Tenant') ON CONFLICT (id) DO NOTHING`);
await pool.query(`INSERT INTO memberships (tenant_id, auth_subject, role)
  VALUES ('22222222-2222-4222-8222-222222222222', 'auth-other', 'OWNER') ON CONFLICT (tenant_id, auth_subject) DO NOTHING`);
await pool.end();
