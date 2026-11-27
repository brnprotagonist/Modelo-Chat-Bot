import type { CalendarReservation, CancelReservationResult, createDatabase } from '@pulso/database';
import { decryptSecret } from '../kapso/crypto.js';
import {
  createGoogleCalendarAccessTokenCache,
  createGoogleCalendarFetch,
  deleteCalendarEvent,
  GoogleCalendarError,
  insertCalendarEvent,
  type GoogleCalendarFetch,
  type GoogleCalendarOAuth,
} from './google-calendar.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Reserva provisória no Google Agenda (#440): a vaga bloqueia na tabela e o
 * evento entra transparente na agenda principal do dono. O evento é só um
 * espelho; a reserva é a fonte da verdade e o job de expiração corrige o resto.
 */
export type CalendarReservationsDeps = {
  database: Pick<
    Database,
    | 'getAgendaSettings'
    | 'createProvisionalReservation'
    | 'setReservationGoogleEvent'
    | 'cancelReservation'
    | 'getReservationForTenant'
    | 'markGoogleEventRemoved'
    | 'claimExpiredReservations'
    | 'listReservationsPendingEventRemoval'
    | 'wakeSalesWorkerForConversation'
    | 'loadGoogleRefreshTokenCiphertextForWorker'
  >;
  /** OAuth com as credenciais do app Google; sem ele o evento não é criado. */
  google: Pick<GoogleCalendarOAuth, 'refreshAccessToken'> | null;
  /** Chave de 32 bytes derivada de `KAPSO_KEY_ENCRYPTION_KEY`. */
  encryptionKey: Buffer | null;
  /** `fetch` do Google já configurado; testes passam o dublê. */
  request?: GoogleCalendarFetch;
  now?: () => number;
  logger?: CalendarReservationsLogger;
};

export type CalendarReservationsLogger = {
  warn(input: Record<string, unknown>, message: string): void;
};

export type ReserveSlotInput = {
  tenantId: string;
  conversationId: string;
  catalogItemId: string;
  start: Date;
  customerName: string | null;
  idempotencyKey: string;
};

export type ReserveSlotResult =
  | { ok: true; created: boolean; reservation: CalendarReservation }
  | { ok: false; reason: 'sem_vaga' | 'servico_sem_agenda' | 'google_error' };

export type CancelProvisionalReservationInput = {
  tenantId: string;
  reservationId: string;
  reason: string;
};

export type CancelProvisionalReservationResult = {
  status: CancelReservationResult;
  eventRemoved: boolean;
};

/** Id do evento: uuid sem hífens, hex minúsculo válido para o Google. */
export function reservationGoogleEventId(reservationId: string): string {
  return reservationId.replaceAll('-', '').toLowerCase();
}

export function reservationEventSummary(input: {
  serviceName: string;
  customerName: string | null;
}): string {
  const customerName = input.customerName?.trim() || 'Cliente';
  return `⏳ Aguardando Pix – ${input.serviceName} – ${customerName}`;
}

