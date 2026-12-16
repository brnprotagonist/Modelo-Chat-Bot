import { describe, expect, it } from 'vitest';
import type { AgendaSettings, CalendarReservation } from '@pulso/database';
import { conversationStyleWarnings } from '../src/evals.js';
import type { GetFreeSlotsBatchInput } from '../src/integrations/calendar-availability.js';
import {
  findFreeSlots,
  nonOverlappingSlots,
  type CalendarInterval,
  type FreeSlot,
} from '../src/integrations/calendar-slots.js';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import type { ReserveSlotInput } from '../src/integrations/calendar-reservations.js';
import {
  agendaSlotLabel,
  applyAgendaAction,
  formatAgendaPrice,
  loadSalesAgenda,
  type SalesAgendaDeps,
} from '../src/sales/agenda.js';
import type { SalesAgendaContext } from '../src/sales/contracts.js';

/**
 * F3, F7, F9 e A13 da jornada do cliente: a oferta de horários de um serviço
 * com capacidade 1 não se sobrepõe, um segundo `reserve` vira reagendamento e a
 * confirmação nomeia a troca. Configuração de produção: Treinamento de 60
 * minutos, capacidade 1, segunda a sábado das 08:00 às 18:00.
 */

const tenantId = 'tenant-agenda-463';
const conversationId = 'conversation-agenda-463';
const trainingId = agendaCatalogItemId('Treinamento');
// 27/11/2026 é sexta-feira; 10:00Z é 07:00 em São Paulo (UTC-3 no período).
const now = new Date('2026-11-27T10:00:00.000Z');

const at = (time: string) => new Date(`2026-11-27T${time}:00-03:00`);

const catalog = [
  {
    kind: 'SERVICE' as const,
    name: 'Treinamento',
    priceCents: 15000,
    chargedBy: 'por sessão' as const,
  },
];

const paymentPix = {
  label: 'Pix da empresa',
  key_type: 'EMAIL' as const,
  key: 'pix@empresa.test',
  recipient_name: 'Empresa Teste',
};

function weeklyHours(): AgendaSettings['weeklyHours'] {
  return [1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    open: '08:00',
    close: '18:00',
    breaks: [],
  }));
}

function productionSettings(overrides: Partial<AgendaSettings> = {}): AgendaSettings {
  return {
    timeZone: 'America/Sao_Paulo',
    pixHoldMinutes: 30,
    weeklyHours: weeklyHours(),
    services: [
      { catalogItemId: trainingId, name: 'Treinamento', durationMinutes: 60, capacity: 1 },
    ],
    ...overrides,
  };
}

