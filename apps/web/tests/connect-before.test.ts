import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectBefore } from '../src/connect-before.js';

function html(markup: string) {
  return markup;
}

describe('Antes de conectar', () => {
  const markup = html(
    renderToStaticMarkup(
      createElement(ConnectBefore, { onClose: () => {}, onError: () => {} }),
    ),
  );

  it('mostra o título e as três conferências, com a do portfólio em negrito', () => {
    expect(markup).toContain('Antes de conectar');
    expect(markup).toContain('O número está no WhatsApp Business atualizado no celular.');
    expect(markup).toContain('Entre com o Facebook de quem administra a empresa.');
    expect(markup).toContain('Já tem um portfólio empresarial na Meta?');
    expect(markup).toContain('<strong>Selecione-o. Não crie outro.</strong>');
    expect(markup.match(/connect-before-icon-frame/g)?.length).toBe(3);
  });

  it('oferece "Conectar agora" e "Voltar", nada além disso', () => {
    expect(markup).toContain('Conectar agora');
    expect(markup).toContain('Voltar');
    expect(markup.match(/<button/g)?.length).toBe(2);
    expect(markup).not.toContain('Kapso');
  });
});
