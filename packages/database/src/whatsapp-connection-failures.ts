import type { Pool } from 'pg';
import { createTenantTransaction } from './tenant-transaction.js';
import type { ActorScope } from './principal.js';

export type WhatsAppConnectionFailureReason =
  'portfolio_limit' | 'number_registered' | 'restricted_account';

export type WhatsAppConnectionFailure = {
  id: string;
  tenantId: string;
  companyName: string;
  createdAt: Date;
  reason: WhatsAppConnectionFailureReason | null;
  params: Record<string, string>;
};

export type RecordWhatsAppConnectionFailureInput = {
  params: Record<string, string>;
  reason: WhatsAppConnectionFailureReason | null;
  fingerprint: string;
};

type FailureRow = {
  id: string;
  tenant_id: string;
  company_name: string;
  created_at: Date;
  reason: WhatsAppConnectionFailureReason | null;
  params: Record<string, string>;
};

/**
 * Falhas de conexão do WhatsApp registradas para a administração da plataforma
 * (#396). O registro é da empresa da sessão e repetir a mesma volta em 15
 * minutos não cria outra linha.
 */
export function createWhatsAppConnectionFailureStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    async recordWhatsAppConnectionFailure(
      authSubject: string,
      tenantId: string,
      input: RecordWhatsAppConnectionFailureInput,
      scope: ActorScope = 'TENANT',
    ): Promise<{ recorded: boolean }> {
      return transactions.asTenantActor({ authSubject, tenantId, scope }, async (client) => {
        // Duas requisições idênticas da mesma empresa não podem inserir juntas.
        // O lock é por empresa e impressão digital, não pela empresa inteira.
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
          'whatsapp_connection_failure',
          tenantId + ':' + input.fingerprint,
        ]);

        const existing = await client.query(
          `SELECT 1 FROM whatsapp_connection_failures
           WHERE tenant_id = $1
             AND fingerprint = $2
             AND created_at > now() - interval '15 minutes'
           LIMIT 1`,
          [tenantId, input.fingerprint],
        );
        if (existing.rowCount) return { recorded: false };

        await client.query(
          `INSERT INTO whatsapp_connection_failures (tenant_id, reason, params, fingerprint)
           VALUES ($1, $2, $3::jsonb, $4)`,
          [tenantId, input.reason, JSON.stringify(input.params), input.fingerprint],
        );
        return { recorded: true };
      });
    },

    async listWhatsAppConnectionFailures(
      authSubject: string,
    ): Promise<WhatsAppConnectionFailure[]> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        const result = await client.query<FailureRow>(
          `SELECT failures.id, failures.tenant_id, tenants.name AS company_name,
                  failures.created_at, failures.reason, failures.params
           FROM whatsapp_connection_failures AS failures
           JOIN tenants ON tenants.id = failures.tenant_id
           ORDER BY failures.created_at DESC, failures.id DESC
           LIMIT 100`,
        );
        return result.rows.map((row) => ({
          id: row.id,
          tenantId: row.tenant_id,
          companyName: row.company_name,
          createdAt: row.created_at,
          reason: row.reason,
          params: row.params,
        }));
      });
    },
  };
}

export type WhatsAppConnectionFailureStore = ReturnType<
  typeof createWhatsAppConnectionFailureStore
>;
