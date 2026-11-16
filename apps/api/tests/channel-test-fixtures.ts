import type { WhatsAppTransportResolver } from '../src/whatsapp/transport.js';
import { createWhatsAppTextSender } from '../src/sales/meta.js';
import { createMetaNotificationAdapter } from '../src/notifications/meta.js';
import { createProductionMediaAdapters } from '../src/media-providers.js';

export function createTestTextSender(resolver: WhatsAppTransportResolver) {
  return createWhatsAppTextSender({
    resolveTransport: (phoneNumberId) => resolver.forPhoneNumber(phoneNumberId),
  });
}

export function createNotificationAdapterForTest(resolver: WhatsAppTransportResolver) {
  return createMetaNotificationAdapter({
    accessToken: 'unused-global-token',
    graphApiVersion: 'v26.0',
    phoneNumberId: 'phone-global-fallback',
    templateName: 'pulso_internal_action_required',
    templateLanguage: 'pt_BR',
    recipients: { 'auth-owner': '5511999999999' },
    resolveTransport: (phoneNumberId) => resolver.forPhoneNumber(phoneNumberId),
    resolveTenantPhoneNumberId: async (tenantId) =>
      (await resolver.forTenant(tenantId))?.phoneNumberId ?? null,
  });
}

export function createTestMediaAdapters(
  resolver: WhatsAppTransportResolver,
  fetchImpl: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
) {
  return createProductionMediaAdapters({
    metaAccessToken: 'global-meta-token',
    metaGraphApiVersion: 'v26.0',
    aiGatewayApiKey: 'unused-ai-key',
    aiGatewayBaseUrl: 'https://ai-gateway.test/v1',
    aiGatewayModel: 'test/model',
    transcriptionModel: 'test/transcription',
    objectStorageEndpoint: 'https://s3.test',
    objectStorageRegion: 'test-region',
    objectStorageAccessKeyId: 'unused-access-key',
    objectStorageSecretAccessKey: 'unused-secret',
    objectStorageBucket: 'test-bucket',
    resolveTransport: (phoneNumberId) => resolver.forPhoneNumber(phoneNumberId),
    fetch: fetchImpl,
  });
}
