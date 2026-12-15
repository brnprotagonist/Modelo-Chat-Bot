import { randomBytes, createHash } from 'node:crypto';
import type { createDatabase } from '@pulso/database';
import type { ActorScope, KapsoAccountSecret, OperationalAlert } from '@pulso/database';
import { CONNECTION_DOWN_MESSAGE, connectionDownActionUrl } from '../alerts/messages.js';
import { operationalPeriod } from '../alerts/period.js';
import { KapsoApiError, type KapsoClient } from '../kapso/client.js';
import { decryptSecret, encryptSecret } from '../kapso/crypto.js';
import type { HealthProbeLimiter } from '../kapso/health.js';
import { resolvePanelPath } from '../panel-url.js';
import { probeIntegrationHealth } from './connection-health.js';
import {
  parseKapsoProjectEvent,
  validKapsoSignature,
  type KapsoProjectEvent,
} from './kapso-webhook.js';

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

export type OnboardingDisconnectResult =
  | { status: 'disconnected' }
  | { status: 'already_disconnected' }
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

/** Eventos que derrubam o canal. */
export const KAPSO_DOWN_EVENTS: ReadonlySet<string> = new Set([
  'whatsapp.phone_number.disconnected',
  'whatsapp.phone_number.offboarded',
  'whatsapp.phone_number.deleted',
  'whatsapp.account.disabled',
]);

/** Eventos que devolvem o canal. */
export const KAPSO_UP_EVENTS: ReadonlySet<string> = new Set([
  'whatsapp.phone_number.reconnected',
  'whatsapp.account.reinstated',
]);

