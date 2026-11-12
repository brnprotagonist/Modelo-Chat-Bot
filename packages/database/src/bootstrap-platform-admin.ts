import { Pool } from 'pg';
import { migrate } from './index.js';
import { createTenantTransaction } from './tenant-transaction.js';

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
  try {
    await createTenantTransaction(pool).asLegacyPulsoOperator(input.authSubject, async (client) => {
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
    });
  } finally {
    await pool.end();
  }
}
