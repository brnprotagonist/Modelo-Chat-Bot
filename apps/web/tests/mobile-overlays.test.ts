import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { Popup, focusOnOpen, inputModality, noteInputModality } from '../src/ui/popup';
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
