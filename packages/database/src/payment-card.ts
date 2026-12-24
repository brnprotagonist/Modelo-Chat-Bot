import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import { closeActionablePendencies } from './notifications.js';
import {
  RECEIPT_MEDIA_COLUMNS,
  receiptMedia,
  receiptMediaJoin,
  type ReceiptMedia,
  type ReceiptMediaRow,
} from './receipt-media.js';
import { hasPermission, type TenantTransaction } from './tenant-transaction.js';

/** Texto aprovado para o card "Pagamento não identificado" quando o tenant ainda não salvou o seu. */
export const DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT =
  'Ainda não identificamos seu pagamento. Pode conferir o comprovante?';

/** Prazo devolvido à reserva provisória quando o Pix não foi localizado (#462). */
export const PAYMENT_NOT_IDENTIFIED_HOLD_MINUTES = 30;

const paymentAmountFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

/**
 * Texto único de "Pagamento não identificado" de uma reserva da agenda (#462).
 * O valor e a chave vêm do catálogo publicado/Configurações > Pagamento; o
 * painel nunca inventa outro valor nem outra chave.
 */
export function paymentNotIdentifiedMessage(input: {
  amountCents: number | null;
  pixKey: string | null;
}): string {
  const amount =
    input.amountCents !== null && input.amountCents > 0
      ? `seu Pix de ${paymentAmountFormatter.format(input.amountCents / 100)}`
      : 'seu Pix';
  const check = input.pixKey
    ? `Pode conferir se foi para a chave ${input.pixKey}?`
    : 'Pode conferir o comprovante?';
  return `Ainda não localizamos ${amount}. ${check} Se já enviou, me manda o comprovante de novo.`;
}

export type PaymentCardItem = {
  id: string;
  conversationId: string;
  contactId: string;
  contactName: string | null;
  whatsappUserId: string;
  contactStage: string;
  quoteAmountCents: number;
  expectedAmountCents: number | null;
  receiptReceivedAt: Date;
  /** Texto fixo do botão para comprovante de reserva; `null` usa o texto do tenant. */
  notIdentifiedMessage: string | null;
  receipt: ReceiptMedia | null;
};

export type PaymentCardList = {
  canDecide: boolean;
  defaultText: string;
  items: PaymentCardItem[];
};

type PaymentActor = { authSubject: string; tenantId: string; scope: ActorScope };

