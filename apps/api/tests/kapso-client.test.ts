import { describe, expect, it } from 'vitest';
import {
  createKapsoClient,
  hasRealConnectedNumber,
  KapsoApiError,
  type KapsoPhoneNumber,
} from '../src/kapso/client.js';
import { decryptSecret, encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sandboxNumber(): KapsoPhoneNumber {
  return {
    phoneNumberId: 'sandbox-1',
    name: 'Sandbox WhatsApp',
    status: 'CONNECTED',
    metaAppId: null,
    businessAccountId: null,
    displayPhoneNumber: '+1 555 000 0000',
  };
}

describe('Kapso client', () => {
  it('lists every page with the project API key', async () => {
    const requests: Array<{ url: string; apiKey: string | null }> = [];
    const client = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async (url, init) => {
        requests.push({ url, apiKey: new Headers(init?.headers).get('X-API-Key') });
        const page = new URL(url).searchParams.get('page');
        return jsonResponse({
          data: [
            {
              id: `phone-${page}`,
              phone_number_id: `phone-${page}`,
              name: 'Sandbox WhatsApp',
              status: 'CONNECTED',
              meta_app_id: null,
              display_phone_number: '+1 555 000 0000',
            },
          ],
          meta: { page: Number(page), per_page: 100, total_pages: 2, total_count: 2 },
        });
      },
    });

    const numbers = await client.listPhoneNumbers('kapso-key');
    expect(requests).toHaveLength(2);
    expect(requests.every((request) => request.apiKey === 'kapso-key')).toBe(true);
    expect(requests[1]!.url).toContain('page=2');
    expect(numbers).toHaveLength(2);
    expect(numbers[0]).toMatchObject({ phoneNumberId: 'phone-1', metaAppId: null });
  });

  it('creates the project webhook for phone number creation with the Pulso secret', async () => {
    let captured: { url: string; body: unknown; apiKey: string | null } | null = null;
    const client = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async (url, init) => {
        captured = {
          url,
          body: JSON.parse(String(init?.body)),
          apiKey: new Headers(init?.headers).get('X-API-Key'),
        };
        return jsonResponse({ data: { id: 'webhook-1', project_id: 'project-1' } }, 201);
      },
    });

    const webhook = await client.createProjectWebhook('kapso-key', {
      url: 'https://api.pulso.test/webhooks/kapso/project',
      secret: 'segredo-gerado-pela-pulso',
      events: ['whatsapp.phone_number.created'],
    });
    expect(webhook).toEqual({ id: 'webhook-1', projectId: 'project-1' });
    expect(captured).toEqual({
      url: 'https://kapso.test/platform/v1/whatsapp/webhooks',
      apiKey: 'kapso-key',
      body: {
        whatsapp_webhook: {
          url: 'https://api.pulso.test/webhooks/kapso/project',
          secret_key: 'segredo-gerado-pela-pulso',
          events: ['whatsapp.phone_number.created'],
          payload_version: 'v2',
        },
      },
    });
  });

  it('treats a missing number as already disconnected and surfaces other errors', async () => {
    const client = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () => new Response('not found', { status: 404 }),
    });
    await expect(client.deletePhoneNumber('kapso-key', 'phone-1')).resolves.toBeUndefined();

    const failing = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () => new Response('boom', { status: 500 }),
    });
    await expect(failing.deletePhoneNumber('kapso-key', 'phone-1')).rejects.toBeInstanceOf(
      KapsoApiError,
    );
  });

  it('finds the existing customer by the company external id', async () => {
    const requests: Array<{ url: string; apiKey: string | null }> = [];
    const client = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async (url, init) => {
        requests.push({ url, apiKey: new Headers(init?.headers).get('X-API-Key') });
        return jsonResponse({
          data: [
            { id: 'customer-other', external_customer_id: 'another-tenant' },
            { id: 'customer-tenant', external_customer_id: 'tenant-1' },
          ],
          meta: { page: 1, per_page: 100, total_pages: 1, total_count: 2 },
        });
      },
    });

    await expect(client.findCustomerByExternalId('kapso-key', 'tenant-1')).resolves.toEqual({
      id: 'customer-tenant',
    });
    expect(requests).toEqual([
      {
        url: 'https://kapso.test/platform/v1/customers?external_customer_id=tenant-1&per_page=100',
        apiKey: 'kapso-key',
      },
    ]);

    const empty = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () =>
        jsonResponse({
          data: [],
          meta: { page: 1, per_page: 100, total_pages: 0, total_count: 0 },
        }),
    });
    await expect(empty.findCustomerByExternalId('kapso-key', 'tenant-1')).resolves.toBeNull();
  });

  it('ignores the shared sandbox number when checking for a real connection', () => {
    expect(hasRealConnectedNumber([sandboxNumber()])).toBe(false);
    expect(
      hasRealConnectedNumber([
        sandboxNumber(),
        {
          phoneNumberId: 'real-1',
          name: 'Support Line',
          status: 'CONNECTED',
          metaAppId: 'meta-app-1',
          businessAccountId: 'waba-1',
          displayPhoneNumber: '+55 11 99999 0000',
        },
      ]),
    ).toBe(true);
  });

  it('checks phone health on the documented URL with the project API key', async () => {
    const requests: Array<{ url: string; apiKey: string | null }> = [];
    const client = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async (url, init) => {
        requests.push({ url, apiKey: new Headers(init?.headers).get('X-API-Key') });
        return jsonResponse({
          status: 'unhealthy',
          timestamp: '2026-11-22T10:00:00Z',
          checks: {
            phone_number_connection: { passed: false, details: { status: 'DISCONNECTED' } },
            messaging_health: {
              passed: true,
              overall_status: 'AVAILABLE',
              details: { can_send_message: 'AVAILABLE' },
            },
            webhook_verified: { passed: false, details: null, error: 'not verified' },
          },
        });
      },
    });

    const health = await client.getPhoneNumberHealth('kapso-key', 'phone-1');

    expect(requests).toEqual([
      {
        url: 'https://kapso.test/platform/v1/whatsapp/phone_numbers/phone-1/health',
        apiKey: 'kapso-key',
      },
    ]);
    expect(health).toMatchObject({
      status: 'unhealthy',
      timestamp: '2026-11-22T10:00:00Z',
      retryAfter: null,
      error: null,
    });
    expect(health.checks.phone_number_connection).toEqual({
      passed: false,
      overallStatus: null,
      details: { status: 'DISCONNECTED' },
      error: null,
    });
    expect(health.checks.messaging_health?.overallStatus).toBe('AVAILABLE');
    expect(health.checks.webhook_verified).toEqual({
      passed: false,
      overallStatus: null,
      details: null,
      error: 'not verified',
    });
  });

  it('surfaces retry_after from the Retry-After header and from the body', async () => {
    const rateLimited = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Rate limit exceeded' }), {
          status: 429,
          headers: { 'content-type': 'application/json', 'Retry-After': '7' },
        }),
    });
    const limited = await rateLimited.getPhoneNumberHealth('kapso-key', 'phone-1').catch((e) => e);
    expect(limited).toBeInstanceOf(KapsoApiError);
    expect(limited).toMatchObject({ status: 429, retryAfterSeconds: 7 });

    const unauthorized = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Unauthorized', retry_after: 12 }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        }),
    });
    const rejected = await unauthorized
      .getPhoneNumberHealth('kapso-key', 'phone-1')
      .catch((e) => e);
    expect(rejected).toBeInstanceOf(KapsoApiError);
    expect(rejected).toMatchObject({ status: 401, retryAfterSeconds: 12 });

    const withoutHint = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () => new Response('boom', { status: 500 }),
    });
    const failed = await withoutHint.getPhoneNumberHealth('kapso-key', 'phone-1').catch((e) => e);
    expect(failed).toMatchObject({ status: 500, retryAfterSeconds: null });
  });

  it('accepts retry_after as an ISO date for health backoff', async () => {
    const retryAt = new Date(Date.now() + 30_000).toISOString();
    const client = createKapsoClient({
      baseUrl: 'https://kapso.test/platform/v1',
      fetch: async () =>
        new Response(JSON.stringify({ status: 'unhealthy', retry_after: retryAt }), {
          status: 503,
        }),
    });
    const failed = await client.getPhoneNumberHealth('kapso-key', 'phone-1').catch((e) => e);
    expect(failed).toBeInstanceOf(KapsoApiError);
    expect((failed as KapsoApiError).retryAfterSeconds).toBeGreaterThanOrEqual(28);
    expect((failed as KapsoApiError).retryAfterSeconds).toBeLessThanOrEqual(30);
  });
});

describe('Kapso secret encryption', () => {
  const key = parseEncryptionKey('11'.repeat(32));

  it('round-trips with AES-256-GCM and never stores the plaintext', () => {
    const encrypted = encryptSecret('kapso-api-key-super-secreta', key);
    expect(encrypted).toMatch(/^v1\./);
    expect(encrypted).not.toContain('kapso-api-key-super-secreta');
    expect(decryptSecret(encrypted, key)).toBe('kapso-api-key-super-secreta');
  });

  it('uses a fresh IV and rejects a wrong key', () => {
    const first = encryptSecret('same-secret', key);
    const second = encryptSecret('same-secret', key);
    expect(first).not.toBe(second);
    expect(() => decryptSecret(first, parseEncryptionKey('22'.repeat(32)))).toThrow();
  });
});
