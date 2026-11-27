import type { CalendarReservation } from '@pulso/database';
import { createIdleWorkerScheduler } from '../idle-worker-scheduler.js';
import {
  createCalendarReservations,
  type CalendarReservationsDeps,
} from './calendar-reservations.js';

/** O prazo do Pix é curto: a varredura olha as reservas vencidas a cada minuto. */
export const RESERVATION_EXPIRY_INTERVAL_MS = 60_000;

export type ReservationExpiryDeps = CalendarReservationsDeps & {
  /** Chamado depois de acordar o worker da conversa; o app liga no `wake` real. */
  onExpired?: (reservation: CalendarReservation) => void;
  onError?: (error: unknown) => void;
};

export type ReservationExpirySweepResult = {
  now: Date;
  expired: number;
  eventsRemoved: number;
  woken: number;
  pendingRetried: number;
  pendingRemoved: number;
  pendingConfirmed: number;
  eventsConfirmed: number;
};

/**
 * Expira as reservas vencidas, tira o evento e acorda a conversa. Um tenant com
 * Google fora do ar não interrompe os outros: cada reserva é isolada e o evento
 * que não sair fica pendente para a próxima varredura.
 */
export function createReservationExpirySweep(deps: ReservationExpiryDeps) {
  const calendar = createCalendarReservations(deps);

  async function runReservationExpirySweep(input: {
    now: Date;
  }): Promise<ReservationExpirySweepResult> {
    const result: ReservationExpirySweepResult = {
      now: input.now,
      expired: 0,
      eventsRemoved: 0,
      woken: 0,
      pendingRetried: 0,
      pendingRemoved: 0,
      pendingConfirmed: 0,
      eventsConfirmed: 0,
    };

    const claimed = await deps.database.claimExpiredReservations(50);
    result.expired = claimed.length;
    for (const reservation of claimed) {
      if (await calendar.removeGoogleEvent(reservation)) result.eventsRemoved += 1;

      try {
        const woken = await deps.database.wakeSalesWorkerForConversation(
          reservation.tenantId,
          reservation.conversationId,
        );
        if (woken) {
          result.woken += 1;
          deps.onExpired?.(reservation);
        }
      } catch (error) {
        deps.onError?.(error);
      }
    }

    const pending = await deps.database.listReservationsPendingEventRemoval(50);
    result.pendingRetried = pending.length;
    for (const reservation of pending) {
      if (await calendar.removeGoogleEvent(reservation)) result.pendingRemoved += 1;
    }

    // Pagamento confirmado com o Google fora do ar: a linha marcada não expira
    // e a mesma varredura retoma a confirmação, inclusive a restauração da
    // reserva que já tinha vencido. Para no horário do compromisso.
    const pendingConfirmation = await deps.database.listReservationsPendingEventConfirmation(50);
    result.pendingConfirmed = pendingConfirmation.length;
    for (const reservation of pendingConfirmation) {
      const finished = await calendar.finishPaymentConfirmation(reservation);
      if (finished.eventSynced) result.eventsConfirmed += 1;
    }

    return result;
  }

  return { runReservationExpirySweep };
}

export type ReservationExpirySweep = ReturnType<typeof createReservationExpirySweep>;

/**
 * Agenda a varredura no mesmo mecanismo dos outros workers: o banco é a fonte
 * da verdade e o timer só acorda o processo a cada minuto.
 */
export function startReservationExpiryWorker(deps: ReservationExpiryDeps) {
  const sweep = createReservationExpirySweep(deps);
  const scheduler = createIdleWorkerScheduler(
    async () => {
      await sweep.runReservationExpirySweep({ now: new Date() });
      return RESERVATION_EXPIRY_INTERVAL_MS;
    },
    (error) => deps.onError?.(error),
    RESERVATION_EXPIRY_INTERVAL_MS,
  );
  return {
    wake(delayMs = 0) {
      scheduler.wake(delayMs);
    },
    stop() {
      scheduler.stop();
    },
  };
}

export type ReservationExpiryWorker = ReturnType<typeof startReservationExpiryWorker>;
