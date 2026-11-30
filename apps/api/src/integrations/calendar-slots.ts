/**
 * Cálculo puro de horários livres da agenda (#439). Sem I/O e sem relógio: a
 * chamada recebe `now` e tudo o que precisa já resolvido.
 *
 * As reservas provisórias da Pulso são criadas no Google com
 * `transparency: "transparent"`, então o `freeBusy` não as devolve. Elas contam
 * só pelo campo `reservations`; os eventos ocupados do dono vêm em `busy`.
 */

export type CalendarInterval = { start: Date; end: Date };

export type WeeklyHoursBreak = { start: string; end: string };

export type WeeklyHours = {
  /** 0 = domingo, 6 = sábado. Dia ausente significa fechado. */
  weekday: number;
  open: string;
  close: string;
  breaks: WeeklyHoursBreak[];
};

export type CalendarSlotsQuery = {
  now: Date;
  timeZone: string;
  weeklyHours: WeeklyHours[];
  durationMinutes: number;
  capacity: number;
  reservations: CalendarInterval[];
  busy: CalendarInterval[];
  limit?: number;
  horizonDays?: number;
  stepMinutes?: number;
};

export type FreeSlot = { start: Date; end: Date };

type LocalDate = { year: number; month: number; day: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  formatters.set(timeZone, formatter);
  return formatter;
}

function zonedParts(instant: Date, timeZone: string): LocalDate & { hour: number; minute: number } {
  const values: Record<string, number> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type === 'literal') continue;
    const parsed = Number(part.value);
    if (Number.isFinite(parsed)) values[part.type] = parsed;
  }
  return {
    year: values.year ?? 1970,
    month: values.month ?? 1,
    day: values.day ?? 1,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
  };
}

function dateInZone(instant: Date, timeZone: string): LocalDate {
  const parts = zonedParts(instant, timeZone);
  return { year: parts.year, month: parts.month, day: parts.day };
}

function addDays(date: LocalDate, days: number): LocalDate {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function weekdayOf(date: LocalDate): number {
  return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
}

/** "HH:MM" em minutos desde a meia-noite; `24:00` vira 1440. */
function parseTime(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) return null;
  return hour * 60 + minute;
}

/**
 * Converte hora de parede do tenant em instante UTC usando o Intl do runtime.
 * A primeira tentativa trata a parede como UTC; cada volta corrige a diferença
 * até o Intl concordar, o que cobre fuso sem horário de verão e com ele.
 */
function localToInstant(date: LocalDate, minutesOfDay: number, timeZone: string): Date {
  const dayOffset = Math.floor(minutesOfDay / 1440);
  const remainder = minutesOfDay - dayOffset * 1440;
  const local = addDays(date, dayOffset);
  const hour = Math.floor(remainder / 60);
  const minute = remainder % 60;
  const wallClock = Date.UTC(local.year, local.month - 1, local.day, hour, minute, 0, 0);
  let instant = wallClock;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = zonedParts(new Date(instant), timeZone);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0, 0);
    const delta = wallClock - asUtc;
    if (delta === 0) break;
    instant += delta;
  }
  return new Date(instant);
}

/** Sobreposição meio-aberta: terminar exatamente no início do outro não conflita. */
function overlaps(left: CalendarInterval, right: CalendarInterval): boolean {
  return left.start.getTime() < right.end.getTime() && right.start.getTime() < left.end.getTime();
}

function validInterval(interval: CalendarInterval): boolean {
  const start = interval.start.getTime();
  const end = interval.end.getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

/**
 * Oferta de um serviço com capacidade 1: um horário por vez. Escolher um
 * horário bloqueia todos os que se sobrepõem, então os oferecidos não podem se
 * sobrepor. A varredura (`findFreeSlots`) mantém o passo dela; só a escolha da
 * oferta usa o fim do horário anterior como piso.
 */
export function nonOverlappingSlots(slots: readonly FreeSlot[], limit: number): FreeSlot[] {
  const picked: FreeSlot[] = [];
  for (const slot of slots) {
    if (picked.length >= limit) break;
    const previous = picked[picked.length - 1];
    if (previous && slot.start.getTime() < previous.end.getTime()) continue;
    picked.push(slot);
  }
  return picked;
}

export function findFreeSlots(query: CalendarSlotsQuery): FreeSlot[] {
  const limit = query.limit ?? 3;
  const horizonDays = query.horizonDays ?? 14;
  const stepMinutes = query.stepMinutes ?? 30;
  if (limit <= 0 || horizonDays <= 0 || stepMinutes <= 0 || query.durationMinutes <= 0) {
    return [];
  }
  const capacity = Math.max(1, Math.floor(query.capacity));
  const now = query.now.getTime();
  if (!Number.isFinite(now)) return [];

  const rulesByWeekday = new Map<number, WeeklyHours>();
  for (const rule of query.weeklyHours) {
    if (!rulesByWeekday.has(rule.weekday)) rulesByWeekday.set(rule.weekday, rule);
  }
  const busy = query.busy.filter(validInterval);
  const reservations = query.reservations.filter(validInterval);
  const firstDay = dateInZone(query.now, query.timeZone);
  const slots: FreeSlot[] = [];

  for (let offset = 0; offset < horizonDays && slots.length < limit; offset += 1) {
    const day = addDays(firstDay, offset);
    const rule = rulesByWeekday.get(weekdayOf(day));
    if (!rule) continue;
    const open = parseTime(rule.open);
    const close = parseTime(rule.close);
    if (open === null || close === null || close <= open) continue;
    const dayClose = localToInstant(day, close, query.timeZone);
    const breaks = rule.breaks
      .map((item) => {
        const start = parseTime(item.start);
        const end = parseTime(item.end);
        if (start === null || end === null || end <= start) return null;
        return {
          start: localToInstant(day, start, query.timeZone),
          end: localToInstant(day, end, query.timeZone),
        };
      })
      .filter((item): item is CalendarInterval => item !== null);

    for (let minutes = open; minutes + query.durationMinutes <= close; minutes += stepMinutes) {
      if (slots.length >= limit) break;
      const start = localToInstant(day, minutes, query.timeZone);
      const end = localToInstant(day, minutes + query.durationMinutes, query.timeZone);
      if (start.getTime() <= now) continue;
      if (end.getTime() > dayClose.getTime()) continue;
      const slot: CalendarInterval = { start, end };
      if (breaks.some((item) => overlaps(slot, item))) continue;
      if (busy.some((item) => overlaps(slot, item))) continue;
      const used = reservations.filter((item) => overlaps(slot, item)).length;
      if (used >= capacity) continue;
      slots.push(slot);
    }
  }

  return slots;
}
