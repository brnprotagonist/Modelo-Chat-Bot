import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell, SideMenu } from '../src/shell/shell.js';
import {
  MENU_STORAGE_KEY,
  isPageActive,
  navItemsFor,
  readMenuState,
  saveMenuState,
} from '../src/shell/navigation.js';

const items = navItemsFor(true);

function sidebar(markup = 'expanded' as 'expanded' | 'collapsed') {
  return renderToStaticMarkup(
    createElement(SideMenu, {
      page: 'conversas',
      crmEnabled: true,
      menuState: markup,
      onToggleMenu: () => {},
      onNavigate: () => {},
      companyName: 'Empresa de teste',
      whatsappStatus: { tone: 'warning' as const, text: 'Atenção · verificado há 5 min' },
      pendencyCount: 0,
    }),
  );
}

function shell() {
  return renderToStaticMarkup(
    createElement(
      AppShell,
      {
        page: 'conversas',
        onNavigate: () => {},
        companyName: 'Empresa de teste',
        crmEnabled: true,
        whatsappStatus: null,
        user: { name: 'Ana', email: 'ana@exemplo.com' },
        onSignOut: async () => {},
      },
      createElement('p', null, 'conteúdo'),
    ),
  );
}

describe('navegação do painel', () => {
  it('mostra as cinco áreas na ordem aprovada, sem CRM quando desligado', () => {
    expect(navItemsFor(true).map((item) => item.label)).toEqual([
      'Hoje',
      'Atendimento',
      'CRM',
      'Meu Assistente',
      'Perfil da empresa',
    ]);
    expect(navItemsFor(false).map((item) => item.label)).toEqual([
      'Hoje',
      'Atendimento',
      'Meu Assistente',
      'Perfil da empresa',
    ]);
    expect(items[1]!.page).toBe('conversas');
  });

  it('marca Atendimento nas duas abas e nunca marca Pendências a partir da Hoje', () => {
    expect(isPageActive('conversas', 'conversas')).toBe(true);
    expect(isPageActive('pendencias', 'conversas')).toBe(true);
    expect(isPageActive('hoje', 'conversas')).toBe(false);
    expect(isPageActive('hoje', 'hoje')).toBe(true);
    expect(isPageActive('conversas', 'pendencias')).toBe(false);
  });
});

describe('menu lateral', () => {
  it('marca a página atual com aria-current e mantém o rótulo do menu', () => {
    const markup = sidebar();
    expect(markup).toContain('aria-label="Navegação principal"');
    // Atendimento e a aba interna Conversas ficam marcados no design.
    expect(markup.match(/aria-current="page"/g)).toHaveLength(2);
    expect(markup).toContain('Atendimento');
    expect(markup).toContain('Conversas');
    expect(markup).toContain('Pendências');
    expect(markup).toContain('Meu Assistente');
    expect(markup).toContain('Perfil da empresa');
  });

  it('preenche o slot dos Primeiros passos com a lista', () => {
    const markup = sidebar();
    expect(markup).toContain('data-slot="primeiros-passos"');
    expect(markup).toContain('data-testid="first-steps-sidebar"');
    expect(markup).toContain('Primeiros passos');
  });

  it('mostra o estado do WhatsApp com tom e texto, nunca só a cor', () => {
    const markup = sidebar();
    expect(markup).toContain('data-tone="warning"');
    expect(markup).toContain('<strong>Atenção</strong>');
    expect(markup).toContain('verificado há 5 min');
  });

  it('expõe o recolher como aria-expanded ligado ao menu', () => {
    const expanded = sidebar('expanded');
    expect(expanded).toContain('aria-expanded="true"');
    expect(expanded).toContain('aria-controls="app-sidebar"');
    expect(expanded).toContain('Recolher menu');

    const collapsed = sidebar('collapsed');
    expect(collapsed).toContain('aria-expanded="false"');
    expect(collapsed).toContain('Expandir menu');
    expect(collapsed).toContain('data-menu="collapsed"');
  });
});

describe('painel completo', () => {
  it('mantém cabeçalho, largura total e barra inferior com o menu do perfil', () => {
    const markup = shell();
    expect(markup).toContain('class="app-main"');
    expect(markup).toContain('Empresa de teste');
    expect(markup).toContain('aria-label="Conta de Ana"');
    expect(markup).toContain('aria-label="Navegação mobile"');
    expect(markup).toContain('Mais');
    expect(markup).toContain('conteúdo');
  });

  it('o estado recolhido vem do navegador', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => (key === MENU_STORAGE_KEY ? 'collapsed' : null),
        setItem: () => {},
      },
    });
    expect(shell()).toContain('data-menu="collapsed"');
  });
});

describe('estado do menu no navegador', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('padrão é aberto e o recolhido é lido do localStorage', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    });
    expect(readMenuState()).toBe('expanded');
    saveMenuState('collapsed');
    expect(values.get(MENU_STORAGE_KEY)).toBe('collapsed');
    expect(readMenuState()).toBe('collapsed');
  });

  it('navegador sem armazenamento não quebra o painel', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(readMenuState()).toBe('expanded');
    expect(() => saveMenuState('collapsed')).not.toThrow();
  });
});
