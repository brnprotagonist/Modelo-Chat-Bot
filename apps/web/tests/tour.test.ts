import { describe, expect, it } from 'vitest';
import { tourScreenFromHash, tourSteps, type TourScreen } from '../src/tour';

const screens: TourScreen[] = [
  'hoje',
  'conversas',
  'crm',
  'assistente',
  'assistente/testar',
  'assistente/publicar',
  'perfil',
  'perfil/whatsapp',
];

describe('tour guiado', () => {
  it('tem de 2 a 4 destaques por tela, com texto curto e âncora própria', () => {
    for (const screen of screens) {
      const steps = tourSteps[screen];
      expect(steps.length, screen).toBeGreaterThanOrEqual(2);
      expect(steps.length, screen).toBeLessThanOrEqual(4);
      expect(new Set(steps.map((step) => step.anchor)).size, screen).toBe(steps.length);
      for (const step of steps) {
        expect(step.title.length, step.anchor).toBeGreaterThan(0);
        expect(step.title.length, step.anchor).toBeLessThanOrEqual(40);
        expect(step.text.length, step.anchor).toBeGreaterThan(20);
        expect(step.text.length, step.anchor).toBeLessThanOrEqual(180);
      }
    }
  });

  it('descobre a tela do tour pelo hash, inclusive nas abas do perfil', () => {
    expect(tourScreenFromHash('#hoje')).toBe('hoje');
    expect(tourScreenFromHash('#conversas/123')).toBe('conversas');
    expect(tourScreenFromHash('#crm')).toBe('crm');
    expect(tourScreenFromHash('#assistente')).toBe('assistente');
    expect(tourScreenFromHash('#assistente/testar')).toBe('assistente/testar');
    expect(tourScreenFromHash('#assistente/publicar')).toBe('assistente/publicar');
    expect(tourScreenFromHash('#perfil/whatsapp')).toBe('perfil/whatsapp');
    expect(tourScreenFromHash('#perfil/assinatura')).toBe('perfil');
    expect(tourScreenFromHash('#ui')).toBeNull();
    expect(tourScreenFromHash('')).toBeNull();
  });
});