export function createPaymentCardStore(transactions: TenantTransaction) {
  const actorOf = (authSubject: string, tenantId: string, scope: ActorScope) => ({
    authSubject,
    tenantId,
    scope,
  });

  async function canDecide(client: PoolClient, actor: PaymentActor) {
    return hasPermission(client, actor, 'APROVAR_PAGAMENTOS');
  }

  async function readText(client: PoolClient, tenantId: string) {
    const result = await client.query<{ not_identified_message: string }>(
      `SELECT not_identified_message
       FROM tenant_payment_settings
       WHERE tenant_id = $1`,
      [tenantId],
    );
    return result.rows[0]?.not_identified_message ?? DEFAULT_PAYMENT_NOT_IDENTIFIED_TEXT;
  }

  async function lockVerification(client: PoolClient, tenantId: string, verificationId: string) {
    const result = await client.query<{
      id: string;
      status: string;
      conversation_id: string;
      contact_id: string;
      not_identified_state: string | null;
      not_identified_message_sha256: string | null;
      not_identified_reason: string | null;
      calendar_reservation_id: string | null;
      phone_number_id: string | null;
      whatsapp_user_id: string;
    }>(
      `SELECT payment_verifications.id, payment_verifications.status,
              payment_verifications.conversation_id, payment_verifications.contact_id,
              payment_verifications.not_identified_state,
              payment_verifications.not_identified_message_sha256,
              payment_verifications.not_identified_reason,
              payment_verifications.calendar_reservation_id,
              conversations.phone_number_id, contacts.whatsapp_user_id
       FROM payment_verifications
       JOIN conversations
         ON conversations.tenant_id = payment_verifications.tenant_id
        AND conversations.id = payment_verifications.conversation_id
       JOIN contacts
         ON contacts.tenant_id = payment_verifications.tenant_id
        AND contacts.id = payment_verifications.contact_id
       WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2
       FOR UPDATE OF payment_verifications, conversations`,
      [tenantId, verificationId],
    );
    return result.rows[0] ?? null;
  }

  async function readDefaultPixKey(tenantId: string): Promise<string | null> {
    // O membro com APROVAR_PAGAMENTOS não lê `tenant_payment_methods` pela RLS
    // de dono; a chave é lida pelo mesmo principal interno do worker e nunca é
    // devolvida crua ao painel.
    return transactions.asWorker('sales', tenantId, async (client) => {
      const result = await client.query<{ pix_key: string }>(
        `SELECT pix_key
         FROM tenant_payment_methods
         WHERE tenant_id = $1 AND is_active AND is_default
         LIMIT 1`,
        [tenantId],
      );
      return result.rows[0]?.pix_key ?? null;
    });
  }

  type PendingPaymentCard = Omit<PaymentCardItem, 'notIdentifiedMessage'> & {
    calendarReservationId: string | null;
  };

  return {
    async listPaymentCards(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<PaymentCardList> {
      const actor = actorOf(authSubject, tenantId, scope);
      const cards = await transactions.asTenantActor(actor, async (client) => {
        const defaultText = await readText(client, tenantId);
        if (!(await canDecide(client, actor))) {
          return { canDecide: false as const, defaultText, items: [] as PendingPaymentCard[] };
        }
        const result = await client.query<
          ReceiptMediaRow & {
            id: string;
            conversation_id: string;
            contact_id: string;
            display_name: string | null;
            whatsapp_user_id: string;
            stage: string;
            amount_cents: string | null;
            expected_amount_cents: string | null;
            receipt_received_at: Date;
            calendar_reservation_id: string | null;
          }
        >(
          `SELECT payment_verifications.id, payment_verifications.conversation_id,
                  payment_verifications.contact_id, contacts.display_name,
                  contacts.whatsapp_user_id, contacts.stage,
                  quote_versions.amount_cents, payment_verifications.expected_amount_cents,
                  payment_verifications.receipt_received_at,
                  payment_verifications.calendar_reservation_id,
                  ${RECEIPT_MEDIA_COLUMNS}
           FROM payment_verifications
           JOIN contacts
             ON contacts.tenant_id = payment_verifications.tenant_id
            AND contacts.id = payment_verifications.contact_id
           LEFT JOIN quote_versions
             ON quote_versions.tenant_id = payment_verifications.tenant_id
            AND quote_versions.quote_request_id = payment_verifications.quote_request_id
            AND quote_versions.version = payment_verifications.quote_version
           ${receiptMediaJoin('payment_verifications')}
           WHERE payment_verifications.tenant_id = $1
             AND payment_verifications.status = 'PENDING_VERIFICATION'
           ORDER BY payment_verifications.receipt_received_at
           LIMIT 50`,
          [tenantId],
        );
        return {
          canDecide: true as const,
          defaultText,
          items: result.rows.map((row) => ({
            id: row.id,
            conversationId: row.conversation_id,
            contactId: row.contact_id,
            contactName: row.display_name,
            whatsappUserId: row.whatsapp_user_id,
            contactStage: row.stage,
            quoteAmountCents: Number(row.amount_cents ?? row.expected_amount_cents ?? 0),
            expectedAmountCents:
              row.expected_amount_cents === null ? null : Number(row.expected_amount_cents),
            receiptReceivedAt: row.receipt_received_at,
            calendarReservationId: row.calendar_reservation_id,
            receipt: receiptMedia(row),
          })),
        };
      });
      if (!cards.canDecide) return { canDecide: false, defaultText: cards.defaultText, items: [] };
      const pixKey = cards.items.some((item) => item.calendarReservationId)
        ? await readDefaultPixKey(tenantId)
        : null;
      return {
        canDecide: true,
        defaultText: cards.defaultText,
        items: cards.items.map(({ calendarReservationId, ...item }) => ({
          ...item,
          notIdentifiedMessage: calendarReservationId
            ? paymentNotIdentifiedMessage({
                amountCents: item.expectedAmountCents ?? item.quoteAmountCents,
                pixKey,
              })
            : null,
        })),
      };
    },

    /**
     * Texto que o botão "Pagamento não identificado" envia. Comprovante de
     * reserva usa o texto fixo com o valor e a chave do tenant (#462);
     * orçamento sem reserva mantém o texto revisado pelo dono.
     */
    async getPaymentNotIdentifiedText(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      fallbackMessage: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      { status: 'forbidden' } | { status: 'not_found' } | { status: 'ok'; message: string }
    > {
      const actor = actorOf(authSubject, tenantId, scope);
      const verification = await transactions.asTenantActor(actor, async (client) => {
        if (!(await canDecide(client, actor))) return { status: 'forbidden' as const };
        const result = await client.query<{
          calendar_reservation_id: string | null;
          expected_amount_cents: string | null;
          amount_cents: string | null;
        }>(
          `SELECT payment_verifications.calendar_reservation_id,
                  payment_verifications.expected_amount_cents::text AS expected_amount_cents,
                  quote_versions.amount_cents::text AS amount_cents
           FROM payment_verifications
           LEFT JOIN quote_versions
             ON quote_versions.tenant_id = payment_verifications.tenant_id
            AND quote_versions.quote_request_id = payment_verifications.quote_request_id
            AND quote_versions.version = payment_verifications.quote_version
           WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2`,
          [tenantId, verificationId],
        );
        const row = result.rows[0];
        if (!row) return { status: 'not_found' as const };
        return {
          status: 'ok' as const,
          calendarReservationId: row.calendar_reservation_id,
          amountCents: Number(row.expected_amount_cents ?? row.amount_cents ?? 0),
        };
      });
      if (verification.status !== 'ok') return verification;
      if (!verification.calendarReservationId) {
        return { status: 'ok' as const, message: fallbackMessage };
      }
      return {
        status: 'ok' as const,
        message: paymentNotIdentifiedMessage({
          amountCents: verification.amountCents,
          pixKey: await readDefaultPixKey(tenantId),
        }),
      };
    },

    /** Reivindica o único aviso "pagamento confirmado" desta verificação. */
    async claimPaymentConfirmedNotice(tenantId: string, verificationId: string): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const claimed = await client.query(
          `UPDATE payment_verifications
           SET customer_notice_claimed_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'CONFIRMED'
             AND customer_notice_claimed_at IS NULL`,
          [tenantId, verificationId],
        );
        return claimed.rowCount === 1;
      });
    },

    async savePaymentNotIdentifiedText(
      authSubject: string,
      tenantId: string,
      message: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = actorOf(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await canDecide(client, actor))) return { status: 'forbidden' as const };
        const text = message.trim();
        if (!text || text.length > 2_000) return { status: 'invalid' as const };
        await client.query(
          `INSERT INTO tenant_payment_settings (
             tenant_id, not_identified_message, updated_by_auth_subject
           ) VALUES ($1, $2, $3)
           ON CONFLICT (tenant_id) DO UPDATE
           SET not_identified_message = EXCLUDED.not_identified_message,
               updated_by_auth_subject = EXCLUDED.updated_by_auth_subject,
               updated_at = now()`,
          [tenantId, text, authSubject],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PAYMENT_NOT_IDENTIFIED_TEXT_UPDATED', 'TENANT', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'ok' as const, message: text };
      });
    },

    /**
     * Reserva o único envio do "Pagamento não identificado" para a verificação.
     * Devolve `duplicate` quando o texto já saiu e `conflict` enquanto o envio
     * anterior é incerto: a mensagem nunca sai duas vezes.
     */
    async preparePaymentNotIdentified(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      reason: string,
      message: string,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = actorOf(authSubject, tenantId, scope);
      const bodySha256 = createHash('sha256').update(message).digest('hex');
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await canDecide(client, actor))) return { status: 'forbidden' as const };
        const row = await lockVerification(client, tenantId, verificationId);
        if (!row) return { status: 'not_found' as const };
        if (row.status !== 'PENDING_VERIFICATION') return { status: 'conflict' as const };
        if (row.not_identified_state === 'SENT') return { status: 'conflict' as const };
        if (row.not_identified_state === 'SENDING' || row.not_identified_state === 'UNCERTAIN') {
          return { status: 'conflict' as const };
        }
        if (!row.phone_number_id) return { status: 'conflict' as const };
        const busy = await client.query(
          `SELECT 1 FROM conversation_jobs
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
           UNION ALL
           SELECT 1
           FROM quote_requests
           JOIN quote_versions
             ON quote_versions.tenant_id = quote_requests.tenant_id
            AND quote_versions.quote_request_id = quote_requests.id
           WHERE quote_requests.tenant_id = $1
             AND quote_requests.conversation_id = $2
             AND quote_versions.send_state = 'SENDING'
           LIMIT 1`,
          [tenantId, row.conversation_id],
        );
        if (busy.rowCount) return { status: 'busy' as const };
        await client.query(
          `UPDATE payment_verifications
           SET not_identified_state = 'SENDING',
               not_identified_message_sha256 = $3,
               not_identified_reason = $4,
               not_identified_by_auth_subject = $5,
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING_VERIFICATION'`,
          [tenantId, verificationId, bodySha256, reason, authSubject],
        );
        return {
          status: 'ok' as const,
          phoneNumberId: row.phone_number_id,
          to: row.whatsapp_user_id,
        };
      });
    },

    async completePaymentNotIdentified(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      messageId: string,
      message: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = actorOf(authSubject, tenantId, scope);
      const bodySha256 = createHash('sha256').update(message).digest('hex');
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await canDecide(client, actor))) return { status: 'forbidden' as const };
        const row = await lockVerification(client, tenantId, verificationId);
        if (!row) return { status: 'not_found' as const };
        if (
          row.status !== 'PENDING_VERIFICATION' ||
          row.not_identified_state !== 'SENDING' ||
          row.not_identified_message_sha256 !== bodySha256
        ) {
          return { status: 'conflict' as const };
        }
        const reason = row.not_identified_reason ?? '';
        await client.query(
          `UPDATE payment_verifications
           SET status = 'NOT_FOUND', verified_by_auth_subject = $3, verified_at = now(),
               decision_note = $4, not_identified_state = 'SENT',
               not_identified_message_id = $5, not_identified_sent_at = now(),
               updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING_VERIFICATION'`,
          [tenantId, verificationId, authSubject, reason, messageId],
        );
        // A reserva pausada pelo comprovante volta ao prazo normal com mais 30
        // minutos; sem novidade, a varredura expira e a IA oferece novos
        // horários (#462).
        await client.query(
          `UPDATE calendar_reservations
           SET hold_expires_at = now() + ($3 * interval '1 minute'),
               hold_paused_at = NULL,
               updated_at = now()
           WHERE id = (
             SELECT id
             FROM calendar_reservations
             WHERE tenant_id = $1
               AND conversation_id = $2
               AND status = 'AGUARDANDO_PIX'
               AND payment_confirmed_at IS NULL
             ORDER BY created_at DESC
             LIMIT 1
           )`,
          [tenantId, row.conversation_id, PAYMENT_NOT_IDENTIFIED_HOLD_MINUTES],
        );
        await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [tenantId, row.conversation_id, messageId, message],
        );
        await client.query(
          `UPDATE contacts SET stage = 'Aguardando pagamento', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.contact_id],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        // "Pagamento não identificado" é uma ação do assunto comprovante: não
        // inicia os 15 minutos de silêncio (jornada real de 02/12/2026, achado B).
        await closeActionablePendencies(client, {
          tenantId,
          status: 'RESOLVED',
          kind: 'PAYMENT_VERIFICATION',
          targetId: verificationId,
          startHumanWindow: false,
        });
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PAYMENT_NOT_IDENTIFIED', 'PAYMENT_VERIFICATION', $3, $4)`,
          [tenantId, authSubject, verificationId, correlationId],
        );
        return { status: 'ok' as const };
      });
    },

    async settlePaymentNotIdentifiedAttempt(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      state: 'FAILED' | 'UNCERTAIN',
      error: string,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = actorOf(authSubject, tenantId, scope);
      return transactions.asTenantActor(actor, async (client) => {
        await client.query(
          `UPDATE payment_verifications
           SET not_identified_state = $3, updated_at = now()
           WHERE tenant_id = $1 AND id = $2
             AND status = 'PENDING_VERIFICATION'
             AND not_identified_state = 'SENDING'
             AND not_identified_by_auth_subject = $4`,
          [tenantId, verificationId, state, authSubject],
        );
      });
    },
  };
}

export function readPaymentSettingsText(client: PoolClient, tenantId: string) {
  return client.query<{ not_identified_message: string }>(
    `SELECT not_identified_message FROM tenant_payment_settings WHERE tenant_id = $1`,
    [tenantId],
  );
}
