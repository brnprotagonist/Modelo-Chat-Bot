import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime } from '../src/format-date';

/** Data local: o formato não depende do fuso de quem roda o teste. */
const at = (day: number, hour: number, minute: number, second = 0) =>
  new Date(2026, 10, day, hour, minute, second);

describe('formatDateTime', () => {
  it('mostra data curta com hora e minuto, sem segundos', () => {
    expect(formatDateTime(at(27, 9, 30, 45))).toBe('27/11 às 09:30');
  });

  it('usa hora de dois dígitos e meia-noite como 00', () => {
    expect(formatDateTime(at(27, 0, 5))).toBe('27/11 às 00:05');
    expect(formatDateTime(at(27, 23, 5))).toBe('27/11 às 23:05');
  });

  it('devolve texto vazio para valor ausente ou inválido', () => {
    expect(formatDateTime(null)).toBe('');
    expect(formatDateTime(undefined)).toBe('');
    expect(formatDateTime('')).toBe('');
    expect(formatDateTime('não é data')).toBe('');
  });
});

describe('formatDate', () => {
  it('mostra a data completa com ano', () => {
    expect(formatDate(at(27, 12, 30, 45))).toBe('27/11/2026');
  });

  it('devolve texto vazio para valor ausente ou inválido', () => {
    expect(formatDate(null)).toBe('');
    expect(formatDate('não é data')).toBe('');
  });
});
