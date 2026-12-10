import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PendenciesView, type ActionCenterView } from '../src/pendencies';

const contact = { name: 'Carla Menezes', whatsappUserId: '5513999990001' };

const actionCenter: ActionCenterView = {
  quotesAwaitingValue: {
    count: 1,
    items: [
      {
        id: 'quote-1',
        conversationId: 'conversation-1',
        contact,
        scope: { facts: [{ key: 'item', value: 'Portão basculante 3,20 m' }], updates: [] },
        createdAt: new Date(Date.now() - 12 * 60_000).toISOString(),
      },
    ],
  },
  paymentsAwaitingVerification: {
    count: 1,
    items: [
      {
        id: 'payment-1',
        conversationId: 'conversation-2',
        contact: { name: 'Jonas Ribeiro', whatsappUserId: '5513999990002' },
        quoteAmountCents: 145_000,
        expectedAmountCents: 145_000,
        receiptReceivedAt: new Date(Date.now() - 26 * 60_000).toISOString(),
      },
    ],
  },
  humanAttention: {
    count: 1,
    items: [
      {
        id: 'human-1',
        kind: 'HUMAN_REQUEST',
        conversationId: 'conversation-3',
        reasonCode: null,
        openedAt: new Date(Date.now() - 41 * 60_000).toISOString(),
      },
    ],
  },
};

function render(overrides: Partial<Parameters<typeof PendenciesView>[0]> = {}) {
  const props = {
    actionCenter,
    conversations: [
      {
        id: 'conversation-3',
        contact: { name: 'Marina Alves', whatsappUserId: '5513999990003' },
      },
    ],
    loading: false,
    error: '',
    onRetry: () => undefined,
    onOpenConversation: () => undefined,
    onOpenConversations: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(PendenciesView, props) as ReactNode);
}

describe('PendenciesView', () => {
  it('lista as pendências acionáveis com contato e ação de cada card', () => {
    const markup = render();
    expect(markup).toContain('role="region"');
    expect(markup).toContain('aria-label="Pendências"');
    // Agrupamento por tempo de espera, do mais antigo para o mais novo.
    expect(markup).toContain('Esperando há mais de 30 minutos');
    expect(markup).toContain('Esperando há menos de 30 minutos');
    expect(markup).toContain('Do mais antigo para o mais novo');
    expect(markup).toContain('3 pendências');
    expect(markup).toContain('Orçamento aguardando valor');
    expect(markup).toContain('Carla Menezes');
    expect(markup).toContain('Definir valor');
    expect(markup).toContain('Pagamento para confirmar');
    expect(markup).toMatch(/R\$\s1\.450,00/);
    expect(markup).toContain('Confirmar pagamento');
    expect(markup).toContain('Pedido de atendimento humano');
    expect(markup).toContain('Marina Alves');
    expect(markup).toContain('Responder pelo WhatsApp');
    expect(markup.match(/data-testid="today-queue-item"/g)?.length).toBe(3);
  });

  it('não repete as métricas da Hoje', () => {
    const markup = render();
    expect(markup).not.toContain('data-testid="today-metric"');
    expect(markup).not.toContain('Resposta da IA');
  });

  it('ensina no vazio com a ação de abrir conversas', () => {
    const markup = render({
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: { count: 0, items: [] },
      },
    });
    expect(markup).toContain('Nada esperando por você agora');
    expect(markup).toContain('Abrir conversas');
    expect(markup.match(/data-testid="today-queue-item"/g) ?? []).toHaveLength(0);
  });

  it('ensina no vazio de empresa nova quando ainda não há conversa', () => {
    const markup = render({
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: { count: 0, items: [] },
      },
      conversations: [],
    });
    expect(markup).toContain('Ainda sem conversas');
    expect(markup).toContain('Quando a IA responder ao primeiro cliente');
  });

  it('mostra esqueleto enquanto carrega', () => {
    const markup = render({ actionCenter: null, loading: true });
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('Carregando pendência');
    expect(markup).not.toContain('Nada esperando por você agora');
  });

  it('mostra erro com "Tentar de novo" quando a lista falha', () => {
    const markup = render({
      actionCenter: null,
      error: 'Não foi possível atualizar os dados. Tente novamente.',
    });
    expect(markup).toContain('Não foi possível carregar as pendências');
    expect(markup).toContain('Tentar de novo');
  });

  it('oferece "Devolver para a IA" para o bloqueio da própria IA na conversa ativa', () => {
    const markup = render({
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: {
          count: 3,
          items: [
            {
              id: 'block-retry',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-4',
              reasonCode: 'SALES_RETRY_BLOCKED',
              openedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
            },
            {
              id: 'block-decision',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-5',
              reasonCode: 'SALES_DECISION_REJECTED',
              openedAt: new Date(Date.now() - 6 * 60_000).toISOString(),
            },
            {
              id: 'block-budget',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-6',
              reasonCode: 'AI_PROVIDER_BUDGET',
              openedAt: new Date(Date.now() - 7 * 60_000).toISOString(),
            },
            {
              id: 'block-knowledge',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-7',
              reasonCode: 'KNOWLEDGE_GAP',
              openedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
            },
          ],
        },
      },
    });
    // Os três bloqueios do turno da IA se resolvem pela devolução, que a lista
    // dispara na própria linha. O conhecimento continua com a resposta humana.
    expect(markup.match(/aria-label="Devolver para a IA/g)?.length).toBe(3);
    expect(markup).toContain('Responder pelo WhatsApp');
    expect(markup).not.toContain('SALES_RETRY_BLOCKED');
    expect(markup).not.toContain('AI_PROVIDER_BUDGET');
  });
});
