import { describe, expect, it } from 'vitest';
import { parseWhatsAppEchoes, parseWhatsAppWebhook } from '../src/whatsapp/webhook.js';

function payload(field: string, messages: unknown[]) {
  return Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba',
          changes: [
            {
              field,
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: 'phone' },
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
  it('keeps the recipient separate from inbound sender and never enqueues an inbound', () => {
    const body = payload('smb_message_echoes', [
      {
        id: 'wamid.echo',
        from: 'business',
        to: '5511999999999',
        timestamp: '1792670000',
        type: 'text',
        text: { body: 'Eu vou te atender' },
      },
    ]);
    expect(parseWhatsAppEchoes(body)).toEqual([
      {
        phoneNumberId: 'phone',
        externalMessageId: 'wamid.echo',
        to: '5511999999999',
        messageType: 'text',
        textBody: 'Eu vou te atender',
        sentAt: new Date(1792670000000),
      },
    ]);
    expect([...parseWhatsAppWebhook(body)]).toEqual([]);
  });
  it('ignores other event fields', () => {
    expect(parseWhatsAppEchoes(payload('messages', []))).toEqual([]);
  });
  it('rejects malformed recipient or timestamp instead of routing it to a company', () => {
    expect(() =>
      parseWhatsAppEchoes(
        payload('smb_message_echoes', [{ id: 'echo', timestamp: 'invalid', type: 'text' }]),
      ),
    ).toThrow();
  });
});
