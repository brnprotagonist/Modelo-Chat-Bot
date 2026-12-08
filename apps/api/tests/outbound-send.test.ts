import { describe, expect, it } from 'vitest';
import {
  classifyOutboundSend,
  OUTBOUND_FAILURE_POLICY,
  sendApprovedQuote,
  type OutboundSendKind,
} from '../src/whatsapp/outbound.js';

describe('outbound send failure policy', () => {
  it('keeps an approved quote uncertain on every Meta failure, including permanent', () => {
    expect(OUTBOUND_FAILURE_POLICY.quote).toEqual({
      retryable: { outcome: 'uncertain' },
      permanent: { outcome: 'uncertain' },
      uncertain: { outcome: 'uncertain' },
      outside_window: { outcome: 'uncertain' },
    });
    for (const failure of ['retryable', 'permanent', 'uncertain'] as const) {
      expect(classifyOutboundSend('quote', { failure, reason: 'Meta rejected message' })).toEqual({
        outcome: 'uncertain',
        reason: 'Meta rejected message',
      });
    }
  });

  it('treats permanent Meta errors as failed for the AI reply and the human message', () => {
    for (const kind of ['ai_reply', 'human_message'] as const) {
      expect(
        classifyOutboundSend(kind, { failure: 'permanent', reason: 'Meta rejected message' }),
      ).toEqual({
        outcome: 'failed',
        failure: 'permanent',
        reason: 'Meta rejected message',
      });
    }
  });

  it('finishes the AI reply without send outside the 24 hour window, without a block', () => {
    // Fora da janela a Meta recusa mensagem livre: não há geração a retentar
    // nem decisão a tomar, então o turno termina sem Pendência.
    expect(
      classifyOutboundSend('ai_reply', {
        failure: 'permanent',
        reason: 'Fora da janela de 24 horas do WhatsApp',
        outsideWindow: true,
      }),
    ).toEqual({ outcome: 'without_send', reason: 'Fora da janela de 24 horas do WhatsApp' });
    // A mensagem humana e o orçamento continuam a política de hoje.
    expect(
      classifyOutboundSend('human_message', {
        failure: 'permanent',
        reason: 'Fora da janela de 24 horas do WhatsApp',
        outsideWindow: true,
      }),
    ).toEqual({
      outcome: 'failed',
      failure: 'permanent',
      reason: 'Fora da janela de 24 horas do WhatsApp',
    });
    expect(
      classifyOutboundSend('quote', {
        failure: 'permanent',
        reason: 'Fora da janela de 24 horas do WhatsApp',
        outsideWindow: true,
      }),
    ).toEqual({ outcome: 'uncertain', reason: 'Fora da janela de 24 horas do WhatsApp' });
  });

  it('classifies the seam result once for each kind', () => {
    const kinds: OutboundSendKind[] = ['ai_reply', 'human_message', 'quote'];
    for (const kind of kinds) {
      expect(classifyOutboundSend(kind, { messageId: 'wamid.sent' })).toEqual({
        outcome: 'sent',
        messageId: 'wamid.sent',
      });
    }
    expect(
      classifyOutboundSend('ai_reply', { failure: 'retryable', reason: 'Meta rate limited' }),
    ).toEqual({ outcome: 'failed', failure: 'retryable', reason: 'Meta rate limited' });
    expect(
      classifyOutboundSend('human_message', { failure: 'uncertain', reason: 'unknown outcome' }),
    ).toEqual({ outcome: 'uncertain', reason: 'unknown outcome' });
  });

  it('settles a quote send through the module for sent, failed and uncertain results', async () => {
    const recorded: string[] = [];
    const database = {
      prepareQuoteApproval: async () => ({
        status: 'ok' as const,
        version: 1,
        conversationId: 'conversation-1',
        phoneNumberId: 'phone-1',
        to: '5511999999999',
        valueType: 'ESTIMATE' as const,
        amountCents: 180_000,
        conditions: null,
      }),
      completeQuoteSend: async (
        _authSubject: string,
        _tenantId: string,
        _requestId: string,
        _version: number,
        messageId: string,
      ) => {
        recorded.push(`sent:${messageId}`);
        return true;
      },
      markQuoteSendUncertain: async () => {
        recorded.push('uncertain');
      },
    };
    const input = {
      database,
      authSubject: 'auth-owner',
      tenantId: 'tenant-1',
      requestId: 'quote-1',
      approval: { valueType: 'ESTIMATE' as const, amountCents: 180_000, conditions: null },
      correlationId: null,
      body: 'O valor estimado fica em R$ 1.800,00.',
      scope: 'TENANT' as const,
    };

    expect(
      await sendApprovedQuote({
        ...input,
        sender: async () => ({ messageId: 'wamid.quote.sent' }),
      }),
    ).toEqual({ status: 'sent', version: 1, messageId: 'wamid.quote.sent' });
    expect(
      await sendApprovedQuote({
        ...input,
        sender: async () => ({ failure: 'permanent', reason: 'Meta rejected message' }),
      }),
    ).toEqual({ status: 'uncertain' });
    expect(
      await sendApprovedQuote({
        ...input,
        sender: async () => ({ failure: 'uncertain', reason: 'unknown outcome' }),
      }),
    ).toEqual({ status: 'uncertain' });
    expect(recorded).toEqual(['sent:wamid.quote.sent', 'uncertain', 'uncertain']);
  });
});
