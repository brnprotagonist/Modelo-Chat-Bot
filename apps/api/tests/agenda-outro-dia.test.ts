import { describe, expect, it } from 'vitest';
import type { AgendaSettings, CalendarReservation } from '@pulso/database';
import { conversationStyleWarnings } from '../src/evals.js';
import type { GetFreeSlotsBatchInput } from '../src/integrations/calendar-availability.js';
import {
  findFreeSlots,
  type CalendarInterval,
  type FreeSlot,
} from '../src/integrations/calendar-slots.js';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import type { ReserveSlotInput } from '../src/integrations/calendar-reservations.js';
import { agendaDayRequest, agendaTurnRequest, localSlotKey } from '../src/sales/agenda-request.js';
import {
  agendaOfferReplyParts,
  agendaSlotLabel,
  applyAgendaAction,
  formatAgendaPrice,
  loadSalesAgenda,
  type SalesAgendaDeps,
} from '../src/sales/agenda.js';
import type { ContextPack, SalesAgendaContext } from '../src/sales/contracts.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * #8 da jornada real de 01/12/2026: o cliente tinha reserva para terça e pediu
 * "trocar para outro dia, tem horário amanhã de manhã?". A agenda só devolvia
 * horários de hoje e o turno caía em Handoff. Configuração de produção:
 * Treinamento de 60 minutos, capacidade 1, segunda a sábado das 08:00 às 18:00.
 */

const tenantId = 'tenant-agenda-outro-dia';
const conversationId = 'conversation-agenda-outro-dia';
const trainingId = agendaCatalogItemId('Treinamento');
const timeZone = 'America/Sao_Paulo';
/** Terça, 01/12/2026, 10:00 em São Paulo (13:00Z). */
const now = new Date('2026-12-01T13:00:00.000Z');
const at = (day: string, time: string) => new Date(`${day}T${time}:00-03:00`);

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

function productionSettings(overrides: Partial<AgendaSettings> = {}): AgendaSettings {
  return {
    timeZone,
    pixHoldMinutes: 30,
    weeklyHours: [1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      open: '08:00',
      close: '18:00',
      breaks: [],
    })),
    services: [
      { catalogItemId: trainingId, name: 'Treinamento', durationMinutes: 60, capacity: 1 },
    ],
    ...overrides,
  };
}