/** Disponibilidade de verdade (findFreeSlots) com o Google falso. */
function availability(busy: CalendarInterval[] = []): SalesAgendaDeps['availability'] {
  return {
    getFreeSlotsBatch: async (input: GetFreeSlotsBatchInput) => {
      const slots: Record<string, FreeSlot[]> = {};
      for (const service of input.services) {
        slots[service.catalogItemId] = findFreeSlots({
          now: input.now,
          timeZone: service.rules.timeZone,
          weeklyHours: service.rules.weeklyHours,
          durationMinutes: service.rules.durationMinutes,
          capacity: service.rules.capacity,
          reservations: service.reservations,
          busy,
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
  };
}

function loadDeps(input: {
  settings?: AgendaSettings;
  latestReservation?: CalendarReservation | null;
  busy?: CalendarInterval[];
  /** Oferta pronta; quando presente, dispensa o cálculo real de horários. */
  slots?: FreeSlot[];
}): SalesAgendaDeps {
  const freeSlots = input.slots ? availabilityWith(input.slots) : availability(input.busy);
  return {
    database: {
      getAgendaSettings: async () => input.settings ?? productionSettings(),
      listActiveReservations: async () => [],
      getOpenReservationForConversation: async () => null,
      getLatestReservationForConversation: async () =>
        input.latestReservation === undefined ? null : input.latestReservation,
    },
    availability: freeSlots,
    reservations: {
      reserveSlot: async () => {
        throw new Error('loadSalesAgenda não reserva');
      },
      cancelProvisionalReservation: async () => {
        throw new Error('loadSalesAgenda não cancela');
      },
    },
    now: () => now,
  };
}

/** Horários livres fixos, um por serviço pedido no lote. */
function availabilityWith(slots: FreeSlot[]): SalesAgendaDeps['availability'] {
  return {
    getFreeSlotsBatch: async (input: GetFreeSlotsBatchInput) => {
      const fixed: Record<string, FreeSlot[]> = {};
      for (const service of input.services) fixed[service.catalogItemId] = slots;
      return { slots: fixed, failure: null };
    },
  };
}

async function offeredSlotsFor(input: {
  settings?: AgendaSettings;
  latestReservation?: CalendarReservation | null;
  busy?: CalendarInterval[];
  slots?: FreeSlot[];
}) {
  const loaded = await loadSalesAgenda({
    deps: loadDeps(input),
    tenantId,
    conversationId,
    catalog,
    paymentPix,
  });
  if (!loaded.agenda) throw new Error(`agenda omitida: ${loaded.omission}`);
  return loaded.agenda.services[0]?.offeredSlots ?? [];
}

function expiredReservation(start: Date): CalendarReservation {
  return {
    id: 'reservation-expired',
    tenantId,
    conversationId,
    catalogItemId: trainingId,
    serviceName: 'Treinamento',
    customerName: 'Cliente',
    startsAt: start,
    endsAt: new Date(start.getTime() + 60 * 60_000),
    status: 'EXPIRADA',
    holdExpiresAt: new Date(start.getTime() - 1),
    googleEventId: null,
    googleEventRemovedAt: null,
    idempotencyKey: 'key-expired',
    cancelReason: 'reservation_expired',
    createdAt: new Date(start.getTime() - 60 * 60_000),
    updatedAt: new Date(start.getTime() - 1),
    confirmedAt: null,
    expiredAt: new Date(start.getTime() - 1),
    cancelledAt: null,
    customerNotifiedAt: null,
    customerNoticeSkippedReason: null,
    customerConfirmedNotifiedAt: null,
    googleEventConfirmedAt: null,
    paymentConfirmedAt: null,
  };
}

describe('oferta de horários do serviço', () => {
  it('não sobrepõe os 3 horários de um serviço de 60 minutos com capacidade 1', async () => {
    const offered = await offeredSlotsFor({});

    expect(offered.map((slot) => slot.label)).toEqual([
      'sexta, 27/11 às 08:00',
      'sexta, 27/11 às 09:00',
      'sexta, 27/11 às 10:00',
    ]);
    const intervals = offered.map((slot) => {
      const start = new Date(slot.start);
      return { start, end: new Date(start.getTime() + 60 * 60_000) };
    });
    for (let index = 1; index < intervals.length; index += 1) {
      expect(intervals[index]!.start.getTime()).toBeGreaterThanOrEqual(
        intervals[index - 1]!.end.getTime(),
      );
    }
  });

  it('mantém a oferta de hoje quando a capacidade é maior que 1', async () => {
    const offered = await offeredSlotsFor({
      settings: productionSettings({
        services: [
          { catalogItemId: trainingId, name: 'Treinamento', durationMinutes: 60, capacity: 2 },
        ],
      }),
    });

    // Capacidade 2 atende dois clientes ao mesmo tempo: o passo de 30 min segue.
    expect(offered.map((slot) => slot.label)).toEqual([
      'sexta, 27/11 às 08:00',
      'sexta, 27/11 às 08:30',
      'sexta, 27/11 às 09:00',
    ]);
  });

  it('mantém 3 horários para um serviço longo com capacidade 1', async () => {
    const offered = await offeredSlotsFor({
      settings: productionSettings({
        services: [
          { catalogItemId: trainingId, name: 'Treinamento', durationMinutes: 240, capacity: 1 },
        ],
      }),
    });

    expect(offered.map((slot) => slot.label)).toEqual([
      'sexta, 27/11 às 08:00',
      'sexta, 27/11 às 12:00',
      'sábado, 28/11 às 08:00',
    ]);
  });

  it('escolhe o próximo horário que começa no fim do anterior', () => {
    const picked = nonOverlappingSlots(
      [
        { start: at('08:00'), end: at('09:00') },
        { start: at('08:30'), end: at('09:30') },
        { start: at('09:00'), end: at('10:00') },
        { start: at('10:00'), end: at('11:00') },
      ],
      3,
    );
    expect(picked.map((slot) => slot.start.toISOString())).toEqual([
      at('08:00').toISOString(),
      at('09:00').toISOString(),
      at('10:00').toISOString(),
    ]);
  });

  it('não começa a oferta pelo horário que acabou de expirar', async () => {
    const expired = at('08:00');
    const offered = await offeredSlotsFor({ latestReservation: expiredReservation(expired) });

    expect(offered.map((slot) => slot.label)).toEqual([
      'sexta, 27/11 às 09:00',
      'sexta, 27/11 às 10:00',
      'sexta, 27/11 às 08:00',
    ]);
  });

  it('oferece o horário recém-expirado quando é o único livre', async () => {
    const expired = at('08:00');
    const offered = await offeredSlotsFor({
      latestReservation: expiredReservation(expired),
      slots: [{ start: expired, end: new Date(expired.getTime() + 60 * 60_000) }],
    });

    expect(offered.map((slot) => slot.label)).toEqual(['sexta, 27/11 às 08:00']);
  });
});

function agendaContext(overrides: Partial<SalesAgendaContext> = {}): SalesAgendaContext {
  return {
    services: [
      {
        catalogItemId: trainingId,
        name: 'Treinamento',
        durationMinutes: 60,
        price: formatAgendaPrice(15000),
        offeredSlots: [
          { start: at('08:00').toISOString(), label: agendaSlotLabel(at('08:00')) },
          { start: at('09:00').toISOString(), label: agendaSlotLabel(at('09:00')) },
          { start: at('10:00').toISOString(), label: agendaSlotLabel(at('10:00')) },
        ],
      },
    ],
    pixHoldMinutes: 30,
    pixKey: 'pix@empresa.test',
    openReservation: null,
    ...overrides,
  };
}

function openHold(start: Date): NonNullable<SalesAgendaContext['openReservation']> {
  return {
    id: 'reservation-open',
    catalogItemId: trainingId,
    start: start.toISOString(),
    label: agendaSlotLabel(start),
    status: 'AGUARDANDO_PIX',
    holdExpiresAt: new Date(start.getTime() + 30 * 60_000).toISOString(),
  };
}

/** Linha da reserva aberta no dublê, para o cancelamento ter o que alterar. */
function openReservationRow(start: Date): CalendarReservation {
  return {
    id: 'reservation-open',
    tenantId,
    conversationId,
    catalogItemId: trainingId,
    serviceName: 'Treinamento',
    customerName: 'Cliente',
    startsAt: start,
    endsAt: new Date(start.getTime() + 60 * 60_000),
    status: 'AGUARDANDO_PIX',
    holdExpiresAt: new Date(start.getTime() + 30 * 60_000),
    googleEventId: null,
    googleEventRemovedAt: null,
    idempotencyKey: 'key-open',
    cancelReason: null,
    createdAt: now,
    updatedAt: now,
    confirmedAt: null,
    expiredAt: null,
    cancelledAt: null,
    customerNotifiedAt: null,
    customerNoticeSkippedReason: null,
    customerConfirmedNotifiedAt: null,
    googleEventConfirmedAt: null,
    paymentConfirmedAt: null,
  };
}

function actionDeps(seed: readonly CalendarReservation[] = []) {
  const holds = new Map(seed.map((reservation) => [reservation.id, reservation]));
  const calls = { reserves: [] as ReserveSlotInput[], cancels: [] as string[] };
  const deps: SalesAgendaDeps = {
    database: {
      getAgendaSettings: async () => {
        throw new Error('ação de agenda não lê a configuração');
      },
      listActiveReservations: async () => {
        throw new Error('ação de agenda não lista reservas');
      },
      getOpenReservationForConversation: async () => {
        throw new Error('ação de agenda usa a reserva aberta do Context Pack');
      },
    },
    availability: {
      getFreeSlotsBatch: async () => {
        throw new Error('ação de agenda não calcula horários');
      },
    },
    reservations: {
      reserveSlot: async (input) => {
        calls.reserves.push(input);
        const reservation: CalendarReservation = {
          id: `reservation-${calls.reserves.length}`,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          catalogItemId: input.catalogItemId,
          serviceName: 'Treinamento',
          customerName: input.customerName,
          startsAt: input.start,
          endsAt: new Date(input.start.getTime() + 60 * 60_000),
          status: 'AGUARDANDO_PIX',
          holdExpiresAt: new Date(input.start.getTime() + 30 * 60_000),
          googleEventId: null,
          googleEventRemovedAt: null,
          idempotencyKey: input.idempotencyKey,
          cancelReason: null,
          createdAt: now,
          updatedAt: now,
          confirmedAt: null,
          expiredAt: null,
          cancelledAt: null,
          customerNotifiedAt: null,
          customerNoticeSkippedReason: null,
          customerConfirmedNotifiedAt: null,
          googleEventConfirmedAt: null,
          paymentConfirmedAt: null,
        };
        holds.set(reservation.id, reservation);
        return { ok: true as const, created: true, reservation };
      },
      cancelProvisionalReservation: async (input) => {
        calls.cancels.push(input.reservationId);
        const current = holds.get(input.reservationId);
        if (current) {
          holds.set(current.id, {
            ...current,
            status: 'CANCELADA',
            cancelReason: input.reason,
            cancelledAt: now,
          });
        }
        return { status: 'cancelled' as const, eventRemoved: true };
      },
    },
    now: () => now,
  };
  const openHolds = () =>
    [...holds.values()].filter((reservation) => reservation.status === 'AGUARDANDO_PIX');
  return { deps, calls, openHolds };
}

describe('reserva com reserva provisória aberta', () => {
  it('um segundo reserve vira reagendamento e deixa uma reserva aberta só', async () => {
    const oldStart = at('09:00');
    const newStart = at('10:00');
    const { deps, calls, openHolds } = actionDeps([openReservationRow(oldStart)]);
    const agenda = agendaContext({ openReservation: openHold(oldStart) });

    const result = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente',
      roundId: 'round-reserve-de-novo',
      agenda,
      action: { type: 'reserve', catalogItemId: trainingId, slotStart: newStart.toISOString() },
    });

    expect(result.kind).toBe('reserved');
    expect(calls.cancels).toEqual(['reservation-open']);
    expect(calls.reserves).toHaveLength(1);
    expect(calls.reserves[0]!.start.toISOString()).toBe(newStart.toISOString());
    expect(openHolds()).toHaveLength(1);
    expect(openHolds()[0]!.startsAt.toISOString()).toBe(newStart.toISOString());
  });
});

describe('confirmação do reagendamento', () => {
  it('nomeia a troca, mantém o 09:00 e passa nas regras de estilo', async () => {
    const { deps } = actionDeps();
    const oldStart = at('09:00');
    const newStart = at('10:00');

    const result = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente',
      roundId: 'round-reagendar',
      agenda: agendaContext({ openReservation: openHold(oldStart) }),
      action: {
        type: 'reschedule',
        catalogItemId: trainingId,
        slotStart: newStart.toISOString(),
      },
    });

    expect(result.kind).toBe('reserved');
    if (result.kind !== 'reserved') return;
    expect(result.replyParts[0]).toBe(
      'Troquei sua reserva de sexta, 27/11 às 09:00 para sexta, 27/11 às 10:00.',
    );
    expect(result.replyParts[0]).toContain('09:00');
    expect(result.replyParts[1]).toContain('pix@empresa.test');
    expect(result.replyParts[1]).toContain('30 minutos');
    expect(conversationStyleWarnings(result.replyParts)).toEqual([]);
  });

  it('a confirmação de uma reserva nova continua nomeando só o horário', async () => {
    const { deps } = actionDeps();

    const result = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente',
      roundId: 'round-reserva',
      agenda: agendaContext(),
      action: {
        type: 'reserve',
        catalogItemId: trainingId,
        slotStart: at('09:00').toISOString(),
      },
    });

    expect(result.kind).toBe('reserved');
    if (result.kind !== 'reserved') return;
    expect(result.replyParts[0]).toBe(
      `Perfeito, reservei sexta, 27/11 às 09:00! Faça o Pix de ${formatAgendaPrice(15000)} para a chave pix@empresa.test. A reserva fica segura por 30 minutos.`,
    );
  });
});
