import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ReturnToAiNotice,
  returnToAiNotice,
  WHATSAPP_WINDOW_CLOSED_NOTICE,
} from '../src/return-to-ai.js';

function render(text: string) {
  return renderToStaticMarkup(
    createElement(ReturnToAiNotice, { text, className: 'today-queue-notice' }) as ReactNode,
  );
}

/**
 * Achado de produção de 08/12/2026: devolver uma conversa cuja última mensagem
 * do cliente tinha mais de 24 horas não podia prometer resposta. O painel
 * explica a janela do WhatsApp, só com texto (o painel não envia mensagem
 * livre).
 */
describe('devolução para a IA sem resposta', () => {
  it('mostra a explicação da janela de 24 horas quando a IA não foi chamada', () => {
    const text = returnToAiNotice({ controlState: 'AI_ACTIVE', replyQueued: false });

    expect(text).toBe(WHATSAPP_WINDOW_CLOSED_NOTICE);
    const markup = render(text);
    expect(markup).toContain('A última mensagem do cliente tem mais de 24 horas.');
    expect(markup).toContain('O WhatsApp só permite responder quando o cliente escrever de novo.');
    expect(markup).toContain('role="status"');
    // Só o texto: nenhuma caixa de envio livre aparece junto do aviso.
    expect(markup).not.toContain('<textarea');
    expect(markup).not.toContain('<input');
  });

  it('não mostra nada quando a devolução pediu a resposta da IA', () => {
    expect(returnToAiNotice({ controlState: 'AI_ACTIVE', replyQueued: true })).toBe('');
    expect(render('')).toBe('');
  });
});
