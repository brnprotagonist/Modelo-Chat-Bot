import { describe, expect, it } from 'vitest';
import { formatElapsedMinutes } from '../src/duration';

describe('formatElapsedMinutes', () => {
  it('mostra minutos até 59', () => {
    expect(formatElapsedMinutes(1)).toBe('1 min');
    expect(formatElapsedMinutes(45)).toBe('45 min');
    expect(formatElapsedMinutes(59)).toBe('59 min');
  });

  it('mostra a hora com minutos de dois dígitos a partir de 60', () => {
    expect(formatElapsedMinutes(60)).toBe('1h00');
    expect(formatElapsedMinutes(65)).toBe('1h05');
    expect(formatElapsedMinutes(150)).toBe('2h30');
    expect(formatElapsedMinutes(1439)).toBe('23h59');
  });

  it('mostra dias a partir de 24 horas', () => {
    expect(formatElapsedMinutes(1440)).toBe('1 dia e 0h00');
    expect(formatElapsedMinutes(1620)).toBe('1 dia e 3h00');
    expect(formatElapsedMinutes(2880 + 15)).toBe('2 dias e 0h15');
  });

  it('trata zero, negativo e minuto fracionário', () => {
    expect(formatElapsedMinutes(0)).toBe('0 min');
    expect(formatElapsedMinutes(-12)).toBe('0 min');
    expect(formatElapsedMinutes(59.9)).toBe('59 min');
    expect(formatElapsedMinutes(150.9)).toBe('2h30');
  });
});
