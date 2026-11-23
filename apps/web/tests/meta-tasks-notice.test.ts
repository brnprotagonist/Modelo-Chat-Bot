import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MetaTasksNotice, metaTasksLead, metaTasksWhy } from '../src/meta-tasks-notice.js';

function html(collapsed?: boolean) {
  return renderToStaticMarkup(
    createElement(MetaTasksNotice, collapsed === undefined ? {} : { collapsed }),
  );
}

describe('aviso das tarefas da Meta (#402)', () => {
  it('diz que nenhuma tarefa é obrigatória para a Pulso funcionar', () => {
    const markup = html();
    expect(metaTasksLead).toBe(
      'A Meta mostra uma lista de tarefas no Gerenciador do WhatsApp. Você não precisa fazer nenhuma para a Pulso funcionar.',
    );
    expect(markup).toContain(metaTasksLead);
  });

  it('o "Por quê?" começa fechado, com aria-expanded e a explicação escondida', () => {
    const markup = html();
    expect(markup).toContain('Por quê?');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-controls');
    expect(markup).toContain('hidden=""');
    expect(markup).toContain(metaTasksWhy);
    expect(metaTasksWhy).toContain(
      'A Pulso responde quem chama primeiro, e isso não depende dessas tarefas.',
    );
    expect(metaTasksWhy).toContain(
      'A verificação da empresa só serve para quem quer mandar muitas mensagens por iniciativa própria.',
    );
  });

  it('a versão recolhida mantém a frase e o "Por quê?", só que compacta', () => {
    const markup = html(true);
    expect(markup).toContain('data-collapsed="true"');
    expect(markup).toContain(metaTasksLead);
    expect(markup).toContain('Por quê?');
  });

  it('é um aviso nomeado, não uma região sem rótulo', () => {
    expect(html()).toContain('aria-label="Tarefas da Meta"');
  });
});
