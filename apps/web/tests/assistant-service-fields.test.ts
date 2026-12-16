import { describe, expect, it } from 'vitest';
import { formatServicePrice, validateServiceFields } from '../src/assistant-service-fields.js';

const plain = (value: string) => value.replace(/\s/g, ' ');

describe('formatServicePrice', () => {
  it('renders the price with the owner basis text', () => {
    expect(plain(formatServicePrice({ priceCents: 200000, chargedBy: 'por turma' }))).toBe(
      'R$ 2.000,00 por turma',
    );
  });

  it('renders only the price when the basis is empty', () => {
    expect(plain(formatServicePrice({ priceCents: 200000, chargedBy: '' }))).toBe('R$ 2.000,00');
    expect(plain(formatServicePrice({ priceCents: 200000, chargedBy: '   ' }))).toBe('R$ 2.000,00');
  });

  it('renders Sob orçamento without a price', () => {
    expect(formatServicePrice({ priceCents: null, chargedBy: 'por turma' })).toBe(
      'Sob orçamento por turma',
    );
  });
});

describe('validateServiceFields', () => {
  const valid = { name: 'Aula de dança', price: '2000', chargedBy: '', existingNames: [] };

  it('accepts a price with empty Cobrado por', () => {
    const result = validateServiceFields(valid);
    expect(result.errors).toEqual({});
    expect(result.priceCents).toBe(200000);
    expect(result.chargedBy).toBe('');
  });

  it('shows each message on its own field', () => {
    expect(validateServiceFields({ ...valid, name: ' ' }).errors.name).toBe(
      'Informe o nome do serviço.',
    );
    expect(validateServiceFields({ ...valid, price: 'abc' }).errors.price).toBe(
      'Informe um preço válido, como 150 ou 150,00.',
    );
    expect(validateServiceFields({ ...valid, price: '0,50' }).errors.price).toBe(
      'Informe um preço válido, como 150 ou 150,00.',
    );
    expect(validateServiceFields({ ...valid, chargedBy: 'por ' + 'x'.repeat(40) }).errors).toEqual({
      chargedBy: 'Use até 40 caracteres em Cobrado por.',
    });
    expect(validateServiceFields({ ...valid, existingNames: ['aula de dança'] }).errors.name).toBe(
      'Já existe um serviço com esse nome.',
    );
  });

  it('validates duration and Clientes por horário only when scheduled', () => {
    const scheduled = { ...valid, scheduled: true, durationMinutes: '60', capacity: '1' };
    const ok = validateServiceFields(scheduled);
    expect(ok.errors).toEqual({});
    expect(ok.durationMinutes).toBe(60);
    expect(ok.capacity).toBe(1);

    expect(
      validateServiceFields({ ...scheduled, durationMinutes: '4', capacity: '0' }).errors,
    ).toEqual({
      durationMinutes: 'Informe a duração entre 5 e 720 minutos.',
      capacity: 'Informe Clientes por horário entre 1 e 50.',
    });
    expect(
      validateServiceFields({ ...scheduled, durationMinutes: '60.5', capacity: '51' }).errors,
    ).toEqual({
      durationMinutes: 'Informe a duração entre 5 e 720 minutos.',
      capacity: 'Informe Clientes por horário entre 1 e 50.',
    });

    const unscheduled = validateServiceFields({
      ...valid,
      durationMinutes: 'abc',
      capacity: 'muitas',
    });
    expect(unscheduled.errors).toEqual({});
    expect(unscheduled.durationMinutes).toBeNull();
    expect(unscheduled.capacity).toBeNull();
  });

  it('trims the owner basis and parses comma prices', () => {
    const result = validateServiceFields({
      ...valid,
      name: '  Aula de dança  ',
      price: '150,00',
      chargedBy: '  por pessoa ',
    });
    expect(result.errors).toEqual({});
    expect(result.name).toBe('Aula de dança');
    expect(result.priceCents).toBe(15000);
    expect(result.chargedBy).toBe('por pessoa');
  });
});
