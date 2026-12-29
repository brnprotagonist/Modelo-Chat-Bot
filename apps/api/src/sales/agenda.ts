import type { CalendarReservation, createDatabase } from '@pulso/database';
import type { AgendaService } from '@pulso/database';
import {
  createCalendarAvailability,
  createWorkerCalendarAvailability,
} from '../integrations/calendar-availability.js';
import {
  createCalendarReservations,
  type CalendarReservations,
} from '../integrations/calendar-reservations.js';
import {
  createGoogleCalendarOAuth,
  type GoogleCalendarFetch,
} from '../integrations/google-calendar.js';
import { nonOverlappingSlots, type FreeSlot } from '../integrations/calendar-slots.js';
import { agendaCatalogItemId } from '../integrations/agenda-settings.js';
import {
  agendaAskedMinutes,
  agendaTurnRequest,
  askedMinutesIn,
  compareLocalDates,
  localSlotKey,
  sameLocalDate,
  type AgendaDayRequest,
} from './agenda-request.js';
import type {
  AgendaAction,
  ContextPack,
  SalesAgendaContext,
  SalesAgendaOpenReservation,
  SalesAgendaSlot,
  SalesTurnDecision,
} from './contracts.js';
import { AI_CONTACT_STAGES } from './contracts.js';
import { catalogFor, catalogItemsNamedIn } from './catalog-price-request.js';
import { mostSpecificItem, relatedItems } from './catalog-specificity.js';
import { plain } from './scheduling-question.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Agenda no turno de vendas (#441). O backend calcula os horários e guarda a
 * autoridade sobre a reserva; a IA só escolhe um `slotStart` que recebeu.
 */

export type SalesAgendaLogger = {
  warn(input: Record<string, unknown>, message: string): void;
};

export type SalesAgendaDeps = {
  database: Pick<
    Database,
    'getAgendaSettings' | 'listActiveReservations' | 'getOpenReservationForConversation'
  > & {
    /**
     * Opcional para os dublês antigos. Quando existe, a oferta coloca no fim a
     * vaga que acabou de expirar (A13).
     */
    getLatestReservationForConversation?: Database['getLatestReservationForConversation'];
  };
  availability: Pick<ReturnType<typeof createCalendarAvailability>, 'getFreeSlotsBatch'>;
  reservations: Pick<CalendarReservations, 'reserveSlot' | 'cancelProvisionalReservation'>;
  now?: () => Date;
  logger?: SalesAgendaLogger;
};

export type SalesAgendaOmissionCode =
  | 'no_agenda_services'
  | 'no_priced_service'
  | 'no_pix_key'
  | 'no_free_slots'
  | 'google_not_connected'
  | 'google_reconnect_required'
  | 'google_unavailable'
  | 'google_invalid_response';

const SLOTS_PER_SERVICE = 3;
const MAX_ASKED_TIMES = 2;
const MAX_AGENDA_SERVICES = 5;
const HORIZON_DAYS = 14;
/**
 * Candidatos pedidos à varredura. O turno precisa ver as horas de abertura dos
 * próximos dias para oferecer o dia pedido pelo cliente; a oferta em si
 * continua com no máximo 3 horários. O limite é folgado para cobrir todas as
 * vagas de 30 em 30 minutos do horizonte (14 dias × ~20 vagas por dia).
 */
const SLOT_POOL_LIMIT = HORIZON_DAYS * 40;
const DAY_MS = 24 * 60 * 60 * 1000;

const priceFormatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatAgendaPrice(priceCents: number): string {
  return priceFormatter.format(priceCents / 100);
}

const labelFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "sexta, 28/11 às 14:00" no fuso único da agenda. */
export function agendaSlotLabel(start: Date): string {
  const parts: Record<string, string> = {};
  for (const part of labelFormatter.formatToParts(start)) {
    if (part.type !== 'literal') parts[part.type] = part.value;
  }
  const weekday = (parts.weekday ?? '').replace(/-feira$/u, '');
  return `${weekday}, ${parts.day}/${parts.month} às ${parts.hour}:${parts.minute}`;
}

function localTimeLabel(start: Date): string {
  const label = agendaSlotLabel(start);
  return label.slice(label.lastIndexOf('às ') + 3);
}

function uniquePricedService(
  service: AgendaService,
  catalog: NonNullable<ContextPack['approved_catalog']>,
): { name: string; priceCents: number } | null {
  const matches = catalog.filter(
    (entry) =>
      entry.kind === 'SERVICE' && agendaCatalogItemId(entry.name) === service.catalogItemId,
  );
  if (matches.length !== 1) return null;
  const item = matches[0]!;
  if (item.priceCents === null) return null;
  return { name: item.name, priceCents: item.priceCents };
}

/** Até `MAX_AGENDA_SERVICES` serviços; os que a conversa cita vêm antes. */
function servicesForTurn<T extends { name: string }>(
  priced: readonly T[],
  messages: ContextPack['recent_messages'],
): T[] {
  if (priced.length <= MAX_AGENDA_SERVICES) return [...priced];
  const conversation = messages.map((message) => message.body ?? '').join(' ');
  const lastInbound = [...messages].reverse().find((message) => message.direction === 'INBOUND');
  const related = relatedItems(priced, lastInbound?.body ?? '', conversation);
  return [...new Set([...related, ...priced])].slice(0, MAX_AGENDA_SERVICES);
}

export type LoadSalesAgendaInput = {
  deps: SalesAgendaDeps;
  tenantId: string;
  conversationId: string;
  catalog: NonNullable<ContextPack['approved_catalog']>;
  paymentPix: ContextPack['payment']['pix'];
  /**
   * Mensagens recentes da conversa, da mais antiga para a mais nova. O dia e o
   * período pedidos saem delas: a mensagem atual manda e, quando ela não nomeia
   * nenhum dos dois ("pode ser a segunda opção"), vale a janela que a última
   * oferta usou, para a escolha do cliente continuar válida.
   */
  recentMessages?: ContextPack['recent_messages'];
};

