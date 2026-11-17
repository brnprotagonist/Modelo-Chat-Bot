import type { Pool } from 'pg';
import { createTenantTransaction } from './tenant-transaction.js';

/**
 * Cada evento do Neon Auth gera no máximo um e-mail. A transação segura um
 * advisory lock pelo event_id: uma entrega concorrente espera e enxerga o
 * registro gravado pela primeira.
 */
export function createAccessEmailEventStore(pool: Pool) {
  const transaction = createTenantTransaction(pool);
  return {
    async deliverAccessEmailOnce(
      eventId: string,
      eventType: string,
      deliver: () => Promise<void>,
    ): Promise<boolean> {
      return transaction.asWorker('access_emails', null, async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [eventId]);
        const seen = await client.query(
          `SELECT 1 FROM neon_auth_email_events WHERE event_id = $1`,
          [eventId],
        );
        if ((seen.rowCount ?? 0) > 0) return false;
        await deliver();
        await client.query(
          `INSERT INTO neon_auth_email_events (event_id, event_type) VALUES ($1, $2)`,
          [eventId, eventType],
        );
        return true;
      });
    },
  };
}
