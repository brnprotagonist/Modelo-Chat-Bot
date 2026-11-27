import { describe, expect, it } from 'vitest';
import {
  findFreeSlots,
  type CalendarInterval,
  type CalendarSlotsQuery,
  type WeeklyHours,
} from '../src/integrations/calendar-slots.js';

const timeZone = 'America/Sao_Paulo';
// 27/11/2026 é sexta-feira. 12:00Z é 09:00 em São Paulo (UTC-3 no período).
const utc = (value: string) => new Date(value);
const at = (localDate: string, localTime: string) => utc(`${localDate}T${localTime}:00-03:00`);

function hours(weekday: number, open: string, close: string, breaks: WeeklyHours['breaks'] = []) {
  return { weekday, open, close, breaks };
}

function query(overrides: Partial<CalendarSlotsQuery>): CalendarSlotsQuery {
  return {
    now: at('2026-11-27', '08:00'),
    timeZone,
    weeklyHours: [hours(5, '09:00', '12:00')],
    durationMinutes: 30,
    capacity: 1,
    reservations: [],
    busy: [],
    ...overrides,
  };
}

const iso = (slot: { start: Date; end: Date }) => ({
  start: slot.start.toISOString(),
  end: slot.end.toISOString(),
});

describe('findFreeSlots', () => {
  it('never returns a slot in the past or outside the opening hours', () => {
    const slots = findFreeSlots(
      query({ now: at('2026-11-27', '11:00'), horizonDays: 1, limit: 10 }),
    );
    expect(slots.map(iso)).toEqual([
      {
        start: at('2026-11-27', '11:30').toISOString(),
        end: at('2026-11-27', '12:00').toISOString(),
      },
    ]);
    for (const slot of slots) {
      expect(slot.start.getTime()).toBeGreaterThan(at('2026-11-27', '11:00').getTime());
      expect(slot.start.getTime()).toBeGreaterThanOrEqual(at('2026-11-27', '09:00').getTime());
      expect(slot.end.getTime()).toBeLessThanOrEqual(at('2026-11-27', '12:00').getTime());
    }
  });

  it('rolls over to the next open day and skips a closed weekday', () => {
    const slots = findFreeSlots(
      query({
        now: at('2026-11-27', '18:00'),
        weeklyHours: [
          hours(5, '09:00', '18:00'),
          // sábado (6) ausente = fechado
          hours(0, '09:00', '12:00'),
        ],
        durationMinutes: 60,
        stepMinutes: 60,
      }),
    );
    expect(slots.map(iso)).toEqual([
      {
        start: at('2026-11-29', '09:00').toISOString(),
        end: at('2026-11-29', '10:00').toISOString(),
      },
      {
        start: at('2026-11-29', '10:00').toISOString(),
        end: at('2026-11-29', '11:00').toISOString(),
      },
      {
        start: at('2026-11-29', '11:00').toISOString(),
        end: at('2026-11-29', '12:00').toISOString(),
      },
    ]);
  });

  it('blocks slots that overlap a lunch break', () => {
    const slots = findFreeSlots(
      query({
        weeklyHours: [hours(5, '11:00', '14:00', [{ start: '12:00', end: '12:30' }])],
        durationMinutes: 60,
        stepMinutes: 30,
        limit: 10,
        horizonDays: 1,
      }),
    );
    expect(slots.map(iso)).toEqual([
      {
        start: at('2026-11-27', '11:00').toISOString(),
        end: at('2026-11-27', '12:00').toISOString(),
      },
      {
        start: at('2026-11-27', '12:30').toISOString(),
        end: at('2026-11-27', '13:30').toISOString(),
      },
      {
        start: at('2026-11-27', '13:00').toISOString(),
        end: at('2026-11-27', '14:00').toISOString(),
      },
    ]);
  });

  it('uses capacity 3: two overlapping reservations still leave the slot free', () => {
    const reservations: CalendarInterval[] = [
      { start: at('2026-11-27', '09:00'), end: at('2026-11-27', '10:00') },
      { start: at('2026-11-27', '09:30'), end: at('2026-11-27', '09:45') },
    ];
    const slots = findFreeSlots(
      query({
        weeklyHours: [hours(5, '09:00', '10:00')],
        durationMinutes: 60,
        stepMinutes: 60,
        capacity: 3,
        reservations,
        horizonDays: 1,
      }),
    );
    expect(slots.map(iso)).toEqual([
      {
        start: at('2026-11-27', '09:00').toISOString(),
        end: at('2026-11-27', '10:00').toISOString(),
      },
    ]);
  });

  it('uses capacity 3: three overlapping reservations exhaust the slot', () => {
    const reservations: CalendarInterval[] = [
      { start: at('2026-11-27', '09:00'), end: at('2026-11-27', '10:00') },
      { start: at('2026-11-27', '09:00'), end: at('2026-11-27', '09:30') },
      { start: at('2026-11-27', '09:30'), end: at('2026-11-27', '10:00') },
    ];
    const slots = findFreeSlots(
      query({
        weeklyHours: [hours(5, '09:00', '10:00')],
        durationMinutes: 60,
        stepMinutes: 60,
        capacity: 3,
        reservations,
        horizonDays: 1,
      }),
    );
    expect(slots).toEqual([]);
  });

  it('blocks a busy event that starts before the slot and ends inside it', () => {
    const slots = findFreeSlots(
      query({
        weeklyHours: [hours(5, '09:00', '12:00')],
        durationMinutes: 60,
        stepMinutes: 60,
        busy: [{ start: at('2026-11-27', '08:30'), end: at('2026-11-27', '09:15') }],
        horizonDays: 1,
        limit: 10,
      }),
    );
    expect(slots.map(iso)).toEqual([
      {
        start: at('2026-11-27', '10:00').toISOString(),
        end: at('2026-11-27', '11:00').toISOString(),
      },
      {
        start: at('2026-11-27', '11:00').toISOString(),
        end: at('2026-11-27', '12:00').toISOString(),
      },
    ]);
  });

  it('does not conflict when an interval ends exactly at the slot start', () => {
    const slots = findFreeSlots(
      query({
        weeklyHours: [hours(5, '09:00', '11:00')],
        durationMinutes: 60,
        stepMinutes: 60,
        busy: [{ start: at('2026-11-27', '08:00'), end: at('2026-11-27', '09:00') }],
        reservations: [{ start: at('2026-11-27', '08:00'), end: at('2026-11-27', '09:00') }],
        horizonDays: 1,
      }),
    );
    expect(slots.map(iso)).toEqual([
      {
        start: at('2026-11-27', '09:00').toISOString(),
        end: at('2026-11-27', '10:00').toISOString(),
      },
      {
        start: at('2026-11-27', '10:00').toISOString(),
        end: at('2026-11-27', '11:00').toISOString(),
      },
    ]);
  });

  it('returns at most three slots by default', () => {
    const slots = findFreeSlots(
      query({
        weeklyHours: [hours(5, '09:00', '18:00')],
        durationMinutes: 30,
        stepMinutes: 30,
        horizonDays: 1,
      }),
    );
    expect(slots).toHaveLength(3);
    expect(slots.map((slot) => slot.start.toISOString())).toEqual([
      at('2026-11-27', '09:00').toISOString(),
      at('2026-11-27', '09:30').toISOString(),
      at('2026-11-27', '10:00').toISOString(),
    ]);
  });

  it('reads a different tenant time zone without hard-coded offsets', () => {
    const slots = findFreeSlots(
      query({
        now: utc('2026-11-27T12:00:00.000Z'),
        timeZone: 'Europe/Berlin',
        weeklyHours: [hours(5, '14:00', '15:00')],
        durationMinutes: 30,
        stepMinutes: 30,
        horizonDays: 1,
      }),
    );
    // 14:00 em Berlim no inverno é 13:00Z.
    expect(slots.map(iso)).toEqual([
      { start: '2026-11-27T13:00:00.000Z', end: '2026-11-27T13:30:00.000Z' },
      { start: '2026-11-27T13:30:00.000Z', end: '2026-11-27T14:00:00.000Z' },
    ]);
  });
});
