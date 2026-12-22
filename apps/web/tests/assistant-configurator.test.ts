import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AssistantConfigurationSummary,
  MissingAssistantQuestions,
  assistantQuestionHref,
  assistantQuestionLabels,
  configuratorMessageText,
  type ConfiguratorState,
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
    expect(assistantQuestionHref('installments')).toBe('/?pergunta=installments#assistente');
  });
});

describe('aviso de salvar o rascunho na conversa', () => {
  const reply = {
    role: 'assistant' as const,
    content:
      'Atualizei a proposta de serviços e preços. Salve o rascunho para testar; publique após revisar.\nParcela?',
  };
  const state = {
    configuration: {
      proposedCatalogEntries: [
        { name: 'Banho', priceCents: null, currency: 'BRL', chargedBy: '', kind: 'SERVICE' },
      ],
    },
  } as unknown as ConfiguratorState;

  it('mostra o aviso só com alterações não salvas', () => {
    expect(configuratorMessageText(reply, true)).toBe(reply.content);
    expect(configuratorMessageText(reply, false)).toBe(
      'Atualizei a proposta de serviços e preços. Publique após revisar.\nParcela?',
    );
  });

  it('não altera o texto digitado pelo dono', () => {
    const typed = { role: 'user' as const, content: reply.content };
    expect(configuratorMessageText(typed, false)).toBe(reply.content);
  });

  it('só pede para salvar no resumo quando há alterações não salvas', () => {
    const summary = (unsaved: boolean) =>
      renderToStaticMarkup(createElement(AssistantConfigurationSummary, { state, unsaved }));
    expect(summary(true)).toContain('Salve para testar e revise antes de publicar.');
    expect(summary(false)).not.toContain('Salve');
    expect(summary(false)).toContain('Revise antes de publicar.');
  });
});
