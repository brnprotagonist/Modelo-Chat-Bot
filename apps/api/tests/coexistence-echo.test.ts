import { describe, expect, it } from 'vitest';
import { parseWhatsAppEchoes, parseWhatsAppWebhook } from '../src/whatsapp/webhook.js';

function payload(field: string, messages: unknown[]) {
  return Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-app-reply-unit',
          changes: [
            {
              field,
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: 'phone-app-reply-unit' },
                message_echoes: messages,
              },
            },
          ],
        },
      ],
    }),
  );
}

describe('Business App echoes', () => {
  it('parses the recipient and the WhatsApp timestamp without creating an inbound', () => {
    const body = payload('smb_message_echoes', [
      {
        id: 'wamid.echo.unit',
        from: 'business',
        to: '+5511999999999',
        timestamp: '1792670000',
        type: 'text',
        text: { body: 'Eu vou te atender' },
      },
    ]);
    expect(parseWhatsAppEchoes(body)).toEqual([
      {
        phoneNumberId: 'phone-app-reply-unit',
        externalMessageId: 'wamid.echo.unit',
        to: '5511999999999',
        messageType: 'text',
        textBody: 'Eu vou te atender',
        sentAt: new Date(1792670000000),
      },
    ]);
    expect([...parseWhatsAppWebhook(body)]).toEqual([]);
  });

  it('ignores every other event field', () => {
    expect(parseWhatsAppEchoes(payload('messages', []))).toEqual([]);
  });

  it('rejects a malformed echo instead of routing it to a company', () => {
    expect(() =>
      parseWhatsAppEchoes(
        payload('smb_message_echoes', [
          { id: 'echo', to: '5511999999999', timestamp: 'invalid', type: 'text' },
        ]),
      ),
    ).toThrow();
    expect(() =>
      parseWhatsAppEchoes(
        payload('smb_message_echoes', [
          { id: 'echo', to: 'not-a-number', timestamp: '1792670000', type: 'text' },
        ]),
      ),
    ).toThrow();
  });
});
