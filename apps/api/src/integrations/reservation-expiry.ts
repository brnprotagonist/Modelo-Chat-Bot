import type { CalendarReservation, createDatabase } from '@pulso/database';
import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';
import {
  createCalendarReservations,
  type CalendarReservationsDeps,
} from './calendar-reservations.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Folga entre o relógio do processo e o do Neon: acorda logo depois do
 * vencimento e ainda expira dentro dos 5 s prometidos.
 */
const EXPIRY_CLOCK_SLACK_MS = 1_000;

/** Maior espera depois de falha de banco; o scheduler já faz backoff exponencial. */
export const RESERVATION_EXPIRY_RETRY_MS = 60_000;

export type ReservationExpiryDeps = CalendarReservationsDeps & {
  database: CalendarReservationsDeps['database'] & Pick<Database, 'nextReservationExpiryAt'>;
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
 * Espera até o próximo vencimento, limitada ao slot ocioso compartilhado: sem
 * nada vencendo, o worker não consulta o banco até o próximo vencimento.
 */
export function reservationExpiryDelay(nextDueAt: Date | null, now = Date.now()): number {
  const cap = untilNextRecoverySlot(now);
  if (!nextDueAt) return cap;
  const wait = nextDueAt.getTime() - now + EXPIRY_CLOCK_SLACK_MS;
  return Math.min(Math.max(wait, EXPIRY_CLOCK_SLACK_MS), cap);
}

/**
 * Acorda no vencimento da próxima reserva, não num relógio fixo. `wake()` é
 * chamado quando uma reserva nasce ou muda; o vencimento também é relido do
 * banco a cada varredura, porque a linha é a fonte da verdade.
 */
export function startReservationExpiryWorker(deps: ReservationExpiryDeps) {
  const sweep = createReservationExpirySweep(deps);
  const scheduler = createIdleWorkerScheduler(
    async () => {
      await sweep.runReservationExpirySweep({ now: new Date() });
      return reservationExpiryDelay(await deps.database.nextReservationExpiryAt());
    },
    (error) => deps.onError?.(error),
    RESERVATION_EXPIRY_RETRY_MS,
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

/**
 * Métodos que mexem no vencimento: criar, cancelar e confirmar uma reserva.
 * O worker dorme até o próximo vencimento, então toda mudança precisa de um
 * `wake()` explícito — sem ele a expiração só sairia no slot ocioso de 3 h.
 */
const RESERVATION_WAKE_METHODS = [
  'reserveSlot',
  'cancelProvisionalReservation',
  'confirmReservationAfterPayment',
] as const;

/**
 * Envolve a agenda para acordar o worker de vencimento a cada reserva criada,
 * cancelada ou confirmada. O `wake()` roda mesmo quando a chamada falha: a
 * falha também pode ter deixado uma reserva pendente para trás.
 */
export function wakeExpiryOnReservationChange<T extends object>(
  reservations: T,
  wake: () => void,
): T {
  const wrapped = { ...reservations } as Record<string, unknown>;
  for (const name of RESERVATION_WAKE_METHODS) {
    const original = wrapped[name];
    if (typeof original !== 'function') continue;
    wrapped[name] = async (...args: unknown[]) => {
      try {
        return await original.apply(reservations, args);
      } finally {
        wake();
      }
    };
  }
  return wrapped as T;
}
