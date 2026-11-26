import { describe, expect, it } from 'vitest';
import { connectionCheckLabel } from '../src/company-profile-tabs';
import { timeAgo } from '../src/relative-time';

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const day = 24 * hour;

describe('timeAgo', () => {
  it('sobe de segundos para minutos, horas e dias', () => {
    expect(timeAgo(0)).toBeNull();
    expect(timeAgo(12 * second)).toBe('há 12 s');
    expect(timeAgo(5 * minute)).toBe('há 5 min');
    expect(timeAgo(3 * hour + 20 * minute)).toBe('há 3h20');
    expect(timeAgo(day + hour)).toBe('há 1 dia e 1h00');
    expect(timeAgo(5673 * minute)).toBe('há 3 dias e 22h33');
  });

  it('com minUnit minute, menos de um minuto conta como agora', () => {
    expect(timeAgo(40 * second, { minUnit: 'minute' })).toBeNull();
    expect(timeAgo(minute, { minUnit: 'minute' })).toBe('há 1 min');
  });
});

describe('connectionCheckLabel', () => {
  const now = Date.parse('2026-11-24T12:00:00Z');
  const at = (ms: number) => new Date(now - ms).toISOString();

  it('não fica preso em minutos', () => {
    expect(connectionCheckLabel(at(20 * second), now)).toBe('verificado agora');
    expect(connectionCheckLabel(at(6 * minute), now)).toBe('verificado há 6 min');
    expect(connectionCheckLabel(at(2 * hour), now)).toBe('verificado há 2h00');
    expect(connectionCheckLabel(at(4 * day), now)).toBe('verificado há 4 dias e 0h00');
  });
});