export function createCalendarReservations(deps: CalendarReservationsDeps) {
  const request = deps.request ?? createGoogleCalendarFetch();
  const tokenCache = deps.google
    ? createGoogleCalendarAccessTokenCache(deps.google, {
        ...(deps.now ? { now: deps.now } : {}),
      })
    : null;

  function logFailure(message: string, input: Record<string, unknown>, error: unknown): void {
    deps.logger?.warn(
      {
        ...input,
        ...(error instanceof GoogleCalendarError ? { kind: error.kind, status: error.status } : {}),
      },
      message,
    );
  }

  async function accessTokenFor(tenantId: string): Promise<string | null> {
    if (!deps.google || !deps.encryptionKey || !tokenCache) return null;
    const ciphertext = await deps.database.loadGoogleRefreshTokenCiphertextForWorker(tenantId);
    if (!ciphertext) return null;
    const refreshToken = decryptSecret(ciphertext, deps.encryptionKey);
    return tokenCache.get(tenantId, refreshToken);
  }

  /** Remove o evento e marca a linha; falha do Google fica para a varredura. */
  async function removeGoogleEvent(reservation: CalendarReservation): Promise<boolean> {
    if (!reservation.googleEventId || reservation.googleEventRemovedAt) return false;
    try {
      const accessToken = await accessTokenFor(reservation.tenantId);
      if (!accessToken) {
        logFailure(
          'calendar_reservation_event_removal_skipped',
          { tenantId: reservation.tenantId, reservationId: reservation.id },
          new GoogleCalendarError('missing_refresh_token'),
        );
        return false;
      }
      await deleteCalendarEvent({ accessToken, eventId: reservation.googleEventId }, request);
      return deps.database.markGoogleEventRemoved(reservation.id);
    } catch (error) {
      logFailure(
        'calendar_reservation_event_removal_failed',
        { tenantId: reservation.tenantId, reservationId: reservation.id },
        error,
      );
      return false;
    }
  }

  return {
    /**
     * Cria a reserva e o evento. A reserva entra primeiro porque ela é a vaga;
     * qualquer falha do Google cancela a reserva e devolve o horário.
     */
    async reserveSlot(input: ReserveSlotInput): Promise<ReserveSlotResult> {
      const settings = await deps.database.getAgendaSettings(input.tenantId);
      const service = settings.services.find((item) => item.catalogItemId === input.catalogItemId);
      if (!service) return { ok: false, reason: 'servico_sem_agenda' };

      const startsAt = input.start;
      const endsAt = new Date(startsAt.getTime() + service.durationMinutes * 60_000);
      const created = await deps.database.createProvisionalReservation({
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        catalogItemId: input.catalogItemId,
        customerName: input.customerName,
        startsAt,
        endsAt,
        idempotencyKey: input.idempotencyKey,
      });
      if (!created.ok) return created;

      const reservation = created.reservation;
      // Repetir a chave não cria segundo evento. A reserva viva sem evento é a
      // que falhou no meio: tenta o mesmo id de novo.
      if (reservation.googleEventId) {
        return { ok: true, created: created.created, reservation };
      }
      if (reservation.status !== 'AGUARDANDO_PIX') {
        return { ok: true, created: created.created, reservation };
      }

      const eventId = reservationGoogleEventId(reservation.id);
      try {
        const accessToken = await accessTokenFor(input.tenantId);
        if (!accessToken) throw new GoogleCalendarError('missing_refresh_token');
        await insertCalendarEvent(
          {
            accessToken,
            eventId,
            summary: reservationEventSummary({
              serviceName: reservation.serviceName,
              customerName: reservation.customerName,
            }),
            start: reservation.startsAt,
            end: reservation.endsAt,
            timeZone: settings.timeZone,
          },
          request,
        );
      } catch (error) {
        logFailure(
          'calendar_reservation_event_create_failed',
          {
            tenantId: input.tenantId,
            reservationId: reservation.id,
            conversationId: input.conversationId,
          },
          error,
        );
        await deps.database.cancelReservation(reservation.id, 'google_error');
        return { ok: false, reason: 'google_error' };
      }

      await deps.database.setReservationGoogleEvent(reservation.id, eventId);
      return {
        ok: true,
        created: created.created,
        reservation: { ...reservation, googleEventId: eventId },
      };
    },

    /** Cancela antes do pagamento e tira o evento; falha deixa para a varredura. */
    async cancelProvisionalReservation(
      input: CancelProvisionalReservationInput,
    ): Promise<CancelProvisionalReservationResult> {
      const status = await deps.database.cancelReservation(input.reservationId, input.reason);
      if (status !== 'cancelled' && status !== 'already_cancelled') {
        return { status, eventRemoved: false };
      }
      const reservation = await deps.database.getReservationForTenant(
        input.tenantId,
        input.reservationId,
      );
      if (!reservation) return { status, eventRemoved: false };
      return { status, eventRemoved: await removeGoogleEvent(reservation) };
    },

    /** O job de expiração reusa a mesma remoção do cancelamento. */
    removeGoogleEvent,
  };
}

export type CalendarReservations = ReturnType<typeof createCalendarReservations>;