/** Eventos que pedem atenção sem derrubar o canal. */
export const KAPSO_ATTENTION_EVENTS: ReadonlySet<string> = new Set([
  'whatsapp.account.restricted',
  'whatsapp.account.violation',
]);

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
  /** Limitador compartilhado com a varredura de saúde. */
  limiter: HealthProbeLimiter;
  /** Recebe a sonda disparada por um evento para o teste poder esperá-la. */
  onEventProbe?: (task: Promise<void>) => void;
  /** Falha de sonda some do webhook; o log é opcional. */
  logProbeError?: (error: unknown, context: { tenantId: string; phoneNumberId: string }) => void;
}) {
  const {
    database,
    client,
    encryptionKey,
    panelPublicUrl,
    kapsoWebhookUrl,
    alerts = null,
    limiter,
    onEventProbe,
    logProbeError,
  } = options;
  const whatsappWebhookUrl = deriveWhatsAppWebhookUrl(kapsoWebhookUrl);
  function returnUrl(status: 'success' | 'failure') {
    const url = resolvePanelPath(panelPublicUrl, CONNECTION_RETURN_PATH);
    url.searchParams.set('status', status);
    return url.toString();
  }

  /**
   * Sonda em segundo plano depois de um evento. O webhook responde sem
   * esperar a Kapso; o teste recebe a promessa pelo gancho.
   */
  function scheduleProbe(tenantId: string, phoneNumberId: string, kapsoProjectId: string) {
    const task = probeIntegrationHealth(
      { database, client, encryptionKey, limiter },
      {
        tenantId,
        integrationId: phoneNumberId,
        phoneNumberId,
        kapsoProjectId,
      },
    )
      .then(() => undefined)
      .catch((error: unknown) => {
        logProbeError?.(error, { tenantId, phoneNumberId });
      });
    onEventProbe?.(task);
  }

  /**
   * Eventos de ciclo de vida e de conta da Kapso. O motivo vem do
   * `disconnection.reason`, senão do evento bruto da Meta e, por fim, do
   * próprio evento da Kapso. Alerta e e-mail só saem quando o estado muda.
   */
  async function handleLifecycleEvent(
    parsed: KapsoProjectEvent,
    account: KapsoAccountSecret,
  ): Promise<KapsoProjectWebhookResult> {
    if (!account.tenantId) return { status: 'ignored' };
    if (parsed.phoneNumberIds.length === 0) return { status: 'invalid_payload' };
    const tenantId = account.tenantId;
    const occurredAt = parsed.occurredAt ?? new Date();
    const reasonCode = parsed.reason ?? parsed.sourceEvent ?? parsed.event;
    const sourceEvent = parsed.sourceEvent ?? parsed.event;
    const down = KAPSO_DOWN_EVENTS.has(parsed.event);
    const up = KAPSO_UP_EVENTS.has(parsed.event);
    // Replay de um evento já tratado não muda nada: sem isso, uma queda
    // reenviada pela Kapso derrubaria de novo um canal que já voltou.
    if (await database.hasKapsoProjectWebhookEvent(account.id, parsed.eventKey)) {
      return { status: 'duplicate' };
    }

    let handled = 0;
    let conflict = false;
    let changedPhoneNumberId: string | null = null;
    for (const phoneNumberId of parsed.phoneNumberIds) {
      const owner = await database.getWhatsAppIntegrationOwner(phoneNumberId);
      if (!owner) continue;
      if (owner !== tenantId) {
        conflict = true;
        continue;
      }
      handled += 1;
      // Número antigo trocado pelo dono: o evento é esperado e não pode
      // derrubar o canal, criar alerta, e-mail ou sonda.
      if (await database.isWhatsappNumberSwapped(phoneNumberId)) continue;
      if (down) {
        const changed = await database.applyWhatsappLifecycleEvent({
          tenantId,
          integrationId: phoneNumberId,
          kind: 'down',
          reasonCode,
          sourceEvent,
          at: occurredAt,
        });
        if (changed && !changedPhoneNumberId) changedPhoneNumberId = phoneNumberId;
      } else if (up) {
        await database.applyWhatsappLifecycleEvent({
          tenantId,
          integrationId: phoneNumberId,
          kind: 'up',
          reasonCode,
          sourceEvent,
          at: occurredAt,
        });
      } else {
        // Restrição e violação não derrubam o número; pedem atenção.
        await database.recordWhatsappHealth({
          tenantId,
          integrationId: phoneNumberId,
          status: 'attention',
          checks: null,
          checkedAt: occurredAt,
          reasonCode,
        });
      }
      // A saúde da Kapso não vê restrição nem violação da conta: uma sonda
      // logo depois apagaria o motivo do evento de atenção.
      if (down || up) scheduleProbe(tenantId, phoneNumberId, parsed.projectId);
    }

    if (handled === 0) return conflict ? { status: 'conflict' } : { status: 'ignored' };

    if (down) {
      if (changedPhoneNumberId) {
        // Mesma transação do vínculo: o alerta nasce com o evento e o e-mail
        // sai uma única vez. O evento fica gravado para o replay seguinte.
        const recorded = await database.recordPhoneNumberDisconnected({
          accountId: account.id,
          tenantId,
          phoneNumberId: changedPhoneNumberId,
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
    }

    // Queda sem mudança, volta e atenção também guardam a chave do evento.
    const claimed = await database.claimKapsoProjectWebhookEvent({
      accountId: account.id,
      eventKey: parsed.eventKey,
      eventType: parsed.event,
      phoneNumberId: parsed.phoneNumberIds[0] ?? null,
    });
    if (!claimed) return { status: 'duplicate' };
    return { status: 'processed' };
  }

  return {
    async startConnection(
      authSubject: string,
      tenant: { id: string; name: string },
      scope: ActorScope = 'TENANT',
    ): Promise<OnboardingConnectionResult> {
      const access = await database.getBillingAccess(authSubject, tenant.id, scope);
      if (access.status === 'forbidden') return { status: 'forbidden' };
      if (!access.allowsAi) {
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
              const apiKey = decryptSecret(account.apiKeyCiphertext, encryptionKey);
              // O cliente pode já existir na Kapso, por exemplo depois de
              // "Liberar conta" ou de uma troca de número. Reaproveitar evita
              // o erro de cliente duplicado para a mesma empresa.
              const existing = await client.findCustomerByExternalId(apiKey, tenant.id);
              const customer =
                existing ??
                (await client.createCustomer(apiKey, {
                  name: tenant.name,
                  externalCustomerId: tenant.id,
                }));
              // O lock é por empresa: o vínculo persistido é o único cliente
              // possível e vence para não trocar o cliente da conta.
              customerId = (await creation.creation.complete(customer.id)) ?? customer.id;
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
     * Troca de número pelo dono: desconecta o número atual na Kapso e guarda a
     * Conta e o cliente Kapso para o número novo. O banco só muda depois do
     * sucesso da Kapso; sem número conectado, a troca é idempotente.
     */
    async disconnectNumber(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<OnboardingDisconnectResult> {
      const account = await database.readKapsoAccountForTenant(authSubject, tenantId, scope);
      if (!account) return { status: 'already_disconnected' };
      if (!account.phoneNumberId) return { status: 'already_disconnected' };

      try {
        await client.deletePhoneNumber(
          decryptSecret(account.apiKeyCiphertext, encryptionKey),
          account.phoneNumberId,
        );
      } catch (error) {
        if (error instanceof KapsoApiError) return { status: 'kapso_error' };
        throw error;
      }

      const result = await database.disconnectKapsoNumberForTenant(authSubject, tenantId, scope);
      if (result === 'not_found') return { status: 'forbidden' };
      if (result === 'disconnected') {
        // A troca não é queda: avisos abertos do número antigo (atenção ou
        // queda) param aqui, senão o lembrete de 24 h seguiria para sempre.
        await database.resolveConnectionAlerts(tenantId, new Date());
      }
      return { status: result };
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

      if (parsed.event !== 'whatsapp.phone_number.created') {
        if (
          !KAPSO_DOWN_EVENTS.has(parsed.event) &&
          !KAPSO_UP_EVENTS.has(parsed.event) &&
          !KAPSO_ATTENTION_EVENTS.has(parsed.event)
        ) {
          return { status: 'ignored' };
        }
        return handleLifecycleEvent(parsed, account);
      }

      // `created` mantém o caminho de hoje: vínculo e webhook do número.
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
        if (recorded.status === 'processed') {
          scheduleProbe(recorded.tenantId, parsed.phoneNumberId, parsed.projectId);
          return { status: 'processed' };
        }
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
