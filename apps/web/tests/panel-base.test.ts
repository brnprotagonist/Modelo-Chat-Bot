import { afterEach, describe, expect, it } from 'vitest';
import { panelBasePath, panelHref, panelPathname } from '../src/panel-base.js';

const realWindow = globalThis.window;

function stubWindow(pathname: string) {
  Object.defineProperty(globalThis, 'window', {
    value: { location: { pathname } },
    configurable: true,
  });
}

afterEach(() => {
  Object.defineProperty(globalThis, 'window', { value: realWindow, configurable: true });
});

describe('panel-base em tempo de execução', () => {
  it('na raiz (host antigo) nada muda', () => {
    stubWindow('/');
    expect(panelBasePath()).toBe('');
    expect(panelPathname()).toBe('/');
    expect(panelHref('/#hoje')).toBe('/#hoje');
    stubWindow('/ligar-ia');
    expect(panelPathname()).toBe('/ligar-ia');
    expect(panelHref('/ligar-ia')).toBe('/ligar-ia');
    stubWindow('/cadastro/');
    expect(panelPathname()).toBe('/cadastro');
  });

  it('sob /painel (domínio novo) tira o prefixo e prefixa os links', () => {
    stubWindow('/painel');
    expect(panelBasePath()).toBe('/painel');
    expect(panelPathname()).toBe('/');
    stubWindow('/painel/');
    expect(panelPathname()).toBe('/');
    stubWindow('/painel/ligar-ia');
    expect(panelPathname()).toBe('/ligar-ia');
    expect(panelHref('/ligar-ia')).toBe('/painel/ligar-ia');
    expect(panelHref('/#perfil/whatsapp')).toBe('/painel/#perfil/whatsapp');
    stubWindow('/painel/conectar/retorno');
    expect(panelPathname()).toBe('/conectar/retorno');
  });

  it('não prefixa duas vezes um caminho já prefixado', () => {
    stubWindow('/painel/ligar-ia');
    expect(panelHref('/painel/#hoje')).toBe('/painel/#hoje');
  });

  it('não confundir /painelada com o prefixo', () => {
    stubWindow('/painelada');
    expect(panelBasePath()).toBe('');
    expect(panelPathname()).toBe('/painelada');
  });
});
