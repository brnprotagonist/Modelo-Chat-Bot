import { randomUUID } from 'node:crypto';
import type { CalendarReservation, createDatabase } from '@pulso/database';
import { findFreeSlots } from '../integrations/calendar-slots.js';
import {
  applyAgendaAction,
  loadSalesAgenda,
  type AgendaActionResult,
  type SalesAgendaDeps,
} from './agenda.js';
import { lastInboundText } from './agenda-request.js';
import type { AgendaAction, ContextPack, SalesAgendaContext } from './contracts.js';

type Database = ReturnType<typeof createDatabase>;

/** Limite em memória: o simulador não é fonte de verdade nem cresce sem fim. */
const MAX_SIMULATION_SESSIONS = 100;

type SimulationReservationState = {
  settings: Awaited<ReturnType<Database['getAgendaSettings']>> | null;
  reservations: Map<string, CalendarReservation>;
  openReservationId: string | null;
};

const sessions = new Map<string, SimulationReservationState>();

export type SimulationAgendaInput = {
  database: Pick<Database, 'getAgendaSettings' | 'listActiveReservations'>;
  paymentPix: {
    label: string;
    keyType: 'CPF' | 'CNPJ' | 'EMAIL' | 'PHONE' | 'RANDOM';
    key: string;
    recipientName: string;
  } | null;
  now?: (() => Date) | undefined;
};

export type SimulationAgenda = {
  loadAgenda(context: ContextPack): Promise<ContextPack['agenda'] | null>;
  applyAction(input: {
    tenantId: string;
    agenda: SalesAgendaContext;
    action: AgendaAction;
    roundId: string;
    customerName: string | null;
  }): Promise<AgendaActionResult>;
};

/** Semente estável da simulação: o histórico do teste começa na mesma mensagem. */
export function simulationAgendaKey(
  tenantId: string,
  messages: ReadonlyArray<{ role: string; content: string }>,
): string {
  const seed = messages
    .find((message) => message.role === 'user')
    ?.content.trim()
    .toLowerCase();
  return `${tenantId}:${seed ?? ''}`;
}

function sessionFor(key: string): SimulationReservationState {
  const existing = sessions.get(key);
  if (existing) {
    sessions.delete(key);
    sessions.set(key, existing);
    return existing;
  }
  const created: SimulationReservationState = {
    settings: null,
    reservations: new Map(),
    openReservationId: null,
  };
  sessions.set(key, created);
  while (sessions.size > MAX_SIMULATION_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest === undefined) break;
    sessions.delete(oldest);
  }
  return created;
}

/** Só o teste pode limpar o estado entre cenários; nunca é chamado pela rota. */
export function resetSimulationAgendaSessions(): void {
  sessions.clear();
}

/**
 * Agenda do simulador do Meu Assistente. Usa as mesmas funções puras do
 * WhatsApp, mas as reservas vivem só neste processo: nenhuma linha comercial e
 * nenhuma chamada ao Google.
 */