export type LoadSalesAgendaResult =
  | { agenda: SalesAgendaContext; omission: null }
  | { agenda: null; omission: SalesAgendaOmissionCode };

/**
 * Oferta de um serviço. Com capacidade 1 os horários não se sobrepõem, porque
 * escolher um bloquearia os outros oferecidos; com mais capacidade a oferta
 * segue como antes. A vaga que acabou de expirar vai para o fim quando existe
 * outra opção (A13) e continua oferecida se for a única.
 *
 * Quando o cliente pediu um dia ou período, a oferta vem só daquela janela. A
 * janela vale também nas mensagens seguintes que não nomeiam dia ("pode ser a
 * segunda opção"). Se ela estiver cheia, a oferta segue do fim da janela para os
 * próximos dias abertos, que é a resposta que o turno precisa em vez de um
 * Handoff.
 */
function offerSlots(input: {
  slots: readonly FreeSlot[];
  capacity: number;
  justExpiredStart: string | null;
  request: AgendaDayRequest | null;
  /** Horas que o cliente pediu: a vaga livre nelas vem primeiro. */
  askedMinutes: readonly number[];
  timeZone: string;
}): SalesAgendaSlot[] {
  const pool =
    input.request === null
      ? input.slots
      : slotsForRequest(input.slots, input.request, input.timeZone);
  const asked = input.askedMinutes
    .slice(0, MAX_ASKED_TIMES)
    .flatMap(
      (minutes) =>
        pool.find((slot) => localSlotKey(slot.start, input.timeZone).minutes === minutes) ?? [],
    );
  const clashes = (slot: FreeSlot, other: FreeSlot) =>
    input.capacity === 1
      ? slot.start < other.end && other.start < slot.end
      : slot.start.getTime() === other.start.getTime();
  const firstAsked = asked.filter(
    (slot, index) => !asked.slice(0, index).some((other) => clashes(slot, other)),
  );
  const rest = pool.filter((slot) => !firstAsked.some((other) => clashes(slot, other)));
  const wanted = input.askedMinutes[0];
  const candidates =
    wanted !== undefined && firstAsked.length === 0
      ? nearestSlots(pool, wanted, input.timeZone, clashes)
      : [
          ...firstAsked,
          ...(input.capacity === 1 ? nonOverlappingSlots(rest, SLOTS_PER_SERVICE) : rest),
        ].slice(0, SLOTS_PER_SERVICE);
  const expiredStart = input.justExpiredStart;
  const ordered = expiredStart
    ? [
        ...candidates.filter((slot) => slot.start.toISOString() !== expiredStart),
        ...candidates.filter((slot) => slot.start.toISOString() === expiredStart),
      ]
    : candidates;
  return ordered.map((slot) => ({
    start: slot.start.toISOString(),
    label: agendaSlotLabel(slot.start),
  }));
}

