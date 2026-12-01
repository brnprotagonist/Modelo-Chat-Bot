import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Button } from '../src/ui/button';
import { EmptyState } from '../src/ui/empty-state';

describe('EmptyState', () => {
  it('mostra um ícone do catálogo por padrão, nunca um ponto', () => {
    const markup = renderToStaticMarkup(createElement(EmptyState, { title: 'Nada aqui' }));
    expect(markup).toContain('class="ui-state-icon"');
    expect(markup).toContain('<svg');
    expect(markup).toContain('class="ui-icon"');
    expect(markup).not.toContain('>·<');
  });

  it('aceita o ícone escolhido pela tela', () => {
    const markup = renderToStaticMarkup(
      createElement(EmptyState, { title: 'Nada esperando', icon: 'check' }),
    );
    expect(markup).toContain('m5 12.5 4.5 4.5L19 7.5');
  });
});

describe('Button', () => {
  it('mantém a classe da tela junto da classe base', () => {
    const markup = renderToStaticMarkup(
      createElement(Button, { className: 'today-queue-action', variant: 'primary' }, 'Confirmar'),
    );
    expect(markup).toContain('class="ui-button today-queue-action"');
    expect(markup).toContain('data-variant="primary"');
  });
});
