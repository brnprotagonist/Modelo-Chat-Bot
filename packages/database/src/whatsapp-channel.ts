import type { Pool } from 'pg';
import { createTenantTransaction } from './tenant-transaction.js';

export type WhatsAppChannelProvider = 'meta' | 'kapso';

/**
 * Dados internos para falar com o n�mero. Os segredos continuam cifrados;
 * s� a API decide quando e como decifrar. Nunca expor em rota de painel.
 */
export type WhatsAppChannel = {
  phoneNumberId: string;
  tenantId: string;
  provider: WhatsAppChannelProvider;
  webhookSecretCiphertext: string | null;
  kapsoApiKeyCiphertext: string | null;
};

type WhatsAppChannelRow = {
  phone_number_id: string;
  tenant_id: string;
  provider: WhatsAppChannelProvider;
  webhook_secret_ciphertext: string | null;
  kapso_api_key_ciphertext: string | null;
};

function mapChannel(row: WhatsAppChannelRow): WhatsAppChannel {
  return {
    phoneNumberId: row.phone_number_id,
    tenantId: row.tenant_id,
    provider: row.provider,
    webhookSecretCiphertext: row.webhook_secret_ciphertext,
    kapsoApiKeyCiphertext: row.kapso_api_key_ciphertext,
  };
}

export function createWhatsAppChannelStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  /**
   * O n�mero � a �nica chave de roteamento. A leitura da integra��o j� �
   * permitida pela pol�tica `whatsapp_integrations_read`; a chave da Kapso s�
   * � lida depois de fixar o tenant dono da pr�pria integra��o.
   */
  async function readByPhoneNumber(phoneNumberId: string): Promise<WhatsAppChannel | null> {
    return transactions.asWebhookPhoneNumber(phoneNumberId, async (client) => {
      const integration = await client.query<Omit<WhatsAppChannelRow, 'kapso_api_key_ciphertext'>>(
        `SELECT phone_number_id, tenant_id, provider, webhook_secret_ciphertext
         FROM whatsapp_integrations
         WHERE phone_number_id = $1`,
        [phoneNumberId],
      );
      const row = integration.rows[0];
      if (!row) return null;
      if (row.provider !== 'kapso') return mapChannel({ ...row, kapso_api_key_ciphertext: null });

      await client.query(`SELECT set_config('app.worker', 'kapso', true)`);
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [row.tenant_id]);
      const account = await client.query<{ api_key_ciphertext: string }>(
        `SELECT api_key_ciphertext FROM kapso_accounts
         WHERE tenant_id = $1 AND status = 'in_use'`,
        [row.tenant_id],
      );
      return mapChannel({
        ...row,
        kapso_api_key_ciphertext: account.rows[0]?.api_key_ciphertext ?? null,
      });
    });
  }

  return {
    async getWhatsAppChannelByPhoneNumber(phoneNumberId: string): Promise<WhatsAppChannel | null> {
      return readByPhoneNumber(phoneNumberId);
    },

    /** N�mero principal da empresa, usado por notifica��es externas. */
    async getWhatsAppChannelForTenant(tenantId: string): Promise<WhatsAppChannel | null> {
      return transactions.asWorker('notifications', tenantId, async (client) => {
        const integration = await client.query<
          Omit<WhatsAppChannelRow, 'kapso_api_key_ciphertext'>
        >(
          `SELECT phone_number_id, tenant_id, provider, webhook_secret_ciphertext
           FROM whatsapp_integrations
           WHERE tenant_id = $1
           ORDER BY (health_reason_code IS NOT DISTINCT FROM 'owner_number_swap'),
                    (disconnected_at IS NOT NULL),
                    connected_at NULLS LAST, phone_number_id
           LIMIT 1`,
          [tenantId],
        );
        const row = integration.rows[0];
        if (!row) return null;
        if (row.provider !== 'kapso') {
          return mapChannel({ ...row, kapso_api_key_ciphertext: null });
        }
        const account = await client.query<{ api_key_ciphertext: string }>(
          `SELECT api_key_ciphertext FROM kapso_accounts
           WHERE tenant_id = $1 AND status = 'in_use'`,
          [tenantId],
        );
        return mapChannel({
          ...row,
          kapso_api_key_ciphertext: account.rows[0]?.api_key_ciphertext ?? null,
        });
      });
    },

    /** Chave por empresa: conectar pela Kapso n�o liga a IA. */
    async tenantAiEnabled(tenantId: string): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{ ai_enabled: boolean }>(
          `SELECT ai_enabled FROM tenants WHERE id = $1`,
          [tenantId],
        );
        return result.rows[0]?.ai_enabled === true;
      });
    },

    /**
     * A IA só responde mensagens que chegaram depois de ser ligada. Sem a
     * mensagem do job, a resposta vale para a conversa inteira; com ela, só
     * para a mensagem que acionou o job.
     */
    async conversationHasMessageSinceAiEnabled(
      tenantId: string,
      conversationId: string,
      externalMessageId: string | null = null,
    ): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{ answers: boolean }>(
          `SELECT t.ai_enabled_at IS NULL OR EXISTS (
             SELECT 1 FROM messages m
             WHERE m.tenant_id = t.id AND m.conversation_id = $2
               AND m.direction = 'INBOUND' AND m.received_at >= t.ai_enabled_at
               AND ($3::text IS NULL OR m.external_message_id = $3)
           ) AS answers
           FROM tenants t WHERE t.id = $1`,
          [tenantId, conversationId, externalMessageId],
        );
        return result.rows[0]?.answers === true;
      });
    },
  };
}

export type WhatsAppChannelStore = ReturnType<typeof createWhatsAppChannelStore>;
