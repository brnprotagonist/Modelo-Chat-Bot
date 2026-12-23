import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  PendenciesView,
  PendencyList,
  buildPendencyQueue,
  waitingOnlyCount,
  type ActionCenterView,
} from '../src/pendencies';
import type { WaitingItem } from '../src/waiting-customers-store';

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
        notIdentifiedMessage: 'Ainda não identificamos seu pagamento. Pode conferir o comprovante?',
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
    // Cabeçalho do design: título do Atendimento e a contagem da espera.
    expect(markup).toContain('Atendimento');
    expect(markup).toContain('Você tem 3 clientes esperando.');
    expect(markup).toContain('Portão basculante 3,20 m');
    expect(markup).toContain('Carla Menezes');
    expect(markup).toContain('Enviar orçamento');
    expect(markup).toContain('Pagamento para confirmar');
    expect(markup).toMatch(/R\$\s1\.450,00/);
    expect(markup).toContain('Confirmar pagamento');
    expect(markup).toContain('Pagamento não identificado');
    expect(markup).toContain('Pedido de atendimento humano');
    expect(markup).toContain('Marina Alves');
    expect(markup).toContain('Responder pelo WhatsApp');
    expect(markup).toContain('Ver conversa');
    expect(markup.match(/data-testid="today-queue-item"/g)?.length).toBe(3);
  });

  it('não repete as métricas da Hoje', () => {
    const markup = render();
    expect(markup).not.toContain('data-testid="today-metric"');
    expect(markup).not.toContain('Resposta da IA');
  });

  it('ensina no vazio com a ação de ver conversas', () => {
    const markup = render({
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: { count: 0, items: [] },
      },
    });
    expect(markup).toContain('Nenhuma pendência');
    expect(markup).toContain('Ver conversas');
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
    expect(markup).toContain('Nenhuma pendência');
    expect(markup).toContain('A IA está dando conta');
  });

  it('mostra esqueleto enquanto carrega', () => {
    const markup = render({ actionCenter: null, loading: true });
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('Carregando pendência');
    expect(markup).not.toContain('Nenhuma pendência');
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

  it('mostra a pergunta do cliente e a caixa de resposta no cartão humano respondível', () => {
    const markup = render({
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: {
          count: 1,
          items: [
            {
              id: 'pendency-answer',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-3',
              reasonCode: 'KNOWLEDGE_GAP',
              requestText: 'Vocês entregam o certificado no mesmo dia?',
              answerable: true,
              openedAt: new Date(Date.now() - 8 * 60_000).toISOString(),
            },
          ],
        },
      },
    });
    expect(markup).toContain('Dúvida que a IA não soube responder');
    expect(markup).toContain('Marina perguntou');
    expect(markup).toContain('Vocês entregam o certificado no mesmo dia?');
    expect(markup).toContain('Sua resposta');
    expect(markup).toContain('Ensinar a IA a responder isso das próximas vezes');
    expect(markup).not.toContain('A IA repassa a resposta no WhatsApp.');
    expect(markup).toContain('Enviar resposta');
    // Quem não pode responder continua com a ação de abrir o WhatsApp.
    expect(markup).not.toContain('Responder pelo WhatsApp');
  });

  it('esconde o "Pagamento não identificado" quando a API não traz o texto', () => {
    const markup = render({
      actionCenter: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: {
          count: 1,
          items: [
            {
              id: 'payment-2',
              conversationId: 'conversation-2',
              contact: { name: 'Jonas Ribeiro', whatsappUserId: '5513999990002' },
              quoteAmountCents: 145_000,
              expectedAmountCents: 145_000,
              receiptReceivedAt: new Date(Date.now() - 5 * 60_000).toISOString(),
            },
          ],
        },
        humanAttention: { count: 0, items: [] },
      },
    });
    expect(markup).toContain('Confirmar pagamento');
    expect(markup).not.toContain('Pagamento não identificado');
  });
});

const emptyActionCenter: ActionCenterView = {
  quotesAwaitingValue: { count: 0, items: [] },
  paymentsAwaitingVerification: { count: 0, items: [] },
  humanAttention: { count: 0, items: [] },
};

function waiting(overrides: Partial<WaitingItem>): WaitingItem {
  return {
    id: 'pendency-question',
    kind: 'UNANSWERED_QUESTION',
    pendencyId: 'pendency-question',
    conversationId: 'conversation-question',
    contact: { name: 'Bianca Souza', whatsappUserId: '5513999990009' },
    openedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
    reasonCode: 'Pergunta sem resposta',
    quote: null,
    payment: null,
    requestText: 'Vocês parcelam o curso em quantas vezes?',
    requestSubject: 'pergunta',
    requestedCondition: null,
    policyLimit: null,
    ...overrides,
  };
}

