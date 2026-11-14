import { describe, expect, it, vi } from 'vitest';
import type { ClaimedSalesJob, WhatsAppChannel } from '@pulso/database';
import {
  createNotificationAdapterForTest,
  createTestMediaAdapters,
  createTestTextSender,
} from './channel-test-fixtures.js';
import { createWhatsAppTransportResolver } from '../src/whatsapp/transport.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import { processSalesJob } from '../src/sales/worker.js';

const encryptionKey = parseEncryptionKey('b'.repeat(64));
const kapsoKey = 'kapso-tenant-key-secret';
const metaToken = 'global-meta-token';

function channel(input: {
  phoneNumberId: string;
  tenantId: string;
  provider: 'meta' | 'kapso';
}): WhatsAppChannel {
  return {
    phoneNumberId: input.phoneNumberId,
    tenantId: input.tenantId,
    provider: input.provider,
    webhookSecretCiphertext: null,
    kapsoApiKeyCiphertext:
      input.provider === 'kapso' ? encryptSecret(kapsoKey, encryptionKey) : null,
  };
}

function resolverFor(channels: WhatsAppChannel[]) {
  const database = {
    getWhatsAppChannelByPhoneNumber: async (id: string) =>
      channels.find((item) => item.phoneNumberId === id) ?? null,
    getWhatsAppChannelForTenant: async (tenantId: string) =>
      channels.find((item) => item.tenantId === tenantId) ?? null,
  };
  return createWhatsAppTransportResolver({
    database,
    encryptionKey,
    metaAccessToken: metaToken,
    graphApiVersion: 'v26.0',
    kapsoProxyBaseUrl: 'https://api.kapso.ai/meta/whatsapp/v24.0',
  });
}

function response(messageId: string) {
  return new Response(JSON.stringify({ messages: [{ id: messageId }] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

describe('per-tenant WhatsApp transport', () => {
  const channels = [
    channel({ phoneNumberId: 'phone-kapso', tenantId: 'tenant-kapso', provider: 'kapso' }),
    channel({ phoneNumberId: 'phone-meta', tenantId: 'tenant-meta', provider: 'meta' }),
  ];

  it('sends a Kapso tenant text through the proxy with its own key', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return response('wamid.kapso.send');
      }),
    );
    const resolver = resolverFor(channels);
    const sender = createTestTextSender(resolver);
    const result = await sender({
      phoneNumberId: 'phone-kapso',
      to: '5511999999999',
      body: 'Ol�',
    });

    expect(result).toEqual({ messageId: 'wamid.kapso.send' });
    expect(calls[0]!.url).toBe(
      'https://api.kapso.ai/meta/whatsapp/v24.0/phone-kapso/messages',
    );
    expect(calls[0]!.init?.headers).toMatchObject({ 'X-API-Key': kapsoKey });
    expect(calls[0]!.init?.headers).not.toMatchObject({
      authorization: expect.any(String),
    });
    vi.unstubAllGlobals();
  });

  it('keeps a Cloud API tenant on Graph with the global token', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return response('wamid.meta.send');
      }),
    );
    const resolver = resolverFor(channels);
    const sender = createTestTextSender(resolver);
    await sender({ phoneNumberId: 'phone-meta', to: '5511999999999', body: 'Oi' });

    expect(calls[0]!.url).toBe('https://graph.facebook.com/v26.0/phone-meta/messages');
    expect(calls[0]!.init?.headers).toMatchObject({
      authorization: `Bearer ${metaToken}`,
    });
    expect(calls[0]!.init?.headers).not.toHaveProperty('X-API-Key');
    vi.unstubAllGlobals();
  });

  it('notifies a Kapso tenant with the tenant number and key', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        return response('wamid.notification');
      }),
    );
    const resolver = resolverFor(channels);
    const adapter = createNotificationAdapterForTest(resolver);
    await adapter.send({
      recipientAuthSubject: 'auth-owner',
      tenantId: 'tenant-kapso',
      kind: 'QUOTE_REQUEST',
      pendencyId: 'pendency-1',
      targetId: 'target-1',
      conversationId: 'conversation-1',
      attemptNumber: 1,
    });

    expect(calls[0]!.url).toBe(
      'https://api.kapso.ai/meta/whatsapp/v24.0/phone-kapso/messages',
    );
    expect(calls[0]!.init?.headers).toMatchObject({ 'X-API-Key': kapsoKey });
    vi.unstubAllGlobals();
  });

  it('downloads Kapso media through the proxy with the tenant key', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) {
        return new Response(
          JSON.stringify({
            url: 'https://media.kapso.test/file.jpg',
            mime_type: 'image/jpeg',
            sha256: 'sha-kapso',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(Buffer.from('image-bytes'), {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': '11' },
      });
    });
    const resolver = resolverFor(channels);
    const adapters = createTestMediaAdapters(resolver, fetchMock);
    const downloaded = await adapters.downloadWhatsAppMedia({
      mediaId: 'media-1',
      phoneNumberId: 'phone-kapso',
    });

    expect(downloaded.mimeType).toBe('image/jpeg');
    expect(calls[0]!.url).toBe(
      'https://api.kapso.ai/meta/whatsapp/v24.0/media-1?phone_number_id=phone-kapso',
    );
    expect(calls[0]!.init?.headers).toMatchObject({ 'X-API-Key': kapsoKey });
    expect(calls[1]!.url).toBe('https://media.kapso.test/file.jpg');
    expect(calls[1]!.init?.headers).toMatchObject({ 'X-API-Key': kapsoKey });
  });

  it('downloads Cloud API media from Graph with the global token', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (calls.length === 1) {
        return new Response(
          JSON.stringify({
            url: 'https://lookaside.fbsbx.com/file.jpg',
            mime_type: 'image/jpeg',
            sha256: 'sha-meta',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(Buffer.from('image-bytes'), {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': '11' },
      });
    });
    const resolver = resolverFor(channels);
    const adapters = createTestMediaAdapters(resolver, fetchMock);
    await adapters.downloadWhatsAppMedia({ mediaId: 'media-2', phoneNumberId: 'phone-meta' });

    expect(calls[0]!.url).toBe(
      'https://graph.facebook.com/v26.0/media-2?phone_number_id=phone-meta',
    );
    expect(calls[0]!.init?.headers).toMatchObject({
      authorization: `Bearer ${metaToken}`,
    });
  });
});

