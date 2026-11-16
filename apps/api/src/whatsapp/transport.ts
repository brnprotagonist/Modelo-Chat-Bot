import type { WhatsAppChannel, createDatabase } from '@pulso/database';
import { decryptSecret } from '../kapso/crypto.js';

export const META_GRAPH_BASE_URL = 'https://graph.facebook.com';
export const KAPSO_PROXY_BASE_URL = 'https://api.kapso.ai/meta/whatsapp/v24.0';

type Database = Pick<
  ReturnType<typeof createDatabase>,
  'getWhatsAppChannelByPhoneNumber' | 'getWhatsAppChannelForTenant'
>;

/** Destino e credencial de uma chamada ao provedor do n�mero. */
export type WhatsAppTransport = {
  provider: 'meta' | 'kapso';
  baseUrl: string;
  headers: Readonly<Record<string, string>>;
};

export type WhatsAppTransportLookup = (phoneNumberId: string) => Promise<WhatsAppTransport>;

export type WhatsAppTransportResolver = {
  forPhoneNumber(phoneNumberId: string): Promise<WhatsAppTransport>;
  forTenant(
    tenantId: string,
  ): Promise<{ phoneNumberId: string; transport: WhatsAppTransport } | null>;
};

export class WhatsAppChannelUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WhatsAppChannelUnavailableError';
  }
}

/**
 * Porta �nica do transporte por n�mero. Tenants do Cloud API direto usam a
 * Graph API com o token global; tenants da Kapso usam o proxy com a chave
 * decifrada da pr�pria empresa. A chave nunca entra em log nem em erro.
 */
export function createWhatsAppTransportResolver(options: {
  database: Database;
  encryptionKey: Buffer | null;
  metaAccessToken: string;
  graphApiVersion: string;
  kapsoProxyBaseUrl?: string;
  metaGraphBaseUrl?: string;
}): WhatsAppTransportResolver {
  function transportFor(channel: WhatsAppChannel): WhatsAppTransport {
    if (channel.provider === 'meta') {
      return {
        provider: 'meta',
        baseUrl: `${options.metaGraphBaseUrl ?? META_GRAPH_BASE_URL}/${options.graphApiVersion}`,
        headers: { authorization: `Bearer ${options.metaAccessToken}` },
      };
    }
    if (!options.encryptionKey || !channel.kapsoApiKeyCiphertext) {
      throw new WhatsAppChannelUnavailableError('Kapso channel is not configured');
    }
    let apiKey: string;
    try {
      apiKey = decryptSecret(channel.kapsoApiKeyCiphertext, options.encryptionKey);
    } catch {
      throw new WhatsAppChannelUnavailableError('Kapso channel key could not be read');
    }
    return {
      provider: 'kapso',
      baseUrl: options.kapsoProxyBaseUrl ?? KAPSO_PROXY_BASE_URL,
      headers: { 'X-API-Key': apiKey },
    };
  }

  return {
    async forPhoneNumber(phoneNumberId) {
      const channel = await options.database.getWhatsAppChannelByPhoneNumber(phoneNumberId);
      if (!channel) throw new WhatsAppChannelUnavailableError('WhatsApp channel was not found');
      return transportFor(channel);
    },

    async forTenant(tenantId) {
      const channel = await options.database.getWhatsAppChannelForTenant(tenantId);
      return channel
        ? { phoneNumberId: channel.phoneNumberId, transport: transportFor(channel) }
        : null;
    },
  };
}
