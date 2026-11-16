import { randomBytes, createHash } from 'node:crypto';
import type { createDatabase } from '@pulso/database';
import type { ActorScope, OperationalAlert } from '@pulso/database';
import { CONNECTION_DOWN_MESSAGE, connectionDownActionUrl } from '../alerts/messages.js';
import { operationalPeriod } from '../alerts/period.js';
import { KapsoApiError, type KapsoClient } from '../kapso/client.js';
import { decryptSecret, encryptSecret } from '../kapso/crypto.js';
import { parseKapsoProjectEvent, validKapsoSignature } from './kapso-webhook.js';

type Database = ReturnType<typeof createDatabase>;

/** Cores da Pulso na página hospedada pela Kapso. */
export const PULSO_THEME_CONFIG = {
  primary_color: '#8cf2b4',
  primary_foreground_color: '#0a0a0a',
  background_color: '#0a0a0a',
  text_color: '#f2f1ed',
  muted_text_color: '#9c9c95',
  card_color: '#141414',
  muted_color: '#6b6b66',
  border_color: '#2a2a2a',
  secondary_color: '#1f3a2c',
  secondary_foreground_color: '#f2f1ed',
  destructive_color: '#ff6b4a',
  destructive_foreground_color: '#0a0a0a',
} as const;

export const CONNECTION_RETURN_PATH = '/conectar/retorno';

/**
 * O webhook por número usa o mesmo receptor do webhook da Meta que já existe.
 * A URL pública vem da origem configurada para o webhook de projeto.
 */
export function deriveWhatsAppWebhookUrl(kapsoWebhookUrl: string): string {
  return new URL('/webhooks/meta/whatsapp', kapsoWebhookUrl).toString();
}

export type OnboardingConnectionResult =
  | { status: 'ok'; url: string }
  | { status: 'subscription_required' }
  | { status: 'reserve_empty' }
  | { status: 'kapso_error' }
  | { status: 'forbidden' };

export type KapsoProjectWebhookResult =
  | { status: 'processed' }
  | { status: 'duplicate' }
  | { status: 'ignored' }
  | { status: 'not_linked' }
  | { status: 'conflict' }
  | { status: 'invalid_signature' }
  | { status: 'invalid_payload' }
  | { status: 'kapso_error' };

export type OnboardingService = ReturnType<typeof createOnboardingService>;

export const DISCONNECTED_EVENT = 'whatsapp.phone_number.disconnected';

export type OperationalAlertNotifier = {
  notifyAlert(alert: OperationalAlert): Promise<boolean>;
};

