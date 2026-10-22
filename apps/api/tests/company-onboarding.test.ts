import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMetaCoexistenceConnector,
  decryptCredential,
  encryptCredential,
  parseMetaOnboardingEnv,
} from '../src/onboarding/meta.js';

const config = {
  appId: '123',
  appSecret: 'secret',
  configId: '456',
  graphApiVersion: 'v25.0',
  encryptionKey: 'a'.repeat(64),
};
afterEach(() => vi.unstubAllGlobals());

describe('coexistence connection trust boundary', () => {
  it('keeps operational credentials available when new company onboarding is disabled', () => {
    expect(
      parseMetaOnboardingEnv({
        COMPANY_ONBOARDING_ENABLED: 'false',
        META_ONBOARDING_APP_ID: config.appId,
        META_ONBOARDING_CONFIG_ID: config.configId,
        META_ONBOARDING_GRAPH_API_VERSION: config.graphApiVersion,
        META_ONBOARDING_ENCRYPTION_KEY: config.encryptionKey,
        META_APP_SECRET: config.appSecret,
      }),
    ).toEqual(config);
    expect(parseMetaOnboardingEnv({ COMPANY_ONBOARDING_ENABLED: 'false' })).toBeUndefined();
    expect(() => parseMetaOnboardingEnv({ META_ONBOARDING_APP_ID: '123' })).toThrow();
  });
  it('resolves a unique coexistence number when Meta only returns the WABA at completion', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ access_token: 'private-token' }))
        .mockResolvedValueOnce(
          Response.json({
            data: [
              {
                id: '789',
                display_phone_number: '+5511999999999',
                is_on_biz_app: true,
                platform_type: 'CLOUD_API',
              },
            ],
          }),
        )
        .mockResolvedValueOnce(Response.json({ success: true })),
    );
    expect(
      await createMetaCoexistenceConnector(config).connect({ code: 'code', wabaId: '555' }),
    ).toMatchObject({ phoneNumberId: '789' });
  });
  it('does not guess between two eligible numbers when the completion event omits the phone', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ access_token: 'private-token' }))
        .mockResolvedValueOnce(
          Response.json({
            data: ['789', '790'].map((id) => ({
              id,
              display_phone_number: id,
              is_on_biz_app: true,
              platform_type: 'CLOUD_API',
            })),
          }),
        ),
    );
    await expect(
      createMetaCoexistenceConnector(config).connect({ code: 'code', wabaId: '555' }),
    ).rejects.toThrow('coexistence_required');
  });
  it('encrypts credentials with the tenant and phone as authenticated context', () => {
    const encrypted = encryptCredential('private-token', config.encryptionKey, 'tenant:phone');
    expect(encrypted).not.toContain('private-token');
    expect(decryptCredential(encrypted, config.encryptionKey, 'tenant:phone')).toBe(
      'private-token',
    );
    expect(() => decryptCredential(encrypted, config.encryptionKey, 'other:phone')).toThrow();
    expect(() => decryptCredential(encrypted, 'b'.repeat(64), 'tenant:phone')).toThrow();
  });

  it('rejects an exclusive Cloud API number before subscribing', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'private-token' }))
      .mockResolvedValueOnce(
        Response.json({
          data: [
            {
              id: '789',
              display_phone_number: '+5511999999999',
              is_on_biz_app: false,
              platform_type: 'CLOUD_API',
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    await expect(
      createMetaCoexistenceConnector(config).connect({
        code: 'code',
        wabaId: '555',
        phoneNumberId: '789',
      }),
    ).rejects.toThrow('coexistence_required');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects a number outside the authorized WABA', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(Response.json({ access_token: 'private-token' }))
        .mockResolvedValueOnce(Response.json({ data: [] })),
    );
    await expect(
      createMetaCoexistenceConnector(config).connect({
        code: 'code',
        wabaId: '555',
        phoneNumberId: '789',
      }),
    ).rejects.toThrow('coexistence_required');
  });

  it('subscribes only a server-verified coexistence number and keeps secrets out of errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ access_token: 'private-token' }))
      .mockResolvedValueOnce(
        Response.json({
          data: [
            {
              id: '789',
              display_phone_number: '+5511999999999',
              is_on_biz_app: true,
              platform_type: 'CLOUD_API',
            },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ success: true }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await createMetaCoexistenceConnector(config).connect({
      code: 'code',
      wabaId: '555',
      phoneNumberId: '789',
    });
    expect(result.displayPhoneNumber).toBe('+5511999999999');
    expect(fetchMock.mock.calls[0]?.[0]).not.toContain('secret');
    expect(fetchMock.mock.calls[2]?.[0]).toContain('/555/subscribed_apps');
  });
});
