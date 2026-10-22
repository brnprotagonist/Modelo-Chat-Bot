import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

const databaseUrl = process.env.DATABASE_URL;
const phoneNumberId = process.env.META_WHATSAPP_PHONE_NUMBER_ID;
if (!databaseUrl || !phoneNumberId || !/^\d+$/.test(phoneNumberId)) {
  throw new Error('DATABASE_URL and numeric META_WHATSAPP_PHONE_NUMBER_ID are required');
}

const pool = new Pool({ connectionString: databaseUrl, max: 1 });
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(hashtext('pulso-homolog-provision'))");
  const administrator = await client.query<{ auth_subject: string }>(
    `SELECT p.auth_subject FROM platform_admins p
     JOIN neon_auth."user" u ON u.id::text = p.auth_subject
     WHERE p.is_active AND u."emailVerified"`,
  );
  if (administrator.rowCount !== 1) throw new Error('One verified platform administrator required');
  const authSubject = administrator.rows[0]!.auth_subject;
  await client.query("SELECT set_config('app.auth_subject', $1, true)", [authSubject]);
  await client.query("SELECT set_config('app.operator', 'pulso', true)");
  const existing = await client.query<{ id: string; name: string }>(
    'SELECT id, name FROM tenants WHERE slug = $1 FOR UPDATE',
    ['pulso-homolog'],
  );
  if (existing.rowCount && existing.rows[0]!.name !== 'Pulso - Homolog') {
    throw new Error('Homologation slug belongs to a different company');
  }
  const tenantId = existing.rows[0]?.id ?? randomUUID();
  if (!existing.rowCount) {
    await client.query(
      `INSERT INTO tenants (id, slug, name, operational_status)
       VALUES ($1, 'pulso-homolog', 'Pulso - Homolog', 'ACTIVE')`,
      [tenantId],
    );
  }
  const integration = await client.query(
    `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
     VALUES ($1, $2)
     ON CONFLICT (phone_number_id) DO UPDATE
     SET phone_number_id = EXCLUDED.phone_number_id
     WHERE whatsapp_integrations.tenant_id = EXCLUDED.tenant_id
     RETURNING tenant_id`,
    [tenantId, phoneNumberId],
  );
  if (integration.rowCount !== 1) throw new Error('Phone number belongs to a different company');
  await client.query(
    `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
     VALUES ($1, $2, 'HOMOLOGATION_PROVISIONED', 'TENANT', $1)`,
    [tenantId, authSubject],
  );
  await client.query('COMMIT');
  console.log(
    JSON.stringify({ tenant: 'Pulso - Homolog', slug: 'pulso-homolog', numberBound: true }),
  );
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
