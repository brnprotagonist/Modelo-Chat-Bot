import { describe, expect, it } from 'vitest';
import { formatElapsedMinutes } from '../src/duration';

describe('formatElapsedMinutes', () => {
  it('mostra minutos até 59', () => {
    expect(formatElapsedMinutes(1)).toBe('1 min');
    expect(formatElapsedMinutes(45)).toBe('45 min');
    expect(formatElapsedMinutes(59)).toBe('59 min');
  });

  it('mostra horas cheias e com minutos separados por espaço', () => {
    expect(formatElapsedMinutes(60)).toBe('1 h');
    expect(formatElapsedMinutes(65)).toBe('1 h 5 min');
    expect(formatElapsedMinutes(120)).toBe('2 h');
    expect(formatElapsedMinutes(150)).toBe('2 h 30 min');
    expect(formatElapsedMinutes(1439)).toBe('23 h 59 min');
  });

  it('mostra dias a partir de 24 horas', () => {
    expect(formatElapsedMinutes(1440)).toBe('1 dia');
    expect(formatElapsedMinutes(1620)).toBe('1 dia e 3 h');
    expect(formatElapsedMinutes(2880 + 15)).toBe('2 dias');
    expect(formatElapsedMinutes(1620 * 2)).toBe('2 dias e 6 h');
  });

  it('trata zero, negativo, infinito e minuto fracionário', () => {
    expect(formatElapsedMinutes(0)).toBe('agora');
    expect(formatElapsedMinutes(-12)).toBe('agora');
    expect(formatElapsedMinutes(Number.NaN)).toBe('agora');
    expect(formatElapsedMinutes(59.9)).toBe('59 min');
    expect(formatElapsedMinutes(150.9)).toBe('2 h 30 min');
  });
});
