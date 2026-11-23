import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConnectBeforeChecks, connectBeforeTitle } from '../src/connect-before.js';

function html(markup: string) {
  return markup;
}

describe('Antes de conectar', () => {
  const markup = html(renderToStaticMarkup(createElement(ConnectBeforeChecks)));

  it('mostra o título do painel e as três conferências, com a do portfólio em negrito', () => {
    expect(connectBeforeTitle).toBe('Antes de conectar');
    expect(markup).toContain('Confira estes três pontos antes de ir para a Meta.');
    expect(markup).toContain('O número está no WhatsApp Business atualizado no celular.');
    expect(markup).toContain('Entre com o Facebook de quem administra a empresa.');
    expect(markup).toContain('Já tem um portfólio empresarial na Meta?');
    expect(markup).toContain('<strong>Selecione-o. Não crie outro.</strong>');
    expect(markup.match(/connect-before-icon-frame/g)?.length).toBe(3);
  });

  it('não abre nada sozinho nem cita o fornecedor da conexão', () => {
    expect(markup.match(/<button/g)).toBeNull();
    expect(markup).not.toContain('Kapso');
    expect(markup).not.toContain('Conectar agora');
  });
});
