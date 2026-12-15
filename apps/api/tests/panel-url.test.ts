import { describe, expect, it } from 'vitest';
import { resolvePanelPath } from '../src/panel-url.js';

describe('resolvePanelPath', () => {
  it('preserva o prefixo /painel do domínio novo', () => {
    expect(resolvePanelPath('https://pulsozap.online/painel', '/conectar').toString()).toBe(
      'https://pulsozap.online/painel/conectar',
    );
    expect(
      resolvePanelPath('https://pulsozap.online/painel/', '/conectar/retorno').toString(),
    ).toBe('https://pulsozap.online/painel/conectar/retorno');
    expect(resolvePanelPath('https://pulsozap.online/painel', '/').toString()).toBe(
      'https://pulsozap.online/painel/',
    );
  });

  it('mantém o resultado de hoje na origem antiga, com ou sem barra final', () => {
    expect(resolvePanelPath('https://pulsoadm.dashblock.fun', '/conectar').toString()).toBe(
      'https://pulsoadm.dashblock.fun/conectar',
    );
    expect(resolvePanelPath('https://pulsoadm.dashblock.fun/', '/conectar').toString()).toBe(
      'https://pulsoadm.dashblock.fun/conectar',
    );
    expect(resolvePanelPath('https://painel.pulso.example.test', '/perfil').toString()).toBe(
      'https://painel.pulso.example.test/perfil',
    );
  });

  it('aceita caminho sem barra inicial', () => {
    expect(resolvePanelPath('https://pulsozap.online/painel', 'conectar').toString()).toBe(
      'https://pulsozap.online/painel/conectar',
    );
  });
});
