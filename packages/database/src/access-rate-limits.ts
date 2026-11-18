import type { Pool, PoolClient } from 'pg';

/**
 * Limite de tentativas dos formulários de acesso (#373). A chave chega pronta
 * da API e nunca contém e-mail em texto: é `ação:ip:<ip>` ou
 * `ação:email:<hmac>`. O estado fica no PostgreSQL para valer entre reinícios
 * e entre instâncias.
 */
export type AccessRateLimitRule = { limit: number; windowMs: number };

export type AccessRateLimitStatus = {
  allowed: boolean;
  retryAfterSeconds: number;
};

const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const RETENTION_MS = 24 * 60 * 60 * 1000;

type Row = { window_start: Date; count: number };

function retryAfterSeconds(windowStart: Date, windowMs: number, now: Date): number {
  const remainingMs = windowStart.getTime() + windowMs - now.getTime();
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

export function createAccessRateLimitStore(pool: Pool) {
  let lastPruneAt = 0;

  async function inAccessTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'access', true)`);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function prune(client: PoolClient, now: Date): Promise<void> {
    if (now.getTime() - lastPruneAt < PRUNE_INTERVAL_MS) return;
    lastPruneAt = now.getTime();
    await client.query(
      `DELETE FROM access_rate_limits WHERE window_start < $1::timestamptz - $2::double precision * interval '1 millisecond'`,
      [now, RETENTION_MS],
    );
  }

  /**
   * Percorre cada chave em ordem determinística para evitar corrida entre
   * tentativas simultâneas. `increment` é falso na checagem do login e
   * verdadeiro ao contar a falha ou a própria requisição de cadastro.
   */
  async function evaluate(
    keys: readonly string[],
    rule: AccessRateLimitRule,
    increment: boolean,
  ): Promise<AccessRateLimitStatus> {
    const uniqueKeys = [...new Set(keys)].sort();
    if (uniqueKeys.length === 0) return { allowed: true, retryAfterSeconds: 0 };

    return inAccessTransaction(async (client) => {
      const clock = await client.query<{ now: Date }>('SELECT now() AS now');
      const now = clock.rows[0]!.now;
      await prune(client, now);

      let allowed = true;
      let retryAfter = 0;
      for (const key of uniqueKeys) {
        const result = await client.query<Row>(
          `SELECT window_start, count FROM access_rate_limits WHERE key = $1 FOR UPDATE`,
          [key],
        );
        const row = result.rows[0];
        const active = row ? row.window_start.getTime() + rule.windowMs > now.getTime() : false;

        if (!row || !active) {
          if (increment) {
            await client.query(
              `INSERT INTO access_rate_limits (key, window_start, count)
               VALUES ($1, $2, 1)
               ON CONFLICT (key) DO UPDATE
               SET window_start = EXCLUDED.window_start, count = 1, updated_at = now()`,
              [key, now],
            );
          }
          continue;
        }

        if (row.count >= rule.limit) {
          allowed = false;
          retryAfter = Math.max(
            retryAfter,
            retryAfterSeconds(row.window_start, rule.windowMs, now),
          );
          continue;
        }

        if (increment) {
          await client.query(
            `UPDATE access_rate_limits SET count = count + 1, updated_at = now() WHERE key = $1`,
            [key],
          );
        }
      }

      return { allowed, retryAfterSeconds: allowed ? 0 : retryAfter };
    });
  }

  return {
    /** Consulta sem contar; usado antes de deixar o login chegar ao Neon. */
    async checkAccessRateLimit(
      keys: readonly string[],
      rule: AccessRateLimitRule,
    ): Promise<AccessRateLimitStatus> {
      return evaluate(keys, rule, false);
    },

    /** Conta a requisição e recusa quando a chave já estourou a janela. */
    async consumeAccessRateLimit(
      keys: readonly string[],
      rule: AccessRateLimitRule,
    ): Promise<AccessRateLimitStatus> {
      return evaluate(keys, rule, true);
    },

    /** Conta uma falha de login sem bloquear a própria tentativa. */
    async recordAccessRateLimitFailure(
      keys: readonly string[],
      rule: AccessRateLimitRule,
    ): Promise<void> {
      await evaluate(keys, rule, true);
    },

    /** Apaga janelas com mais de 24 h; também roda sozinho a cada hora. */
    async pruneAccessRateLimits(now: Date = new Date()): Promise<number> {
      return inAccessTransaction(async (client) => {
        const result = await client.query(
          `DELETE FROM access_rate_limits WHERE window_start < $1::timestamptz - $2::double precision * interval '1 millisecond'`,
          [now, RETENTION_MS],
        );
        return result.rowCount ?? 0;
      });
    },
  };
}
