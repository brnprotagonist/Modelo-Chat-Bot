import { readFile } from 'node:fs/promises';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  Popup,
  cycleFocus,
  focusOnOpen,
  focusableItems,
  inputModality,
  noteInputModality,
} from '../src/ui/popup';
import { ConfirmDialog } from '../src/ui/confirm-dialog';

function panelFixture() {
  const marked = { focus: vi.fn() };
  const first = { focus: vi.fn() };
  const panel = {
    focus: vi.fn(),
    querySelector: () => marked,
    querySelectorAll: () => [first],
  };
  return { marked, first, panel };
}

describe('foco ao abrir overlay', () => {
  it('abertura por toque ou mouse foca o painel, sem focar controle nenhum', () => {
    noteInputModality('pointer');
    const { marked, first, panel } = panelFixture();
    expect(focusOnOpen(panel)).toBeNull();
    expect(panel.focus).toHaveBeenCalledOnce();
    expect(marked.focus).not.toHaveBeenCalled();
    expect(first.focus).not.toHaveBeenCalled();
    expect(inputModality()).toBe('pointer');
  });

  it('abertura pelo teclado foca o controle marcado, como antes', () => {
    noteInputModality('keyboard');
    const { marked, panel } = panelFixture();
    expect(focusOnOpen(panel)).toBe(marked);
    expect(marked.focus).toHaveBeenCalledOnce();
    expect(panel.focus).not.toHaveBeenCalled();
  });

  it('Shift+Tab da folha aberta por toque, com foco nela mesma, fica dentro dela', async () => {
    const close = { focus: vi.fn(), getClientRects: () => [{}] };
    const firstItem = { focus: vi.fn(), getClientRects: () => [{}] };
    const last = { focus: vi.fn(), getClientRects: () => [{}] };
    // A folha aberta por toque recebe o foco (tabindex -1); ela não entra na
    // lista de focáveis do ciclo, como o painel de um pop-up.
    const sheet = { focus: vi.fn() };
    const panel = {
      querySelectorAll: () => [close, firstItem, last],
    } as unknown as HTMLElement;
    const items = focusableItems(panel);

    expect(cycleFocus(items, sheet as never, true)).toBe(last);
    expect(cycleFocus(items, sheet as never, false)).toBe(close);

    // A folha usa esse mesmo ciclo: sem ele, o Shift+Tab da folha escapava
    // para o elemento anterior fora dela na página.
    const shell = await readFile(new URL('../src/shell/shell.tsx', import.meta.url), 'utf8');
    expect(shell).toContain('focusableItems(sheet)');
    expect(shell).toContain('cycleFocus(');
    expect(shell).not.toContain('document.activeElement === first');
  });

  it('o painel é focável sem entrar no ciclo de Tab', () => {
    const popup = renderToStaticMarkup(
      createElement(Popup, { title: 'Aviso', onClose: () => {} }, 'conteúdo'),
    );
    expect(popup).toContain('tabindex="-1"');
    const confirm = renderToStaticMarkup(
      createElement(
        ConfirmDialog,
        { title: 'Confirmar?', onConfirm: () => {}, onClose: () => {} },
        null,
      ),
    );
    expect(confirm).toContain('tabindex="-1"');
  });
});
