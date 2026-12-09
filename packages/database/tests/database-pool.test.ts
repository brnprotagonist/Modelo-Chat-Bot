import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe : describe.skip;

/**
 * O pool mantém conexões ociosas por minutos entre os turnos do WhatsApp. O
 * Neon derruba essas conexões quando suspende o compute; o processo continua
 * de pé e a próxima consulta abre outra conexão.
 */
withDatabase('pool de conexões do banco', () => {
  const applicationName = `pulso-pool-${randomUUID()}`;
  let admin: Pool;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
  });

  afterAll(async () => {
    await admin?.end();
  });

  it('sobrevive à conexão ociosa encerrada pelo servidor e abre outra', async () => {
    const url = new URL(databaseUrl!);
    url.searchParams.set('application_name', applicationName);
    const database = createDatabase(url.toString(), {
      pool: { max: 2, idleTimeoutMillis: 60_000 },
    });
    try {
      expect(await database.tenantAiEnabled(randomUUID())).toBe(false);
      const terminated = await admin.query<{ terminated: boolean }>(
        `SELECT pg_terminate_backend(pid) AS terminated
         FROM pg_stat_activity WHERE application_name = $1`,
        [applicationName],
      );
      expect(terminated.rows).toEqual([{ terminated: true }]);
      await sleep(200);

      expect(await database.tenantAiEnabled(randomUUID())).toBe(false);
    } finally {
      await database.close();
    }
  });
});
