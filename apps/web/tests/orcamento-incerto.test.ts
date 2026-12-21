import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ConversationChat,
  conversationStateView,
  type ConversationDetail,
} from '../src/conversations.js';
import { sendError } from '../src/crm-quote-card.js';
import { PendencyList, type ActionCenterView } from '../src/pendencies.js';
import {
  postQuoteSendResolution,
  QuoteSendUncertainActions,
  quoteSendResolutionSuccessText,
} from '../src/quote-send-resolution.js';

const contact = { name: 'Carla Menezes', whatsappUserId: '5513999990001' };

function fetcherReturning(status: number) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
  }));
}

describe('resolução do envio incerto de orçamento', () => {
  it('confirma a chegada na rota com o desfecho certo', async () => {
    const fetchFn = fetcherReturning(200);
    await expect(postQuoteSendResolution('quote-1', 'arrived', fetchFn)).resolves.toEqual({
      kind: 'sent',
    });
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/quote-requests/quote-1/send-resolution',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ outcome: 'arrived' }),
      }),
    );
    expect(quoteSendResolutionSuccessText('arrived')).toBe('Orçamento marcado como enviado.');
  });

  it('pede o reenvio do mesmo orçamento aprovado', async () => {
    const fetchFn = fetcherReturning(200);
    await expect(postQuoteSendResolution('quote-1', 'resend', fetchFn)).resolves.toEqual({
      kind: 'sent',
    });
    expect(fetchFn).toHaveBeenCalledWith(
      '/api/quote-requests/quote-1/send-resolution',
      expect.objectContaining({ body: JSON.stringify({ outcome: 'resend' }) }),
    );
    expect(quoteSendResolutionSuccessText('resend')).toBe('Orçamento reenviado.');
  });

  it('traduz 502, 409, 403 e falha de rede sem inventar sucesso', async () => {
    await expect(postQuoteSendResolution('q', 'resend', fetcherReturning(502))).resolves.toEqual({
      kind: 'uncertain',
    });
    await expect(postQuoteSendResolution('q', 'arrived', fetcherReturning(409))).resolves.toEqual({
      kind: 'conflict',
    });
    await expect(postQuoteSendResolution('q', 'arrived', fetcherReturning(403))).resolves.toEqual({
      kind: 'forbidden',
    });
    const offline = vi.fn(async () => {
      throw new Error('offline');
    });
    await expect(postQuoteSendResolution('q', 'resend', offline)).resolves.toEqual({
      kind: 'error',
    });
  });

  it('as duas ações aparecem com o nome do cliente e começam habilitadas', () => {
    const markup = renderToStaticMarkup(
      createElement(QuoteSendUncertainActions, {
        quoteRequestId: 'quote-1',
        contactName: 'Carla Menezes',
      }),
    );
    expect(markup).toContain('Chegou para o cliente');
    expect(markup).toContain('Não chegou, reenviar');
    expect(markup).toContain('aria-label="Chegou para o cliente · Carla Menezes"');
    expect(markup).toContain('aria-label="Não chegou, reenviar · Carla Menezes"');
    expect(markup).not.toContain('disabled');
  });
});

const actionCenter: ActionCenterView = {
  quotesAwaitingValue: { count: 0, items: [] },
  paymentsAwaitingVerification: { count: 0, items: [] },
  humanAttention: {
    count: 1,
    items: [
      {
        id: 'pendency-uncertain',
        kind: 'CRITICAL_BLOCK',
        conversationId: 'conversation-1',
        reasonCode: 'QUOTE_SEND_UNCERTAIN',
        quoteRequestId: 'quote-1',
        openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
      },
    ],
  },
};

