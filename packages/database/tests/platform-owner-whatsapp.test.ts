import { describe, expect, it } from 'vitest';
import { normalizeOwnerWhatsapp } from '../src/platform.js';

describe('normalizeOwnerWhatsapp', () => {
  it('normaliza números brasileiros com DDD, com ou sem o 55', () => {
    expect(normalizeOwnerWhatsapp('(11) 98765-4321')).toBe('+5511987654321');
    expect(normalizeOwnerWhatsapp('11 98765-4321')).toBe('+5511987654321');
    expect(normalizeOwnerWhatsapp('11987654321')).toBe('+5511987654321');
    expect(normalizeOwnerWhatsapp('(11) 8765-4321')).toBe('+551187654321');
    expect(normalizeOwnerWhatsapp('5511987654321')).toBe('+5511987654321');
    expect(normalizeOwnerWhatsapp('551187654321')).toBe('+551187654321');
    expect(normalizeOwnerWhatsapp('+55.11.98765.4321')).toBe('+5511987654321');
  });

  it('mantém internacionais com + entre 7 e 15 dígitos', () => {
    expect(normalizeOwnerWhatsapp('+55 11 98765-4321')).toBe('+5511987654321');
    expect(normalizeOwnerWhatsapp('+1 415 555 2671')).toBe('+14155552671');
    expect(normalizeOwnerWhatsapp('+442071234567')).toBe('+442071234567');
  });

  it('rejeita vazios, letras, DDD inválido e celular sem o 9', () => {
    expect(normalizeOwnerWhatsapp('')).toBeNull();
    expect(normalizeOwnerWhatsapp('   ')).toBeNull();
    expect(normalizeOwnerWhatsapp(null)).toBeNull();
    expect(normalizeOwnerWhatsapp(undefined)).toBeNull();
    expect(normalizeOwnerWhatsapp('123')).toBeNull();
    expect(normalizeOwnerWhatsapp('(10) 98765-4321')).toBeNull();
    expect(normalizeOwnerWhatsapp('(01) 98765-4321')).toBeNull();
    expect(normalizeOwnerWhatsapp('(11) 88765-4321')).toBeNull();
    expect(normalizeOwnerWhatsapp('5511887654321')).toBeNull();
    expect(normalizeOwnerWhatsapp('5501987654321')).toBeNull();
    expect(normalizeOwnerWhatsapp('onze novecentos')).toBeNull();
    expect(normalizeOwnerWhatsapp('55+11987654321')).toBeNull();
  });

  it('rejeita internacionais fora da faixa ou começando com zero', () => {
    expect(normalizeOwnerWhatsapp('+0123456789')).toBeNull();
    expect(normalizeOwnerWhatsapp('+123456')).toBeNull();
    expect(normalizeOwnerWhatsapp('+1234567890123456')).toBeNull();
    expect(normalizeOwnerWhatsapp('++5511987654321')).toBeNull();
  });
});
