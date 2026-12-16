import { describe, expect, it } from 'vitest';
import {
  androidDeniedGuideSteps,
  androidHomeGuideSteps,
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
    ).toBe('android');
    expect(notificationGuideKind('Mozilla/5.0 (Windows NT 10.0) Chrome/120', true)).toBe('desktop');
  });

  it('iPadOS Safari (Macintosh com toque) ganha o fluxo de instalar, não outro aparelho', () => {
    const ipad =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15';
    expect(notificationGuideKind(ipad, false, 5)).toBe('ios-safari');
    const steps = iosSafariGuideSteps(false, 'ios-safari');
    expect(steps.map((step) => step.id)).toEqual(['share', 'add-to-home', 'open-icon']);
    for (const step of steps) expect(step.text).not.toContain('Use o Safari no iPhone');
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
    expect(steps[0]!.text).toBe('Na barra do Safari, toque em Compartilhar.');
  });

  it('no Chrome do iPhone, o primeiro passo aponta ao lado do endereço', () => {
    const steps = iosSafariGuideSteps(false, 'ios-chrome');
    expect(steps.map((step) => step.id)).toEqual(['share', 'add-to-home', 'open-icon']);
    expect(steps[0]!.text).toBe('Toque em Compartilhar, ao lado do endereço.');
  });

  it('nos outros navegadores do iOS, o primeiro passo manda abrir o menu', () => {
    const steps = iosSafariGuideSteps(false, 'ios-other-browser');
    expect(steps[0]!.text).toBe('Abra o menu do navegador e toque em Compartilhar.');
  });

  it('Android negado mostra como liberar, e a tela inicial em dois passos', () => {
    const denied = androidDeniedGuideSteps();
    expect(denied).toHaveLength(2);
    expect(denied[0]!.text).toContain('ícone ao lado do endereço');
    expect(denied[1]!.text).toContain('Permitir');
    const home = androidHomeGuideSteps();
    expect(home).toHaveLength(2);
    expect(home[0]!.text).toContain('menu ⋮');
    expect(home[1]!.text).toContain('tela inicial');
  });

  it('na Tela de Início, o passo final pede a permissão', () => {
    const steps = iosStandaloneGuideSteps();
    const last = steps[steps.length - 1]!;
    expect(last.actionLabel).toBe('Ativar notificações');
    expect(last.anchor).toBe('activate');
    expect(steps.slice(0, -1).every((step) => step.actionLabel === undefined)).toBe(true);
  });
});
