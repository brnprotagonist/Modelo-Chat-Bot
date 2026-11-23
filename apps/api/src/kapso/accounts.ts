import { randomBytes } from 'node:crypto';
import type { ActorScope, KapsoAccountSummary, createDatabase } from '@pulso/database';
import { decryptSecret, encryptSecret, lastFour } from './crypto.js';
import { hasRealConnectedNumber, KapsoApiError, type KapsoClient } from './client.js';

type Database = ReturnType<typeof createDatabase>;

/**
 * Eventos do webhook de projeto que interessam ao canal. Todos exigem payload
 * v2 na Kapso: os de conta e os de `offboarded`/`reconnected` respondem 422 em
 * v1.
 */
export const KAPSO_PROJECT_WEBHOOK_EVENTS = [
  'whatsapp.phone_number.created',
  'whatsapp.phone_number.deleted',
  'whatsapp.phone_number.offboarded',
  'whatsapp.phone_number.disconnected',
  'whatsapp.phone_number.reconnected',
  'whatsapp.account.disabled',
  'whatsapp.account.restricted',
  'whatsapp.account.reinstated',
  'whatsapp.account.violation',
] as const;

export type KapsoAccountService = ReturnType<typeof createKapsoAccountService>;

export type CreateAccountResult =
  | { status: 'ok'; account: KapsoAccountSummary }
  | { status: 'forbidden' | 'invalid_key' | 'number_connected' | 'kapso_error' };

export function createKapsoAccountService(options: {
  database: Database;
  client: KapsoClient;
  encryptionKey: Buffer;
  webhookUrl: string;
}) {
  const { database, client, encryptionKey, webhookUrl } = options;

  function cipher(secret: string) {
    return encryptSecret(secret, encryptionKey);
  }

  return {
    async createAccount(
      authSubject: string,
      input: { label: string; apiKey: string },
    ): Promise<CreateAccountResult> {
      let numbers;
      try {
        numbers = await client.listPhoneNumbers(input.apiKey);
      } catch (error) {
        if (error instanceof KapsoApiError && (error.status === 401 || error.status === 403)) {
          return { status: 'invalid_key' };
        }
        if (error instanceof KapsoApiError) return { status: 'kapso_error' };
        throw error;
      }
      if (hasRealConnectedNumber(numbers)) return { status: 'number_connected' };

      // Segredo gerado pela Pulso: a Kapso assina o webhook de projeto com ele
      // e o guardamos cifrado para a verificação da issue seguinte.
      const webhookSecret = randomBytes(32).toString('hex');
      let webhook;
      try {
        webhook = await client.createProjectWebhook(input.apiKey, {
          url: webhookUrl,
          secret: webhookSecret,
          events: [...KAPSO_PROJECT_WEBHOOK_EVENTS],
        });
      } catch (error) {
        if (error instanceof KapsoApiError) return { status: 'kapso_error' };
        throw error;
      }

      const account = await database.createKapsoAccount(authSubject, {
        label: input.label,
        apiKeyCiphertext: cipher(input.apiKey),
        apiKeyLast4: lastFour(input.apiKey),
        webhookSecretCiphertext: cipher(webhookSecret),
        kapsoProjectId: webhook.projectId || null,
        kapsoWebhookId: webhook.id,
      });
      if (!account) return { status: 'forbidden' };
      return { status: 'ok', account };
    },

    /** Liberação usada pela tela de administração. */
    async releaseAccount(
      authSubject: string,
      accountId: string,
    ): Promise<'released' | 'not_found' | 'conflict' | 'kapso_error'> {
      const account = await database.getKapsoAccountSecret(authSubject, accountId);
      if (!account) return 'not_found';
      if (account.status !== 'in_use') return 'conflict';
      if (account.phoneNumberId) {
        try {
          await client.deletePhoneNumber(
            decryptSecret(account.apiKeyCiphertext, encryptionKey),
            account.phoneNumberId,
          );
        } catch (error) {
          if (error instanceof KapsoApiError) return 'kapso_error';
          throw error;
        }
      }
      return database.releaseKapsoAccount(authSubject, accountId);
    },

    /**
     * Liberação do cancelamento: desconecta o número na conta da empresa e
     * devolve a conta para Disponível. Chamar de novo sem número é idempotente.
     */
    async releaseAccountForTenant(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<'released' | 'not_found' | 'conflict' | 'kapso_error'> {
      const account = await database.readKapsoAccountForTenant(authSubject, tenantId, scope);
      if (!account) return 'not_found';
      if (account.phoneNumberId) {
        try {
          await client.deletePhoneNumber(
            decryptSecret(account.apiKeyCiphertext, encryptionKey),
            account.phoneNumberId,
          );
        } catch (error) {
          if (error instanceof KapsoApiError) return 'kapso_error';
          throw error;
        }
      }
      return database.releaseKapsoAccountForTenant(
        authSubject,
        tenantId,
        account.phoneNumberId,
        scope,
      );
    },
  };
}
