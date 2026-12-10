import type { Pool, PoolClient } from 'pg';
import type { AgendaService } from './google-calendar-settings.js';
import { createTenantTransaction } from './tenant-transaction.js';

/**
 * Reserva da agenda da Pulso (#440). A provisória fica `AGUARDANDO_PIX` e
 * bloqueia a vaga até `hold_expires_at`; só `CONFIRMADA` ocupa a vaga depois
 * disso. O comprovante recebido pausa o prazo em `hold_paused_at`: a reserva
 * fica segura até a decisão do dono (#462). O evento no Google é opcional nesta
 * camada.
 */
export type CalendarReservationStatus = 'AGUARDANDO_PIX' | 'CONFIRMADA' | 'EXPIRADA' | 'CANCELADA';

export type CalendarReservation = {
  id: string;
  tenantId: string;
  conversationId: string;
  catalogItemId: string;
  serviceName: string;
  customerName: string | null;
  startsAt: Date;
  endsAt: Date;
  status: CalendarReservationStatus;
  holdExpiresAt: Date;
  googleEventId: string | null;
  googleEventRemovedAt: Date | null;
  idempotencyKey: string;
  cancelReason: string | null;
  createdAt: Date;
  updatedAt: Date;
  confirmedAt: Date | null;
  expiredAt: Date | null;
  cancelledAt: Date | null;
  customerNotifiedAt: Date | null;
  customerNoticeSkippedReason: string | null;
  customerConfirmedNotifiedAt: Date | null;
  googleEventConfirmedAt: Date | null;
  paymentConfirmedAt: Date | null;
};

export type CreateProvisionalReservationInput = {
  tenantId: string;
  conversationId: string;
  catalogItemId: string;
  customerName: string | null;
  startsAt: Date;
  endsAt: Date;
  idempotencyKey: string;
};

export type CreateProvisionalReservationResult =
  | { ok: true; created: boolean; reservation: CalendarReservation }
  | { ok: false; reason: 'sem_vaga' | 'servico_sem_agenda' };

export type CancelReservationResult =
  'cancelled' | 'already_cancelled' | 'not_cancellable' | 'not_found';

/** Resultado de confirmar a reserva na mesma ação do pagamento (#442). */
export type ConfirmReservationForPaymentResult =
  | { outcome: 'not_found' }
  | { outcome: 'already_confirmed'; reservation: CalendarReservation }
  | { outcome: 'confirmed'; reservation: CalendarReservation }
  | { outcome: 'restorable'; reservation: CalendarReservation }
  | { outcome: 'unavailable'; reservation: CalendarReservation };

export type RestoreReservationResult =
  | { outcome: 'restored'; reservation: CalendarReservation }
  | { outcome: 'no_capacity' | 'not_restorable' | 'not_found' };

type ReservationRow = {
  id: string;
  tenant_id: string;
  conversation_id: string;
  catalog_item_id: string;
  service_name: string;
  customer_name: string | null;
  starts_at: Date;
  ends_at: Date;
  status: CalendarReservationStatus;
  hold_expires_at: Date;
  hold_paused_at: Date | null;
  google_event_id: string | null;
  google_event_removed_at: Date | null;
  idempotency_key: string;
  cancel_reason: string | null;
  created_at: Date;
  updated_at: Date;
  confirmed_at: Date | null;
  expired_at: Date | null;
  cancelled_at: Date | null;
  customer_notified_at: Date | null;
  customer_notice_skipped_reason: string | null;
  customer_confirmed_notified_at: Date | null;
  google_event_confirmed_at: Date | null;
  payment_confirmed_at: Date | null;
};

const RESERVATION_COLUMNS = `id, tenant_id, conversation_id, catalog_item_id, service_name,
  customer_name, starts_at, ends_at, status, hold_expires_at, hold_paused_at, google_event_id,
  google_event_removed_at, idempotency_key, cancel_reason, created_at, updated_at,
  confirmed_at, expired_at, cancelled_at, customer_notified_at,
  customer_notice_skipped_reason, customer_confirmed_notified_at,
  google_event_confirmed_at, payment_confirmed_at`;

