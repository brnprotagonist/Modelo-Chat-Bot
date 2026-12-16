import { describe, expect, it } from 'vitest';
import {
  agendaCatalogItemId,
  applyAgendaServiceSetting,
  publishedCatalogServices,
  validateAgendaServiceSetting,
  validateAgendaSettings,
} from '../src/integrations/agenda-settings.js';
import type { AgendaSettings } from '@pulso/database';

const catalog = publishedCatalogServices([
  { kind: 'SERVICE', name: 'Corte de cabelo' },
  { kind: 'SERVICE', name: 'Barba' },
  { kind: 'PRODUCT', name: 'Shampoo' },
]);

const [corte, barba] = catalog;

function validInput() {
  return {
    timeZone: 'America/Sao_Paulo',
    pixHoldMinutes: 30,
    weeklyHours: [
      {
        weekday: 1,
        open: '09:00',
        close: '18:00',
        breaks: [{ start: '12:00', end: '13:00' }],
      },
    ],
    services: [
      {
        catalogItemId: corte!.catalogItemId,
        name: 'Nome que o painel mandou',
        durationMinutes: 30,
        capacity: 1,
      },
    ],
  };
}

function errorsOf(input: unknown) {
  const result = validateAgendaSettings(input, catalog);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected validation to fail');
  return result.fieldErrors;
}

