import type { Pool } from 'pg';
import { createTenantTransaction } from './tenant-transaction.js';

export type KapsoPhoneNumberCreatedInput = {
  projectId: string;
  phoneNumberId: string;
  businessAccountId: string | null;
  displayPhoneNumber: string | null;
  customerId: string | null;
  eventKey: string;
  eventType: string;
  webhookSecretCiphertext: string;
};

export type KapsoPhoneNumberCreatedResult =
  | { status: 'processed'; tenantId: string }
  | { status: 'duplicate' }
  | { status: 'not_linked' }
  | { status: 'conflict' };

/**
 * Conexão do WhatsApp pela Kapso: idempotência do webhook de projeto e elo
 * entre a conta reservada, o número e a integração da empresa. A empresa é
 * resolvida exclusivamente pela conta que recebeu o evento.
 */
export function createKapsoConnectionStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    async hasKapsoProjectWebhookEvent(accountId: string, eventKey: string): Promise<boolean> {
      return transactions.asWorker('onboarding', null, async (client) => {
        const result = await client.query(
          `SELECT 1 FROM kapso_project_webhook_events
           WHERE kapso_account_id = $1 AND event_key = $2`,
          [accountId, eventKey],
        );
        return result.rowCount === 1;
      });
    },

    /** Empresa dona de um número já integrado; usada só para detectar conflito. */
    async getWhatsAppIntegrationOwner(phoneNumberId: string): Promise<string | null> {
      return transactions.asWorker('onboarding', null, async (client) => {
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [phoneNumberId]);
        const result = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [phoneNumberId],
        );
        return result.rows[0]?.tenant_id ?? null;
      });
    },

    async recordKapsoPhoneNumberCreated(
      accountId: string,
      input: KapsoPhoneNumberCreatedInput,
    ): Promise<KapsoPhoneNumberCreatedResult> {
      return transactions.asWorker('onboarding', null, async (client) => {
        const account = await client.query<{ tenant_id: string | null }>(
          `SELECT tenant_id FROM kapso_accounts
           WHERE id = $1 AND status = 'in_use'
           FOR UPDATE`,
          [accountId],
        );
        const tenantId = account.rows[0]?.tenant_id ?? null;
        if (!tenantId) return { status: 'not_linked' as const };

        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [
          input.phoneNumberId,
        ]);

        // A leitura por phone_number_id enxerga a linha de qualquer empresa.
        // Se o número já pertence a outra, nada é alterado.
        const existing = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [input.phoneNumberId],
        );
        if (existing.rows[0] && existing.rows[0].tenant_id !== tenantId) {
          return { status: 'conflict' as const };
        }

        const claimed = await client.query(
          `INSERT INTO kapso_project_webhook_events (
             kapso_account_id, event_key, event_type, phone_number_id
           ) VALUES ($1, $2, $3, $4)
           ON CONFLICT (kapso_account_id, event_key) DO NOTHING
           RETURNING id`,
          [accountId, input.eventKey, input.eventType, input.phoneNumberId],
        );
        if (claimed.rowCount === 0) return { status: 'duplicate' as const };

        const integration = await client.query<{ tenant_id: string }>(
          `INSERT INTO whatsapp_integrations (
             phone_number_id, tenant_id, business_account_id, display_phone_number,
             provider, kapso_account_id, webhook_secret_ciphertext, connected_at
           ) VALUES ($1, $2, $3, $4, 'kapso', $5, $6, now())
           ON CONFLICT (phone_number_id) DO UPDATE SET
             business_account_id = EXCLUDED.business_account_id,
             display_phone_number = EXCLUDED.display_phone_number,
             provider = 'kapso',
             kapso_account_id = EXCLUDED.kapso_account_id,
             webhook_secret_ciphertext = EXCLUDED.webhook_secret_ciphertext,
             connected_at = now(),
             disconnected_at = NULL
           WHERE whatsapp_integrations.tenant_id = EXCLUDED.tenant_id
           RETURNING tenant_id`,
          [
            input.phoneNumberId,
            tenantId,
            input.businessAccountId,
            input.displayPhoneNumber,
            accountId,
            input.webhookSecretCiphertext,
          ],
        );
        if (integration.rowCount === 0) return { status: 'conflict' as const };

        // Reconectar encerra o alerta de conexão caída da empresa.
        await client.query(
          `UPDATE operational_alerts SET resolved_at = now()
           WHERE tenant_id = $1 AND kind = 'connection_down' AND resolved_at IS NULL`,
          [tenantId],
        );

        // A liberação da conta desconecta o número pela API da Kapso.
        await client.query(
          `UPDATE kapso_accounts
           SET phone_number_id = $2, updated_at = now()
           WHERE id = $1 AND tenant_id = $3`,
          [accountId, input.phoneNumberId, tenantId],
        );

        return { status: 'processed' as const, tenantId };
      });
    },
  };
}

export type KapsoConnectionStore = ReturnType<typeof createKapsoConnectionStore>;
