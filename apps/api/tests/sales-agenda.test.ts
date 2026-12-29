import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bootstrapRobinsonOwner,
  ROBINSON_ROBINSON_TENANT_ID,
} from '@pulso/database/bootstrap-pilot';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import type { AgendaSettings, CalendarReservation } from '@pulso/database';
import { buildApp } from '../src/app.js';
import {
  agendaSlotLabel,
  agendaTimeFallbackDecision,
  applyAgendaAction,
  formatAgendaPrice,
  loadSalesAgenda,
  mentionsUnavailableTime,
  type SalesAgendaDeps,
} from '../src/sales/agenda.js';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import {
  createGoogleCalendarOAuth,
  GOOGLE_CALENDAR_EVENTS_ENDPOINT,
  GOOGLE_CALENDAR_FREEBUSY_ENDPOINT,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';
import {
  createCalendarReservations,
  type ReserveSlotInput,
} from '../src/integrations/calendar-reservations.js';
import { createWorkerCalendarAvailability } from '../src/integrations/calendar-availability.js';
import { encryptSecret } from '../src/kapso/crypto.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { RESCHEDULE_REPLY } from '../src/sales/customer-reason.js';
import { buildSalesRoundContext } from '../src/sales/round.js';
import {
  AgendaTimeRejectedError,
  customerRecentlyRequestedPix,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { RESERVATION_RECEIPT_REPLY } from '../src/sales/post-reservation.js';
import { processSalesJob } from '../src/sales/worker.js';
import { simulateAssistant } from '../src/assistant-simulation.js';
import { webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = ROBINSON_ROBINSON_TENANT_ID;
const owner = 'auth-agenda-441-owner';
const phoneNumberId = 'phone-agenda-441';
const appSecret = 'agenda-441-app-secret';
const verifyToken = 'agenda-441-verify-token';
const cookieSecret = 'agenda-441-cookie-secret-longer-than-32-bytes';
const encryptionKey = Buffer.from('66'.repeat(32), 'hex');
const cutId = agendaCatalogItemId('Corte de cabelo');
const barbaId = agendaCatalogItemId('Barba');
const now = new Date('2026-11-27T12:00:00.000Z');

const catalog = [
  {
    kind: 'SERVICE' as const,
    name: 'Corte de cabelo',
    priceCents: 5000,
    chargedBy: 'por sessão' as const,
  },
  { kind: 'SERVICE' as const, name: 'Barba', priceCents: 3000, chargedBy: 'por sessão' as const },
  {
    kind: 'PRODUCT' as const,
    name: 'Shampoo',
    priceCents: 2000,
    chargedBy: 'por unidade' as const,
  },
];

const settings: AgendaSettings = {
  timeZone: 'America/Sao_Paulo',
  pixHoldMinutes: 30,
  weeklyHours: [{ weekday: 5, open: '09:00', close: '18:00', breaks: [] }],
  services: [
    { catalogItemId: cutId, name: 'Corte de cabelo', durationMinutes: 30, capacity: 1 },
    { catalogItemId: barbaId, name: 'Barba', durationMinutes: 30, capacity: 1 },
  ],
};

const pix = {
  label: 'Pix da empresa',
  keyType: 'EMAIL' as const,
  key: 'pix@empresa.test',
  recipientName: 'Empresa Teste',
};

const contextPix: NonNullable<ContextPack['payment']['pix']> = {
  label: pix.label,
  key_type: pix.keyType,
  key: pix.key,
  recipient_name: pix.recipientName,
};

function fakeDeps(
  overrides: {
    settings?: AgendaSettings;
    slots?: Record<string, Array<{ start: Date; end: Date }>>;
    failure?: { code: 'google_not_connected'; message: string };
    openReservation?: CalendarReservation | null;
  } = {},
) {
  const calls = { batch: 0, reserve: [] as ReserveSlotInput[], cancel: [] as string[] };
  const reservations = new Map<string, CalendarReservation>();
  const deps: SalesAgendaDeps = {
    database: {
      getAgendaSettings: async () => overrides.settings ?? settings,
      listActiveReservations: async () => [],
      getOpenReservationForConversation: async () => overrides.openReservation ?? null,
    },
    availability: {
      getFreeSlotsBatch: async (input) => {
        calls.batch += 1;
        if (overrides.failure) {
          return { slots: {}, failure: overrides.failure };
        }
        const slots: Record<string, Array<{ start: Date; end: Date }>> = {};
        for (const service of input.services) {
          slots[service.catalogItemId] = overrides.slots?.[service.catalogItemId] ?? [
            {
              start: new Date('2026-11-27T12:30:00.000Z'),
              end: new Date('2026-11-27T13:00:00.000Z'),
            },
            {
              start: new Date('2026-11-27T13:00:00.000Z'),
              end: new Date('2026-11-27T13:30:00.000Z'),
            },
            {
              start: new Date('2026-11-27T13:30:00.000Z'),
              end: new Date('2026-11-27T14:00:00.000Z'),
            },
            {
              start: new Date('2026-11-27T14:00:00.000Z'),
              end: new Date('2026-11-27T14:30:00.000Z'),
            },
          ];
        }
        return { slots, failure: null };
      },
    },
    reservations: {
      reserveSlot: async (input) => {
        calls.reserve.push(input);
        const existing = reservations.get(input.idempotencyKey);
        if (existing) return { ok: true, created: false, reservation: existing };
        const reservation = {
          id: `reservation-${input.idempotencyKey}`,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          catalogItemId: input.catalogItemId,
          serviceName: 'Corte de cabelo',
          customerName: input.customerName,
          startsAt: input.start,
          endsAt: new Date(input.start.getTime() + 30 * 60_000),
          status: 'AGUARDANDO_PIX' as const,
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
        reservations.set(input.idempotencyKey, reservation);
        return { ok: true, created: true, reservation };
      },
      cancelProvisionalReservation: async (input) => {
        calls.cancel.push(input.reservationId);
        return { status: 'cancelled', eventRemoved: true };
      },
    },
    now: () => now,
  };
  return { deps, calls };
}

function validDecision(overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts: ['Pode me contar mais?'],
    intent: 'AGENDAMENTO',
    commercial_stage: 'DISCOVERY',
    temperature: 'MORNO',
    signals: ['cliente quer agendar'],
    classification_reason: 'Cliente demonstrou interesse em agendar.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Oferecer horários.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

function contextWithAgenda(): ContextPack {
  return {
    tenant: { id: tenantId, name: 'Empresa Teste' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '0.4', runtime_content: '' },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: catalog,
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [],
    missing_required_fields: [],
    quote_state: null,
    payment: { pix: contextPix },
    handoff_state: 'AI_ACTIVE',
    agenda: {
      services: [
        {
          catalogItemId: cutId,
          name: 'Corte de cabelo',
          durationMinutes: 30,
          price: formatAgendaPrice(5000),
          offeredSlots: [
            { start: '2026-11-27T12:30:00.000Z', label: 'sexta, 27/11 às 09:30' },
            { start: '2026-11-27T13:00:00.000Z', label: 'sexta, 27/11 às 10:00' },
          ],
        },
      ],
      pixHoldMinutes: 30,
      pixKey: pix.key,
      openReservation: null,
    },
  };
}

describe('sales agenda context pack', () => {
  async function load(
    overrides: Parameters<typeof fakeDeps>[0] = {},
    paymentPix: ContextPack['payment']['pix'] = contextPix,
  ) {
    const fake = fakeDeps(overrides);
    const result = await loadSalesAgenda({
      deps: fake.deps,
      tenantId,
      conversationId: 'conversation-441',
      catalog,
      paymentPix,
    });
    return { ...fake, result };
  }

  it('offers at most 3 backend slots per priced service with catalog price, Pix and deadline', async () => {
    const { result, calls } = await load();
    expect(calls.batch).toBe(1);
    expect(result.omission).toBeNull();
    expect(result.agenda?.services).toHaveLength(2);
    const corte = result.agenda!.services[0]!;
    expect(corte).toMatchObject({
      catalogItemId: cutId,
      name: 'Corte de cabelo',
      durationMinutes: 30,
      price: formatAgendaPrice(5000),
    });
    expect(corte.offeredSlots).toHaveLength(3);
    expect(corte.offeredSlots[0]).toEqual({
      start: '2026-11-27T12:30:00.000Z',
      label: 'sexta, 27/11 às 09:30',
    });
    expect(result.agenda).toMatchObject({ pixHoldMinutes: 30, pixKey: pix.key });
  });

  it('offers a published service after five draft-only rows without offering the drafts', async () => {
    const draftOnly = [
      'Rascunho um',
      'Rascunho dois',
      'Rascunho três',
      'Rascunho quatro',
      'Rascunho cinco',
    ].map((name) => ({
      catalogItemId: agendaCatalogItemId(name),
      name,
      durationMinutes: 30,
      capacity: 1,
    }));
    const { result } = await load({
      settings: {
        ...settings,
        services: [
          ...draftOnly,
          { catalogItemId: cutId, name: 'Corte de cabelo', durationMinutes: 30, capacity: 1 },
        ],
      },
    });
    expect(result.omission).toBeNull();
    expect(result.agenda?.services.map((service) => service.name)).toEqual(['Corte de cabelo']);
  });

  it('omits the section on Google failure, missing default Pix key or no fixed catalog price', async () => {
    await expect(
      load({ failure: { code: 'google_not_connected', message: 'sem google' } }),
    ).resolves.toMatchObject({ result: { agenda: null, omission: 'google_not_connected' } });
    await expect(load({}, null)).resolves.toMatchObject({
      result: { agenda: null, omission: 'no_pix_key' },
    });
    await expect(
      load({
        settings: {
          ...settings,
          services: [
            {
              catalogItemId: 'svc_sem_preco',
              name: 'Escova sem preço',
              durationMinutes: 30,
              capacity: 1,
            },
          ],
        },
      }),
    ).resolves.toMatchObject({ result: { agenda: null, omission: 'no_priced_service' } });
  });

  it('includes the open reservation and applies the section to the round context', async () => {
    const openReservation = {
      id: 'reservation-open',
      tenantId,
      conversationId: 'conversation-441',
      catalogItemId: cutId,
      serviceName: 'Corte de cabelo',
      customerName: 'Cliente',
      startsAt: new Date('2026-11-27T13:00:00.000Z'),
      endsAt: new Date('2026-11-27T13:30:00.000Z'),
      status: 'AGUARDANDO_PIX' as const,
      holdExpiresAt: new Date('2026-11-27T13:30:00.000Z'),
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
    const loaded = await load({ openReservation });
    expect(loaded.result.agenda?.openReservation).toEqual({
      id: 'reservation-open',
      catalogItemId: cutId,
      start: '2026-11-27T13:00:00.000Z',
      label: 'sexta, 27/11 às 10:00',
      status: 'AGUARDANDO_PIX',
      holdExpiresAt: '2026-11-27T13:30:00.000Z',
    });

    const context = await buildSalesRoundContext(
      {
        tenant: { id: tenantId, name: 'Empresa Teste', slug: 'agenda-441' },
        contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
        playbook: { version: '0.4', contentMarkdown: '', sourceRefs: [] },
        approvedCatalog: catalog,
        opportunitySummary: null,
        recentMessages: [],
      },
      {
        catalog: { kind: 'unrestricted' },
        loadAgenda: async () => loaded.result.agenda,
      },
    );
    expect(context.agenda?.services[0]?.price).toBe(formatAgendaPrice(5000));
    expect(context.motor_rules.some((rule) => rule.includes('agendaAction'))).toBe(true);
  });

  it('labels slots in America/Sao_Paulo', () => {
    expect(agendaSlotLabel(new Date('2026-11-27T17:00:00.000Z'))).toBe('sexta, 27/11 às 14:00');
  });
});

describe('sales agenda decision guardrail', () => {
  it('rejects an AI time that was not offered and lists the offered slots', () => {
    const context = contextWithAgenda();
    expect(mentionsUnavailableTime('Consigo às 15h também', context)).toBe(true);
    expect(() =>
      validateSalesDecision(validDecision({ reply_parts: ['Consigo às 15h.'] }), context),
    ).toThrow(AgendaTimeRejectedError);
    expect(
      validateSalesDecision(
        validDecision({ reply_parts: ['Tenho sexta, 27/11 às 09:30 livre.'] }),
        context,
      ).reply_parts,
    ).toEqual(['Tenho sexta, 27/11 às 09:30 livre.']);
    expect(agendaTimeFallbackDecision(context).reply_parts[0]).toContain('sexta, 27/11 às 09:30');
  });

  it('accepts the decision schema with agendaAction and keeps old decisions valid', () => {
    const withAction = validDecision({
      agendaAction: {
        type: 'reserve',
        catalogItemId: cutId,
        slotStart: '2026-11-27T12:30:00.000Z',
      },
    });
    expect(validateSalesDecision(withAction, contextWithAgenda()).agendaAction).toEqual(
      withAction.agendaAction,
    );
    expect(validateSalesDecision(validDecision(), contextWithAgenda()).agendaAction).toBe(
      undefined,
    );
  });

  it('skips reply text guards when the agenda template replaces the AI text', () => {
    // Texto real do modelo num turno de reserva: cita o preço e a chave com as
    // próprias palavras. O worker troca esse texto pelo template do backend.
    const modelText = [
      'Fechado! Reservei o Corte de cabelo de R$ 45,00 para sexta às 09:30.',
      'A chave Pix é outra@exemplo.com, me manda o comprovante. Tá bom?',
    ];
    const reserve = validDecision({
      reply_parts: modelText,
      agendaAction: {
        type: 'reserve',
        catalogItemId: cutId,
        slotStart: '2026-11-27T12:30:00.000Z',
      },
    });
    expect(validateSalesDecision(reserve, contextWithAgenda()).agendaAction).toEqual(
      reserve.agendaAction,
    );

    expect(() =>
      validateSalesDecision(validDecision({ reply_parts: modelText }), contextWithAgenda()),
    ).toThrow(/unapproved price/);
    const withoutAgenda = contextWithAgenda();
    delete withoutAgenda.agenda;
    expect(() => validateSalesDecision(reserve, withoutAgenda)).toThrow(/unapproved price/);
    expect(() =>
      validateSalesDecision(
        { ...reserve, proposed_action: 'HANDOFF', handoff: { requested: false, reason: null } },
        contextWithAgenda(),
      ),
    ).toThrow(/inconsistent handoff/);
  });

  it('keeps a slot time intact when the style repair removes a question colon', () => {
    const decision = validateSalesDecision(
      validDecision({ reply_parts: ['Tenho sexta, 27/11 às 09:30 ou às 10:00, qual prefere?'] }),
      contextWithAgenda(),
    );
    expect(decision.reply_parts).toEqual([
      'Tenho sexta, 27/11 às 09:30 ou às 10:00, qual prefere?',
    ]);
  });

  it('falls back to the offered slots instead of Handoff when the customer asks for a time', () => {
    const asking = {
      ...contextWithAgenda(),
      recent_messages: [
        {
          direction: 'INBOUND' as const,
          body: 'Oi, quais horários vocês têm livres pro corte?',
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    };
    const fallback = rejectedDecisionFallback(asking);
    expect(fallback.proposed_action).toBe('REPLY_ONLY');
    expect(fallback.handoff.requested).toBe(false);
    expect(fallback.reply_parts[0]).toContain('sexta, 27/11 às 09:30; sexta, 27/11 às 10:00');

    const noAgenda: ContextPack = { ...asking };
    delete noAgenda.agenda;
    expect(rejectedDecisionFallback(noAgenda).proposed_action).toBe('HANDOFF');
    expect(rejectedDecisionFallback(noAgenda).reply_parts).toEqual([
      'Essa eu vou confirmar e já te falo.',
    ]);
    const otherSubject = {
      ...asking,
      recent_messages: [{ ...asking.recent_messages[0]!, body: 'Vocês fazem desconto?' }],
    };
    expect(rejectedDecisionFallback(otherSubject).proposed_action).toBe('HANDOFF');
  });

  it('ignores a Pix request already answered with the approved key', () => {
    const message = (direction: 'INBOUND' | 'OUTBOUND', body: string, at: number) => ({
      direction,
      body,
      sent_at: new Date(at).toISOString(),
      interaction: null,
      media: null,
    });
    const answered = {
      ...contextWithAgenda(),
      recent_messages: [
        message('INBOUND', 'qual o pix? me fala que eu já pago aqui', 0),
        message('OUTBOUND', `Claro! A chave Pix é ${pix.key}.`, 1),
        message('INBOUND', 'Quero agendar. Quais horários vocês têm?', 2),
      ],
    };
    expect(customerRecentlyRequestedPix(answered)).toBe(false);
    expect(
      validateSalesDecision(
        validDecision({ reply_parts: ['Tenho sexta, 27/11 às 09:30 livre.'] }),
        answered,
      ).reply_parts,
    ).toEqual(['Tenho sexta, 27/11 às 09:30 livre.']);

    const unanswered = {
      ...answered,
      recent_messages: [
        message('INBOUND', 'qual o pix?', 0),
        message('OUTBOUND', 'Já vejo pra você.', 1),
        message('INBOUND', 'em', 2),
      ],
    };
    expect(customerRecentlyRequestedPix(unanswered)).toBe(true);
  });
});

describe('sales agenda action', () => {
  it('refuses a slot that was not offered and never reserves', async () => {
    const { deps, calls } = fakeDeps();
    const agenda = {
      ...contextWithAgenda().agenda!,
      services: contextWithAgenda().agenda!.services,
    };
    const result = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-1',
      agenda,
      action: { type: 'reserve', catalogItemId: cutId, slotStart: '2026-11-27T18:00:00.000Z' },
    });
    expect(result.kind).toBe('refused');
    if (result.kind !== 'refused') return;
    expect(result.code).toBe('slot_not_offered');
    expect(result.replyParts[0]).toBe('Esse horário não está mais disponível.');
    expect(result.replyParts[1]).toContain('sexta, 27/11 às 09:30');
    expect(calls.reserve).toEqual([]);
  });

  it('reserves once per round and repeats the same reservation on retry', async () => {
    const { deps, calls } = fakeDeps();
    const agenda = contextWithAgenda().agenda!;
    const action = {
      type: 'reserve' as const,
      catalogItemId: cutId,
      slotStart: '2026-11-27T12:30:00.000Z',
    };
    const first = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-1',
      agenda,
      action,
    });
    const second = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-1',
      agenda,
      action,
    });
    expect(first.kind).toBe('reserved');
    if (first.kind !== 'reserved') return;
    expect(first.replyParts).toEqual([
      `Perfeito, reservei sexta, 27/11 às 09:30! Faça o Pix de ${formatAgendaPrice(5000)} para a chave pix@empresa.test. A reserva fica segura por 30 minutos.`,
    ]);
    expect(first.replyParts.join(' ')).not.toContain('equipe');
    expect(second).toEqual(first);
    expect(calls.reserve).toHaveLength(2);
  });

  it('cancels and refuses cancel after confirmation', async () => {
    const { deps } = fakeDeps();
    const agenda = contextWithAgenda().agenda!;
    const open = {
      id: 'reservation-open',
      catalogItemId: cutId,
      start: '2026-11-27T12:30:00.000Z',
      label: 'sexta, 27/11 às 09:30',
      status: 'AGUARDANDO_PIX' as const,
      holdExpiresAt: '2026-11-27T13:00:00.000Z',
    };
    const cancelled = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-cancel',
      agenda: { ...agenda, openReservation: open },
      action: { type: 'cancel' },
    });
    expect(cancelled.kind).toBe('cancelled');
    if (cancelled.kind === 'cancelled') {
      expect(cancelled.replyParts).toEqual([
        'Cancelei sua reserva de Corte de cabelo para sexta, 27/11 às 09:30.',
      ]);
    }

    const confirmed = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-confirmed',
      agenda: { ...agenda, openReservation: { ...open, status: 'CONFIRMADA' } },
      action: { type: 'cancel' },
    });
    expect(confirmed.kind).toBe('handoff');
    if (confirmed.kind === 'handoff') {
      expect(confirmed.reason).toBe('Cliente pediu para cancelar uma reserva já paga');
    }
  });

  it('reschedules an AGUARDANDO_PIX reservation and opens Handoff for a CONFIRMADA one', async () => {
    const { deps, calls } = fakeDeps();
    const agenda = contextWithAgenda().agenda!;
    const open = {
      id: 'reservation-open',
      catalogItemId: cutId,
      start: '2026-11-27T12:30:00.000Z',
      label: 'sexta, 27/11 às 09:30',
      status: 'AGUARDANDO_PIX' as const,
      holdExpiresAt: '2026-11-27T13:00:00.000Z',
    };
    const rescheduled = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-reschedule',
      agenda: { ...agenda, openReservation: open },
      action: {
        type: 'reschedule',
        catalogItemId: cutId,
        slotStart: '2026-11-27T13:00:00.000Z',
      },
    });
    expect(rescheduled.kind).toBe('reserved');
    expect(calls.cancel).toEqual(['reservation-open']);
    if (rescheduled.kind === 'reserved') {
      expect(rescheduled.replyParts[0]).toBe(
        'Troquei sua reserva de sexta, 27/11 às 09:30 para sexta, 27/11 às 10:00.',
      );
    }

    const confirmed = await applyAgendaAction({
      deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: 'Cliente',
      roundId: 'round-reschedule-confirmed',
      agenda: { ...agenda, openReservation: { ...open, status: 'CONFIRMADA' } },
      action: {
        type: 'reschedule',
        catalogItemId: cutId,
        slotStart: '2026-11-27T13:00:00.000Z',
      },
    });
    expect(confirmed.kind).toBe('handoff');
    if (confirmed.kind === 'handoff') {
      expect(confirmed.reason).toBe('Cliente pediu para reagendar uma reserva já paga');
    }
    expect(calls.cancel).toHaveLength(1);
  });
});

