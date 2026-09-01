import { Pool } from 'pg';
import { migrate } from './index.js';

export type PlatformAdminBootstrapInput = {
  authSubject: string;
  email: string;
  displayName: string;
};

export async function bootstrapPlatformAdmin(
  connectionString: string,
  input: PlatformAdminBootstrapInput,
): Promise<void> {
  await migrate(connectionString);

  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [input.authSubject]);
    await client.query(`SELECT set_config('app.operator', 'pulso', true)`);
    await client.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, lower($2), $3)
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
      [input.authSubject, input.email, input.displayName],
    );
    await client.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [input.authSubject],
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