const job: ClaimedSalesJob = {
  id: 'job-1',
  tenantId: 'tenant-gate',
  conversationId: 'conversation-gate',
  phoneNumberId: 'phone-gate',
  latestExternalMessageId: 'wamid.gate',
  generation: 1,
  claimToken: 'claim-gate',
  decision: null,
  decisionGeneration: null,
  sendState: 'NONE',
  sentReplyParts: 0,
};

describe('AI gates', () => {
  it('does not answer when the tenant ai_enabled is false', async () => {
    let decisionCalled = false;
    const settlements: unknown[] = [];
    await processSalesJob({
      job,
      adapters: {
        decide: async () => {
          decisionCalled = true;
          return {};
        },
        sendWhatsAppText: async () => ({ messageId: 'never' }),
      },
      database: {
        tenantAiEnabled: async () => false,
        subscriptionAllowsAi: async () => {
          throw new Error('billing gate must not run after the AI gate blocks');
        },
        settleSalesJob: async (_job: ClaimedSalesJob, settlement: unknown) => {
          settlements.push(settlement);
        },
        syncHandoffFromOpenPendencies: async () => undefined,
      },
    } as never);

    expect(decisionCalled).toBe(false);
    expect(settlements).toEqual([
      { outcome: 'without_send', reason: 'AI is disabled for this tenant' },
    ]);
  });

  it('does not answer when the billing gate blocks', async () => {
    let decisionCalled = false;
    const settlements: unknown[] = [];
    await processSalesJob({
      job,
      adapters: {
        decide: async () => {
          decisionCalled = true;
          return {};
        },
        sendWhatsAppText: async () => ({ messageId: 'never' }),
      },
      database: {
        tenantAiEnabled: async () => true,
        subscriptionAllowsAi: async () => false,
        settleSalesJob: async (_job: ClaimedSalesJob, settlement: unknown) => {
          settlements.push(settlement);
        },
        syncHandoffFromOpenPendencies: async () => undefined,
      },
    } as never);

    expect(decisionCalled).toBe(false);
    expect(settlements).toEqual([
      { outcome: 'without_send', reason: 'Subscription does not allow AI replies' },
    ]);
  });
});