/**
 * Vaga ocupada: confirmada, provisória dentro do prazo do Pix, pausada por um
 * comprovante ou paga em qualquer estado elegível. O pagamento confirmado
 * prende a vaga até a varredura terminar a confirmação no Google (#442). O
 * comprovante pausa o prazo, então a vaga continua presa mesmo depois do
 * `hold_expires_at` original (#462).
 */
const ACTIVE_RESERVATION_PREDICATE = `(
  status = 'CONFIRMADA'
  OR (status = 'AGUARDANDO_PIX' AND (hold_expires_at > now() OR hold_paused_at IS NOT NULL))
  OR (payment_confirmed_at IS NOT NULL AND status IN ('AGUARDANDO_PIX', 'EXPIRADA'))
)`;

function mapReservation(row: ReservationRow): CalendarReservation {
  return {
    id: row.id,
    tenantId: row.tenant_id,
    conversationId: row.conversation_id,
    catalogItemId: row.catalog_item_id,
    serviceName: row.service_name,
    customerName: row.customer_name,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    status: row.status,
    holdExpiresAt: row.hold_expires_at,
    googleEventId: row.google_event_id,
    googleEventRemovedAt: row.google_event_removed_at,
    idempotencyKey: row.idempotency_key,
    cancelReason: row.cancel_reason,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    confirmedAt: row.confirmed_at,
    expiredAt: row.expired_at,
    cancelledAt: row.cancelled_at,
    customerNotifiedAt: row.customer_notified_at,
    customerNoticeSkippedReason: row.customer_notice_skipped_reason,
    customerConfirmedNotifiedAt: row.customer_confirmed_notified_at,
    googleEventConfirmedAt: row.google_event_confirmed_at,
    paymentConfirmedAt: row.payment_confirmed_at,
  };
}

function positiveLimit(limit: number): number {
  return Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 1;
}

async function findReservationByIdempotencyKey(
  client: PoolClient,
  tenantId: string,
  idempotencyKey: string,
): Promise<CalendarReservation | null> {
  const result = await client.query<ReservationRow>(
    `SELECT ${RESERVATION_COLUMNS}
     FROM calendar_reservations
     WHERE tenant_id = $1 AND idempotency_key = $2`,
    [tenantId, idempotencyKey],
  );
  const row = result.rows[0];
  return row ? mapReservation(row) : null;
}

/**
 * Marca o pagamento confirmado na reserva elegível da conversa (#442). Roda
 * dentro da transação que grava a confirmação do pagamento, então o pagamento
 * e a proteção da vaga commitam juntos. A reserva do passado ou já cancelada
 * nunca é tocada.
 */
export async function markReservationForConfirmedPayment(
  client: PoolClient,
  tenantId: string,
  conversationId: string,
): Promise<ConfirmReservationForPaymentResult> {
  // A transação do painel autentica o ator do Tenant; a reserva é atualizada
  // pela política do worker comercial. Restaura o principal antes de devolver
  // para a decisão de pagamento continuar com as próprias políticas.
  const previous = await client.query<{ worker: string | null; tenant: string | null }>(
    `SELECT current_setting('app.worker', true) AS worker,
            current_setting('app.tenant_id', true) AS tenant`,
  );
  const worker = previous.rows[0]?.worker ?? '';
  const tenant = previous.rows[0]?.tenant ?? '';
  await client.query(
    `SELECT set_config('app.worker', 'sales', true), set_config('app.tenant_id', $1, true)`,
    [tenantId],
  );
  try {
    return await confirmReservationForPaymentTx(client, tenantId, conversationId);
  } finally {
    // Se a transação já abortou, restaurar o principal também falha; o erro
    // original é que precisa chegar à decisão de pagamento.
    await client
      .query(`SELECT set_config('app.worker', $1, true), set_config('app.tenant_id', $2, true)`, [
        worker,
        tenant,
      ])
      .catch(() => undefined);
  }
}

