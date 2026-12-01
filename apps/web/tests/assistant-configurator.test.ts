import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  MissingAssistantQuestions,
  assistantQuestionHref,
  assistantQuestionLabels,
} from '../src/assistant-configurator';

describe('perguntas obrigatórias do Meu Assistente no painel', () => {
  it('lista cada pergunta em aberto com link para a pergunta', () => {
    const markup = renderToStaticMarkup(
      createElement(MissingAssistantQuestions, {
        keys: ['discount', 'installments', 'deposit'],
      }),
    );
    expect(markup).toContain('Faltam 3 perguntas obrigatórias no Meu Assistente:');
    expect(markup).toContain('Você dá desconto?');
    expect(markup).toContain('Parcela?');
    expect(markup).toContain('Pede sinal ou entrada?');
    expect(markup).toContain('href="/?pergunta=discount#assistente"');
    expect(markup).toContain('href="/?pergunta=installments#assistente"');
    expect(markup).toContain('href="/?pergunta=deposit#assistente"');
  });

  it('usa o singular para uma pergunta e não renderiza nada quando está completo', () => {
    expect(
      renderToStaticMarkup(createElement(MissingAssistantQuestions, { keys: ['deposit'] })),
    ).toContain('Falta 1 pergunta obrigatória no Meu Assistente:');
    expect(renderToStaticMarkup(createElement(MissingAssistantQuestions, { keys: [] }))).toBe('');
  });

  it('mantém os rótulos e links das três perguntas novas', () => {
    expect(assistantQuestionLabels.discount).toBe('Você dá desconto?');
    expect(assistantQuestionLabels.installments).toBe('Parcela?');
    expect(assistantQuestionLabels.deposit).toBe('Pede sinal ou entrada?');
    expect(assistantQuestionHref('installments')).toBe('/?pergunta=installments#perfil/assistente');
  });
});
