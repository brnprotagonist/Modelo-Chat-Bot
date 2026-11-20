import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TodayView, type TodayPeriod, type TodaySummary } from '../src/today';

const summary: TodaySummary = {
  conversations: 3,
  sales: 2,
  conversionRate: 2 / 3,
  aiResponseSeconds: 8,
  humanResponseSeconds: 24 * 60,
  openPendencies: 3,
};

const contact = { name: 'Carla Menezes', whatsappUserId: '5513999990001' };

const actionCenter = {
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
        kind: 'HUMAN_REQUEST' as const,
        conversationId: 'conversation-3',
        reasonCode: null,
        openedAt: new Date(Date.now() - 41 * 60_000).toISOString(),
      },
    ],
  },
};

function render(
  overrides: Partial<Parameters<typeof TodayView>[0]> = {},
  period: TodayPeriod = '7',
) {
  const props = {
    period,
    onPeriodChange: () => undefined,
    summary,
    summaryLoading: false,
    summaryError: '',
    onRetrySummary: () => undefined,
    actionCenter,
    conversations: [
      {
        id: 'conversation-3',
        contact: { name: 'Marina Alves', whatsappUserId: '5513999990003' },
      },
    ],
    actionLoading: false,
    actionError: '',
    onRetryActions: () => undefined,
    onOpenConversation: () => undefined,
    onOpenConversations: () => undefined,
    ...overrides,
  };
  return renderToStaticMarkup(createElement(TodayView, props) as ReactNode);
}

describe('TodayView', () => {
  it('mostra as seis métricas do período com os números recebidos', () => {
    const markup = render();
    expect(markup.match(/data-testid="today-metric"/g)?.length).toBe(6);
    expect(markup).toContain('Conversas');
    expect(markup).toContain('>3<');
    expect(markup).toContain('Vendas');
    expect(markup).toContain('Comprou');
    expect(markup).toContain('66,7%');
    expect(markup).toContain('Resposta da IA');
    expect(markup).toContain('8 s');
    expect(markup).toContain('Resposta humana');
    expect(markup).toContain('24 min');
    expect(markup).toContain('Pendências abertas');
  });

  it('mostra "Sem dado" onde o banco não tem fato, sem inventar número', () => {
    const markup = render({
      summary: {
        conversations: 0,
        sales: 0,
        conversionRate: null,
        aiResponseSeconds: null,
        humanResponseSeconds: null,
        openPendencies: 0,
      },
    });
    expect(markup.match(/Sem dado/g)?.length).toBe(3);
    expect(markup).not.toContain('0,0%');
  });

  it('lista a pendência certa com o contato e a ação do card', () => {
    const markup = render();
    expect(markup).toContain('Orçamento aguardando valor');
    expect(markup).toContain('Carla Menezes');
    expect(markup).toContain('Portão basculante 3,20 m');
    expect(markup).toContain('Definir valor');
    expect(markup).toContain('Pagamento para confirmar');
    expect(markup).toContain('Jonas Ribeiro');
    expect(markup).toMatch(/R\$\s1\.450,00/);
    expect(markup).toContain('Confirmar pagamento');
    expect(markup).toContain('Pedido de atendimento humano');
    expect(markup).toContain('Marina Alves');
    expect(markup).toContain('Responder pelo WhatsApp');
    expect(markup.match(/data-testid="today-queue-item"/g)?.length).toBe(3);
  });

  it('ensina no vazio quando ainda não existe conversa', () => {
    const markup = render({
      summary: {
        conversations: 0,
        sales: 0,
        conversionRate: null,
        aiResponseSeconds: null,
        humanResponseSeconds: null,
        openPendencies: 0,
      },
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: { count: 0, items: [] },
      },
    });
    expect(markup).toContain('Ainda sem conversas');
    expect(markup).toContain('Quando a IA responder ao primeiro cliente');
    expect(markup).toContain('Abrir conversas');
  });

  it('mostra erro com "Tentar de novo" nas métricas e nas pendências', () => {
    const markup = render({
      summary: null,
      summaryLoading: false,
      summaryError: 'Falha nas métricas.',
      actionCenter: null,
      actionError: 'Falha nas pendências.',
    });
    expect(markup).toContain('Não foi possível carregar as métricas');
    expect(markup).toContain('Não foi possível carregar as pendências');
    expect(markup.match(/Tentar de novo/g)?.length).toBe(2);
  });

  it('usa esqueleto de carregamento nas métricas e na fila', () => {
    const markup = render({
      summary: null,
      summaryLoading: true,
      actionCenter: null,
      actionLoading: true,
    });
    expect(markup).toContain('Carregando métrica');
    expect(markup).toContain('Carregando pendência');
    expect(markup).not.toContain('Sem dado');
  });

  it('marca o período escolhido no filtro', () => {
    const markup = render({}, '30');
    expect(markup).toContain('aria-pressed="true"');
    expect(markup).toMatch(/aria-pressed="true"[^>]*>30 dias</);
  });
});
