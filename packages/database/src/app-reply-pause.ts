import type { Pool } from 'pg';
import { resolveHumanReplyPendencies } from './notifications.js';
import { createTenantTransaction } from './tenant-transaction.js';

export const APP_REPLY_AI_PAUSE_MS = 15 * 60 * 1000;

export const APP_REPLY_PAUSE_REASON = 'App reply paused AI in this conversation';

export type IncomingWhatsAppAppEcho = {
  externalMessageId: string;
  to: string;
  messageType: string;
  textBody: string | null;
  sentAt: Date;
};

export function appReplyPauseActive(lastAppEchoAt: Date | null, now: Date): boolean {
  return lastAppEchoAt !== null && lastAppEchoAt.getTime() + APP_REPLY_AI_PAUSE_MS > now.getTime();
}

export function createAppReplyPauseStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    /**
     * Respostas enviadas pelo WhatsApp Business App chegam como eco. Cada eco
     * vira uma mensagem humana na hist�ria e reinicia a pausa daquela conversa.
     * Um eco cujo id j� existe foi enviado pela pr�pria Pulso ou repetido pelo
     * webhook: n�o pausa de novo.
     */
    async ingestWhatsAppAppEchoes(
      phoneNumberId: string,
      echoes: IncomingWhatsAppAppEcho[],
    ): Promise<boolean> {
      if (echoes.length === 0) return true;
      return transactions.asWebhookPhoneNumber(phoneNumberId, async (client) => {
        const integration = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [phoneNumberId],
        );
        const tenantId = integration.rows[0]?.tenant_id;
        if (!tenantId) return false;
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        // A mensagem outbound exige o worker `sales`; o eco � escrito pelo app,
        // n�o pela Pulso.
        await client.query(`SELECT set_config('app.worker', 'sales', true)`);

        const seen = new Set<string>();
        for (const echo of echoes) {
          if (seen.has(echo.externalMessageId)) continue;
          seen.add(echo.externalMessageId);
          const known = await client.query(
            `SELECT 1 FROM messages WHERE tenant_id = $1 AND external_message_id = $2`,
            [tenantId, echo.externalMessageId],
          );
          if (known.rowCount) continue;

          // Contato e Conversa entram como `ingest`, igual ao inbound: sob
          // `sales` o contato novo não tem policy de INSERT e o UPDATE de um
          // contato `Comprou` viola a policy que impede a IA de marcar a Etapa.
          await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
          const contact = await client.query<{ id: string }>(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id)
             VALUES ($1, $2)
             ON CONFLICT (tenant_id, whatsapp_user_id) DO UPDATE SET updated_at = now()
             RETURNING id`,
            [tenantId, echo.to],
          );
          const conversation = await client.query<{ id: string }>(
            `INSERT INTO conversations (tenant_id, contact_id, phone_number_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, contact_id) DO UPDATE SET updated_at = now()
             RETURNING id`,
            [tenantId, contact.rows[0]!.id, phoneNumberId],
          );
          await client.query(`SELECT set_config('app.worker', 'sales', true)`);
          const conversationId = conversation.rows[0]!.id;
          const inserted = await client.query(
            `INSERT INTO messages (
               tenant_id, conversation_id, external_message_id, direction,
               message_type, text_body, sent_at
             ) VALUES ($1, $2, $3, 'OUTBOUND', $4, $5, $6)
             ON CONFLICT (tenant_id, external_message_id) DO NOTHING
             RETURNING id`,
            [
              tenantId,
              conversationId,
              echo.externalMessageId,
              echo.messageType,
              echo.textBody,
              echo.sentAt,
            ],
          );
          if (!inserted.rowCount) continue;

          await client.query(
            `UPDATE conversations
             SET last_app_echo_at = GREATEST(last_app_echo_at, $3), updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, conversationId, echo.sentAt],
          );
          // A resposta do dono pelo app resolve a Pendência de humano ou de
          // conhecimento e reinicia os 15 minutos do Handoff (PM-20261112-3a2a0b48).
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          // Um eco reenviado com atraso não resolve um pedido aberto depois dele.
          await resolveHumanReplyPendencies(client, {
            tenantId,
            conversationId,
            answeredAt: echo.sentAt,
          });
          await client.query(`SELECT set_config('app.worker', 'sales', true)`);
          // Gera��o pendente � descartada. S� uma nova mensagem do cliente,
          // depois da janela, volta a criar job.
          await client.query(
            `UPDATE conversation_jobs
             SET generation = generation + 1,
                 processed_generation = generation + 1,
                 decision = NULL,
                 decision_generation = NULL,
                 send_state = CASE WHEN send_state = 'SENDING' THEN send_state ELSE 'NONE' END,
                 last_error = $3,
                 updated_at = now()
             WHERE tenant_id = $1 AND conversation_id = $2`,
            [tenantId, conversationId, APP_REPLY_PAUSE_REASON],
          );
        }
        return true;
      });
    },

    async conversationAppReplyPaused(tenantId: string, conversationId: string): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{ paused: boolean }>(
          `SELECT COALESCE(
             last_app_echo_at + ($3::double precision * interval '1 millisecond') > now(),
             false
           ) AS paused
           FROM conversations WHERE tenant_id = $1 AND id = $2`,
          [tenantId, conversationId, APP_REPLY_AI_PAUSE_MS],
        );
        return result.rows[0]?.paused === true;
      });
    },
  };
}