export function createSimulationAgenda(
  input: SimulationAgendaInput,
  key: string,
): SimulationAgenda {
  const state = sessionFor(key);
  const now = () => (input.now ? input.now() : new Date());

  const deps: SalesAgendaDeps = {
    database: {
      getAgendaSettings: async (tenantId) => {
        state.settings = await input.database.getAgendaSettings(tenantId);
        return state.settings;
      },
      listActiveReservations: async (tenantId, catalogItemId, from, to) => {
        const real = await input.database.listActiveReservations(tenantId, catalogItemId, from, to);
        const simulated = [...state.reservations.values()]
          .filter(
            (reservation) =>
              reservation.status === 'AGUARDANDO_PIX' &&
              reservation.catalogItemId === catalogItemId &&
              reservation.startsAt < to &&
              reservation.endsAt > from,
          )
          .map((reservation) => ({ start: reservation.startsAt, end: reservation.endsAt }));
        return [...real, ...simulated];
      },
      getOpenReservationForConversation: async () => {
        const open = state.openReservationId
          ? state.reservations.get(state.openReservationId)
          : null;
        return open && open.status === 'AGUARDANDO_PIX' ? open : null;
      },
    },
    availability: {
      getFreeSlotsBatch: async (batch) => {
        const slots: Record<string, ReturnType<typeof findFreeSlots>> = {};
        for (const service of batch.services) {
          slots[service.catalogItemId] = findFreeSlots({
            now: batch.now,
            timeZone: service.rules.timeZone,
            weeklyHours: service.rules.weeklyHours,
            durationMinutes: service.rules.durationMinutes,
            capacity: service.rules.capacity,
            reservations: service.reservations,
            // Sem Google no simulador: a agenda externa entra como vazia.
            busy: [],
            ...(service.rules.limit === undefined ? {} : { limit: service.rules.limit }),
            ...(service.rules.horizonDays === undefined
              ? {}
              : { horizonDays: service.rules.horizonDays }),
            ...(service.rules.stepMinutes === undefined
              ? {}
              : { stepMinutes: service.rules.stepMinutes }),
          });
        }
        return { slots, failure: null };
      },
    },
    reservations: {
      reserveSlot: async (reserve) => {
        const settings = await input.database.getAgendaSettings(reserve.tenantId);
        const service = settings.services.find(
          (item) => item.catalogItemId === reserve.catalogItemId,
        );
        if (!service) return { ok: false, reason: 'servico_sem_agenda' };
        const existing = [...state.reservations.values()].find(
          (reservation) => reservation.idempotencyKey === reserve.idempotencyKey,
        );
        if (existing) return { ok: true, created: false, reservation: existing };
        const created: CalendarReservation = {
          id: `simulation-${randomUUID()}`,
          tenantId: reserve.tenantId,
          conversationId: 'simulation',
          catalogItemId: reserve.catalogItemId,
          serviceName: service.name,
          customerName: reserve.customerName,
          startsAt: reserve.start,
          endsAt: new Date(reserve.start.getTime() + service.durationMinutes * 60_000),
          status: 'AGUARDANDO_PIX',
          holdExpiresAt: new Date(now().getTime() + settings.pixHoldMinutes * 60_000),
          googleEventId: null,
          googleEventRemovedAt: null,
          idempotencyKey: reserve.idempotencyKey,
          cancelReason: null,
          createdAt: now(),
          updatedAt: now(),
          confirmedAt: null,
          expiredAt: null,
          cancelledAt: null,
          customerNotifiedAt: null,
          customerNoticeSkippedReason: null,
          customerConfirmedNotifiedAt: null,
          googleEventConfirmedAt: null,
          paymentConfirmedAt: null,
        };
        state.reservations.set(created.id, created);
        state.openReservationId = created.id;
        return { ok: true, created: true, reservation: created };
      },
      cancelProvisionalReservation: async (cancel) => {
        const reservation = state.reservations.get(cancel.reservationId);
        if (!reservation) return { status: 'not_found', eventRemoved: false };
        if (reservation.status === 'CANCELADA') {
          return { status: 'already_cancelled', eventRemoved: false };
        }
        if (reservation.status !== 'AGUARDANDO_PIX') {
          return { status: 'not_cancellable', eventRemoved: false };
        }
        state.reservations.set(reservation.id, {
          ...reservation,
          status: 'CANCELADA',
          cancelReason: cancel.reason,
          cancelledAt: now(),
          updatedAt: now(),
        });
        if (state.openReservationId === reservation.id) state.openReservationId = null;
        return { status: 'cancelled', eventRemoved: false };
      },
    },
    now,
  };

  return {
    async loadAgenda(context) {
      const loaded = await loadSalesAgenda({
        deps,
        tenantId: context.tenant.id,
        conversationId: 'simulation',
        catalog: context.approved_catalog ?? [],
        paymentPix: input.paymentPix
          ? {
              label: input.paymentPix.label,
              key_type: input.paymentPix.keyType,
              key: input.paymentPix.key,
              recipient_name: input.paymentPix.recipientName,
            }
          : null,
        requestText: lastInboundText(context),
      });
      return loaded.agenda;
    },
    applyAction(action) {
      return applyAgendaAction({
        deps,
        tenantId: action.tenantId,
        conversationId: 'simulation',
        customerName: action.customerName,
        roundId: action.roundId,
        agenda: action.agenda,
        action: action.action,
      });
    },
  };
}
