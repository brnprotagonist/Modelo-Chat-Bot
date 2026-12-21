import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  isInternalReasonCode,
  pendencyDetail,
  pendencyReasonLabel,
  pendencyTitle,
} from '../src/pendency-labels';
import { PendenciesView, type ActionCenterView } from '../src/pendencies';

describe('rótulos de pendência', () => {
  it('traduz cada código conhecido para o texto do dono', () => {
    expect(pendencyReasonLabel('KNOWLEDGE_GAP')).toBe('Dúvida que a IA não soube responder');
    expect(pendencyReasonLabel('KNOWLEDGE_CONFLICT')).toBe('Informação conflitante');
    expect(pendencyReasonLabel('SALES_RETRY_BLOCKED')).toBe(
      'A IA não conseguiu responder e parou para não repetir mensagem',
    );
    expect(pendencyReasonLabel('HUMAN_REQUESTED')).toBe('Cliente pediu uma pessoa');
    expect(pendencyReasonLabel('AI_USAGE_LIMIT')).toBe('O limite de uso da IA foi atingido');
    expect(pendencyReasonLabel('AI_PROVIDER_BUDGET')).toBe(
      'A IA está sem crédito no provedor e parou de responder',
    );
    expect(pendencyDetail('AI_PROVIDER_BUDGET', 'CRITICAL_BLOCK')).toBe(
      'Responda os clientes pelo WhatsApp até o crédito voltar.',
    );
    expect(pendencyTitle('AI_PROVIDER_BUDGET', 'CRITICAL_BLOCK')).toBe(
      'A IA está sem crédito no provedor e parou de responder',
    );
  });

  it('nunca devolve um código interno desconhecido', () => {
    expect(pendencyReasonLabel('CODIGO_NOVO_QUALQUER')).toBe(
      'Uma pessoa precisa assumir esta conversa',
    );
    expect(isInternalReasonCode('CODIGO_NOVO_QUALQUER')).toBe(true);
    expect(pendencyReasonLabel('CODIGO_NOVO_QUALQUER')).not.toContain('CODIGO');
  });

  it('mantém o motivo que já foi escrito para o dono', () => {
    const ownerText = 'Cliente pediu troca para amanhã às 9:00.';
    expect(isInternalReasonCode(ownerText)).toBe(false);
    expect(pendencyReasonLabel(ownerText)).toBe(ownerText);
    expect(pendencyTitle(ownerText, 'CRITICAL_BLOCK')).toBe(ownerText);
  });

  it('sem motivo, o detalhe do bloqueio não promete silêncio da IA', () => {
    expect(pendencyReasonLabel(null)).toBe('A IA está em silêncio até você resolver.');
    expect(pendencyDetail(null, 'CRITICAL_BLOCK')).toBe(
      'A IA segue atendendo o resto da conversa.',
    );
    expect(pendencyTitle(null, 'HUMAN_REQUEST')).toBe('Pedido de atendimento humano');
  });

  it('o envio incerto do orçamento diz que a IA segue atendendo e manda conferir', () => {
    expect(pendencyTitle('QUOTE_SEND_UNCERTAIN', 'CRITICAL_BLOCK')).toBe(
      'Não deu para confirmar se o orçamento saiu',
    );
    expect(pendencyDetail('QUOTE_SEND_UNCERTAIN', 'CRITICAL_BLOCK')).toBe(
      'A IA segue atendendo o resto da conversa. Confira no WhatsApp se o orçamento chegou para o cliente.',
    );
  });

  it('nenhum outro bloqueio promete silêncio: a IA segue atendendo o resto', () => {
    // No backend nenhum `CRITICAL_BLOCK` põe a conversa em `HUMAN_ACTIVE`
    // sozinho; só o controle humano silencia a IA.
    for (const reasonCode of [
      'KNOWLEDGE_GAP',
      'KNOWLEDGE_CONFLICT',
      'SALES_RETRY_BLOCKED',
      'SALES_DECISION_REJECTED',
      'SALES_SEND_UNCERTAIN',
      'AI_USAGE_LIMIT',
      'WHATSAPP_WINDOW_CLOSED',
      'WHATSAPP_DELIVERY_FAILED',
      'CODIGO_NOVO_QUALQUER',
    ]) {
      expect(pendencyDetail(reasonCode, 'CRITICAL_BLOCK')).toBe(
        'A IA segue atendendo o resto da conversa.',
      );
    }
  });
});

const contact = { name: 'Carla Menezes', whatsappUserId: '5513999990001' };

const actionCenter: ActionCenterView = {
  quotesAwaitingValue: { count: 0, items: [] },
  paymentsAwaitingVerification: { count: 0, items: [] },
  humanAttention: {
    count: 2,
    items: [
      {
        id: 'human-1',
        kind: 'CRITICAL_BLOCK',
        conversationId: 'conversation-1',
        reasonCode: 'KNOWLEDGE_GAP',
        openedAt: new Date(Date.now() - 12 * 60_000).toISOString(),
      },
      {
        id: 'human-2',
        kind: 'HUMAN_REQUEST',
        conversationId: 'conversation-2',
        reasonCode: 'SALES_RETRY_BLOCKED',
        openedAt: new Date(Date.now() - 26 * 60_000).toISOString(),
      },
    ],
  },
};

function render(): string {
  return renderToStaticMarkup(
    createElement(PendenciesView, {
      actionCenter,
      conversations: [
        { id: 'conversation-1', contact },
        {
          id: 'conversation-2',
          contact: { name: 'Jonas Ribeiro', whatsappUserId: '5513999990002' },
        },
      ],
      loading: false,
      error: '',
      onRetry: () => undefined,
      onOpenConversation: () => undefined,
      onOpenConversations: () => undefined,
    }) as ReactNode,
  );
}

describe('aba Pendências', () => {
  it('mostra o motivo em português e nenhum código interno', () => {
    const markup = render();
    expect(markup).toContain('Dúvida que a IA não soube responder');
    expect(markup).toContain('A IA não conseguiu responder e parou para não repetir mensagem');
    expect(markup).not.toContain('KNOWLEDGE_GAP');
    expect(markup).not.toContain('SALES_RETRY_BLOCKED');
  });
});
