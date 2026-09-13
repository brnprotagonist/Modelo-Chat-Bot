import { Pool } from 'pg';
import { migrate } from './index.js';

export type PilotOwner = {
  authSubject: string;
  email: string;
  displayName: string;
};

export const ROBINSON_ROBINSON_TENANT_ID = '11111111-1111-4111-8111-111111111111';

export async function bootstrapRobinsonOwner(
  connectionString: string,
  ownerInput: PilotOwner,
): Promise<void> {
  const owner = ownerInput;
  await migrate(connectionString);

  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, $2, $3)
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
      [owner.authSubject, owner.email, owner.displayName],
    );
    await client.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'robinson-robinson', 'Robinson & Robinson Tapeçaria')
       ON CONFLICT (id) DO UPDATE
       SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
      [ROBINSON_ROBINSON_TENANT_ID],
    );
    await client.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, $2, 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [ROBINSON_ROBINSON_TENANT_ID, owner.authSubject],
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
