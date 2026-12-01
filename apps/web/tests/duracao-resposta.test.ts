import { describe, expect, it } from 'vitest';
import { formatResponseTime } from '../src/duration';

describe('formatResponseTime', () => {
  it('mostra em segundos uma resposta de menos de um minuto', () => {
    expect(formatResponseTime(44.37)).toBe('44 s');
    expect(formatResponseTime(0)).toBe('0 s');
    expect(formatResponseTime(8)).toBe('8 s');
  });

  it('sobe para minutos e horas sem inventar casas', () => {
    expect(formatResponseTime(59.6)).toBe('1 min');
    expect(formatResponseTime(90)).toBe('2 min');
    expect(formatResponseTime(49 * 60)).toBe('49 min');
    expect(formatResponseTime(3_600)).toBe('1 h');
    expect(formatResponseTime(5_400)).toBe('1,5 h');
  });
});
