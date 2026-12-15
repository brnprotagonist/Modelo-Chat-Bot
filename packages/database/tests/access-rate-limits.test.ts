import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('access rate limits', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query('DELETE FROM access_rate_limits');
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database.close();
    await pool.end();
  });

  it('counts the window and refuses the request after the limit', async () => {
    const rule = { limit: 5, windowMs: 60 * 60 * 1000 };
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const status = await database.consumeAccessRateLimit(['sign-up:ip:203.0.113.9'], rule);
      expect(status.allowed).toBe(true);
    }

    const blocked = await database.consumeAccessRateLimit(['sign-up:ip:203.0.113.9'], rule);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(3600);
  });

  it('checks without counting and records failures separately', async () => {
    const rule = { limit: 2, windowMs: 15 * 60 * 1000 };
    const keys = ['sign-in:email:abc123'];

    expect((await database.consumeAccessRateLimit(keys, rule)).allowed).toBe(true);
    expect((await database.checkAccessRateLimit(keys, rule)).allowed).toBe(true);
    expect((await database.checkAccessRateLimit(keys, rule)).allowed).toBe(true);

    await database.recordAccessRateLimitFailure(keys, rule);
    expect((await database.checkAccessRateLimit(keys, rule)).allowed).toBe(false);
  });

  it('opens a new window after the rule window elapses', async () => {
    const rule = { limit: 1, windowMs: 60 * 1000 };
    const keys = ['sign-in:email:window-test'];
    expect((await database.consumeAccessRateLimit(keys, rule)).allowed).toBe(true);
    expect((await database.consumeAccessRateLimit(keys, rule)).allowed).toBe(false);

    // O fim da janela é forçado no relógio do banco: dormir por `windowMs`
    // disputava com a carga da suíte (duas transações > 40 ms abriam a janela
    // antes da segunda chamada e o bloqueio sumia).
    await pool.query(
      `UPDATE access_rate_limits SET window_start = now() - interval '61 seconds' WHERE key = $1`,
      [keys[0]],
    );
    expect((await database.consumeAccessRateLimit(keys, rule)).allowed).toBe(true);
  });

  it('prunes windows older than 24 hours', async () => {
    const keys = ['sign-up:ip:198.51.100.4'];
    await database.consumeAccessRateLimit(keys, { limit: 5, windowMs: 60 * 60 * 1000 });
    await pool.query(
      `UPDATE access_rate_limits SET window_start = now() - interval '25 hours' WHERE key = $1`,
      [keys[0]],
    );

    expect(await database.pruneAccessRateLimits()).toBe(1);
    const remaining = await pool.query('SELECT 1 FROM access_rate_limits');
    expect(remaining.rowCount).toBe(0);
  });
});
