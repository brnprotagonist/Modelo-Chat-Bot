import type {
  CalendarReservation,
  CancelReservationResult,
  ConfirmReservationForPaymentResult,
  createDatabase,
} from '@pulso/database';
import { decryptSecret } from '../kapso/crypto.js';
import type { WhatsAppTextSender } from '../sales/contracts.js';
import {
  createGoogleCalendarAccessTokenCache,
  createGoogleCalendarFetch,
  deleteCalendarEvent,
  GoogleCalendarError,
  insertCalendarEvent,
  patchCalendarEvent,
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
    | 'confirmReservationForPayment'
    | 'restoreReservationForPayment'
    | 'markReservationEventConfirmed'
    | 'listReservationsPendingEventConfirmation'
    | 'claimReservationCustomerConfirmation'
    | 'getConversationOutboundTarget'
    | 'getConversationLastInbound'
    | 'recordReservationConfirmationMessage'
  >;
  /** OAuth com as credenciais do app Google; sem ele o evento não é criado. */
  google: Pick<GoogleCalendarOAuth, 'refreshAccessToken' | 'queryFreeBusy'> | null;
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

export type CustomerConfirmationNotice = 'sent' | 'already' | 'skipped' | 'failed' | 'none';

export type ConfirmReservationAfterPaymentResult = {
  reservation: CalendarReservation | null;
  warning: typeof RESERVATION_CONFIRM_WARNING | null;
  customerNotice: CustomerConfirmationNotice;
  eventSynced: boolean;
};

const CUSTOMER_CONFIRMATION_WINDOW_MS = 24 * 60 * 60 * 1000;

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

/** Resumo do evento depois do pagamento confirmado (#442). */
export function reservationConfirmedEventSummary(input: {
  serviceName: string;
  customerName: string | null;
}): string {
  const customerName = input.customerName?.trim() || 'Cliente';
  return `✅ Confirmado – ${input.serviceName} – ${customerName}`;
}

const confirmationLabelFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "sexta, 28/11 às 14:00"; mesmo formato de `agendaSlotLabel`. */
export function reservationSlotLabel(start: Date): string {
  const parts: Record<string, string> = {};
  for (const part of confirmationLabelFormatter.formatToParts(start)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const weekday = (parts.weekday ?? '').replace(/-feira$/u, '');
  return `${weekday}, ${parts.day}/${parts.month} às ${parts.hour}:${parts.minute}`;
}

export function reservationConfirmedCustomerText(input: {
  serviceName: string;
  startsAt: Date;
}): string {
  return `Pagamento confirmado! ${input.serviceName} agendado para ${reservationSlotLabel(input.startsAt)}. ✅ Se tiver alguma dúvida ou precisar de mais alguma coisa, é só me chamar por aqui.`;
}

export const RESERVATION_CONFIRM_WARNING = 'horario_indisponivel';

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

  /** Aviso de reserva confirmada; a coluna nova é a trava de idempotência. */
  async function sendCustomerConfirmation(input: {
    reservation: CalendarReservation;
    sender: WhatsAppTextSender;
    now: Date;
  }): Promise<CustomerConfirmationNotice> {
    const { reservation } = input;
    const lastInbound = await deps.database.getConversationLastInbound(
      reservation.tenantId,
      reservation.conversationId,
    );
    const windowOpen =
      lastInbound !== null &&
      input.now.getTime() - lastInbound.receivedAt.getTime() <= CUSTOMER_CONFIRMATION_WINDOW_MS;
    if (!windowOpen) {
      deps.logger?.warn(
        {
          tenantId: reservation.tenantId,
          conversationId: reservation.conversationId,
          reservationId: reservation.id,
          reason: 'janela_fechada',
        },
        'calendar reservation confirmation notice skipped outside the customer service window',
      );
      return 'skipped';
    }
    if (
      !(await deps.database.claimReservationCustomerConfirmation(
        reservation.tenantId,
        reservation.id,
      ))
    ) {
      return 'already';
    }
    const target = await deps.database.getConversationOutboundTarget(
      reservation.tenantId,
      reservation.conversationId,
    );
    if (!target) return 'skipped';
    const body = reservationConfirmedCustomerText({
      serviceName: reservation.serviceName,
      startsAt: reservation.startsAt,
    });
    const sent = await input.sender({ ...target, body });
    if (!('messageId' in sent)) {
      logFailure(
        'calendar_reservation_customer_confirmation_failed',
        { tenantId: reservation.tenantId, reservationId: reservation.id },
        new Error(sent.failure),
      );
      return 'failed';
    }
    await deps.database.recordReservationConfirmationMessage(
      reservation.tenantId,
      reservation.conversationId,
      sent.messageId,
      body,
    );
    return 'sent';
  }

  /** PATCH de confirmação; 404/410 recria o evento com o sufixo `r`. */
  async function confirmGoogleEvent(reservation: CalendarReservation): Promise<boolean> {
    try {
      const settings = await deps.database.getAgendaSettings(reservation.tenantId);
      const accessToken = await accessTokenFor(reservation.tenantId);
      if (!accessToken) throw new GoogleCalendarError('missing_refresh_token');
      const summary = reservationConfirmedEventSummary({
        serviceName: reservation.serviceName,
        customerName: reservation.customerName,
      });
      let eventId = reservation.googleEventId ?? reservationGoogleEventId(reservation.id);
      try {
        await patchCalendarEvent({ accessToken, eventId, summary }, request);
      } catch (error) {
        if (
          error instanceof GoogleCalendarError &&
          (error.status === 404 || error.status === 410)
        ) {
          eventId = `${reservationGoogleEventId(reservation.id)}r`;
          await insertCalendarEvent(
            {
              accessToken,
              eventId,
              summary,
              start: reservation.startsAt,
              end: reservation.endsAt,
              timeZone: settings.timeZone,
            },
            request,
          );
        } else {
          throw error;
        }
      }
      await deps.database.markReservationEventConfirmed(reservation.id, eventId);
      return true;
    } catch (error) {
      logFailure(
        'calendar_reservation_event_confirm_failed',
        { tenantId: reservation.tenantId, reservationId: reservation.id },
        error,
      );
      return false;
    }
  }

  /** O horário continua livre para o Google naquele intervalo exato. */
  async function slotFreeInGoogle(reservation: CalendarReservation): Promise<boolean> {
    if (!deps.google) return false;
    try {
      const accessToken = await accessTokenFor(reservation.tenantId);
      if (!accessToken) return false;
      const busy = await deps.google.queryFreeBusy({
        accessToken,
        timeMin: reservation.startsAt,
        timeMax: reservation.endsAt,
      });
      return !busy.some(
        (interval) => interval.start < reservation.endsAt && interval.end > reservation.startsAt,
      );
    } catch (error) {
      logFailure(
        'calendar_reservation_event_freebusy_failed',
        { tenantId: reservation.tenantId, reservationId: reservation.id },
        error,
      );
      return false;
    }
  }

  /**
   * Continua a confirmação depois do commit: evento no Google e, para reserva
   * vencida, freeBusy + restauração. Falha deixa a linha marcada para a
   * varredura retomar.
   */
  async function finishPaymentConfirmation(reservation: CalendarReservation): Promise<{
    reservation: CalendarReservation;
    warning: boolean;
    eventSynced: boolean;
  }> {
    let current = reservation;
    if (current.status === 'CANCELADA') {
      return { reservation: current, warning: false, eventSynced: false };
    }
    if (current.status === 'EXPIRADA') {
      if (!(await slotFreeInGoogle(current))) {
        return { reservation: current, warning: true, eventSynced: false };
      }
      const restored = await deps.database.restoreReservationForPayment(
        current.tenantId,
        current.id,
      );
      if (restored.outcome !== 'restored') {
        return { reservation: current, warning: true, eventSynced: false };
      }
      current = restored.reservation;
    }
    return {
      reservation: current,
      warning: false,
      eventSynced: await confirmGoogleEvent(current),
    };
  }

  return {
    /** Confirma a reserva da conversa depois do pagamento e sincroniza o aviso. */
    async confirmReservationAfterPayment(input: {
      tenantId: string;
      conversationId: string;
      sender?: WhatsAppTextSender | null;
      now?: Date;
      /** Marcação feita na transação do pagamento; sem ela, marca agora. */
      reservation?: ConfirmReservationForPaymentResult | null;
    }): Promise<ConfirmReservationAfterPaymentResult> {
      const result =
        input.reservation ??
        (await deps.database.confirmReservationForPayment(input.tenantId, input.conversationId));
      if (result.outcome === 'not_found') {
        return { reservation: null, warning: null, customerNotice: 'none', eventSynced: false };
      }
      if (result.outcome === 'unavailable') {
        return {
          reservation: result.reservation,
          warning: RESERVATION_CONFIRM_WARNING,
          customerNotice: 'none',
          eventSynced: false,
        };
      }

      const finished = await finishPaymentConfirmation(result.reservation);
      if (finished.warning) {
        return {
          reservation: finished.reservation,
          warning: RESERVATION_CONFIRM_WARNING,
          customerNotice: 'none',
          eventSynced: false,
        };
      }

      let customerNotice: CustomerConfirmationNotice = 'none';
      if (input.sender) {
        customerNotice = await sendCustomerConfirmation({
          reservation: finished.reservation,
          sender: input.sender,
          now: input.now ?? new Date(deps.now ? deps.now() : Date.now()),
        });
      } else if (result.outcome !== 'already_confirmed') {
        customerNotice = 'skipped';
      }
      return {
        reservation: finished.reservation,
        warning: null,
        customerNotice,
        eventSynced: finished.eventSynced,
      };
    },

    /** Retry da varredura para uma marcação de pagamento ainda não concluída. */
    finishPaymentConfirmation,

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
    /** Retry da varredura para um evento confirmado que falhou no Google. */
    confirmGoogleEvent,
  };
}

export type CalendarReservations = ReturnType<typeof createCalendarReservations>;