describe('Pendências com a lista do pop-up', () => {
  it('mostra a pergunta sem resposta que só existe em Clientes esperando você', () => {
    const question = waiting({});
    const queue = buildPendencyQueue(emptyActionCenter, [], Date.now(), [question]);
    expect(queue).toHaveLength(1);
    expect(queue[0]).toMatchObject({
      kind: 'human',
      title: 'Pergunta sem resposta',
      contact: 'Bianca Souza',
      answerable: true,
      pendencyId: 'pendency-question',
    });

    const markup = renderToStaticMarkup(
      createElement(PendencyList, {
        layout: 'cards',
        actionCenter: emptyActionCenter,
        conversations: [],
        waitingCustomers: [question],
        loading: false,
        error: '',
        onRetry: () => undefined,
        onOpenConversation: () => undefined,
        emptyState: createElement('p', null, 'vazio'),
      }) as ReactNode,
    );
    expect(markup).toContain('Bianca perguntou');
    expect(markup).toContain('Vocês parcelam o curso em quantas vezes?');
    expect(markup).toContain('Sua resposta');
    expect(markup).toContain('Enviar resposta');
  });

  it.each(['cards', 'list'] as const)(
    'a emergência com o pet abre a lista marcada como Urgente (%s)',
    (layout) => {
      const old = waiting({
        id: 'pendency-old',
        contact: { name: 'Carlos Lima', whatsappUserId: '5513999990010' },
        openedAt: new Date(Date.now() - 700 * 60_000).toISOString(),
      });
      const emergency = waiting({
        reasonCode: 'Emergência com o pet do cliente',
        requestText: 'o Thor comeu chocolate agora!!',
      });
      // A API já devolve a emergência primeiro; o cartão ordena de novo pela espera.
      const markup = renderToStaticMarkup(
        createElement(PendencyList, {
          layout,
          actionCenter: emptyActionCenter,
          conversations: [],
          waitingCustomers: [emergency, old],
          loading: false,
          error: '',
          onRetry: () => undefined,
          onOpenConversation: () => undefined,
          emptyState: createElement('p', null, 'vazio'),
        }) as ReactNode,
      );
      expect(markup.indexOf('Bianca Souza')).toBeLessThan(markup.indexOf('Carlos Lima'));
      expect(markup.match(/Urgente/g)).toHaveLength(1);
      expect(markup).toContain('Emergência com o pet do cliente');
      expect(markup).toContain('Fale com o cliente agora.');
      expect(markup).not.toContain('Bianca perguntou');
    },
  );

  it('mostra o comprovante sem orçamento como resposta, nunca como Confirmar pagamento', () => {
    const receipt = waiting({
      id: 'pendency-receipt',
      kind: 'PAYMENT_VERIFICATION',
      pendencyId: 'pendency-receipt',
      reasonCode: 'COMPROVANTE_SEM_ORCAMENTO',
      requestText: 'Paguei, segue o comprovante.',
    });
    const queue = buildPendencyQueue(emptyActionCenter, [], Date.now(), [receipt]);
    expect(queue[0]).toMatchObject({
      kind: 'human',
      title: 'Comprovante para conferir',
      answerable: true,
    });

    const markup = renderToStaticMarkup(
      createElement(PendencyList, {
        layout: 'cards',
        actionCenter: emptyActionCenter,
        conversations: [],
        waitingCustomers: [receipt],
        loading: false,
        error: '',
        onRetry: () => undefined,
        onOpenConversation: () => undefined,
        emptyState: createElement('p', null, 'vazio'),
      }) as ReactNode,
    );
    expect(markup).toContain('Comprovante para conferir');
    expect(markup).toContain('Sua resposta');
    expect(markup).not.toContain('Confirmar pagamento');
    expect(markup).not.toContain('Pagamento não identificado');
  });

  it('não duplica o orçamento que já veio no centro de ações', () => {
    const requestId = 'quote-waiting';
    const queue = buildPendencyQueue(
      {
        ...emptyActionCenter,
        quotesAwaitingValue: {
          count: 1,
          items: [
            {
              id: requestId,
              conversationId: 'conversation-quote',
              contact,
              scope: { facts: [{ key: 'item', value: 'Sofá 3 lugares' }], updates: [] },
              createdAt: new Date(Date.now() - 10 * 60_000).toISOString(),
            },
          ],
        },
      },
      [],
      Date.now(),
      [
        waiting({
          id: 'pendency-quote',
          kind: 'QUOTE_REQUEST',
          conversationId: 'conversation-quote',
          quote: { requestId, summary: 'Sofá 3 lugares' },
          requestText: 'Quanto fica o sofá?',
        }),
      ],
    );
    expect(queue).toHaveLength(1);
    expect(queue[0]!.key).toBe(`quote:${requestId}`);
    expect(queue[0]!.quoteRequestId).toBe(requestId);
  });

  it('soma no selo só o que ainda não está no centro de ações', () => {
    const question = waiting({ id: 'question-only' });
    const quote = waiting({
      id: 'pendency-quote',
      kind: 'QUOTE_REQUEST',
      conversationId: 'conversation-quote',
      quote: { requestId: 'quote-known', summary: 'Sofá 3 lugares' },
    });
    expect(waitingOnlyCount(emptyActionCenter, [question, quote])).toBe(2);
    expect(
      waitingOnlyCount(
        {
          ...emptyActionCenter,
          humanAttention: {
            count: 1,
            items: [
              {
                id: 'question-only',
                kind: 'HUMAN_REQUEST',
                conversationId: 'conversation-question',
                reasonCode: null,
                openedAt: question.openedAt,
              },
            ],
          },
          quotesAwaitingValue: {
            count: 1,
            items: [
              {
                id: 'quote-known',
                conversationId: 'conversation-quote',
                contact,
                scope: { facts: [], updates: [] },
                createdAt: question.openedAt,
              },
            ],
          },
        },
        [question, quote],
      ),
    ).toBe(0);
  });
});