describe('cartão de Pendências do envio incerto', () => {
  it('mostra o texto verdadeiro e as duas ações, sem prometer silêncio', () => {
    const markup = renderToStaticMarkup(
      createElement(PendencyList, {
        layout: 'cards',
        actionCenter,
        conversations: [{ id: 'conversation-1', contact }],
        loading: false,
        error: '',
        onRetry: () => undefined,
        onOpenConversation: () => undefined,
        emptyState: createElement('p', null, 'vazio'),
      }) as ReactNode,
    );
    expect(markup).toContain('Não deu para confirmar se o orçamento saiu');
    expect(markup).toContain(
      'A IA segue atendendo o resto da conversa. Confira no WhatsApp se o orçamento chegou para o cliente.',
    );
    expect(markup).not.toContain('em silêncio');
    expect(markup).toContain('aria-label="Chegou para o cliente · Carla Menezes"');
    expect(markup).toContain('aria-label="Não chegou, reenviar · Carla Menezes"');
    expect(markup).toContain('Ver conversa');
    expect(markup).not.toContain('Responder pelo WhatsApp');
    expect(markup).not.toContain('QUOTE_SEND_UNCERTAIN');
  });
});

const detail: ConversationDetail = {
  id: 'conversation-1',
  controlState: 'AI_ACTIVE',
  humanOwnerAuthSubject: null,
  contact,
  messages: [],
};

function renderChat(
  state: Parameters<typeof ConversationChat>[0]['state'],
  hasOpenPendency = false,
) {
  return renderToStaticMarkup(
    createElement(ConversationChat, {
      detail,
      tenantId: 'tenant-1',
      error: '',
      state,
      view: 'chat' as const,
      hasOpenPendency,
      onBackToList: () => undefined,
      onShowContact: () => undefined,
      onCollapseDetails: () => undefined,
    }),
  );
}

describe('faixa da conversa do envio incerto', () => {
  it('mantém "IA atendendo", avisa o orçamento em espera e esconde o Devolver', () => {
    const markup = renderChat(
      {
        kind: 'pendencia',
        waitingMinutes: 20,
        reasonCode: 'QUOTE_SEND_UNCERTAIN',
        quoteRequestId: 'quote-1',
      },
      true,
    );
    expect(markup).toContain('IA atendendo');
    expect(markup).toContain('Orçamento em espera: confirme se chegou para o cliente.');
    expect(markup).toContain('aria-label="Chegou para o cliente · Carla Menezes"');
    expect(markup).toContain('aria-label="Não chegou, reenviar · Carla Menezes"');
    expect(markup).not.toContain('Devolver para a IA');
  });

  it('outros motivos de pendência mantêm o comportamento de hoje', () => {
    const markup = renderChat(
      { kind: 'pendencia', waitingMinutes: 20, reasonCode: 'KNOWLEDGE_GAP', quoteRequestId: null },
      true,
    );
    expect(markup).toContain('Pendência aberta · responda pelo WhatsApp');
    expect(markup).toContain('Devolver para a IA');
    expect(markup).not.toContain('Orçamento em espera');
    expect(markup).not.toContain('Chegou para o cliente');
  });

  it('o estado da conversa carrega motivo e pedido do controle', () => {
    const view = conversationStateView(
      {
        conversationId: 'conversation-1',
        controlState: 'AI_ACTIVE',
        controlUpdatedAt: new Date().toISOString(),
        openPendency: {
          kind: 'CRITICAL_BLOCK',
          reasonCode: 'QUOTE_SEND_UNCERTAIN',
          quoteRequestId: 'quote-1',
          openedAt: new Date(Date.now() - 20 * 60_000).toISOString(),
        },
      },
      'AI_ACTIVE',
      Date.now(),
    );
    expect(view).toMatchObject({
      kind: 'pendencia',
      reasonCode: 'QUOTE_SEND_UNCERTAIN',
      quoteRequestId: 'quote-1',
    });
  });
});

describe('card do CRM diante do envio incerto', () => {
  it('o texto do 502 aponta para as duas ações em vez de "tente novamente"', () => {
    const text = sendError({ status: 502 });
    expect(text).toContain('O envio ficou incerto');
    expect(text).toContain('"Chegou para o cliente"');
    expect(text).toContain('"Não chegou, reenviar"');
    expect(text).not.toContain('tentar novamente');
  });
});
