import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ConversationChat, type ConversationDetail } from '../src/conversations.js';

const detail: ConversationDetail = {
  id: 'conversation-1',
  controlState: 'AI_ACTIVE',
  humanOwnerAuthSubject: null,
  contact: { name: 'Marina Alves', whatsappUserId: '5511999990000' },
  messages: [],
};

function render(detailValue: ConversationDetail, hasOpenPendency = false) {
  return renderToStaticMarkup(
    createElement(ConversationChat, {
      detail: detailValue,
      tenantId: 'tenant-1',
      error: '',
      state: { kind: 'ia' as const },
      view: 'chat' as const,
      hasOpenPendency,
      onBackToList: () => undefined,
      onShowContact: () => undefined,
      onCollapseDetails: () => undefined,
    }),
  );
}

describe('cabeçalho da conversa aberta', () => {
  it('expõe o nome do contato como título acessível dentro da região da conversa', () => {
    const markup = render(detail);
    expect(markup).toContain('aria-label="Conversa aberta"');
    expect(markup).toMatch(/<strong role="heading" aria-level="2">\s*Marina Alves\s*<\/strong>/);
  });

  it('usa o telefone como título quando o contato não tem nome', () => {
    const markup = render({ ...detail, contact: { name: null, whatsappUserId: '5511999990000' } });
    expect(markup).toMatch(/<strong role="heading" aria-level="2">\s*5511999990000\s*<\/strong>/);
  });

  it('oferece "Devolver para a IA" com a IA no controle quando há bloqueio aberto', () => {
    // O bloqueio da própria IA não é Handoff e não aparece no banner de
    // pendência, mas o dono precisa alcançar a devolução pelo painel.
    expect(render(detail, true)).toContain('Devolver para a IA');
    expect(render(detail, false)).not.toContain('Devolver para a IA');
  });
});