async function confirmReservationForPaymentTx(
  client: PoolClient,
  tenantId: string,
  conversationId: string,
): Promise<ConfirmReservationForPaymentResult> {
  const locked = await client.query<ReservationRow>(
    `SELECT ${RESERVATION_COLUMNS}
     FROM calendar_reservations
     WHERE tenant_id = $1 AND conversation_id = $2
     ORDER BY created_at DESC
     LIMIT 1
     FOR UPDATE`,
    [tenantId, conversationId],
  );
  const row = locked.rows[0];
  if (!row) return { outcome: 'not_found' as const };
  // Fora do horário do compromisso nada é tocado: nem uma reserva antiga de
  // outra compra, nem o aviso de confirmação com data passada.
  if (row.starts_at.getTime() <= Date.now()) return { outcome: 'not_found' as const };
  if (row.status === 'CONFIRMADA') {
    return { outcome: 'already_confirmed' as const, reservation: mapReservation(row) };
  }
  // Só a reserva mais recente e ainda no futuro pode receber este pagamento.
  // Uma reserva antiga de outra compra nunca volta a valer.
  if (row.status !== 'AGUARDANDO_PIX' && row.status !== 'EXPIRADA') {
    return { outcome: 'not_found' as const };
  }

  // Um comprovante pausou o prazo: a vaga está segura até a decisão do dono,
  // mesmo que o `hold_expires_at` original já tenha passado (#462).
  const holdProtected = row.hold_expires_at.getTime() > Date.now() || row.hold_paused_at !== null;
  if (row.status === 'AGUARDANDO_PIX' && holdProtected) {
    const confirmed = await client.query<ReservationRow>(
      `UPDATE calendar_reservations
       SET status = 'CONFIRMADA', confirmed_at = now(), payment_confirmed_at = now(),
           hold_paused_at = NULL, updated_at = now(), google_event_confirmed_at = NULL
       WHERE tenant_id = $1 AND id = $2
       RETURNING ${RESERVATION_COLUMNS}`,
      [tenantId, row.id],
    );
    return { outcome: 'confirmed' as const, reservation: mapReservation(confirmed.rows[0]!) };
  }

  // O prazo passou: a vaga só continua se ainda houver capacidade. A contagem
  // exclui a própria linha e repete a trava de `createProvisionalReservation`.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
    `calendar_reservation:${tenantId}`,
    row.catalog_item_id,
  ]);
  const settings = await client.query<{ services: AgendaService[] }>(
    `SELECT services FROM google_calendar_settings WHERE tenant_id = $1`,
    [tenantId],
  );
  const service = Array.isArray(settings.rows[0]?.services)
    ? settings.rows[0].services.find((item) => item.catalogItemId === row.catalog_item_id)
    : undefined;
  const occupied = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count
     FROM calendar_reservations
     WHERE tenant_id = $1
       AND catalog_item_id = $2
       AND id <> $5
       AND starts_at < $4
       AND ends_at > $3
       AND ${ACTIVE_RESERVATION_PREDICATE}`,
    [tenantId, row.catalog_item_id, row.starts_at, row.ends_at, row.id],
  );
  if (!service || (occupied.rows[0]?.count ?? 0) >= service.capacity) {
    return { outcome: 'unavailable' as const, reservation: mapReservation(row) };
  }
  if (row.status === 'AGUARDANDO_PIX') {
    const confirmed = await client.query<ReservationRow>(
      `UPDATE calendar_reservations
       SET status = 'CONFIRMADA', confirmed_at = now(), payment_confirmed_at = now(),
           hold_paused_at = NULL, updated_at = now(), google_event_confirmed_at = NULL
       WHERE tenant_id = $1 AND id = $2
       RETURNING ${RESERVATION_COLUMNS}`,
      [tenantId, row.id],
    );
    return { outcome: 'confirmed' as const, reservation: mapReservation(confirmed.rows[0]!) };
  }
  const marked = await client.query<ReservationRow>(
    `UPDATE calendar_reservations
     SET payment_confirmed_at = now(), updated_at = now(), google_event_confirmed_at = NULL
     WHERE tenant_id = $1 AND id = $2
     RETURNING ${RESERVATION_COLUMNS}`,
    [tenantId, row.id],
  );
  return { outcome: 'restorable' as const, reservation: mapReservation(marked.rows[0]!) };
}

export function createCalendarReservationsStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    /**
     * Cria a reserva provisória numa transação só. A trava por empresa e
     * serviço serializa as criações concorrentes, então a contagem de vagas e
     * o insert enxergam o mesmo estado.
     */
    async createProvisionalReservation(
      input: CreateProvisionalReservationInput,
    ): Promise<CreateProvisionalReservationResult> {
      return transactions.asWorker('sales', input.tenantId, async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
          `calendar_reservation:${input.tenantId}`,
          input.catalogItemId,
        ]);

        const existing = await findReservationByIdempotencyKey(
          client,
          input.tenantId,
          input.idempotencyKey,
        );
        if (existing) return { ok: true as const, created: false, reservation: existing };

        const settings = await client.query<{
          pix_hold_minutes: number;
          services: AgendaService[];
        }>(
          `SELECT pix_hold_minutes, services
           FROM google_calendar_settings
           WHERE tenant_id = $1`,
          [input.tenantId],
        );
        const settingsRow = settings.rows[0];
        const service = Array.isArray(settingsRow?.services)
          ? settingsRow.services.find((item) => item.catalogItemId === input.catalogItemId)
          : undefined;
        if (!settingsRow || !service) return { ok: false as const, reason: 'servico_sem_agenda' };

        const occupied = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count
           FROM calendar_reservations
           WHERE tenant_id = $1
             AND catalog_item_id = $2
             AND starts_at < $4
             AND ends_at > $3
             AND ${ACTIVE_RESERVATION_PREDICATE}`,
          [input.tenantId, input.catalogItemId, input.startsAt, input.endsAt],
        );
        if ((occupied.rows[0]?.count ?? 0) >= service.capacity) {
          return { ok: false as const, reason: 'sem_vaga' };
        }

        const inserted = await client.query<ReservationRow>(
          `INSERT INTO calendar_reservations (
             tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
             starts_at, ends_at, status, hold_expires_at, idempotency_key
           ) VALUES (
             $1, $2, $3, $4, $5, $6, $7, 'AGUARDANDO_PIX',
             now() + ($8 * interval '1 minute'), $9
           )
           ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
           RETURNING ${RESERVATION_COLUMNS}`,
          [
            input.tenantId,
            input.conversationId,
            input.catalogItemId,
            service.name,
            input.customerName,
            input.startsAt,
            input.endsAt,
            settingsRow.pix_hold_minutes,
            input.idempotencyKey,
          ],
        );
        const row = inserted.rows[0];
        if (row) return { ok: true as const, created: true, reservation: mapReservation(row) };

        // Outra transação gravou a mesma chave entre a leitura e o insert.
        const raced = await findReservationByIdempotencyKey(
          client,
          input.tenantId,
          input.idempotencyKey,
        );
        if (!raced) throw new Error('calendar reservation idempotency conflict without a row');
        return { ok: true as const, created: false, reservation: raced };
      });
    },

    /** Intervalos ocupados que alimentam `findFreeSlots`. */
    async listActiveReservations(
      tenantId: string,
      catalogItemId: string,
      from: Date,
      to: Date,
    ): Promise<{ start: Date; end: Date }[]> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{ starts_at: Date; ends_at: Date }>(
          `SELECT starts_at, ends_at
           FROM calendar_reservations
           WHERE tenant_id = $1
             AND catalog_item_id = $2
             AND starts_at < $4
             AND ends_at > $3
             AND ${ACTIVE_RESERVATION_PREDICATE}
           ORDER BY starts_at`,
          [tenantId, catalogItemId, from, to],
        );
        return result.rows.map((row) => ({ start: row.starts_at, end: row.ends_at }));
      });
    },

    async setReservationGoogleEvent(id: string, eventId: string): Promise<boolean> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query(
          `UPDATE calendar_reservations
           SET google_event_id = $2, updated_at = now()
           WHERE id = $1`,
          [id, eventId],
        );
        return result.rowCount === 1;
      });
    },

    /** Cancela só a reserva provisória; repetir depois não muda a linha. */
    async cancelReservation(id: string, reason: string): Promise<CancelReservationResult> {
      return transactions.asWorker('sales', null, async (client) => {
        const cancelled = await client.query(
          `UPDATE calendar_reservations
           SET status = 'CANCELADA',
               cancelled_at = now(),
               cancel_reason = $2,
               updated_at = now()
           WHERE id = $1 AND status = 'AGUARDANDO_PIX'
           RETURNING id`,
          [id, reason],
        );
        if (cancelled.rowCount === 1) return 'cancelled' as const;
        const current = await client.query<{ status: CalendarReservationStatus }>(
          `SELECT status FROM calendar_reservations WHERE id = $1`,
          [id],
        );
        const row = current.rows[0];
        if (!row) return 'not_found' as const;
        return row.status === 'CANCELADA'
          ? ('already_cancelled' as const)
          : ('not_cancellable' as const);
      });
    },

    /**
     * Job de expiração entre empresas: cada reserva vencida sai uma vez só.
     * Duas chamadas em paralelo dividem as linhas com SKIP LOCKED.
     */
    async claimExpiredReservations(limit: number): Promise<CalendarReservation[]> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query<ReservationRow>(
          `UPDATE calendar_reservations
           SET status = 'EXPIRADA',
               expired_at = now(),
               cancel_reason = 'reservation_expired',
               updated_at = now()
           WHERE id IN (
             SELECT id
             FROM calendar_reservations
             WHERE status = 'AGUARDANDO_PIX'
               AND hold_expires_at <= now()
               AND hold_paused_at IS NULL
               AND payment_confirmed_at IS NULL
             ORDER BY hold_expires_at
             FOR UPDATE SKIP LOCKED
             LIMIT $1
           )
           RETURNING ${RESERVATION_COLUMNS}`,
          [positiveLimit(limit)],
        );
        return result.rows.map(mapReservation);
      });
    },

    /**
     * Próximo vencimento ainda pendente, para o worker dormir até ele em vez de
     * consultar o banco a cada minuto. `null` quando não há reserva a expirar.
     */
    async nextReservationExpiryAt(): Promise<Date | null> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query<{ next: Date | null }>(
          `SELECT min(hold_expires_at) AS next
           FROM calendar_reservations
           WHERE status = 'AGUARDANDO_PIX'
             AND hold_paused_at IS NULL
             AND payment_confirmed_at IS NULL`,
        );
        return result.rows[0]?.next ?? null;
      });
    },

    async markGoogleEventRemoved(id: string): Promise<boolean> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query(
          `UPDATE calendar_reservations
           SET google_event_removed_at = now(), updated_at = now()
           WHERE id = $1
             AND google_event_id IS NOT NULL
             AND google_event_removed_at IS NULL`,
          [id],
        );
        return result.rowCount === 1;
      });
    },

    async listReservationsPendingEventRemoval(limit: number): Promise<CalendarReservation[]> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query<ReservationRow>(
          `SELECT ${RESERVATION_COLUMNS}
           FROM calendar_reservations
           WHERE status IN ('EXPIRADA', 'CANCELADA')
             AND google_event_id IS NOT NULL
             AND google_event_removed_at IS NULL
           ORDER BY updated_at
           LIMIT $1`,
          [positiveLimit(limit)],
        );
        return result.rows.map(mapReservation);
      });
    },

    async getOpenReservationForConversation(
      tenantId: string,
      conversationId: string,
    ): Promise<CalendarReservation | null> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<ReservationRow>(
          `SELECT ${RESERVATION_COLUMNS}
           FROM calendar_reservations
           WHERE tenant_id = $1
             AND conversation_id = $2
             AND status IN ('AGUARDANDO_PIX', 'CONFIRMADA')
           ORDER BY created_at DESC
           LIMIT 1`,
          [tenantId, conversationId],
        );
        const row = result.rows[0];
        return row ? mapReservation(row) : null;
      });
    },

    /** Leitura da reserva para a remoção do evento fora da transação de cancelamento. */
    async getReservationForTenant(
      tenantId: string,
      reservationId: string,
    ): Promise<CalendarReservation | null> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<ReservationRow>(
          `SELECT ${RESERVATION_COLUMNS}
           FROM calendar_reservations
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, reservationId],
        );
        const row = result.rows[0];
        return row ? mapReservation(row) : null;
      });
    },

    /** Última reserva da conversa: o turno que acorda depois da expiração lê o gatilho daqui. */
    async getLatestReservationForConversation(
      tenantId: string,
      conversationId: string,
    ): Promise<CalendarReservation | null> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<ReservationRow>(
          `SELECT ${RESERVATION_COLUMNS}
           FROM calendar_reservations
           WHERE tenant_id = $1 AND conversation_id = $2
           ORDER BY created_at DESC
           LIMIT 1`,
          [tenantId, conversationId],
        );
        const row = result.rows[0];
        return row ? mapReservation(row) : null;
      });
    },

    /**
     * Marca o aviso de expiração como resolvido. Só a primeira chamada muda a
     * linha: um worker acordado duas vezes não avisa o cliente de novo.
     */
    async markReservationCustomerNotice(
      tenantId: string,
      reservationId: string,
      result: { notified: true } | { skippedReason: string },
    ): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const updated = await client.query(
          `UPDATE calendar_reservations
           SET customer_notified_at = CASE WHEN $3 THEN now() ELSE customer_notified_at END,
               customer_notice_skipped_reason = $4,
               updated_at = now()
           WHERE tenant_id = $1
             AND id = $2
             AND customer_notified_at IS NULL
           RETURNING id`,
          [
            tenantId,
            reservationId,
            'notified' in result,
            'skippedReason' in result ? result.skippedReason : null,
          ],
        );
        return updated.rowCount === 1;
      });
    },

    /** Última mensagem de entrada da conversa: a janela de 24 horas do WhatsApp. */
    async getConversationLastInbound(
      tenantId: string,
      conversationId: string,
    ): Promise<{ externalMessageId: string; receivedAt: Date } | null> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{ external_message_id: string; received_at: Date }>(
          `SELECT external_message_id, received_at
           FROM messages
           WHERE tenant_id = $1
             AND conversation_id = $2
             AND direction = 'INBOUND'
           ORDER BY received_at DESC
           LIMIT 1`,
          [tenantId, conversationId],
        );
        const row = result.rows[0];
        return row
          ? { externalMessageId: row.external_message_id, receivedAt: row.received_at }
          : null;
      });
    },

    /**
     * Acorda o worker da conversa pelo mesmo caminho de uma mensagem nova:
     * incrementa a geração do job. O job existente é reaproveitado; sem ele, a
     * conversa precisa de número e da última mensagem de entrada.
     */
    async wakeSalesWorkerForConversation(
      tenantId: string,
      conversationId: string,
    ): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const bumped = await client.query(
          `UPDATE conversation_jobs
           SET generation = generation + 1,
               retry_count = 0,
               available_at = now(),
               updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2
           RETURNING id`,
          [tenantId, conversationId],
        );
        if (bumped.rowCount === 1) return true;

        const inserted = await client.query(
          `INSERT INTO conversation_jobs (
             tenant_id, conversation_id, phone_number_id, latest_external_message_id
           )
           SELECT conversations.tenant_id, conversations.id, conversations.phone_number_id,
                  latest_inbound.external_message_id
           FROM conversations
           JOIN LATERAL (
             SELECT messages.external_message_id
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
               AND messages.direction = 'INBOUND'
             ORDER BY messages.received_at DESC
             LIMIT 1
           ) AS latest_inbound ON true
           WHERE conversations.tenant_id = $1
             AND conversations.id = $2
             AND conversations.phone_number_id IS NOT NULL
           ON CONFLICT (tenant_id, conversation_id) DO UPDATE
           SET generation = conversation_jobs.generation + 1,
               retry_count = 0,
               available_at = now(),
               updated_at = now()
           RETURNING id`,
          [tenantId, conversationId],
        );
        return inserted.rowCount === 1;
      });
    },

    /**
     * Confirma a reserva da conversa na mesma transação da decisão de pagamento
     * (#442). A linha mais recente é travada com `FOR UPDATE`; reserva vencida
     * só volta se a vaga ainda existir, contada sob a mesma trava de criação.
     */
    async confirmReservationForPayment(
      tenantId: string,
      conversationId: string,
    ): Promise<ConfirmReservationForPaymentResult> {
      return transactions.asWorker('sales', tenantId, (client) =>
        confirmReservationForPaymentTx(client, tenantId, conversationId),
      );
    },

    /** Fecha a confirmação de uma reserva vencida depois do freeBusy do Google. */
    async restoreReservationForPayment(
      tenantId: string,
      reservationId: string,
    ): Promise<RestoreReservationResult> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const catalog = await client.query<{ catalog_item_id: string }>(
          `SELECT catalog_item_id FROM calendar_reservations
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, reservationId],
        );
        const catalogItemId = catalog.rows[0]?.catalog_item_id;
        if (!catalogItemId) return { outcome: 'not_found' as const };
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`, [
          `calendar_reservation:${tenantId}`,
          catalogItemId,
        ]);
        const locked = await client.query<ReservationRow>(
          `SELECT ${RESERVATION_COLUMNS}
           FROM calendar_reservations
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [tenantId, reservationId],
        );
        const row = locked.rows[0];
        if (!row) return { outcome: 'not_found' as const };
        if (row.status === 'CONFIRMADA') {
          return { outcome: 'restored' as const, reservation: mapReservation(row) };
        }
        if (row.status !== 'AGUARDANDO_PIX' && row.status !== 'EXPIRADA') {
          return { outcome: 'not_restorable' as const };
        }
        if (!row.payment_confirmed_at) return { outcome: 'not_restorable' as const };
        const settings = await client.query<{ services: AgendaService[] }>(
          `SELECT services FROM google_calendar_settings WHERE tenant_id = $1`,
          [tenantId],
        );
        const service = Array.isArray(settings.rows[0]?.services)
          ? settings.rows[0].services.find((item) => item.catalogItemId === row.catalog_item_id)
          : undefined;
        const occupied = await client.query<{ count: number }>(
          `SELECT count(*)::int AS count
           FROM calendar_reservations
           WHERE tenant_id = $1
             AND catalog_item_id = $2
             AND id <> $5
             AND starts_at < $4
             AND ends_at > $3
             AND ${ACTIVE_RESERVATION_PREDICATE}`,
          [tenantId, row.catalog_item_id, row.starts_at, row.ends_at, row.id],
        );
        if (!service || (occupied.rows[0]?.count ?? 0) >= service.capacity) {
          return { outcome: 'no_capacity' as const };
        }
        const restored = await client.query<ReservationRow>(
          `UPDATE calendar_reservations
           SET status = 'CONFIRMADA', confirmed_at = now(), hold_paused_at = NULL,
               updated_at = now(), google_event_confirmed_at = NULL
           WHERE tenant_id = $1 AND id = $2
           RETURNING ${RESERVATION_COLUMNS}`,
          [tenantId, row.id],
        );
        return { outcome: 'restored' as const, reservation: mapReservation(restored.rows[0]!) };
      });
    },

    /** Marca o evento já renomeado para "✅ Confirmado" e limpa a remoção. */
    async markReservationEventConfirmed(id: string, eventId: string | null): Promise<boolean> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query(
          `UPDATE calendar_reservations
           SET google_event_id = COALESCE($2, google_event_id),
               google_event_removed_at = NULL,
               google_event_confirmed_at = now(),
               updated_at = now()
           WHERE id = $1`,
          [id, eventId],
        );
        return result.rowCount === 1;
      });
    },

    /** Eventos confirmados ou pagos que ainda não receberam o resumo: retry da varredura. */
    async listReservationsPendingEventConfirmation(limit: number): Promise<CalendarReservation[]> {
      return transactions.asWorker('sales', null, async (client) => {
        const result = await client.query<ReservationRow>(
          `SELECT ${RESERVATION_COLUMNS}
           FROM calendar_reservations
           WHERE starts_at > now()
             AND (
               (status = 'CONFIRMADA' AND google_event_confirmed_at IS NULL)
               OR (payment_confirmed_at IS NOT NULL AND google_event_confirmed_at IS NULL)
               OR (payment_confirmed_at IS NOT NULL AND status <> 'CONFIRMADA')
             )
           ORDER BY updated_at
           LIMIT $1`,
          [positiveLimit(limit)],
        );
        return result.rows.map(mapReservation);
      });
    },

    /** Trava de idempotência do aviso de confirmação ao cliente. */
    async claimReservationCustomerConfirmation(
      tenantId: string,
      reservationId: string,
    ): Promise<boolean> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const claimed = await client.query(
          `UPDATE calendar_reservations
           SET customer_confirmed_notified_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2
             AND customer_confirmed_notified_at IS NULL
           RETURNING id`,
          [tenantId, reservationId],
        );
        return claimed.rowCount === 1;
      });
    },

    /** Destino do aviso determinístico depois do pagamento confirmado. */
    async getConversationOutboundTarget(
      tenantId: string,
      conversationId: string,
    ): Promise<{ phoneNumberId: string; to: string } | null> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{
          phone_number_id: string | null;
          whatsapp_user_id: string;
        }>(
          `SELECT conversations.phone_number_id, contacts.whatsapp_user_id
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
             AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
          [tenantId, conversationId],
        );
        const row = result.rows[0];
        if (!row?.phone_number_id) return null;
        return { phoneNumberId: row.phone_number_id, to: row.whatsapp_user_id };
      });
    },

    /** Grava o texto do aviso de confirmação no histórico da conversa. */
    async recordReservationConfirmationMessage(
      tenantId: string,
      conversationId: string,
      externalMessageId: string,
      body: string,
    ): Promise<void> {
      await transactions.asWorker('sales', tenantId, async (client) => {
        await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [tenantId, conversationId, externalMessageId, body],
        );
      });
    },

    /**
     * Ciphertext do refresh token para `createCalendarAvailability`, que não
     * fala com a RLS de membro. Só a conexão ativa da empresa é devolvida.
     */
    async loadGoogleRefreshTokenCiphertextForWorker(tenantId: string): Promise<string | null> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<{ refresh_token_ciphertext: string | null }>(
          `SELECT refresh_token_ciphertext
           FROM tenant_google_calendar_connections
           WHERE tenant_id = $1
             AND disconnected_at IS NULL`,
          [tenantId],
        );
        return result.rows[0]?.refresh_token_ciphertext ?? null;
      });
    },
  };
}