describeWithDatabase('sales agenda on the WhatsApp worker path', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let job: Awaited<ReturnType<ReturnType<typeof createDatabase>['claimSalesJob']>>;
  let googleCalls = { freeBusy: 0, inserts: 0 };
  let sends: string[] = [];

  function createFakeGoogle(): { fetch: GoogleCalendarFetch } {
    return {
      fetch: async (url, init) => {
        if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'access-agenda-441', expires_in: 3600 }),
          };
        }
        if (url === GOOGLE_CALENDAR_FREEBUSY_ENDPOINT) {
          googleCalls.freeBusy += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({ calendars: { primary: { busy: [] } } }),
          };
        }
        if (url.startsWith(GOOGLE_CALENDAR_EVENTS_ENDPOINT)) {
          if (init.method === 'POST') googleCalls.inserts += 1;
          return { ok: true, status: init.method === 'POST' ? 201 : 204, json: async () => ({}) };
        }
        throw new Error(`unexpected Google call ${url}`);
      },
    };
  }

  function deps(): SalesAgendaDeps {
    const google = createFakeGoogle();
    const oauth = createGoogleCalendarOAuth({
      clientId: 'google-client-441',
      clientSecret: 'google-secret-441',
      fetch: google.fetch,
    });
    return {
      database,
      availability: createWorkerCalendarAvailability({
        google: oauth,
        encryptionKey,
        loadGoogleRefreshTokenCiphertextForWorker: (tenant) =>
          database.loadGoogleRefreshTokenCiphertextForWorker(tenant),
        now: () => now.getTime(),
      }),
      reservations: createCalendarReservations({
        database,
        google: oauth,
        encryptionKey,
        request: google.fetch,
        now: () => now.getTime(),
      }),
      now: () => now,
    };
  }

  function payload(id: string, body: string, type: 'text' | 'image' = 'text') {
    return JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-agenda-441',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '5513000000441',
                  phone_number_id: phoneNumberId,
                },
                contacts: [{ profile: { name: 'Cliente Agenda' }, wa_id: '5513994410441' }],
                messages: [
                  type === 'text'
                    ? {
                        from: '5513994410441',
                        id,
                        timestamp: '1725000300',
                        type: 'text',
                        text: { body },
                      }
                    : {
                        from: '5513994410441',
                        id,
                        timestamp: '1725000300',
                        type: 'image',
                        image: { id: 'media-agenda-441', caption: body, mime_type: 'image/jpeg' },
                      },
                ],
              },
            },
          ],
        },
      ],
    });
  }

  const { postWebhook } = webhookHelpers(appSecret);

  async function ingest(id: string, body: string, type: 'text' | 'image' = 'text') {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    try {
      expect((await postWebhook(app, payload(id, body, type))).statusCode).toBe(200);
    } finally {
      await app.close();
    }
    await admin.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1`,
      [tenantId],
    );
    const claimed = await database.claimSalesJob();
    if (!claimed) throw new Error('expected a claimable job');
    return claimed;
  }

  async function decideReserve(context: ContextPack): Promise<SalesTurnDecision> {
    expect(context.agenda).toBeDefined();
    const service = context.agenda!.services[0]!;
    return validDecision({
      reply_parts: ['Fechado, reservei.'],
      agendaAction: {
        type: 'reserve',
        catalogItemId: service.catalogItemId,
        slotStart: service.offeredSlots[0]!.start,
      },
    });
  }

  async function adapters(decision: (context: ContextPack) => Promise<SalesTurnDecision>) {
    return {
      decide: decision,
      sendWhatsAppText: async (input: { body: string }) => {
        sends.push(input.body);
        return { messageId: `wamid.agenda.${sends.length}` };
      },
    };
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: owner,
      email: 'agenda-441@example.test',
      displayName: 'Dono Agenda',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: [],
      publishedBy: 'test-operator',
    });
    await admin.query(
      `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
       VALUES ($1, 1, $2::jsonb, $3)
       ON CONFLICT (tenant_id, version) DO UPDATE SET entries = EXCLUDED.entries`,
      [tenantId, JSON.stringify(catalog), owner],
    );
    await admin.query(
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)
       ON CONFLICT (tenant_id) DO UPDATE SET version = 1`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES ($1, $2, $3::jsonb, $4::jsonb, now(), $5)
       ON CONFLICT (tenant_id) DO UPDATE
       SET pix_hold_minutes = EXCLUDED.pix_hold_minutes,
           weekly_hours = EXCLUDED.weekly_hours, services = EXCLUDED.services`,
      [
        tenantId,
        30,
        JSON.stringify(settings.weeklyHours),
        JSON.stringify(settings.services),
        owner,
      ],
    );
    await admin.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
       ) VALUES ($1, 'dono-441@example.test', $2, '{}', now(), now())
       ON CONFLICT (tenant_id) DO UPDATE
       SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext, disconnected_at = NULL`,
      [tenantId, encryptSecret('refresh-agenda-441', encryptionKey)],
    );
    await admin.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, $2, 'EMAIL', $3, $4, true, true)
       ON CONFLICT (tenant_id, pix_key) DO NOTHING`,
      [tenantId, pix.label, pix.key, pix.recipientName],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    sends = [];
    googleCalls = { freeBusy: 0, inserts: 0 };
    await admin.query(`DELETE FROM calendar_reservations WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM conversation_jobs WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM actionable_pendencies WHERE tenant_id = $1`, [tenantId]);
    await admin.query(
      `UPDATE conversations SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL
       WHERE tenant_id = $1`,
      [tenantId],
    );
    await admin.query(`DELETE FROM payment_verifications WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM quote_versions WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM quote_requests WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM opportunities WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM messages WHERE tenant_id = $1`, [tenantId]);
    job = await ingest('wamid.agenda.441.first', 'Quero agendar um corte');
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await admin?.end();
  });

  async function expiredReservation(input: {
    lastInboundAt: Date;
    idempotencyKey: string;
  }): Promise<{ conversationId: string }> {
    // O job inicial do beforeEach foi só a mensagem de entrada; libera a
    // geração para o despertar de expiração ser o job reivindicado.
    await database.settleSalesJob(job!, { outcome: 'without_send', reason: 'expiry test setup' });
    const conversation = await admin.query<{ id: string }>(
      `SELECT id FROM conversations WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [tenantId],
    );
    const conversationId = conversation.rows[0]!.id;
    // A expiração acontece cinco minutos depois da última mensagem: o aviso é
    // de um despertar sem mensagem nova, e um inbound posterior é turno da IA.
    const expiredAt = new Date(input.lastInboundAt.getTime() + 5 * 60_000);
    await admin.query(
      `INSERT INTO calendar_reservations (
         tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key,
         cancel_reason, expired_at
       ) VALUES (
         $1, $2, $3, 'Corte de cabelo', 'Cliente Agenda',
         '2026-11-27T13:00:00.000Z', '2026-11-27T13:30:00.000Z', 'EXPIRADA',
         $5, $4, 'reservation_expired', $5
       )`,
      [tenantId, conversationId, cutId, input.idempotencyKey, expiredAt],
    );
    await admin.query(
      `UPDATE messages SET received_at = $2
       WHERE tenant_id = $1 AND external_message_id = 'wamid.agenda.441.first'`,
      [tenantId, input.lastInboundAt],
    );
    return { conversationId };
  }

  async function wakeAndClaim(conversationId: string) {
    await database.wakeSalesWorkerForConversation(tenantId, conversationId);
    const claimed = await database.claimSalesJob();
    if (!claimed) throw new Error('expected a claimable expiry job');
    return claimed;
  }

  it('AGENDA-001 cliente pede para agendar e recebe só até 3 labels oferecidos', async () => {
    let seenContext: ContextPack | null = null;
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async (context) => {
        seenContext = context;
        const labels = context.agenda!.services.flatMap((service) =>
          service.offeredSlots.map((slot) => slot.label),
        );
        return validDecision({
          reply_parts: [`Tenho estes horários: ${labels.slice(0, 3).join('; ')}.`],
          intent: 'AGENDAMENTO',
        });
      }),
    });
    expect(outcome.outcome).toBe('delivered');
    expect(sends).toHaveLength(1);
    expect(sends[0]).toMatch(/^Tenho estes horários: /);
    const context = seenContext!;
    const offered = context.agenda!.services[0]!.offeredSlots.map((slot) => slot.label);
    expect(sends.join(' ')).toContain(offered[0]);
    expect(mentionsUnavailableTime(sends.join(' '), context)).toBe(false);
    expect(sends.join(' ').match(/sexta, 27\/11 às \d{2}:\d{2}/g)?.length ?? 0).toBeLessThanOrEqual(
      3,
    );
  });

  it('AGENDA-002 cliente escolhe um horário e a reserva usa o slotStart exato', async () => {
    const chosenStart = '2026-11-27T12:30:00.000Z';
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async (context) =>
        validDecision({
          reply_parts: ['Fechado.'],
          agendaAction: {
            type: 'reserve',
            catalogItemId: context.agenda!.services[0]!.catalogItemId,
            slotStart: chosenStart,
          },
        }),
      ),
    });
    expect(outcome.outcome).toBe('delivered');
    const stored = await admin.query<{ starts_at: Date; status: string }>(
      `SELECT starts_at, status FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]!.starts_at.toISOString()).toBe(chosenStart);
    expect(stored.rows[0]!.status).toBe('AGUARDANDO_PIX');
    // A11: a fala curta da IA abre a resposta; o template é a única bolha com horário.
    expect(sends[0]).toBe('Fechado.');
    expect(sends[1]).toContain('Perfeito, reservei sexta, 27/11 às 09:30');
    expect(sends[1]).toContain(`Faça o Pix de ${formatAgendaPrice(5000)}`);
    expect(sends[1]).toContain('A reserva fica segura por 30 minutos');
  });

  it('AGENDA-003 cliente pede horário não oferecido: não reserva e recebe os oferecidos', async () => {
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async (context) =>
        validDecision({
          reply_parts: ['Fechado para as 15h.'],
          agendaAction: {
            type: 'reserve',
            catalogItemId: context.agenda!.services[0]!.catalogItemId,
            slotStart: '2026-11-27T18:00:00.000Z',
          },
        }),
      ),
    });
    expect(outcome.outcome).toBe('delivered');
    const stored = await admin.query(`SELECT id FROM calendar_reservations WHERE tenant_id = $1`, [
      tenantId,
    ]);
    expect(stored.rows).toHaveLength(0);
    expect(sends[0]).toBe('Esse horário não está mais disponível.');
    expect(sends[1]).toContain('sexta, 27/11 às 09:30');
  });

  it('AGENDA-004 comprovante de Pix não confirma pagamento e abre a pendência', async () => {
    const opportunity = await admin.query<{ id: string; contact_id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary
       )
       SELECT $1, conversations.id, contacts.id, 'CLOSING', 'QUENTE', '[]', '[]',
              'teste', 'aguardar', 'REPLY_ONLY', '{}'
       FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
         AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1
       RETURNING id, contact_id`,
      [tenantId],
    );
    const row = opportunity.rows[0]!;
    const quote = await admin.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, (SELECT id FROM conversations WHERE tenant_id = $1), $3, $4,
                 '{}'::jsonb, 'fingerprint', 'SENT')
       RETURNING id`,
      [tenantId, row.contact_id, row.id, 'wamid.agenda.441.first'],
    );
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, presented_at
       ) VALUES ($1, $2, 1, 'FINAL', 5000, $3, 'SENT', now())`,
      [tenantId, quote.rows[0]!.id, owner],
    );
    const reserved = await applyAgendaAction({
      deps: deps(),
      tenantId,
      conversationId: job!.conversationId,
      customerName: 'Cliente Agenda',
      roundId: 'agenda-004',
      agenda: contextWithAgenda().agenda!,
      action: {
        type: 'reserve',
        catalogItemId: cutId,
        slotStart: '2026-11-27T12:30:00.000Z',
      },
    });
    expect(reserved.kind).toBe('reserved');
    const receiptJob = { ...job!, latestExternalMessageId: 'wamid.agenda.441.receipt-004' };
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'image', $4, now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantId, receiptJob.conversationId, receiptJob.latestExternalMessageId, 'Comprovante'],
    );
    await database.ensurePaymentVerificationForIncoming(receiptJob);
    const reservation = await admin.query<{ status: string }>(
      `SELECT status FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(reservation.rows[0]!.status).toBe('AGUARDANDO_PIX');
    const verification = await admin.query<{ status: string }>(
      `SELECT status FROM payment_verifications WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(verification.rows[0]!.status).toBe('PENDING_VERIFICATION');
    const pendency = await admin.query<{ kind: string; status: string }>(
      `SELECT kind, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'PAYMENT_VERIFICATION'`,
      [tenantId],
    );
    expect(pendency.rows).toEqual([{ kind: 'PAYMENT_VERIFICATION', status: 'OPEN' }]);
    const contact = await admin.query<{ stage: string }>(
      `SELECT contacts.stage FROM contacts
       JOIN conversations ON conversations.contact_id = contacts.id
       WHERE conversations.tenant_id = $1`,
      [tenantId],
    );
    expect(contact.rows[0]!.stage).not.toBe('Comprou');
  });

  it('AGENDA-005 cliente cancela antes de pagar e a IA cancela sozinha', async () => {
    const reserved = await applyAgendaAction({
      deps: deps(),
      tenantId,
      conversationId: job!.conversationId,
      customerName: 'Cliente Agenda',
      roundId: 'agenda-005-reserve',
      agenda: contextWithAgenda().agenda!,
      action: {
        type: 'reserve',
        catalogItemId: cutId,
        slotStart: '2026-11-27T12:30:00.000Z',
      },
    });
    expect(reserved.kind).toBe('reserved');
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () =>
        validDecision({
          reply_parts: ['Cancelei.'],
          agendaAction: { type: 'cancel' },
        }),
      ),
    });
    expect(outcome.outcome).toBe('delivered');
    const stored = await admin.query<{ status: string; cancel_reason: string | null }>(
      `SELECT status, cancel_reason FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(stored.rows).toEqual([{ status: 'CANCELADA', cancel_reason: 'customer_cancelled' }]);
    expect(sends).toEqual(['Cancelei sua reserva de Corte de cabelo para sexta, 27/11 às 09:30.']);
  });

  it('notifies an expired reservation once with fresh slots inside the 24h window', async () => {
    const { conversationId } = await expiredReservation({
      lastInboundAt: new Date(Date.now() - 60 * 60_000),
      idempotencyKey: 'expired-notice-1',
    });
    const noticeJob = await wakeAndClaim(conversationId);
    const outcome = await processSalesJob({
      database,
      job: noticeJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    expect(outcome.outcome).toBe('delivered');
    expect(sends).toHaveLength(2);
    expect(sends[0]).toBe(
      'O prazo do Pix venceu e a reserva de Corte de cabelo para sexta, 27/11 às 10:00 foi cancelada.',
    );
    expect(sends[1]).toContain('Posso reservar um destes horários: sexta, 27/11 às 09:30');

    const notified = await admin.query<{
      customer_notified_at: Date | null;
      customer_notice_skipped_reason: string | null;
    }>(
      `SELECT customer_notified_at, customer_notice_skipped_reason
       FROM calendar_reservations WHERE tenant_id = $1 AND idempotency_key = 'expired-notice-1'`,
      [tenantId],
    );
    expect(notified.rows[0]!.customer_notified_at).not.toBeNull();
    expect(notified.rows[0]!.customer_notice_skipped_reason).toBeNull();

    // Segundo despertar da mesma expiração: nada é enviado e a IA não roda.
    const secondJob = await wakeAndClaim(conversationId);
    const second = await processSalesJob({
      database,
      job: secondJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () => {
        throw new Error('AI must not run for a handled expiry notice');
      }),
    });
    expect(second.outcome).toBe('without_send');
    expect(sends).toHaveLength(2);
  });

  it('records janela_fechada and sends nothing when the 24h window is closed', async () => {
    const { conversationId } = await expiredReservation({
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60_000),
      idempotencyKey: 'expired-notice-closed',
    });
    const noticeJob = await wakeAndClaim(conversationId);
    const outcome = await processSalesJob({
      database,
      job: noticeJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () => {
        throw new Error('AI must not run outside the customer service window');
      }),
    });
    expect(outcome.outcome).toBe('without_send');
    expect(sends).toEqual([]);
    const skipped = await admin.query<{
      customer_notified_at: Date | null;
      customer_notice_skipped_reason: string | null;
    }>(
      `SELECT customer_notified_at, customer_notice_skipped_reason
       FROM calendar_reservations WHERE tenant_id = $1 AND idempotency_key = 'expired-notice-closed'`,
      [tenantId],
    );
    expect(skipped.rows[0]).toEqual({
      customer_notified_at: null,
      customer_notice_skipped_reason: 'janela_fechada',
    });
  });

  it('answers a new customer message after the expiry instead of sending the notice', async () => {
    await expiredReservation({
      lastInboundAt: new Date(Date.now() - 60 * 60_000),
      idempotencyKey: 'expired-notice-new-inbound',
    });
    const inboundJob = await ingest(
      'wamid.agenda.441.after-expiry',
      'Preciso remarcar para outro dia',
    );
    const outcome = await processSalesJob({
      database,
      job: inboundJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () =>
        validDecision({ reply_parts: ['Claro, me diga o novo horário.'] }),
      ),
    });
    expect(outcome.outcome).toBe('delivered');
    // O aviso da reserva vencida não sai, e a mudança pedida chega ao dono.
    expect(sends).toEqual([`Claro, me diga o novo horário. ${RESCHEDULE_REPLY}`]);
    const notice = await admin.query<{
      customer_notified_at: Date | null;
      customer_notice_skipped_reason: string | null;
    }>(
      `SELECT customer_notified_at, customer_notice_skipped_reason
       FROM calendar_reservations WHERE tenant_id = $1 AND idempotency_key = 'expired-notice-new-inbound'`,
      [tenantId],
    );
    expect(notice.rows[0]).toEqual({
      customer_notified_at: null,
      customer_notice_skipped_reason: null,
    });
  });

  it('gives the simulator the same reservation text as WhatsApp without writing a reservation', async () => {
    const before = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    const whatsapp = fakeDeps();
    const loaded = await loadSalesAgenda({
      deps: whatsapp.deps,
      tenantId,
      conversationId: 'conversation-441',
      catalog,
      paymentPix: contextPix,
    });
    const agenda = loaded.agenda!;
    const chosen = agenda.services[0]!.offeredSlots[0]!;
    const fixture = validDecision({
      reply_parts: ['Fechado, reservei.'],
      agendaAction: {
        type: 'reserve',
        catalogItemId: agenda.services[0]!.catalogItemId,
        slotStart: chosen.start,
      },
    });
    const whatsappResult = await applyAgendaAction({
      deps: whatsapp.deps,
      tenantId,
      conversationId: 'conversation-441',
      customerName: null,
      roundId: 'round-simulator-equality',
      agenda,
      action: fixture.agendaAction!,
    });
    expect(whatsappResult.kind).toBe('reserved');

    // O simulador não tem credencial nem cliente Google: nenhum endpoint pode
    // ser chamado durante a reserva em memória.
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const simulation = await simulateAssistant({
      tenant: { id: tenantId, name: 'Empresa Teste' },
      draft: {
        assistantName: 'Lia',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Agendar serviços.',
        revision: 1,
        companyConfiguration: null,
      },
      playbook: { version: '0.4', contentMarkdown: '', sourceRefs: [] },
      approvedCatalog: catalog,
      messages: [{ role: 'user', content: 'Quero agendar um corte' }],
      decider: { model: 'fake-provider-in-test-only', decide: async () => fixture },
      agenda: {
        database: {
          getAgendaSettings: async () => settings,
          listActiveReservations: async () => [],
        },
        paymentPix: {
          label: pix.label,
          keyType: pix.keyType,
          key: pix.key,
          recipientName: pix.recipientName,
        },
        now: () => now,
      },
    });
    expect(simulation).toEqual(whatsappResult.kind === 'reserved' ? whatsappResult.replyParts : []);
    const after = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(after.rows[0]!.count).toBe(before.rows[0]!.count);

    // A reserva em memória permite o cancelamento no turno seguinte.
    const cancelled = await simulateAssistant({
      tenant: { id: tenantId, name: 'Empresa Teste' },
      draft: {
        assistantName: 'Lia',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Agendar serviços.',
        revision: 1,
        companyConfiguration: null,
      },
      playbook: { version: '0.4', contentMarkdown: '', sourceRefs: [] },
      approvedCatalog: catalog,
      messages: [
        { role: 'user', content: 'Quero agendar um corte' },
        { role: 'assistant', content: simulation.join(' ') },
        { role: 'user', content: 'Pode cancelar' },
      ],
      decider: {
        model: 'fake-provider-in-test-only',
        decide: async () =>
          validDecision({
            reply_parts: ['Cancelei.'],
            agendaAction: { type: 'cancel' },
          }),
      },
      agenda: {
        database: {
          getAgendaSettings: async () => settings,
          listActiveReservations: async () => [],
        },
        paymentPix: {
          label: pix.label,
          keyType: pix.keyType,
          key: pix.key,
          recipientName: pix.recipientName,
        },
        now: () => now,
      },
    });
    expect(cancelled).toEqual([
      'Cancelei sua reserva de Corte de cabelo para sexta, 27/11 às 09:30.',
    ]);
    const afterCancel = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(afterCancel.rows[0]!.count).toBe(before.rows[0]!.count);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('o simulador recebe o comprovante da reserva com o mesmo texto fixo do WhatsApp', async () => {
    const simulationAgenda = {
      database: {
        getAgendaSettings: async () => settings,
        listActiveReservations: async () => [],
      },
      paymentPix: {
        label: pix.label,
        keyType: pix.keyType,
        key: pix.key,
        recipientName: pix.recipientName,
      },
      now: () => now,
    };
    const draft = {
      assistantName: 'Lia',
      personality: 'FRIENDLY_CLOSE' as const,
      objectiveText: 'Agendar serviços.',
      revision: 1,
      companyConfiguration: null,
    };
    const firstMessage = 'Quero reservar um horário e depois mando o comprovante';
    const reserved = await simulateAssistant({
      tenant: { id: tenantId, name: 'Empresa Teste' },
      draft,
      playbook: { version: '0.4', contentMarkdown: '', sourceRefs: [] },
      approvedCatalog: catalog,
      messages: [{ role: 'user', content: firstMessage }],
      decider: {
        model: 'fake-provider-in-test-only',
        decide: async (context) =>
          validDecision({
            reply_parts: ['Fechado.'],
            agendaAction: {
              type: 'reserve',
              catalogItemId: context.agenda!.services[0]!.catalogItemId,
              slotStart: context.agenda!.services[0]!.offeredSlots[0]!.start,
            },
          }),
      },
      agenda: simulationAgenda,
    });
    expect(reserved.join(' ')).toContain('A reserva fica segura por 30 minutos');

    const receipt = await simulateAssistant({
      tenant: { id: tenantId, name: 'Empresa Teste' },
      draft,
      playbook: { version: '0.4', contentMarkdown: '', sourceRefs: [] },
      approvedCatalog: catalog,
      messages: [
        { role: 'user', content: firstMessage },
        { role: 'assistant', content: reserved.join(' ') },
        { role: 'user', content: 'Segue o comprovante do Pix' },
      ],
      decider: {
        model: 'fake-provider-in-test-only',
        decide: async () => validDecision({ reply_parts: ['Texto que não pode ir ao cliente.'] }),
      },
      agenda: simulationAgenda,
    });

    expect(receipt).toEqual([RESERVATION_RECEIPT_REPLY]);
    expect(receipt.join(' ')).not.toContain('equipe');
    expect(receipt.join(' ')).not.toContain('Texto que não pode ir ao cliente');
  });

  it('creates exactly one reservation and sends the catalog price, Pix key and deadline', async () => {
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    expect(outcome.outcome).toBe('delivered');
    const stored = await admin.query<{ status: string; starts_at: Date }>(
      `SELECT status, starts_at FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(stored.rows).toHaveLength(1);
    expect(stored.rows[0]!.status).toBe('AGUARDANDO_PIX');
    expect(sends).toHaveLength(1);
    expect(sends[0]).toBe(
      `Perfeito, reservei sexta, 27/11 às 09:30! Faça o Pix de ${formatAgendaPrice(5000)} para a chave pix@empresa.test. A reserva fica segura por 30 minutos.`,
    );
    expect(googleCalls.freeBusy).toBe(1);

    // O mesmo turno repetido usa a mesma chave de idempotência: sem segunda reserva.
    await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    const again = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(again.rows[0]!.count).toBe(1);
  });

  it('refuses a non-offered slot and replaces the AI text with the offered slots', async () => {
    const adaptersWithBogusSlot = await adapters(async (context) =>
      validDecision({
        reply_parts: ['Reservei para você.'],
        agendaAction: {
          type: 'reserve',
          catalogItemId: context.agenda!.services[0]!.catalogItemId,
          slotStart: '2026-11-27T20:00:00.000Z',
        },
      }),
    );
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: adaptersWithBogusSlot,
    });
    expect(outcome.outcome).toBe('delivered');
    const stored = await admin.query(`SELECT id FROM calendar_reservations WHERE tenant_id = $1`, [
      tenantId,
    ]);
    expect(stored.rows).toHaveLength(0);
    expect(sends[0]).toBe('Esse horário não está mais disponível.');
    expect(sends[1]).toContain('sexta, 27/11 às 09:30');
  });

  it('opens Handoff and keeps the paid reservation when the customer asks to cancel', async () => {
    await admin.query(
      `INSERT INTO calendar_reservations (
         tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key, confirmed_at
       ) VALUES ($1, $2, $3, 'Corte de cabelo', 'Cliente Agenda',
         '2026-11-27T13:30:00.000Z', '2026-11-27T14:00:00.000Z', 'CONFIRMADA',
         '2026-11-27T12:00:00.000Z', 'paid-reservation-cancel', now())`,
      [tenantId, job!.conversationId, cutId],
    );
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () =>
        validDecision({
          proposed_action: 'HANDOFF',
          handoff: { requested: true, reason: 'Cliente pediu para cancelar a reserva' },
          agendaAction: { type: 'cancel' },
        }),
      ),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([
      'Claro! Já deixei seu pedido com o responsável, ele te responde por aqui em breve.',
    ]);
    const pendency = await admin.query<{ reason_code: string; status: string }>(
      `SELECT reason_code, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, job!.conversationId],
    );
    expect(pendency.rows[0]).toMatchObject({ status: 'OPEN' });
    expect(pendency.rows[0]?.reason_code).toContain('remarcar ou cancelar depois do pagamento');
    const reservation = await admin.query<{ status: string }>(
      `SELECT status FROM calendar_reservations
       WHERE tenant_id = $1 AND idempotency_key = 'paid-reservation-cancel'`,
      [tenantId],
    );
    expect(reservation.rows[0]?.status).toBe('CONFIRMADA');
  });

  it('replaces an AI reply that mentions a time outside the offer', async () => {
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () =>
        validDecision({ reply_parts: ['Consigo te encaixar às 15h.'] }),
      ),
    });
    expect(outcome.outcome).toBe('delivered');
    expect(sends[0]).toContain('Tenho estes horários livres: sexta, 27/11 às 09:30');
    expect(sends[1]).toBe('Qual fica melhor para você?');
  });

  it('keeps the reservation AGUARDANDO_PIX when the receipt opens Confirmar pagamento', async () => {
    const reserved = await applyAgendaAction({
      deps: deps(),
      tenantId,
      conversationId: job!.conversationId,
      customerName: 'Cliente Agenda',
      roundId: `${job!.id}:${job!.generation}`,
      agenda: contextWithAgenda().agenda!,
      action: {
        type: 'reserve',
        catalogItemId: cutId,
        slotStart: '2026-11-27T12:30:00.000Z',
      },
    });
    expect(reserved.kind).toBe('reserved');

    const opportunity = await admin.query<{ id: string; contact_id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary
       )
       SELECT $1, conversations.id, contacts.id, 'CLOSING', 'QUENTE', '[]', '[]',
              'teste', 'aguardar', 'REPLY_ONLY', '{}'
       FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
         AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1
       RETURNING id, contact_id`,
      [tenantId],
    );
    const opportunityRow = opportunity.rows[0]!;
    const quote = await admin.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, (SELECT id FROM conversations WHERE tenant_id = $1), $3, $4,
                 '{}'::jsonb, 'fingerprint', 'SENT')
       RETURNING id`,
      [tenantId, opportunityRow.contact_id, opportunityRow.id, 'wamid.agenda.441.first'],
    );
    await admin.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, presented_at
       ) VALUES ($1, $2, 1, 'FINAL', 5000, $3, 'SENT', now())`,
      [tenantId, quote.rows[0]!.id, owner],
    );

    const receiptJob = {
      ...job!,
      latestExternalMessageId: 'wamid.agenda.441.receipt',
    };
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'image', $4, now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [
        tenantId,
        receiptJob.conversationId,
        receiptJob.latestExternalMessageId,
        'Segue o comprovante do Pix',
      ],
    );
    await database.ensurePaymentVerificationForIncoming(receiptJob);

    const reservation = await admin.query<{ status: string }>(
      `SELECT status FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(reservation.rows[0]!.status).toBe('AGUARDANDO_PIX');
    const verification = await admin.query<{ status: string }>(
      `SELECT status FROM payment_verifications WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(verification.rows[0]!.status).toBe('PENDING_VERIFICATION');
    const pendency = await admin.query<{ kind: string; status: string }>(
      `SELECT kind, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND kind = 'PAYMENT_VERIFICATION'`,
      [tenantId],
    );
    expect(pendency.rows).toEqual([{ kind: 'PAYMENT_VERIFICATION', status: 'OPEN' }]);
  });

  it('o comprovante da reserva sai no texto fixo e pausa a expiração do horário', async () => {
    const reserved = await applyAgendaAction({
      deps: deps(),
      tenantId,
      conversationId: job!.conversationId,
      customerName: 'Cliente Agenda',
      roundId: `${job!.id}:${job!.generation}:receipt`,
      agenda: contextWithAgenda().agenda!,
      action: {
        type: 'reserve',
        catalogItemId: cutId,
        slotStart: '2026-11-27T12:30:00.000Z',
      },
    });
    expect(reserved.kind).toBe('reserved');

    // O job do beforeEach ainda segura a conversa; solta antes do comprovante.
    await database.settleSalesJob(job!, { outcome: 'without_send', reason: 'receipt test setup' });
    const receiptJob = await ingest(
      'wamid.agenda.462.receipt',
      'Paguei, segue o comprovante do Pix',
    );
    const outcome = await processSalesJob({
      database,
      job: receiptJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      // Comprovante nunca confirma pagamento: o guard recusa e o worker usa o
      // template do backend, sem uma segunda inferência.
      adapters: await adapters(async () =>
        validDecision({ reply_parts: ['Pagamento confirmado! Pode ficar tranquilo.'] }),
      ),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([RESERVATION_RECEIPT_REPLY]);
    expect(sends.join(' ')).not.toContain('equipe');

    const stored = await admin.query<{ status: string; hold_paused_at: Date | null }>(
      `SELECT status, hold_paused_at FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(stored.rows[0]!.status).toBe('AGUARDANDO_PIX');
    expect(stored.rows[0]!.hold_paused_at).toBeInstanceOf(Date);

    // O prazo original passa: a pausa do comprovante impede a varredura de expirar.
    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'
       WHERE tenant_id = $1`,
      [tenantId],
    );
    await expect(database.claimExpiredReservations(10)).resolves.toEqual([]);
  });
});