/** Sem vaga na hora pedida, as mais perto dela no primeiro dia com vaga. */
function nearestSlots(
  pool: readonly FreeSlot[],
  wanted: number,
  timeZone: string,
  clashes: (slot: FreeSlot, other: FreeSlot) => boolean,
): FreeSlot[] {
  const keyed = pool.map((slot) => ({ slot, key: localSlotKey(slot.start, timeZone) }));
  const firstDay = keyed[0]?.key.date;
  const picked: FreeSlot[] = [];
  for (const { slot } of keyed
    .filter(({ key }) => firstDay && sameLocalDate(key.date, firstDay))
    .sort((a, b) => Math.abs(a.key.minutes - wanted) - Math.abs(b.key.minutes - wanted))) {
    if (picked.length >= SLOTS_PER_SERVICE) break;
    if (!picked.some((other) => clashes(slot, other))) picked.push(slot);
  }
  return picked.sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** Horários do dia e período pedidos; sem vaga neles, os do próximo dia aberto. */
function slotsForRequest(
  slots: readonly FreeSlot[],
  request: AgendaDayRequest,
  timeZone: string,
): FreeSlot[] {
  const keyed = slots.map((slot) => ({ slot, key: localSlotKey(slot.start, timeZone) }));
  for (const date of request.dates) {
    const inWindow = keyed.filter(
      (item) =>
        sameLocalDate(item.key.date, date) &&
        item.key.minutes >= request.fromMinutes &&
        item.key.minutes < request.toMinutes,
    );
    if (inWindow.length) return inWindow.map((item) => item.slot);
  }
  const first = request.dates[0];
  if (!first) return [];
  return keyed
    .filter((item) => {
      const byDay = compareLocalDates(item.key.date, first);
      return byDay > 0 || (byDay === 0 && item.key.minutes >= request.toMinutes);
    })
    .map((item) => item.slot);
}

/** Início da vaga cancelada por Pix vencido que ainda pode ser oferecida. */
async function justExpiredSlotStart(
  input: LoadSalesAgendaInput,
  now: Date,
): Promise<string | null> {
  const readLatest = input.deps.database.getLatestReservationForConversation;
  if (!readLatest) return null;
  try {
    const latest = await readLatest(input.tenantId, input.conversationId);
    if (
      !latest ||
      latest.status !== 'EXPIRADA' ||
      latest.cancelReason !== 'reservation_expired' ||
      latest.paymentConfirmedAt !== null ||
      latest.startsAt.getTime() <= now.getTime()
    ) {
      return null;
    }
    return latest.startsAt.toISOString();
  } catch (error) {
    input.deps.logger?.warn(
      {
        event: 'sales_agenda_expired_slot_failed',
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        reason: error instanceof Error ? error.message : 'unknown error',
      },
      'sales agenda ignored the expired slot while ordering the offer',
    );
    return null;
  }
}

/**
 * Monta a seção `agenda` do Context Pack. Uma única consulta de eventos
 * ocupados serve todos os serviços; qualquer dúvida omite a seção inteira e o
 * turno segue respondendo normalmente.
 */
export async function loadSalesAgenda(input: LoadSalesAgendaInput): Promise<LoadSalesAgendaResult> {
  const { deps } = input;
  const omit = (omission: SalesAgendaOmissionCode): LoadSalesAgendaResult => {
    deps.logger?.warn(
      {
        event: 'sales_agenda_omitted',
        tenantId: input.tenantId,
        conversationId: input.conversationId,
        reason: omission,
      },
      'sales agenda omitted from context pack',
    );
    return { agenda: null, omission };
  };

  const settings = await deps.database.getAgendaSettings(input.tenantId);
  if (!settings.services.length) return omit('no_agenda_services');

  const priced = settings.services
    .map((service) => {
      const match = uniquePricedService(service, input.catalog);
      return match ? { service, name: match.name, priceCents: match.priceCents } : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);
  if (!priced.length) return omit('no_priced_service');
  if (!input.paymentPix) return omit('no_pix_key');

  const now = deps.now ? deps.now() : new Date();
  const request = agendaTurnRequest(input.recentMessages ?? [], now, settings.timeZone);
  const askedMinutes = agendaAskedMinutes(input.recentMessages ?? [], now, settings.timeZone);
  const openReservation = await deps.database.getOpenReservationForConversation(
    input.tenantId,
    input.conversationId,
  );

  const servicesWithReservations = await Promise.all(
    servicesForTurn(priced, input.recentMessages ?? []).map(async (item) => ({
      ...item,
      reservations: await deps.database.listActiveReservations(
        input.tenantId,
        item.service.catalogItemId,
        now,
        new Date(now.getTime() + HORIZON_DAYS * DAY_MS),
      ),
    })),
  );

  const availability = await deps.availability.getFreeSlotsBatch({
    tenantId: input.tenantId,
    now,
    services: servicesWithReservations.map((item) => ({
      catalogItemId: item.service.catalogItemId,
      rules: {
        timeZone: settings.timeZone,
        weeklyHours: settings.weeklyHours,
        durationMinutes: item.service.durationMinutes,
        capacity: item.service.capacity,
        limit: SLOT_POOL_LIMIT,
        horizonDays: HORIZON_DAYS,
      },
      reservations: item.reservations.map((reservation) => ({
        start: reservation.start,
        end: reservation.end,
      })),
    })),
  });
  if (availability.failure) return omit(availability.failure.code);

  const justExpiredStart = await justExpiredSlotStart(input, now);
  const services = servicesWithReservations
    .map((item) => ({
      catalogItemId: item.service.catalogItemId,
      name: item.name,
      durationMinutes: item.service.durationMinutes,
      price: formatAgendaPrice(item.priceCents),
      offeredSlots: offerSlots({
        slots: availability.slots[item.service.catalogItemId] ?? [],
        capacity: item.service.capacity,
        justExpiredStart,
        request,
        askedMinutes,
        timeZone: settings.timeZone,
      }),
    }))
    .filter((service) => service.offeredSlots.length > 0);
  if (!services.length) return omit('no_free_slots');

  return {
    agenda: {
      services,
      pixHoldMinutes: settings.pixHoldMinutes,
      pixKey: input.paymentPix.key,
      openReservation: openReservation ? openReservationForContext(openReservation) : null,
    },
    omission: null,
  };
}

function openReservationForContext(reservation: CalendarReservation): SalesAgendaOpenReservation {
  return {
    id: reservation.id,
    catalogItemId: reservation.catalogItemId,
    start: reservation.startsAt.toISOString(),
    label: agendaSlotLabel(reservation.startsAt),
    status: reservation.status === 'CONFIRMADA' ? 'CONFIRMADA' : 'AGUARDANDO_PIX',
    holdExpiresAt: reservation.holdExpiresAt.toISOString(),
  };
}

export const SALES_AGENDA_MOTOR_RULES = [
  'agenda contém horários livres calculados pelo backend. Ofereça somente os labels de agenda.services[].offeredSlots, no máximo 3, e nunca invente horário, disponibilidade ou preço.',
  'Quando o cliente pedir outro dia ou período ("amanhã de manhã", "sexta", "dia 3"), offeredSlots já foi calculado para esse dia ou período. Ofereça esses labels e nunca diga que a agenda só tem horário hoje.',
  'O preço do agendamento é agenda.services[].price, o valor integral do catálogo publicado. Não aplique desconto nem condição fora do catálogo.',
  'Quando o cliente aceitar um horário oferecido, preencha agendaAction com type reserve, o catalogItemId do serviço e slotStart copiado exatamente de offeredSlots[].start. Antes do pagamento você pode usar type cancel ou type reschedule para a reserva aberta em agenda.openReservation.',
  'Quando contact.stage for Comprovante enviado, o comprovante pausou o prazo da reserva: o horário continua garantido e a confirmação final depende do dono.',
  'Se a reserva aberta estiver CONFIRMADA, não cancele nem reagende: chame uma pessoa. O comprovante sozinho nunca confirma pagamento.',
];

export const AGENDA_SLOT_UNAVAILABLE = 'Esse horário não está mais disponível.';
export const AGENDA_NO_FREE_SLOTS = 'No momento não tenho horários livres.';

export function offeredLabels(agenda: SalesAgendaContext): string[] {
  return agenda.services.flatMap((service) => service.offeredSlots.map((slot) => slot.label));
}

/**
 * Oferta de horários em texto determinístico. É a mesma função no WhatsApp, no
 * aviso de expiração e no simulador.
 */
export function agendaOfferReplyParts(
  agenda: SalesAgendaContext,
  options: { catalogItemId?: string; excludeStart?: string } = {},
): string[] {
  const service =
    agenda.services.find((item) => item.catalogItemId === options.catalogItemId) ??
    agenda.services.find((item) =>
      item.offeredSlots.some((slot) => slot.start === options.excludeStart),
    ) ??
    agenda.services[0];
  const labels = (service?.offeredSlots ?? [])
    .filter((slot) => slot.start !== options.excludeStart)
    .map((slot) => slot.label);
  if (!labels.length) return [AGENDA_NO_FREE_SLOTS];
  return [`Posso reservar um destes horários: ${labels.join('; ')}.`];
}

function availableSlotsReply(
  agenda: SalesAgendaContext,
  options: { catalogItemId?: string; excludeStart?: string } = {},
): string[] {
  const [offer] = agendaOfferReplyParts(agenda, options);
  if (offer === AGENDA_NO_FREE_SLOTS) return [AGENDA_SLOT_UNAVAILABLE, AGENDA_NO_FREE_SLOTS];
  return [AGENDA_SLOT_UNAVAILABLE, offer!];
}

/** Fala de abertura curta que não trata de horário, reserva ou pagamento. */
const leadInBlockedPattern =
  /\b(?:horari\w*|agend\w*|reserv\w*|disponi\w*|livre|vagas?|pix|pagament\w*|pag(?:ar|o|a)|sinal|prazo|valor|prec\w*|descont\w*)\b|\d{1,2}\/\d{1,2}|\bas\s+\d/;

/** "Mas qualquer coisa me chama": continua a bolha que o template descartou. */
const continuationPattern = /^\W*(?:enquanto isso|alem disso|entao|mas|ai|e)\b/;

function normalizedWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

function agendaLeadInPart(parts: readonly string[], template: readonly string[]): string | null {
  // Uma abertura que repete a palavra principal do template ("Cancelei." antes
  // de "Cancelei sua reserva...") é redundância, não abertura.
  const templateWords = new Set(
    normalizedWords(template.join(' ')).filter((word) => word.length >= 4),
  );
  for (const [index, part] of parts.entries()) {
    const text = part.trim();
    if (!text || text.length > 60 || text.includes('?')) continue;
    if (!/\p{L}/u.test(text)) continue;
    const normalized = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    if (mentionedTimes(text).length > 0 || leadInBlockedPattern.test(normalized)) continue;
    if (index > 0 && continuationPattern.test(normalized)) continue;
    const words = normalizedWords(text).filter((word) => word.length >= 4);
    if (words.some((word) => templateWords.has(word))) continue;
    return text;
  }
  return null;
}

/**
 * Texto final de uma ação de agenda (A11). O template do backend é a única
 * fonte de horário e de oferta: as demais bolhas da IA são descartadas. No
 * máximo uma fala curta da IA sobrevive como abertura, e nunca uma que repita
 * horário, reserva ou pagamento.
 */
export function agendaTemplateReplyParts(input: {
  template: readonly string[];
  aiParts: readonly string[];
}): string[] {
  const leadIn = agendaLeadInPart(input.aiParts, input.template);
  return leadIn ? [leadIn, ...input.template] : [...input.template];
}

/** Serviço da agenda citado por último na conversa; `null` em qualquer dúvida. */
export function agendaServiceInConversation(context: ContextPack): string | null {
  const agenda = context.agenda;
  if (!agenda) return null;
  const catalog = catalogFor(context);
  for (const { body } of [...context.recent_messages].reverse()) {
    const text = plain(body ?? '');
    const named = catalogItemsNamedIn(catalog, text);
    if (named.length === 0) continue;
    const item = mostSpecificItem(text, named);
    return agenda.services.find(({ name }) => name === item?.name)?.catalogItemId ?? null;
  }
  return null;
}

const MAX_FALLBACK_SLOTS = 4;

/**
 * Horários que respondem a este turno: os do serviço da conversa. Sem um serviço
 * claro, os primeiros da agenda, cada horário uma vez só.
 */
export function slotLabelsForTurn(context: ContextPack): string[] {
  const agenda = context.agenda;
  if (!agenda) return [];
  const catalogItemId = agendaServiceInConversation(context);
  const services = catalogItemId
    ? agenda.services.filter((service) => service.catalogItemId === catalogItemId)
    : agenda.services;
  const slots = services
    .flatMap(({ offeredSlots }) => offeredSlots)
    .sort((a, b) => a.start.localeCompare(b.start));
  return [...new Set(slots.map(({ label }) => label))].slice(0, MAX_FALLBACK_SLOTS);
}

/**
 * A lista de horários como o cliente a lê. A oferta já traz a hora pedida quando ela
 * está livre; se não está, a resposta diz isso antes das outras opções.
 */
export function slotOfferReplyParts(context: ContextPack): string[] {
  const labels = slotLabelsForTurn(context);
  if (labels.length === 0) return [AGENDA_NO_FREE_SLOTS];
  const turn = currentCustomerMessages(context)
    .map((message) => `${message.body ?? ''} ${message.media?.transcript ?? ''}`)
    .join('\n');
  const offered = new Set(labels.flatMap(askedMinutesIn));
  const asked = askedMinutesIn(turn);
  const weekdays = [...plain(turn).matchAll(weekdayPattern)].map((match) => match[1]!);
  const otherDay =
    weekdays.length > 0 &&
    !labels.some((label) => weekdays.some((day) => plain(label).startsWith(day)));
  const list = `${labels.join('; ')}.`;
  const opening = otherDay
    ? 'Nesse dia não tenho horário livre. Os mais próximos são: '
    : asked.length > 0 && !asked.some((minutes) => offered.has(minutes))
      ? 'Esse horário não está livre. Os mais próximos são: '
      : 'Tenho estes horários livres: ';
  return [`${opening}${list}`, 'Qual fica melhor para você?'];
}

/** Fallback determinístico quando a IA citou um horário que não recebeu. */
export function agendaTimeFallbackDecision(context: ContextPack): SalesTurnDecision {
  const keptStage = AI_CONTACT_STAGES.find(
    (stage) => stage === context.contact.stage && stage !== 'Novo' && stage !== 'Sem interesse',
  );
  return {
    reply_parts: slotOfferReplyParts(context),
    intent: 'AGENDA',
    commercial_stage: 'AGENDAMENTO',
    contact_stage: keptStage ?? 'Em atendimento',
    temperature: 'MORNO',
    signals: ['a IA citou um horário que não veio do backend'],
    classification_reason: 'Fallback determinístico com os horários oferecidos pelo backend.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${context.playbook.version}`],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar a escolha de um horário oferecido.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

export type AgendaActionResult =
  | { kind: 'none' }
  | {
      kind: 'reserved';
      replyParts: string[];
      serviceName: string;
      label: string;
      /** Horário anterior quando o turno foi um reagendamento. */
      replacedLabel: string | null;
    }
  | {
      kind: 'cancelled';
      replyParts: string[];
      serviceName: string;
      label: string;
    }
  | { kind: 'handoff'; reason: string }
  | {
      kind: 'refused';
      code: 'slot_not_offered' | 'no_open_reservation' | 'not_provisional' | 'reserve_failed';
      replyParts: string[];
    };

export type ApplyAgendaActionInput = {
  deps: SalesAgendaDeps;
  tenantId: string;
  conversationId: string;
  customerName: string | null;
  /** Id da rodada/turno: repetir o mesmo turno nunca cria segunda reserva. */
  roundId: string;
  agenda: SalesAgendaContext;
  action: AgendaAction;
};

function offeredSlot(
  agenda: SalesAgendaContext,
  catalogItemId: string,
  slotStart: string,
): SalesAgendaSlot | null {
  const service = agenda.services.find((item) => item.catalogItemId === catalogItemId);
  return service?.offeredSlots.find((slot) => slot.start === slotStart) ?? null;
}

export function agendaServiceName(agenda: SalesAgendaContext, catalogItemId: string): string {
  return (
    agenda.services.find((item) => item.catalogItemId === catalogItemId)?.name ?? 'seu serviço'
  );
}

function servicePrice(agenda: SalesAgendaContext, catalogItemId: string): string | null {
  return agenda.services.find((item) => item.catalogItemId === catalogItemId)?.price ?? null;
}

/**
 * Template único da reserva: WhatsApp, simulador e replay usam este texto. O
 * cliente sente a compra concluída, e o prazo aparece como segurança do
 * horário, não como ameaça de cancelamento (#462).
 */
export function agendaReserveReplyParts(input: {
  agenda: SalesAgendaContext;
  catalogItemId: string;
  label: string;
}): string[] {
  const price = servicePrice(input.agenda, input.catalogItemId);
  const payment = price
    ? `Faça o Pix de ${price} para a chave ${input.agenda.pixKey}.`
    : `Faça o Pix para a chave ${input.agenda.pixKey}.`;
  return [
    `Perfeito, reservei ${input.label}! ${payment} A reserva fica segura por ${input.agenda.pixHoldMinutes} minutos.`,
  ];
}

export function agendaCancelReplyParts(input: {
  agenda: SalesAgendaContext;
  catalogItemId: string;
  label: string;
}): string[] {
  return [
    `Cancelei sua reserva de ${agendaServiceName(input.agenda, input.catalogItemId)} para ${input.label}.`,
  ];
}

/**
 * Template único do reagendamento: nomeia a troca e repete a instrução de Pix
 * da reserva com o mesmo prazo seguro do template principal (#462).
 */
export function agendaRescheduleReplyParts(input: {
  agenda: SalesAgendaContext;
  catalogItemId: string;
  fromLabel: string;
  toLabel: string;
}): string[] {
  const price = servicePrice(input.agenda, input.catalogItemId);
  const payment = price
    ? `Faça o Pix de ${price} para a chave ${input.agenda.pixKey}.`
    : `Faça o Pix para a chave ${input.agenda.pixKey}.`;
  return [
    `Troquei sua reserva de ${input.fromLabel} para ${input.toLabel}.`,
    `${payment} A reserva fica segura por ${input.agenda.pixHoldMinutes} minutos.`,
  ];
}

/**
 * Texto determinístico de uma ação de agenda que ainda será aplicada pelo
 * worker. Serve para a decisão que escolheu um horário oferecido mas chegou sem
 * `reply_parts`: o schema estrito exige o campo, e o worker substitui o valor
 * pelo mesmo template depois de reservar. Devolve `null` quando a ação não casa
 * com a oferta do turno (ou com a reserva aberta), para o backend nunca prometer
 * um horário que não foi oferecido nem repetir preço fora do catálogo.
 */
export function agendaActionReplyParts(
  agenda: SalesAgendaContext,
  action: unknown,
): string[] | null {
  if (!action || typeof action !== 'object' || Array.isArray(action)) return null;
  const value = action as Record<string, unknown>;
  if (value.type === 'cancel') {
    const open = agenda.openReservation;
    if (!open || open.status !== 'AGUARDANDO_PIX') return null;
    return agendaCancelReplyParts({
      agenda,
      catalogItemId: open.catalogItemId,
      label: open.label,
    });
  }
  if (value.type !== 'reserve' && value.type !== 'reschedule') return null;
  if (typeof value.catalogItemId !== 'string' || typeof value.slotStart !== 'string') return null;
  const slot = offeredSlot(agenda, value.catalogItemId, value.slotStart);
  if (!slot) return null;
  if (value.type === 'reschedule') {
    const open = agenda.openReservation;
    if (!open || open.status !== 'AGUARDANDO_PIX') return null;
    return agendaRescheduleReplyParts({
      agenda,
      catalogItemId: value.catalogItemId,
      fromLabel: open.label,
      toLabel: slot.label,
    });
  }
  return agendaReserveReplyParts({ agenda, catalogItemId: value.catalogItemId, label: slot.label });
}

/**
 * Valida a ação contra a oferta do turno e executa no backend. Recusa é texto
 * determinístico; nenhuma recusa chama o modelo de novo.
 */
export async function applyAgendaAction(
  input: ApplyAgendaActionInput,
): Promise<AgendaActionResult> {
  const { agenda, action, deps } = input;
  const open = agenda.openReservation;

  if (action.type === 'cancel') {
    if (open?.status === 'CONFIRMADA') {
      return {
        kind: 'handoff',
        reason: 'Cliente pediu para cancelar uma reserva já paga',
      };
    }
    if (!open || open.status !== 'AGUARDANDO_PIX') {
      return {
        kind: 'refused',
        code: 'no_open_reservation',
        replyParts: [AGENDA_SLOT_UNAVAILABLE, ...availableSlotsReply(agenda)],
      };
    }
    const result = await deps.reservations.cancelProvisionalReservation({
      tenantId: input.tenantId,
      reservationId: open.id,
      reason: 'customer_cancelled',
    });
    if (result.status !== 'cancelled' && result.status !== 'already_cancelled') {
      return {
        kind: 'refused',
        code: 'not_provisional',
        replyParts: availableSlotsReply(agenda),
      };
    }
    return {
      kind: 'cancelled',
      replyParts: agendaCancelReplyParts({
        agenda,
        catalogItemId: open.catalogItemId,
        label: open.label,
      }),
      serviceName: agendaServiceName(agenda, open.catalogItemId),
      label: open.label,
    };
  }

  if (action.type === 'reschedule' && open?.status === 'CONFIRMADA') {
    return {
      kind: 'handoff',
      reason: 'Cliente pediu para reagendar uma reserva já paga',
    };
  }

  const slot = offeredSlot(agenda, action.catalogItemId, action.slotStart);
  // Reexecução do mesmo turno: a reserva aberta já é a escolha feita.
  if (
    open &&
    open.status === 'AGUARDANDO_PIX' &&
    open.catalogItemId === action.catalogItemId &&
    open.start === action.slotStart
  ) {
    return {
      kind: 'reserved',
      replyParts: agendaReserveReplyParts({
        agenda,
        catalogItemId: action.catalogItemId,
        label: open.label,
      }),
      serviceName: agendaServiceName(agenda, open.catalogItemId),
      label: open.label,
      replacedLabel: null,
    };
  }
  if (!slot) {
    return {
      kind: 'refused',
      code: 'slot_not_offered',
      replyParts: availableSlotsReply(agenda, { catalogItemId: action.catalogItemId }),
    };
  }

  // `reserve` com reserva provisória aberta é reagendamento: uma conversa
  // nunca fica com duas reservas AGUARDANDO_PIX (F7).
  const replacing = open?.status === 'AGUARDANDO_PIX' ? open : null;

  if (action.type === 'reschedule') {
    if (open?.status === 'CONFIRMADA') {
      return {
        kind: 'handoff',
        reason: 'Cliente pediu para reagendar uma reserva já paga',
      };
    }
    if (!replacing) {
      return {
        kind: 'refused',
        code: 'no_open_reservation',
        replyParts: availableSlotsReply(agenda),
      };
    }
  }

  if (replacing) {
    const cancelled = await deps.reservations.cancelProvisionalReservation({
      tenantId: input.tenantId,
      reservationId: replacing.id,
      reason: 'customer_rescheduled',
    });
    if (cancelled.status !== 'cancelled' && cancelled.status !== 'already_cancelled') {
      return { kind: 'refused', code: 'not_provisional', replyParts: availableSlotsReply(agenda) };
    }
  }

  const reserved = await deps.reservations.reserveSlot({
    tenantId: input.tenantId,
    conversationId: input.conversationId,
    catalogItemId: action.catalogItemId,
    start: new Date(slot.start),
    customerName: input.customerName,
    idempotencyKey: `sales-round:${input.roundId}`,
  });
  if (!reserved.ok) {
    return {
      kind: 'refused',
      code: 'reserve_failed',
      replyParts: availableSlotsReply(agenda, {
        catalogItemId: action.catalogItemId,
        excludeStart: slot.start,
      }),
    };
  }
  const toLabel = agendaSlotLabel(reserved.reservation.startsAt);
  return {
    kind: 'reserved',
    replyParts: replacing
      ? agendaRescheduleReplyParts({
          agenda,
          catalogItemId: action.catalogItemId,
          fromLabel: replacing.label,
          toLabel,
        })
      : agendaReserveReplyParts({
          agenda,
          catalogItemId: action.catalogItemId,
          label: toLabel,
        }),
    serviceName: agendaServiceName(agenda, action.catalogItemId),
    label: toLabel,
    replacedLabel: replacing ? replacing.label : null,
  };
}

const timePattern = /\b(?:[01]?\d|2[0-3])\s*(?:h(?:\s*([0-5]\d))?|:([0-5]\d))\b/g;

/** Horários citados no texto no formato `14h`, `14:00` ou `14h30`. */
export function mentionedTimes(text: string): string[] {
  const times: string[] = [];
  for (const match of text.normalize('NFD').matchAll(timePattern)) {
    const raw = match[0];
    const hour = raw.slice(0, 2).replace(/\D/g, '');
    const minutes = (match[1] ?? match[2] ?? '00').padStart(2, '0');
    times.push(`${hour.padStart(2, '0')}:${minutes}`);
  }
  return times;
}

/** Um horário citado pela IA precisa existir entre os horários oferecidos neste turno. */
export function mentionsUnavailableTime(text: string, context: ContextPack): boolean {
  if (!context.agenda) return false;
  const offered = new Set(
    context.agenda.services.flatMap((service) =>
      service.offeredSlots.map((slot) => localTimeLabel(new Date(slot.start))),
    ),
  );
  return mentionedTimes(text).some((time) => !offered.has(time));
}

/** Mensagens do cliente depois da última resposta enviada (o pedido deste turno). */
function currentCustomerMessages(context: ContextPack): ContextPack['recent_messages'] {
  const messages = context.recent_messages;
  let start = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.direction === 'OUTBOUND') {
      start = index + 1;
      break;
    }
  }
  return messages.slice(start).filter((message) => message.direction === 'INBOUND');
}

function normalizeChoiceText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/**
 * Recusa, comparação, hesitação ou troca em qualquer parte da mensagem: o
 * horário citado não é uma escolha ("fica difícil", "depois das 11:30").
 */
export const slotChoiceRefusalPattern =
  /\b(?:nao|nem|outr[oa]s?|depois|antes|apos|ate|ou|dificil|impossivel|ruim|complicado|reuniao|compromisso|ocupad[oa]s?|talvez|sera|acho|trocar|mudar|cancel\w*|desmarc\w*|nenhum\w*|mais tarde|mais cedo)\b/;
/** Aceite logo antes do horário ("pode ser às 11:30", "fico com 11:30"). */
const slotChoicePrefixCues = [
  'pode ser',
  'quero',
  'queria',
  'vou querer',
  'fico com',
  'ficamos com',
  'reserv\\w*',
  'marc\\w*',
  'agend\\w*',
  'garant\\w*',
  'fecha',
  'fechado',
  'fechamos',
  'bora',
  'vamos de',
  'sim',
  'ok',
  'beleza',
  'combinado',
  'perfeito',
];
/** Aceite logo depois do horário ("11:30 está ótimo"). */
const slotChoiceSuffixCues = [
  'esta otimo',
  'ta otimo',
  'otimo',
  'esta bom',
  'ta bom',
  'fica bom',
  'serve',
  'me serve',
  'perfeito',
  'fechado',
  'combinado',
  'pode ser',
  'beleza',
  'ok',
  'funciona',
];
/** Palavras entre o aceite e o horário que não mudam o sentido da escolha. */
const slotChoiceFillerWords = [
  'as',
  'a',
  'o',
  'os',
  'ao',
  'das',
  'da',
  'de',
  'do',
  'dos',
  'no',
  'na',
  'para',
  'pra',
  'pro',
  'horario',
  'vaga',
  'esse',
  'este',
  'essa',
  'esta',
  'um',
  'uma',
  'mesmo',
  'entao',
  'eu',
  'me',
  'reservar',
  'marcar',
  'agendar',
  'garantir',
  'hoje',
  'amanha',
  'dia',
  'feira',
  'segunda',
  'terca',
  'quarta',
  'quinta',
  'sexta',
  'sabado',
  'domingo',
  '\\d{1,2}',
];
/** O que sobra de uma resposta que é só o horário ("às 11:30", "11h"). */
const bareTimeFillerPattern = /\b(?:as|a|o|h|de|hoje|entao|pode)\b/g;
const weekdayPattern = /\b(segunda|terca|quarta|quinta|sexta|sabado|domingo)\b/g;
const dayMonthPattern = /\b(\d{1,2})\/(\d{1,2})\b/g;
/** Marca do horário citado dentro da cláusula, para ler o aceite em volta dele. */
const timeMark = 'qqhoraqq';

/** `true` quando o aceite rege o horário: só palavras neutras entre os dois. */
function choiceGovernsTime(clause: string, serviceWords: readonly string[]): boolean {
  const tokens = clause
    .replace(timePattern, ` ${timeMark} `)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .join(' ');
  const filler = `(?: (?:${[...slotChoiceFillerWords, ...serviceWords].join('|')}))*`;
  const prefix = new RegExp(
    `(?:^| )(?:${slotChoicePrefixCues.join('|')})${filler} ${timeMark}(?: |$)`,
  );
  const suffix = new RegExp(
    `(?:^| )${timeMark}${filler} (?:${slotChoiceSuffixCues.join('|')})(?: |$)`,
  );
  return prefix.test(tokens) || suffix.test(tokens);
}

/** Dia da semana e "dd/mm" no fuso da agenda. */
function localDay(date: Date): { weekday: string; dayMonth: string } {
  const [weekday = '', rest = ''] = normalizeChoiceText(agendaSlotLabel(date)).split(', ');
  return { weekday, dayMonth: rest.slice(0, 5) };
}

/**
 * `true` quando todo dia citado (semana, "dd/mm", "hoje", "amanhã") é o dia da
 * vaga. "Hoje" e "amanhã" contam a partir da última mensagem do cliente.
 */
function slotDayMatches(text: string, slotStart: string, reference: Date | null): boolean {
  const slot = localDay(new Date(slotStart));
  for (const match of text.matchAll(weekdayPattern)) {
    if (match[1] !== slot.weekday) return false;
  }
  for (const match of text.matchAll(dayMonthPattern)) {
    const dayMonth = `${match[1]!.padStart(2, '0')}/${match[2]!.padStart(2, '0')}`;
    if (dayMonth !== slot.dayMonth) return false;
  }
  const today = /\bhoje\b/.test(text);
  const tomorrow = /\bamanha\b/.test(text);
  if (!today && !tomorrow) return true;
  if (!reference || Number.isNaN(reference.getTime())) return false;
  if (today && localDay(reference).dayMonth !== slot.dayMonth) return false;
  const nextDay = new Date(reference.getTime() + 24 * 60 * 60 * 1000);
  return !tomorrow || localDay(nextDay).dayMonth === slot.dayMonth;
}

/**
 * Horário oferecido neste turno que o cliente escolheu pela própria mensagem
 * ("Pode ser às 11:30 então"), ou `null` sem escolha inequívoca. Serve só para
 * a decisão que chegou sem `reply_parts` e sem `agendaAction`: o backend então
 * segue o mesmo caminho da reserva (validação contra a oferta, idempotência por
 * turno, template com preço do catálogo e chave Pix).
 *
 * A regra é conservadora, porque a escolha reserva a vaga e cobra o Pix: um
 * único horário citado, numa única frase e sem pergunta nessa frase; nenhuma
 * palavra de recusa, comparação ou hesitação na mensagem; o aceite rege o
 * horário ("pode ser às 11:30", "11:30 está ótimo") ou a mensagem é só o
 * horário; o dia citado, se houver, é o da vaga; e exatamente um horário de
 * `offeredSlots` casa. Na dúvida, `null`: o turno volta a oferecer horários.
 * Com reserva já aberta o turno não deduz nada: trocar ou pagar a reserva é
 * decisão do modelo ou do dono.
 */
export function customerSlotChoice(context: ContextPack): AgendaAction | null {
  const agenda = context.agenda;
  if (!agenda || agenda.openReservation) return null;
  const messages = currentCustomerMessages(context);
  const text = normalizeChoiceText(
    messages.flatMap((message) => [message.body ?? '', message.media?.transcript ?? '']).join('\n'),
  );
  const times = [...new Set(mentionedTimes(text))];
  if (times.length !== 1) return null;
  if (slotChoiceRefusalPattern.test(text)) return null;
  const timeClauses = (text.match(/[^.!?;\n]+[.!?;\n]*/g) ?? []).filter(
    (clause) => mentionedTimes(clause).length > 0,
  );
  const clause = timeClauses[0];
  if (timeClauses.length !== 1 || !clause || clause.includes('?')) return null;
  const bare = text
    .replace(timePattern, ' ')
    .replace(bareTimeFillerPattern, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
  const serviceWords = agenda.services.flatMap((service) =>
    normalizeChoiceText(service.name)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3),
  );
  if (bare && !choiceGovernsTime(clause, serviceWords)) return null;
  const sentAt = messages.at(-1)?.sent_at;
  const reference = sentAt ? new Date(sentAt) : null;
  const matches = agenda.services.flatMap((service) =>
    service.offeredSlots
      .filter(
        (slot) =>
          localTimeLabel(new Date(slot.start)) === times[0] &&
          slotDayMatches(text, slot.start, reference),
      )
      .map((slot) => ({ catalogItemId: service.catalogItemId, slotStart: slot.start })),
  );
  if (matches.length !== 1) return null;
  return { type: 'reserve', ...matches[0]! };
}

/** Credenciais Google já resolvidas pelo app; o worker não lê variáveis de ambiente. */
export type SalesAgendaGoogleOptions = {
  clientId: string;
  clientSecret: string;
  fetch?: GoogleCalendarFetch | undefined;
};

export type CreateSalesAgendaDepsInput = {
  database: SalesAgendaDeps['database'] &
    Pick<
      Database,
      | 'loadGoogleRefreshTokenCiphertextForWorker'
      | 'getReservationForTenant'
      | 'createProvisionalReservation'
      | 'setReservationGoogleEvent'
      | 'cancelReservation'
      | 'markGoogleEventRemoved'
      | 'claimExpiredReservations'
      | 'listReservationsPendingEventRemoval'
      | 'wakeSalesWorkerForConversation'
      | 'confirmReservationForPayment'
      | 'restoreReservationForPayment'
      | 'markReservationEventConfirmed'
      | 'listReservationsPendingEventConfirmation'
      | 'claimReservationCustomerConfirmation'
      | 'getConversationOutboundTarget'
      | 'getConversationLastInbound'
      | 'recordReservationConfirmationMessage'
    >;
  googleCalendar: SalesAgendaGoogleOptions;
  /** Chave de 32 bytes derivada de `KAPSO_KEY_ENCRYPTION_KEY`, já validada. */
  encryptionKey: Buffer;
  logger?: SalesAgendaLogger | undefined;
};

/**
 * Dependências reais do worker. O app monta uma vez a partir de
 * `options.googleCalendar`; o `fetch` injetado é o mesmo da conexão OAuth.
 */
export function createSalesAgendaDeps(input: CreateSalesAgendaDepsInput): SalesAgendaDeps {
  const { database, googleCalendar, encryptionKey, logger } = input;
  const google = createGoogleCalendarOAuth({
    clientId: googleCalendar.clientId,
    clientSecret: googleCalendar.clientSecret,
    ...(googleCalendar.fetch ? { fetch: googleCalendar.fetch } : {}),
  });
  return {
    database,
    availability: createWorkerCalendarAvailability({
      google,
      encryptionKey,
      loadGoogleRefreshTokenCiphertextForWorker: (tenantId) =>
        database.loadGoogleRefreshTokenCiphertextForWorker(tenantId),
      ...(logger ? { logger } : {}),
    }),
    reservations: createCalendarReservations({
      database,
      google,
      encryptionKey,
      ...(googleCalendar.fetch ? { request: googleCalendar.fetch } : {}),
      ...(logger ? { logger } : {}),
    }),
    ...(logger ? { logger } : {}),
  };
}
