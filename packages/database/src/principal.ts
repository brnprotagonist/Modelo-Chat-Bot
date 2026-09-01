import type { PoolClient } from 'pg';

export type ActorScope = 'TENANT' | 'PLATFORM_SUPPORT';

export async function setTenantPrincipal(
  client: PoolClient,
  authSubject: string,
  tenantId: string,
  scope: ActorScope = 'TENANT',
): Promise<void> {
  await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
  await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
  await client.query(`SELECT set_config('app.platform_support', $1, true)`, [
    scope === 'PLATFORM_SUPPORT' ? 'true' : 'false',
  ]);
  await client.query(`SELECT set_config('app.platform_catalog', 'false', true)`);
}

export async function setPlatformPrincipal(client: PoolClient, authSubject: string): Promise<void> {
  await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
  await client.query(`SELECT set_config('app.tenant_id', '', true)`);
  await client.query(`SELECT set_config('app.platform_support', 'false', true)`);
  await client.query(`SELECT set_config('app.platform_catalog', 'true', true)`);
}
