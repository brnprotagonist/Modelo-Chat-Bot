import type { Pool } from 'pg';
import { createTenantTransaction } from './tenant-transaction.js';

/**
 * Gasto de IA do mês corrente, somado de todas as empresas.
 *
 * É a visão do catálogo da plataforma (`asPulsoOperator`), nunca a de um
 * tenant: a política `ai_usage_calls_platform_read` (migration 0071) libera a
 * soma para o PLATFORM_ADMIN. O mês é o calendário em UTC, o mesmo
 * `period_start` que o registro de uso grava.
 */
export function createAiBudgetStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);
  return {
    async getPlatformAiMonthlySpendMicroUsd(authSubject: string): Promise<number | null> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const allowed = await client.query<{ allowed: boolean }>(
          `SELECT app_is_platform_admin() AS allowed`,
        );
        if (allowed.rows[0]?.allowed !== true) return null;
        const result = await client.query<{ spent: string | null }>(
          `SELECT sum(cost_micro_usd)::text AS spent
           FROM ai_usage_calls
           WHERE period_start =
             date_trunc('month', transaction_timestamp() AT TIME ZONE 'UTC')::date`,
        );
        const spent = result.rows[0]?.spent;
        if (spent === null || spent === undefined) return 0;
        const micros = Number(spent);
        return Number.isSafeInteger(micros) && micros >= 0 ? micros : null;
      });
    },
  };
}
