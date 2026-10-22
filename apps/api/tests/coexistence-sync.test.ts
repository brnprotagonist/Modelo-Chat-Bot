import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMetaCoexistenceConnector } from '../src/onboarding/meta.js';
import { parseCoexistenceEvents, operationalWebhookBody } from '../src/onboarding/events.js';

const config = {
  appId: '123',
  appSecret: 'secret',
  configId: '456',
  graphApiVersion: 'v25.0',
  encryptionKey: 'a'.repeat(64),
};
const payload = (field: string, value: unknown) =>
  Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [{ id: '555', changes: [{ field, value }] }],
    }),
  );
afterEach(() => vi.unstubAllGlobals());

describe('mandatory coexistence synchronization', () => {
  it('initiates the official one-time history request without exposing the token in the URL', async () => {
    const provider = vi
      .fn()
      .mockResolvedValue(
        Response.json({ messaging_product: 'whatsapp', request_id: 'request-history' }),
      );
    vi.stubGlobal('fetch', provider);
    expect(
      await createMetaCoexistenceConnector(config).requestDataSync({
        phoneNumberId: '789',
        accessToken: 'private-token',
        kind: 'HISTORY',
      }),
    ).toEqual({ requestId: 'request-history' });
    expect(provider.mock.calls[0]?.[0]).toBe('https://graph.facebook.com/v25.0/789/smb_app_data');
    expect(JSON.parse(provider.mock.calls[0]?.[1].body)).toEqual({
      messaging_product: 'whatsapp',
      sync_type: 'history',
    });
  });
  it('distinguishes network uncertainty from a rejected request', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network-private-token')));
    await expect(
      createMetaCoexistenceConnector(config).requestDataSync({
        phoneNumberId: '789',
        accessToken: 'private-token',
        kind: 'CONTACTS',
      }),
    ).rejects.toThrow('sync_outcome_uncertain');
  });
  it('records only protocol metadata, never old message bodies or contacts', () => {
    const body = payload('history', {
      messaging_product: 'whatsapp',
      metadata: { phone_number_id: '789' },
      history: [
        {
          metadata: { phase: 2, chunk_order: 4, progress: 100 },
          threads: [{ id: 'customer-private', messages: [{ text: { body: 'old-price-secret' } }] }],
        },
      ],
    });
    const events = parseCoexistenceEvents(body);
    expect(events[0]).toMatchObject({
      kind: 'HISTORY',
      phoneNumberId: '789',
      wabaId: '555',
      progress: 100,
      phase: 2,
    });
    expect(JSON.stringify(events)).not.toMatch(/old-price-secret|customer-private/);
    expect(JSON.parse(operationalWebhookBody(body).toString()).entry[0].changes).toEqual([]);
  });
  it('recognizes declined history as a consent decision', () => {
    expect(
      parseCoexistenceEvents(
        payload('history', {
          messaging_product: 'whatsapp',
          metadata: { phone_number_id: '789' },
          history: [{ errors: [{ code: 2593109 }] }],
        }),
      )[0],
    ).toMatchObject({ kind: 'HISTORY', errorCode: 2593109 });
  });
  it('accepts account removal without message metadata and isolates it from the message parser', () => {
    const body = payload('account_update', {
      phone_number: '+55 11 99999-9999',
      event: 'PARTNER_REMOVED',
    });
    expect(parseCoexistenceEvents(body)[0]).toMatchObject({
      kind: 'DISCONNECTED',
      wabaId: '555',
      displayPhoneNumber: '5511999999999',
    });
    expect(JSON.parse(operationalWebhookBody(body).toString()).entry[0].changes).toEqual([]);
  });
});
