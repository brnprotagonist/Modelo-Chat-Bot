import { describe, expect, it } from 'vitest';
import { createWhatsAppTextSender, WHATSAPP_WINDOW_CLOSED_REASON } from '../src/sales/meta.js';
import type { WhatsAppTransportLookup } from '../src/whatsapp/transport.js';

const transport: WhatsAppTransportLookup = async () => ({
  provider: 'kapso',
  baseUrl: 'https://kapso.test/meta/whatsapp/v24.0',
  headers: { 'X-API-Key': 'test-key' },
});

function senderFor(response: Response) {
  return createWhatsAppTextSender({
    resolveTransport: transport,
    fetch: async () => response,
  });
}

function metaError(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const outsideWindowBody = {
  error: {
    message: '(#131047) Re-engagement message',
    type: 'OAuthException',
    code: 131047,
    error_data: {
      messaging_product: 'whatsapp',
      details:
        'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
    },
    fbtrace_id: 'trace-window',
  },
};

/**
 * Achado de produção de 08/12/2026: a IA respondeu conversas com a última
 * mensagem do cliente em 03/12 e 07/12, a Meta recusou em 422 (código 131047)
 * e o worker abriu SALES_DECISION_REJECTED como se a decisão tivesse falhado.
 * Fora da janela de 24 horas só template aprovado pode sair.
 */
describe('janela de 24 horas no envio pelo WhatsApp', () => {
  it('marca a recusa 131047 e devolve o motivo legível para o dono', async () => {
    const send = senderFor(metaError(422, outsideWindowBody));

    expect(await send({ phoneNumberId: 'phone-1', to: '5511999999999', body: 'Oi' })).toEqual({
      failure: 'permanent',
      reason: WHATSAPP_WINDOW_CLOSED_REASON,
      outsideWindow: true,
    });
  });

  it('outro 422 continua a falha permanente de hoje, sem a marca da janela', async () => {
    const send = senderFor(
      metaError(422, {
        error: { message: 'Invalid parameter', type: 'OAuthException', code: 100 },
      }),
    );

    expect(await send({ phoneNumberId: 'phone-1', to: '5511999999999', body: 'Oi' })).toEqual({
      failure: 'permanent',
      reason: 'Meta rejected message with HTTP 422',
    });
  });

  it('o mesmo código fora do 422 não muda o caminho de hoje', async () => {
    const send = senderFor(metaError(400, outsideWindowBody));

    expect(await send({ phoneNumberId: 'phone-1', to: '5511999999999', body: 'Oi' })).toEqual({
      failure: 'permanent',
      reason: 'Meta rejected message with HTTP 400',
    });
  });
});
