import { describe, expect, it } from 'vitest';
import {
  iosSafariGuideSteps,
  iosStandaloneGuideSteps,
  notificationGuideKind,
} from '../src/notifications-walkthrough';

describe('passo a passo de notificações (#515)', () => {
  it('distingue Safari do iPhone, Tela de Início e o resto', () => {
    const safari =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1';
    expect(notificationGuideKind(safari, false)).toBe('ios-safari');
    expect(notificationGuideKind(safari, true)).toBe('ios-standalone');
    expect(
      notificationGuideKind('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120', false),
    ).toBe('direct');
    expect(notificationGuideKind('Mozilla/5.0 (Windows NT 10.0) Chrome/120', true)).toBe('direct');
  });

  it('com a folha aberta, o próximo passo é Adicionar à Tela de Início', () => {
    const steps = iosSafariGuideSteps(true);
    expect(steps.map((step) => step.id)).toEqual(['add-to-home', 'open-icon']);
    expect(steps[0]!.title).toBe('Adicionar à Tela de Início');
    expect(steps[0]!.visual).toBe('add-to-home');
    for (const step of steps) expect(step.text.length).toBeLessThanOrEqual(80);
  });

  it('sem a folha, mostra onde fica o Compartilhar do Safari', () => {
    const steps = iosSafariGuideSteps(false);
    expect(steps.map((step) => step.id)).toEqual(['share', 'add-to-home', 'open-icon']);
    expect(steps[0]!.visual).toBe('safari-share');
    expect(steps[0]!.title).toContain('Compartilhar');
  });

  it('na Tela de Início, o passo final pede a permissão', () => {
    const steps = iosStandaloneGuideSteps();
    const last = steps[steps.length - 1]!;
    expect(last.actionLabel).toBe('Ativar notificações');
    expect(last.anchor).toBe('activate');
    expect(steps.slice(0, -1).every((step) => step.actionLabel === undefined)).toBe(true);
  });
});