/** Disponibilidade de verdade (findFreeSlots) com o Google falso. */
function availability(
  input: { busy?: CalendarInterval[]; reservations?: CalendarInterval[] } = {},
): SalesAgendaDeps['availability'] {
  return {
    getFreeSlotsBatch: async (batch: GetFreeSlotsBatchInput) => {
      const slots: Record<string, FreeSlot[]> = {};
      for (const service of batch.services) {
        slots[service.catalogItemId] = findFreeSlots({
          now: batch.now,
          timeZone: service.rules.timeZone,
          weeklyHours: service.rules.weeklyHours,
          durationMinutes: service.rules.durationMinutes,
          capacity: service.rules.capacity,
          reservations: input.reservations ?? service.reservations,
          busy: input.busy ?? [],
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

function loadDeps(
  input: {
    settings?: AgendaSettings;
    busy?: CalendarInterval[];
    reservations?: CalendarInterval[];
    openReservation?: CalendarReservation | null;
  } = {},
): SalesAgendaDeps {
  return {
    database: {
      getAgendaSettings: async () => input.settings ?? productionSettings(),
      listActiveReservations: async () => [],
      getOpenReservationForConversation: async () => input.openReservation ?? null,
    },
    availability: availability(input),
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

async function loadAgenda(input: {
  requestText?: string | null;
  messages?: ContextPack['recent_messages'];
  deps?: SalesAgendaDeps;
  settings?: AgendaSettings;
  busy?: CalendarInterval[];
  reservations?: CalendarInterval[];
  openReservation?: CalendarReservation | null;
}): Promise<SalesAgendaContext> {
  const loaded = await loadSalesAgenda({
    deps: input.deps ?? loadDeps(input),
    tenantId,
    conversationId,
    catalog,
    paymentPix,
    recentMessages: input.messages ?? (input.requestText ? [inbound(input.requestText)] : []),
  });
  if (!loaded.agenda) throw new Error(`agenda omitida: ${loaded.omission}`);
  return loaded.agenda;
}

type RecentMessage = ContextPack['recent_messages'][number];

function inbound(body: string, sentAt: Date = now): RecentMessage {
  return {
    direction: 'INBOUND',
    body,
    sent_at: sentAt.toISOString(),
    interaction: null,
    media: null,
  };
}

function outbound(body: string, sentAt: Date): RecentMessage {
  return {
    direction: 'OUTBOUND',
    body,
    sent_at: sentAt.toISOString(),
    interaction: null,
    media: null,
  };
}

/**
 * Um turno do worker: o Context Pack sai da rodada com as mensagens da conversa,
 * a agenda é calculada e a escolha da IA é validada contra ela. Duas chamadas
 * seguidas são dois turnos do WhatsApp.
 */
async function workerTurn(input: {
  messages: RecentMessage[];
  openReservation?: CalendarReservation | null;
}): Promise<SalesAgendaContext> {
  const context = await buildSalesRoundContext(
    {
      tenant: { id: tenantId, name: 'Empresa Teste', slug: 'agenda-outro-dia' },
      contact: { name: 'Cliente', relationship: 'FIRST_CONTACT' },
      playbook: { version: '0.1', contentMarkdown: '', sourceRefs: [] },
      approvedCatalog: catalog,
      paymentPix: {
        label: paymentPix.label,
        keyType: paymentPix.key_type,
        key: paymentPix.key,
        recipientName: paymentPix.recipient_name,
      },
      opportunitySummary: null,
      recentMessages: input.messages.map((message) => ({
        direction: message.direction,
        body: message.body,
        sentAt: new Date(message.sent_at),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      loadAgenda: async (turn) =>
        (
          await loadSalesAgenda({
            deps: loadDeps({ openReservation: input.openReservation ?? null }),
            tenantId,
            conversationId,
            catalog: turn.approved_catalog ?? [],
            paymentPix: turn.payment.pix,
            recentMessages: turn.recent_messages,
          })
        ).agenda,
    },
  );
  if (!context.agenda) throw new Error('agenda omitida no turno');
  return context.agenda;
}

function labels(agenda: SalesAgendaContext): string[] {
  return agenda.services[0]?.offeredSlots.map((slot) => slot.label) ?? [];
}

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

/** Dublê da ação de agenda: guarda as reservas abertas da conversa. */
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
          ...openReservationRow(input.start),
          id: `reservation-${calls.reserves.length}`,
          idempotencyKey: input.idempotencyKey,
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

describe('leitura do dia pedido no texto', () => {
  it('entende "amanhã de manhã" como o dia seguinte até o meio-dia', () => {
    const request = agendaDayRequest(
      'Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?',
      now,
      timeZone,
    );
    expect(request).toEqual({
      dates: [{ year: 2026, month: 12, day: 2 }],
      fromMinutes: 0,
      toMinutes: 12 * 60,
    });
  });

  it('entende "sexta", "dia 8" e "hoje à tarde"', () => {
    expect(agendaDayRequest('Pode ser sexta?', now, timeZone)?.dates).toEqual([
      { year: 2026, month: 12, day: 4 },
    ]);
    expect(agendaDayRequest('Prefiro dia 8', now, timeZone)?.dates).toEqual([
      { year: 2026, month: 12, day: 8 },
    ]);
    expect(agendaDayRequest('Tem hoje à tarde?', now, timeZone)).toMatchObject({
      dates: [{ year: 2026, month: 12, day: 1 }],
      fromMinutes: 12 * 60,
    });
  });

  it('não trata horário solto nem mensagem sem data como pedido de outro dia', () => {
    expect(agendaDayRequest('Pode ser o segundo, às 12:00', now, timeZone)).toBeNull();
    expect(agendaDayRequest('Pode ser a segunda opção', now, timeZone)).toBeNull();
    expect(agendaDayRequest('Quanto custa o treinamento?', now, timeZone)).toBeNull();
  });

  it('mantém a janela da última mensagem que pediu dia quando a atual não pede', () => {
    const askedTomorrow = inbound(
      'Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?',
      at('2026-12-01', '10:00'),
    );
    const messages = [
      askedTomorrow,
      outbound(
        'Posso reservar um destes horários: quarta, 02/12 às 08:00.',
        at('2026-12-01', '10:05'),
      ),
      inbound('Pode ser a segunda opção', at('2026-12-01', '10:10')),
    ];

    expect(agendaTurnRequest(messages, now, timeZone)).toEqual({
      dates: [{ year: 2026, month: 12, day: 2 }],
      fromMinutes: 0,
      toMinutes: 12 * 60,
    });
    // O dia nomeado na mensagem atual manda sobre a janela anterior.
    expect(
      agendaTurnRequest(
        [...messages, inbound('Pode ser sexta?', at('2026-12-01', '10:12'))],
        now,
        timeZone,
      )?.dates,
    ).toEqual([{ year: 2026, month: 12, day: 4 }]);
  });
});

describe('oferta de horários de outro dia', () => {
  it('sem pedido de dia mantém os primeiros horários de hoje', async () => {
    const agenda = await loadAgenda({});

    expect(labels(agenda)).toEqual([
      'terça, 01/12 às 10:30',
      'terça, 01/12 às 11:30',
      'terça, 01/12 às 12:30',
    ]);
  });

  it('"amanhã de manhã" oferece os horários de quarta antes do meio-dia', async () => {
    const agenda = await loadAgenda({
      requestText: 'Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?',
    });

    expect(labels(agenda)).toEqual([
      'quarta, 02/12 às 08:00',
      'quarta, 02/12 às 09:00',
      'quarta, 02/12 às 10:00',
    ]);
  });

  it('"sexta" e "dia 8" buscam o dia pedido dentro dos próximos 7 dias', async () => {
    expect(labels(await loadAgenda({ requestText: 'Pode ser sexta?' }))).toEqual([
      'sexta, 04/12 às 08:00',
      'sexta, 04/12 às 09:00',
      'sexta, 04/12 às 10:00',
    ]);
    expect(labels(await loadAgenda({ requestText: 'Prefiro dia 8' }))).toEqual([
      'terça, 08/12 às 08:00',
      'terça, 08/12 às 09:00',
      'terça, 08/12 às 10:00',
    ]);
  });

  it('respeita as reservas do dia pedido', async () => {
    const agenda = await loadAgenda({
      requestText: 'Tem horário amanhã?',
      reservations: [{ start: at('2026-12-02', '08:00'), end: at('2026-12-02', '09:00') }],
    });

    expect(labels(agenda)).toEqual([
      'quarta, 02/12 às 09:00',
      'quarta, 02/12 às 10:00',
      'quarta, 02/12 às 11:00',
    ]);
  });

  it('oferece o próximo dia aberto quando o dia pedido está fechado', async () => {
    const agenda = await loadAgenda({ requestText: 'Pode ser domingo?' });

    expect(labels(agenda)).toEqual([
      'segunda, 07/12 às 08:00',
      'segunda, 07/12 às 09:00',
      'segunda, 07/12 às 10:00',
    ]);
  });

  it('continua com no máximo 3 horários, sem sobreposição, dentro da abertura e no futuro', async () => {
    const agenda = await loadAgenda({
      requestText: 'Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?',
    });
    const offered = agenda.services[0]!.offeredSlots;

    expect(offered.length).toBeLessThanOrEqual(3);
    const intervals = offered.map((slot) => {
      const start = new Date(slot.start);
      const key = localSlotKey(start, timeZone);
      expect(start.getTime()).toBeGreaterThan(now.getTime());
      expect(key.date.day).toBe(2);
      expect(key.minutes).toBeGreaterThanOrEqual(8 * 60);
      expect(key.minutes + 60).toBeLessThanOrEqual(18 * 60);
      return { start, end: new Date(start.getTime() + 60 * 60_000) };
    });
    for (let index = 1; index < intervals.length; index += 1) {
      expect(intervals[index]!.start.getTime()).toBeGreaterThanOrEqual(
        intervals[index - 1]!.end.getTime(),
      );
    }
  });
});

describe('reagendamento para outro dia', () => {
  it('move a reserva AGUARDANDO_PIX para o dia pedido e nomeia a troca', async () => {
    const oldStart = at('2026-12-01', '12:00');
    const open = openReservationRow(oldStart);
    const agenda = await loadAgenda({
      requestText: 'Preciso trocar para outro dia, tem horário amanhã de manhã?',
      openReservation: open,
    });
    const target = agenda.services[0]!.offeredSlots[1]!;
    const { deps, calls, openHolds } = actionDeps([open]);

    const result = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente',
      roundId: 'round-outro-dia',
      agenda,
      action: { type: 'reschedule', catalogItemId: trainingId, slotStart: target.start },
    });

    expect(result.kind).toBe('reserved');
    if (result.kind !== 'reserved') return;
    expect(result.replacedLabel).toBe('terça, 01/12 às 12:00');
    expect(result.label).toBe('quarta, 02/12 às 09:00');
    expect(result.replyParts[0]).toBe(
      'Troquei sua reserva de terça, 01/12 às 12:00 para quarta, 02/12 às 09:00.',
    );
    expect(conversationStyleWarnings(result.replyParts)).toEqual([]);
    // Uma reserva só, com o horário novo.
    expect(calls.cancels).toEqual(['reservation-open']);
    expect(calls.reserves).toHaveLength(1);
    expect(calls.reserves[0]!.start.toISOString()).toBe(at('2026-12-02', '09:00').toISOString());
    expect(openHolds()).toHaveLength(1);
    expect(openHolds()[0]!.startsAt.toISOString()).toBe(at('2026-12-02', '09:00').toISOString());
  });
});

describe('escolha de horário oferecido numa mensagem anterior', () => {
  it('um turno pede "amanhã de manhã" e o seguinte escolhe a segunda opção', async () => {
    const firstTurn = [
      inbound('Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?'),
    ];
    const offered = await workerTurn({ messages: firstTurn });
    expect(labels(offered)).toEqual([
      'quarta, 02/12 às 08:00',
      'quarta, 02/12 às 09:00',
      'quarta, 02/12 às 10:00',
    ]);

    // O cliente respondeu à oferta sem repetir o dia: a janela é a mesma.
    const secondTurn = [
      ...firstTurn,
      outbound(agendaOfferReplyParts(offered).join(' '), at('2026-12-01', '10:05')),
      inbound('Pode ser a segunda opção', at('2026-12-01', '10:10')),
    ];
    const choice = await workerTurn({ messages: secondTurn });
    expect(labels(choice)).toEqual(labels(offered));

    const second = choice.services[0]!.offeredSlots[1]!;
    const { deps, calls, openHolds } = actionDeps();
    const result = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente',
      roundId: 'round-segunda-opcao',
      agenda: choice,
      action: { type: 'reserve', catalogItemId: trainingId, slotStart: second.start },
    });

    expect(result.kind === 'refused' ? `recusado:${result.code}` : result.kind).toBe('reserved');
    if (result.kind !== 'reserved') return;
    expect(result.label).toBe('quarta, 02/12 às 09:00');
    expect(calls.reserves).toHaveLength(1);
    expect(calls.reserves[0]!.start.toISOString()).toBe(at('2026-12-02', '09:00').toISOString());
    expect(openHolds()).toHaveLength(1);
    expect(openHolds()[0]!.startsAt.toISOString()).toBe(at('2026-12-02', '09:00').toISOString());
  });

  it('um turno que nomeia outro dia usa o dia novo, não a janela anterior', async () => {
    const firstTurn = [
      inbound('Na verdade preciso trocar para outro dia, tem horário amanhã de manhã?'),
    ];
    const offered = await workerTurn({ messages: firstTurn });

    const secondTurn = [
      ...firstTurn,
      outbound(agendaOfferReplyParts(offered).join(' '), at('2026-12-01', '10:05')),
      inbound('Pode ser sexta?', at('2026-12-01', '10:10')),
    ];
    const choice = await workerTurn({ messages: secondTurn });

    expect(labels(choice)).toEqual([
      'sexta, 04/12 às 08:00',
      'sexta, 04/12 às 09:00',
      'sexta, 04/12 às 10:00',
    ]);
  });
});

describe('preço do serviço na oferta', () => {
  it('mantém o valor integral do catálogo quando a oferta é de outro dia', async () => {
    const agenda = await loadAgenda({ requestText: 'Tem horário amanhã de manhã?' });
    expect(agenda.services[0]!.price).toBe(formatAgendaPrice(15000));
    expect(agenda.services[0]!.offeredSlots[0]!.label).toBe(
      agendaSlotLabel(new Date(agenda.services[0]!.offeredSlots[0]!.start)),
    );
  });
});

/**
 * Atendimento de 29/12/2026: a oferta trazia só os primeiros horários do dia, então
 * quem pedia "sexta às 14h" não conseguia marcar nem com a vaga livre.
 */
describe('hora que o cliente pediu', () => {
  it.each([
    ['quero marcar sexta 14h', 'sexta, 04/12 às 14:00'],
    ['tem vaga sexta às 3 da tarde?', 'sexta, 04/12 às 15:00'],
    ['sexta às 16:30 dá?', 'sexta, 04/12 às 16:30'],
    ['pode ser sexta 9h da manhã', 'sexta, 04/12 às 09:00'],
  ])('livre, entra na oferta: "%s"', async (requestText, label) => {
    const offered = labels(await loadAgenda({ requestText }));
    expect(offered[0]).toBe(label);
    expect(offered).toHaveLength(3);
  });

  it('ocupada, a oferta traz as vagas mais perto dela', async () => {
    const offered = labels(
      await loadAgenda({
        requestText: 'quero marcar sexta 14h',
        busy: [{ start: at('2026-12-04', '14:00'), end: at('2026-12-04', '15:00') }],
      }),
    );
    expect(offered).toEqual([
      'sexta, 04/12 às 12:00',
      'sexta, 04/12 às 13:00',
      'sexta, 04/12 às 15:00',
    ]);
  });

  it('continua valendo quando o cliente só confirma no turno seguinte', async () => {
    const agenda = await loadAgenda({
      messages: [
        inbound('quero marcar sexta 14h'),
        outbound('Tenho sexta às 14:00. Posso marcar?', now),
        inbound('pode'),
      ],
    });
    expect(labels(agenda)[0]).toBe('sexta, 04/12 às 14:00');
  });

  it('a hora de um dia antigo não segue para o dia novo', async () => {
    const agenda = await loadAgenda({
      messages: [inbound('quero marcar sexta 14h'), inbound('melhor quinta')],
    });
    expect(labels(agenda)).toEqual([
      'quinta, 03/12 às 08:00',
      'quinta, 03/12 às 09:00',
      'quinta, 03/12 às 10:00',
    ]);
  });
});
