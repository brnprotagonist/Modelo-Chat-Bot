import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AiActivationPage, enableAiErrorMessage } from '../src/setup-assistant.js';

describe('passo Ligar a IA', () => {
  it('traduz cada código recusado pela ativação e cai no texto de tentar de novo', () => {
    expect(enableAiErrorMessage('assistant_not_published')).toBe(
      'Publique o assistente antes de ligar a IA.',
    );
    expect(enableAiErrorMessage('assistant_not_tested')).toBe(
      'Teste a IA com 3 perguntas antes de ligar.',
    );
    expect(enableAiErrorMessage('whatsapp_not_connected')).toBe(
      'Conecte o WhatsApp antes de ligar a IA.',
    );
    expect(enableAiErrorMessage('subscription_required')).toBe(
      'Ative a assinatura antes de ligar a IA.',
    );
    expect(enableAiErrorMessage('assistant_incomplete')).toBe(
      'Responda as perguntas obrigatórias do Meu Assistente antes de ligar a IA.',
    );
    expect(enableAiErrorMessage('qualquer_outro')).toBe(
      'Não foi possível ligar a IA. Tente de novo.',
    );
    expect(enableAiErrorMessage(null)).toBe('Não foi possível ligar a IA. Tente de novo.');
  });

  it('abre no painel com o título do passo e o progresso honesto enquanto carrega', () => {
    const markup = renderToStaticMarkup(createElement(AiActivationPage, { onDone: () => {} }));
    expect(markup).toContain('data-testid="ui-page"');
    expect(markup).toContain('Ligar a IA');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('Carregando os Primeiros passos…');
    expect(markup).not.toContain('Ligar a IA agora?');
  });
});