describe('agenda settings validator', () => {
  it('accepts the defaults and fills the São Paulo time zone', () => {
    const result = validateAgendaSettings(
      { timeZone: 'America/Sao_Paulo', pixHoldMinutes: 30, weeklyHours: [], services: [] },
      catalog,
    );
    expect(result).toEqual({
      ok: true,
      settings: {
        timeZone: 'America/Sao_Paulo',
        pixHoldMinutes: 30,
        weeklyHours: [],
        services: [],
      },
    });

    const withoutTimeZone = validateAgendaSettings(
      { pixHoldMinutes: 15, weeklyHours: [], services: [] },
      catalog,
    );
    expect(withoutTimeZone.ok).toBe(true);
    if (withoutTimeZone.ok) expect(withoutTimeZone.settings.timeZone).toBe('America/Sao_Paulo');
  });

  it('rejects a pix hold outside 15, 30 or 60 minutes', () => {
    expect(errorsOf({ ...validInput(), pixHoldMinutes: 45 })).toEqual({
      pixHoldMinutes: 'Escolha 15, 30 ou 60 minutos.',
    });
  });

  it('rejects another time zone', () => {
    expect(errorsOf({ ...validInput(), timeZone: 'UTC' })).toEqual({
      timeZone: 'Fuso horário inválido.',
    });
  });

  it('rejects an invalid close and an open after the close', () => {
    const invalidFormat = validInput();
    invalidFormat.weeklyHours[0]!.close = '24:00';
    expect(Object.keys(errorsOf(invalidFormat))).toContain('weeklyHours.0.close');

    const inverted = validInput();
    inverted.weeklyHours[0]!.open = '18:00';
    inverted.weeklyHours[0]!.close = '09:00';
    inverted.weeklyHours[0]!.breaks = [];
    expect(errorsOf(inverted)).toEqual({
      'weeklyHours.0.close': 'O fechamento deve ser depois da abertura.',
    });
  });

  it('rejects the same weekday twice', () => {
    const input = validInput();
    input.weeklyHours.push({ ...input.weeklyHours[0]! });
    expect(errorsOf(input)).toEqual({
      'weeklyHours.1.weekday': 'Dia da semana repetido.',
    });
  });

  it('rejects breaks outside the open hours, inverted and overlapping', () => {
    const outside = validInput();
    outside.weeklyHours[0]!.breaks = [{ start: '08:00', end: '09:30' }];
    expect(errorsOf(outside)).toEqual({
      'weeklyHours.0.breaks.0.start': 'O intervalo deve ficar dentro do funcionamento.',
    });

    const inverted = validInput();
    inverted.weeklyHours[0]!.breaks = [{ start: '13:00', end: '12:00' }];
    expect(errorsOf(inverted)).toEqual({
      'weeklyHours.0.breaks.0.end': 'O fim do intervalo deve ser depois do início.',
    });

    const overlapping = validInput();
    overlapping.weeklyHours[0]!.breaks = [
      { start: '12:00', end: '13:30' },
      { start: '13:00', end: '14:00' },
    ];
    expect(errorsOf(overlapping)).toEqual({
      'weeklyHours.0.breaks.1.start': 'Intervalos não podem se sobrepor.',
    });

    const touching = validInput();
    touching.weeklyHours[0]!.breaks = [
      { start: '12:00', end: '13:00' },
      { start: '13:00', end: '14:00' },
    ];
    expect(validateAgendaSettings(touching, catalog).ok).toBe(true);
  });

  it('rejects duration and capacity outside the allowed integers', () => {
    const short = validInput();
    short.services[0]!.durationMinutes = 4;
    expect(errorsOf(short)).toEqual({
      'services.0.durationMinutes': 'A duração deve ser entre 5 e 720 minutos.',
    });

    const fraction = validInput();
    fraction.services[0]!.capacity = 1.5;
    expect(errorsOf(fraction)).toEqual({
      'services.0.capacity': 'A capacidade deve ser entre 1 e 50.',
    });
  });

  it('rejects a service outside the published catalog and a repeated service', () => {
    const unknown = validInput();
    unknown.services[0]!.catalogItemId = 'svc_not_published';
    expect(errorsOf(unknown)).toEqual({
      'services.0.catalogItemId': 'Serviço não encontrado no catálogo publicado.',
    });

    const repeated = validInput();
    repeated.services.push({ ...repeated.services[0]!, durationMinutes: 60 });
    expect(errorsOf(repeated)).toEqual({
      'services.1.catalogItemId': 'Serviço repetido.',
    });
  });

  it('takes the service name from the catalog instead of the request', () => {
    const input = validInput();
    input.services[0]!.name = 'Nome inventado';
    const result = validateAgendaSettings(input, catalog);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.settings.services).toEqual([
        {
          catalogItemId: corte!.catalogItemId,
          name: 'Corte de cabelo',
          durationMinutes: 30,
          capacity: 1,
        },
      ]);
    }
  });

  it('validates one scheduled service setting by name', () => {
    expect(
      validateAgendaServiceSetting({
        name: '  Corte de cabelo ',
        previousName: null,
        scheduled: true,
        durationMinutes: 60,
        capacity: 1,
      }),
    ).toEqual({
      ok: true,
      value: {
        name: 'Corte de cabelo',
        previousName: null,
        scheduled: true,
        durationMinutes: 60,
        capacity: 1,
      },
    });

    expect(
      validateAgendaServiceSetting({
        name: 'Corte',
        scheduled: true,
        durationMinutes: 4,
        capacity: 0,
      }),
    ).toEqual({
      ok: false,
      fieldErrors: {
        durationMinutes: 'A duração deve ser entre 5 e 720 minutos.',
        capacity: 'Clientes por horário deve ser entre 1 e 50.',
      },
    });

    expect(validateAgendaServiceSetting({ name: 'Corte', scheduled: false })).toEqual({
      ok: true,
      value: {
        name: 'Corte',
        previousName: null,
        scheduled: false,
        durationMinutes: null,
        capacity: null,
      },
    });
  });

  it('applies one service setting without touching the rest of the agenda', () => {
    const base: AgendaSettings = {
      timeZone: 'America/Sao_Paulo',
      pixHoldMinutes: 60,
      weeklyHours: [{ weekday: 1, open: '09:00', close: '18:00', breaks: [] }],
      services: [
        { catalogItemId: barba!.catalogItemId, name: 'Barba', durationMinutes: 45, capacity: 3 },
      ],
    };

    const added = applyAgendaServiceSetting(base, {
      name: 'Corte de cabelo',
      previousName: null,
      scheduled: true,
      durationMinutes: 60,
      capacity: 1,
    });
    expect(added).toEqual({
      ...base,
      services: [
        { catalogItemId: barba!.catalogItemId, name: 'Barba', durationMinutes: 45, capacity: 3 },
        {
          catalogItemId: corte!.catalogItemId,
          name: 'Corte de cabelo',
          durationMinutes: 60,
          capacity: 1,
        },
      ],
    });

    const renamed = applyAgendaServiceSetting(added, {
      name: 'Corte novo',
      previousName: 'Corte de cabelo',
      scheduled: true,
      durationMinutes: 30,
      capacity: 2,
    });
    expect(renamed.services.map((service) => service.name)).toEqual(['Barba', 'Corte novo']);

    const removed = applyAgendaServiceSetting(renamed, {
      name: 'Barba',
      previousName: null,
      scheduled: false,
      durationMinutes: null,
      capacity: null,
    });
    expect(removed.services).toEqual([
      {
        catalogItemId: agendaCatalogItemId('Corte novo'),
        name: 'Corte novo',
        durationMinutes: 30,
        capacity: 2,
      },
    ]);
    expect(removed.pixHoldMinutes).toBe(60);
    expect(removed.weeklyHours).toEqual(base.weeklyHours);
  });

  it('lists only SERVICE items and keeps the same id for the same name', () => {
    expect(catalog).toEqual([
      { catalogItemId: agendaCatalogItemId('Corte de cabelo'), name: 'Corte de cabelo' },
      { catalogItemId: agendaCatalogItemId('Barba'), name: 'Barba' },
    ]);
    expect(agendaCatalogItemId('Barba')).toBe(barba!.catalogItemId);
    expect(agendaCatalogItemId('Barba')).not.toBe(corte!.catalogItemId);
  });
});