export function createOnboardingService(options: {
  database: Database;
  client: KapsoClient;
  encryptionKey: Buffer;
  panelPublicUrl: string;
  kapsoWebhookUrl: string;
  alerts?: OperationalAlertNotifier | null;
}) {
  const {
    database,
    client,
    encryptionKey,
    panelPublicUrl,
    kapsoWebhookUrl,
    alerts = null,
  } = options;
  const whatsappWebhookUrl = deriveWhatsAppWebhookUrl(kapsoWebhookUrl);
  const panelOrigin = new URL(panelPublicUrl).origin;

  function returnUrl(status: 'success' | 'failure') {
    const url = new URL(CONNECTION_RETURN_PATH, panelOrigin);
    url.searchParams.set('status', status);
    return url.toString();
  }

  return {
    async startConnection(
      authSubject: string,
      tenant: { id: string; name: string },
      scope: ActorScope = 'TENANT',
    ): Promise<OnboardingConnectionResult> {
      const subscription = await database.getBillingSubscription(authSubject, tenant.id, scope);
      if (subscription.status === 'forbidden') return { status: 'forbidden' };
      if (subscription.subscription?.status !== 'active') {
        return { status: 'subscription_required' };
      }

      const reserved = await database.reserveKapsoAccount(authSubject, tenant.id, scope);
      if (reserved.status !== 'ok') {
        return reserved.status === 'forbidden'
          ? { status: 'forbidden' }
          : { status: 'reserve_empty' };
      }

      try {
        let account = reserved.account;
        let customerId = account.kapsoCustomerId;
        if (!customerId) {
          // A primeira conexão da empresa é serializada no banco. A segunda
          // espera o lock e relê o vínculo para reutilizar o mesmo cliente.
          const creation = await database.beginKapsoCustomerCreation(authSubject, tenant.id, scope);
          if (creation.status !== 'ok') {
            return {
              status: creation.status === 'forbidden' ? 'forbidden' : 'reserve_empty',
            };
          }
          try {
            account = creation.creation.account;
            customerId = creation.creation.customerId;
            if (!customerId) {
              const customer = await client.createCustomer(
                decryptSecret(account.apiKeyCiphertext, encryptionKey),
                { name: tenant.name, externalCustomerId: tenant.id },
              );
              // O lock é por empresa: o vínculo persistido é o único cliente
              // possível e vence para não trocar o cliente da conta.
              customerId =
                (await database.saveKapsoCustomer(
                  authSubject,
                  tenant.id,
                  account.id,
                  customer.id,
                  scope,
                )) ?? customer.id;
            }
          } finally {
            await creation.creation.release();
          }
        }

        const apiKey = decryptSecret(account.apiKeyCiphertext, encryptionKey);
        const link = await client.createSetupLink(apiKey, customerId, {
          allowedConnectionTypes: ['coexistence'],
          successRedirectUrl: returnUrl('success'),
          failureRedirectUrl: returnUrl('failure'),
          language: 'pt',
          themeConfig: PULSO_THEME_CONFIG,
          metaBillingMode: 'customer_managed',
        });
        return { status: 'ok', url: link.url };
      } catch (error) {
        if (error instanceof KapsoApiError) return { status: 'kapso_error' };
        throw error;
      }
    },

    /**
     * `whatsapp.phone_number.created`: valida a assinatura da conta dona do
     * projeto, grava a integração da empresa e cria o webhook `kind: "meta"`
     * do número. Replays devolvem `duplicate` sem nova chamada à Kapso.
     */
    async handleProjectWebhook(input: {
      rawBody: Buffer;
      signature: string | undefined;
      eventHeader: string | undefined;
      idempotencyKey: string | undefined;
    }): Promise<KapsoProjectWebhookResult> {
      let parsed;
      try {
        parsed = parseKapsoProjectEvent(input.rawBody, {
          event: input.eventHeader,
          idempotencyKey: input.idempotencyKey,
        });
      } catch {
        return { status: 'invalid_payload' };
      }

      // A conta é a única fonte para a empresa e para o segredo da assinatura.
      const account = await database.getKapsoAccountByProjectId(parsed.projectId);
      if (!account) return { status: 'invalid_signature' };
      const webhookSecret = decryptSecret(account.webhookSecretCiphertext, encryptionKey);
      if (!validKapsoSignature(input.rawBody, input.signature, webhookSecret)) {
        return { status: 'invalid_signature' };
      }
      // Conexão caída: mesma assinatura e idempotência do `created`. O alerta
      // nasce na mesma transação do vínculo e o e-mail sai uma única vez.
      if (parsed.event === DISCONNECTED_EVENT) {
        if (!account.tenantId) return { status: 'not_linked' };
        if (!parsed.phoneNumberId) return { status: 'invalid_payload' };
        const owner = await database.getWhatsAppIntegrationOwner(parsed.phoneNumberId);
        if (owner && owner !== account.tenantId) return { status: 'conflict' };
        const occurredAt = parsed.occurredAt ?? new Date();
        const recorded = await database.recordPhoneNumberDisconnected({
          accountId: account.id,
          tenantId: account.tenantId,
          phoneNumberId: parsed.phoneNumberId,
          eventKey: parsed.eventKey,
          eventType: parsed.event,
          occurredAt,
          alert: {
            kind: 'connection_down',
            period: operationalPeriod(occurredAt),
            occurrence: createHash('sha256').update(parsed.eventKey).digest('hex').slice(0, 40),
            message: CONNECTION_DOWN_MESSAGE,
            actionUrl: connectionDownActionUrl(panelPublicUrl),
            createdAt: occurredAt,
          },
        });
        if (recorded.status === 'duplicate') return { status: 'duplicate' };
        if (recorded.status === 'not_linked') return { status: 'not_linked' };
        if (recorded.alert && alerts) {
          // Falha de e-mail não derruba o webhook: a varredura tenta de novo.
          await alerts.notifyAlert(recorded.alert).catch(() => false);
        }
        return { status: 'processed' };
      }

      if (parsed.event !== 'whatsapp.phone_number.created') return { status: 'ignored' };
      if (!account.tenantId) return { status: 'not_linked' };
      if (!parsed.phoneNumberId) return { status: 'invalid_payload' };
      const owner = await database.getWhatsAppIntegrationOwner(parsed.phoneNumberId);
      if (owner && owner !== account.tenantId) return { status: 'conflict' };
      if (await database.hasKapsoProjectWebhookEvent(account.id, parsed.eventKey)) {
        return { status: 'duplicate' };
      }

      const apiKey = decryptSecret(account.apiKeyCiphertext, encryptionKey);
      try {
        const number = await client.getPhoneNumber(apiKey, parsed.phoneNumberId);
        const numberSecret = randomBytes(32).toString('hex');
        await client.createPhoneNumberWebhook(apiKey, parsed.phoneNumberId, {
          url: whatsappWebhookUrl,
          secret: numberSecret,
          kind: 'meta',
        });

        const recorded = await database.recordKapsoPhoneNumberCreated(account.id, {
          projectId: parsed.projectId,
          phoneNumberId: parsed.phoneNumberId,
          businessAccountId: number?.businessAccountId ?? null,
          displayPhoneNumber: number?.displayPhoneNumber ?? null,
          customerId: parsed.customerId,
          eventKey: parsed.eventKey,
          eventType: parsed.event,
          webhookSecretCiphertext: encryptSecret(numberSecret, encryptionKey),
        });
        if (recorded.status === 'processed') return { status: 'processed' };
        if (recorded.status === 'duplicate') return { status: 'duplicate' };
        if (recorded.status === 'conflict') return { status: 'conflict' };
        return { status: 'not_linked' };
      } catch (error) {
        if (error instanceof KapsoApiError) return { status: 'kapso_error' };
        throw error;
      }
    },
  };
}
