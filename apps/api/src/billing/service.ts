import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BillingSubscriptionSummary, BillingTrial, createDatabase } from '@pulso/database';
import type { ActorScope } from '@pulso/database';
import {
  snapshotFromSubscriptionObject,
  StripeBillingError,
  type StripeBillingClient,
  type StripeSubscriptionSnapshot,
  type StripeWebhookEventLike,
} from './stripe-client.js';

type Database = ReturnType<typeof createDatabase>;

export type BillingConfig = {
  planId: string;
  amountCents: number;
  priceId: string;
  /** Preço de inauguração do 1º mês; null quando a oferta está desligada. */
  intro?: { amountCents: number; couponId: string } | null;
  webOrigin: string;
  alertEmail: string;
  webhookSecret: string;
};

export type BillingTrialView = {
  startedAt: string | null;
  endsAt: string | null;
  active: boolean;
  expired: boolean;
  exempt: boolean;
};

export function billingTrialView(trial: BillingTrial): BillingTrialView {
  return {
    startedAt: trial.startedAt?.toISOString() ?? null,
    endsAt: trial.endsAt?.toISOString() ?? null,
    active: trial.active,
    expired: trial.expired,
    exempt: trial.exempt,
  };
}

export type BillingAlert = {
  to: string;
  tenantName: string;
  tenantId: string;
  periodEnd: Date | null;
  amountCents: number;
};

export type BillingAlertEmailSender = (message: BillingAlert) => Promise<void>;

export type KapsoReleaseResult =
  'released' | 'not_found' | 'conflict' | 'kapso_error' | 'not_configured';

// O painel envia nome/e-mail (telefone e documento são aceitos por
// compatibilidade, mas a Stripe só precisa de nome e e-mail para abrir a
// conta do cliente; o Pix Automático é autorizado no Checkout hospedado).
const customerSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    email: z.string().trim().email().max(320),
    phone: z.string().trim().min(8).max(32).optional(),
    document: z.string().trim().min(11).max(20).optional(),
    cpfCnpj: z.string().trim().min(11).max(20).optional(),
  })
  .strict()
  .transform((value) => ({
    name: value.name,
    email: value.email,
    phone: value.phone ?? '',
    document: value.document ?? value.cpfCnpj ?? '',
    cpfCnpj: value.cpfCnpj ?? value.document ?? '',
  }));

export type BillingCustomerInput = z.infer<typeof customerSchema>;

export function parseBillingCustomer(input: unknown): BillingCustomerInput | null {
  const parsed = customerSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

function stringId(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value && typeof value === 'object') {
    const id = (value as { id?: unknown }).id;
    return typeof id === 'string' && id.length > 0 ? id : null;
  }
  return null;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

function metadataTenantId(object: Record<string, unknown> | null): string | null {
  const metadata = recordOf(object?.metadata);
  const tenantId = metadata?.tenant_id;
  return typeof tenantId === 'string' && tenantId.length > 0 ? tenantId : null;
}

function invoicePeriodEnd(invoice: Record<string, unknown>): Date | null {
  const lines = recordOf(invoice.lines);
  const data = Array.isArray(lines?.data) ? lines.data : [];
  for (const line of data) {
    const period = recordOf(recordOf(line)?.period);
    const end = period?.end;
    if (typeof end === 'number' && Number.isFinite(end)) return new Date(end * 1000);
  }
  return null;
}

function methodFromInvoice(invoice: Record<string, unknown>): 'pix' | 'card' | null {
  const payments = recordOf(invoice.payments);
  const data = Array.isArray(payments?.data) ? payments.data : [];
  for (const entry of data) {
    const payment = recordOf(recordOf(entry)?.payment);
    const type = payment?.payment_method_type;
    if (type === 'pix' || type === 'card') return type;
  }
  const charge = recordOf(invoice.charge);
  const details = recordOf(charge?.payment_method_details);
  if (details?.type === 'pix' || details?.type === 'card') return details.type;
  return null;
}

type WebhookEffect = {
  targetStatus: 'active' | 'pending' | 'paused' | 'canceled';
  periodEnd: Date | null;
};

function effectFromSnapshot(snapshot: StripeSubscriptionSnapshot): WebhookEffect | null {
  switch (snapshot.status) {
    case 'active':
    case 'trialing':
      return { targetStatus: 'active', periodEnd: snapshot.currentPeriodEnd };
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
      return { targetStatus: 'pending', periodEnd: snapshot.currentPeriodEnd };
    case 'paused':
      return { targetStatus: 'paused', periodEnd: snapshot.currentPeriodEnd };
    case 'canceled':
    case 'incomplete_expired':
      return { targetStatus: 'canceled', periodEnd: snapshot.currentPeriodEnd };
    default:
      return null;
  }
}

export function createBillingService(options: {
  database: Database;
  client: StripeBillingClient | null;
  config: BillingConfig | null;
  billingEnabled: boolean;
  alertEmail: BillingAlertEmailSender | null;
  releaseKapsoAccount: (tenantId: string) => Promise<KapsoReleaseResult>;
  clock?: () => Date;
  logger?: { error(bindings: Record<string, unknown>, message?: string): void };
}) {
  const { database, client, config, billingEnabled, alertEmail, releaseKapsoAccount } = options;
  const clock = options.clock ?? (() => new Date());

  async function release(tenantId: string): Promise<void> {
    try {
      const result = await releaseKapsoAccount(tenantId);
      if (result === 'released' || result === 'not_found') {
        await database.markBillingKapsoReleased(tenantId, clock());
      }
    } catch (error) {
      // A conta continua pendente e o worker de tempo tenta de novo; o
      // cancelamento da assinatura não depende da liberação da Kapso.
      options.logger?.error(
        {
          event: 'billing_kapso_release_failed',
          tenantId,
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'billing kapso release failed',
      );
    }
  }

  function panelBaseUrl(): string {
    return (config?.webOrigin ?? '').replace(/\/$/, '');
  }

  function subscriptionTabUrl(query = ''): string {
    return `${panelBaseUrl()}/#perfil/assinatura${query}`;
  }

  /**
   * Relê a Subscription na Stripe: o estado derivado vem sempre do estado
   * atual no provedor, nunca da foto que um evento atrasado carrega.
   */
  async function retrieveSnapshot(
    subscriptionId: string | null,
  ): Promise<StripeSubscriptionSnapshot | null> {
    if (!subscriptionId || !client) return null;
    try {
      return await client.retrieveSubscription(subscriptionId);
    } catch (error) {
      if (error instanceof StripeBillingError) return null;
      throw error;
    }
  }

  /**
   * O objeto Mandate não tem Customer: a empresa do mandato revogado vem
   * do Customer do PaymentMethod dele.
   */
  async function retrievePaymentMethodCustomer(paymentMethodId: string): Promise<string | null> {
    if (!client) return null;
    try {
      return (await client.retrievePaymentMethod(paymentMethodId)).customerId;
    } catch (error) {
      if (error instanceof StripeBillingError) return null;
      throw error;
    }
  }

  /**
   * Segunda assinatura viva do mesmo Customer (duas sessões concluídas):
   * a acompanhada continua valendo, a extra é cancelada já na Stripe e a
   * plataforma é alertada — uma empresa nunca paga duas assinaturas.
   */
  async function cancelExtraSubscription(input: {
    tenantId: string;
    trackedSubscriptionId: string;
    extraSubscriptionId: string;
  }): Promise<void> {
    if (!client || !config) return;
    try {
      await client.cancelSubscription(input.extraSubscriptionId);
    } catch (error) {
      options.logger?.error(
        {
          event: 'billing_duplicate_subscription_cancel_failed',
          tenantId: input.tenantId,
          trackedSubscriptionId: input.trackedSubscriptionId,
          extraSubscriptionId: input.extraSubscriptionId,
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'billing duplicate subscription cancel failed',
      );
      return;
    }
    options.logger?.error(
      {
        event: 'billing_duplicate_subscription_canceled',
        tenantId: input.tenantId,
        trackedSubscriptionId: input.trackedSubscriptionId,
        extraSubscriptionId: input.extraSubscriptionId,
      },
      'billing duplicate subscription canceled',
    );
    if (!alertEmail) return;
    try {
      await alertEmail({
        to: config.alertEmail,
        tenantName: input.tenantId,
        tenantId: input.tenantId,
        periodEnd: null,
        amountCents: config.amountCents,
      });
    } catch (error) {
      options.logger?.error(
        {
          event: 'billing_duplicate_subscription_alert_failed',
          tenantId: input.tenantId,
          extraSubscriptionId: input.extraSubscriptionId,
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'billing duplicate subscription alert failed',
      );
    }
  }

  return {
    verifyWebhookSignature(rawBody: Buffer | string, signature: string): StripeWebhookEventLike {
      if (!client) throw new StripeBillingError('provider_error');
      return client.constructWebhookEvent(rawBody, signature);
    },

    async getSubscription(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | {
          status: 'ok';
          subscription: BillingSubscriptionSummary | null;
          cardCheckoutAvailable: boolean;
          checkoutAvailable: boolean;
          billingEnabled: boolean;
          trial: BillingTrialView;
          introOffer: { introCents: number; planCents: number } | null;
        }
      | { status: 'forbidden' }
    > {
      const result = await database.getBillingSubscription(authSubject, tenantId, scope, clock());
      if (result.status === 'forbidden') return result;
      const access = await database.getBillingAccess(authSubject, tenantId, scope, clock());
      if (access.status === 'forbidden') return { status: 'forbidden' };
      const checkoutAvailable = billingEnabled && client !== null && config !== null;
      const neverPaid =
        !result.subscription ||
        (result.subscription.method === null && result.subscription.currentPeriodEnd === null);
      return {
        ...result,
        // Mantido para o painel atual; `checkoutAvailable` é o nome novo.
        cardCheckoutAvailable: checkoutAvailable,
        checkoutAvailable,
        billingEnabled,
        trial: billingTrialView(access.trial),
        introOffer:
          checkoutAvailable && config?.intro && neverPaid
            ? { introCents: config.intro.amountCents, planCents: config.amountCents }
            : null,
      };
    },

    async createCheckout(
      authSubject: string,
      tenantId: string,
      input: BillingCustomerInput,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | { status: 'ok'; checkoutUrl: string; subscription: BillingSubscriptionSummary }
      | { status: 'forbidden' | 'conflict' | 'provider_error' | 'disabled' }
    > {
      if (!billingEnabled || !client || !config) return { status: 'disabled' };
      const current = await database.getBillingSubscription(authSubject, tenantId, scope, clock());
      if (current.status === 'forbidden') return { status: 'forbidden' };
      const existing = current.subscription;
      // Checkout abandonado: linha pendente que nunca teve pagamento (sem
      // meio e sem fim de período) não trava uma nova tentativa. Ativa,
      // pausada ou pendente com histórico de pagamento segue em conflito.
      const abandoned =
        existing?.status === 'pending' &&
        existing.method === null &&
        existing.currentPeriodEnd === null;
      if (existing && existing.status !== 'canceled' && !abandoned) {
        return { status: 'conflict' };
      }
      let customerId = existing?.externalCustomerId ?? null;
      const previousSessionId = abandoned ? (existing?.checkoutSessionId ?? null) : null;
      try {
        if (!customerId) {
          const customer = await client.createCustomer({
            name: input.name,
            email: input.email,
            ...(input.phone ? { phone: input.phone } : {}),
            tenantId,
          });
          customerId = customer.id;
        }
        if (previousSessionId) {
          // A sessão anterior em aberto é expirada antes de criar outra:
          // duas sessões concluídas gerariam duas assinaturas cobrando.
          const expired = await client.expireCheckoutSession(previousSessionId);
          if (expired === 'already_completed') {
            // O cliente concluiu a sessão anterior: nenhuma sessão nova;
            // a assinatura dela é o estado que vale (o webhook sincroniza).
            options.logger?.error(
              {
                event: 'billing_checkout_session_already_completed',
                tenantId,
                checkoutSessionId: previousSessionId,
              },
              'billing checkout retry found a completed session',
            );
            const reread = await database.getBillingSubscription(
              authSubject,
              tenantId,
              scope,
              clock(),
            );
            if (reread.status === 'forbidden') return { status: 'forbidden' };
            return { status: 'conflict' };
          }
        }
        // O preço de inauguração vale uma vez por empresa: quem já assinou e
        // cancelou volta pelo preço cheio.
        const introCoupon =
          config.intro &&
          !(existing?.externalCustomerId && (await client.hasStartedSubscription(customerId)))
            ? config.intro.couponId
            : null;
        // Cartão e Pix Automático são digitados/autorizados só no Checkout
        // hospedado da Stripe; a Pulso nunca recebe número de cartão.
        const session = await client.createCheckoutSession({
          customerId,
          priceId: config.priceId,
          amountCents: config.amountCents,
          couponId: introCoupon,
          tenantId,
          successUrl: subscriptionTabUrl('?checkout=success'),
          cancelUrl: subscriptionTabUrl('?checkout=cancelled'),
        });
        if (abandoned) {
          // A linha antiga nunca foi paga: encerra a assinatura incompleta
          // anterior na Stripe (melhor esforço) e libera a linha local para
          // o novo cadastro, que só substitui linha cancelada.
          try {
            const requested = await database.requestBillingCancellation(
              authSubject,
              tenantId,
              scope,
              clock(),
            );
            if (
              requested.status === 'ok' &&
              requested.provider === 'stripe' &&
              requested.externalSubscriptionId &&
              requested.externalSubscriptionId !== session.subscriptionId
            ) {
              await client.cancelSubscriptionAtPeriodEnd(requested.externalSubscriptionId);
            }
          } catch (error) {
            options.logger?.error(
              {
                event: 'billing_abandoned_subscription_cancel_failed',
                tenantId,
                reason: error instanceof Error ? error.message : 'unknown error',
              },
              'billing abandoned subscription cancel failed',
            );
          }
          await database.applyBillingWebhookEvent({
            eventKey: `checkout-retry:${randomUUID()}`,
            eventType: 'checkout.session.created',
            provider: 'stripe',
            providerSubscriptionId: null,
            providerCustomerId: customerId,
            providerIdentifier: null,
            targetStatus: 'canceled',
            periodEnd: null,
            now: clock(),
            expectedTenantId: tenantId,
            externalSubscriptionId: null,
            externalCustomerId: customerId,
          });
        }
        const created = await database.createBillingSubscription(
          authSubject,
          tenantId,
          {
            method: null,
            planId: config.planId,
            amountCents: config.amountCents,
            provider: 'stripe',
            providerIdentifier: randomUUID(),
            externalSubscriptionId: session.subscriptionId,
            externalCustomerId: session.customerId ?? customerId,
            checkoutSessionId: session.id,
          },
          scope,
        );
        if (created.status !== 'ok') {
          // Assinatura criada na Stripe sem linha no banco cobraria o
          // cliente sem registro nosso: desfaz no provedor.
          if (session.subscriptionId) {
            try {
              await client.cancelSubscriptionAtPeriodEnd(session.subscriptionId);
            } catch (error) {
              options.logger?.error(
                {
                  event: 'billing_orphan_subscription_cancel_failed',
                  tenantId,
                  externalSubscriptionId: session.subscriptionId,
                  reason: error instanceof Error ? error.message : 'unknown error',
                },
                'billing orphan subscription cancel failed',
              );
            }
          }
          return { status: created.status };
        }
        return { status: 'ok', checkoutUrl: session.url, subscription: created.subscription };
      } catch (error) {
        if (error instanceof StripeBillingError) return { status: 'provider_error' };
        throw error;
      }
    },

    async createPortalSession(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | { status: 'ok'; portalUrl: string }
      | { status: 'forbidden' }
      | { status: 'not_found' }
      | { status: 'provider_error' }
      | { status: 'disabled' }
    > {
      if (!billingEnabled || !client || !config) return { status: 'disabled' };
      const current = await database.getBillingSubscription(authSubject, tenantId, scope, clock());
      if (current.status === 'forbidden') return { status: 'forbidden' };
      const customerId = current.subscription?.externalCustomerId;
      if (!current.subscription || !customerId) return { status: 'not_found' };
      try {
        const session = await client.createPortalSession({
          customerId,
          returnUrl: subscriptionTabUrl(),
        });
        return { status: 'ok', portalUrl: session.url };
      } catch (error) {
        if (error instanceof StripeBillingError) return { status: 'provider_error' };
        throw error;
      }
    },

    async cancel(
      authSubject: string,
      tenantId: string,
      tenantName: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | { status: 'ok'; subscription: BillingSubscriptionSummary }
      | { status: 'forbidden' }
      | { status: 'not_found' }
      | { status: 'alert_unavailable' }
      | { status: 'provider_error' }
      | { status: 'disabled' }
    > {
      if (!billingEnabled) return { status: 'disabled' };
      const requested = await database.requestBillingCancellation(
        authSubject,
        tenantId,
        scope,
        clock(),
      );
      if (requested.status === 'forbidden') return { status: 'forbidden' };
      if (requested.status === 'not_found') return { status: 'not_found' };
      // A assinatura na Stripe é cancelada ao fim do período pela API antes
      // do alerta; se a API falhar, a intenção já ficou no banco e a nova
      // tentativa repete a chamada antes de enviar o alerta.
      if (
        requested.provider === 'stripe' &&
        requested.externalSubscriptionId &&
        requested.subscription.status !== 'canceled'
      ) {
        if (!client) return { status: 'provider_error' };
        try {
          await client.cancelSubscriptionAtPeriodEnd(requested.externalSubscriptionId);
        } catch (error) {
          if (error instanceof StripeBillingError) return { status: 'provider_error' };
          throw error;
        }
      }
      if (!requested.alertPending) return { status: 'ok', subscription: requested.subscription };
      if (!alertEmail || !config) return { status: 'alert_unavailable' };
      const claimed = await database.claimBillingCancelAlert(tenantId, clock());
      if (!claimed) return { status: 'ok', subscription: requested.subscription };
      try {
        await alertEmail({
          to: config.alertEmail,
          tenantName,
          tenantId,
          periodEnd: requested.subscription.currentPeriodEnd,
          amountCents: requested.subscription.amountCents,
        });
      } catch (error) {
        await database.clearBillingCancelAlert(tenantId);
        throw error;
      }
      return { status: 'ok', subscription: requested.subscription };
    },

    async handleWebhook(
      event: StripeWebhookEventLike,
    ): Promise<{ status: 'processed' | 'duplicate' | 'ignored' | 'not_found'; tenantId?: string }> {
      if (!billingEnabled) return { status: 'ignored' };
      const object = event.data.object;
      let subscriptionId: string | null = null;
      let customerId: string | null;
      let tenantHint: string | null = null;
      let method: 'pix' | 'card' | null = null;
      let snapshot: StripeSubscriptionSnapshot | null = null;
      let effect: WebhookEffect | null;

      switch (event.type) {
        case 'checkout.session.completed': {
          subscriptionId = stringId(object.subscription);
          customerId = stringId(object.customer);
          tenantHint =
            metadataTenantId(object) ??
            (typeof object.client_reference_id === 'string' ? object.client_reference_id : null);
          snapshot = await retrieveSnapshot(subscriptionId);
          tenantHint ??= snapshot?.metadataTenantId ?? null;
          effect =
            (snapshot ? effectFromSnapshot(snapshot) : null) ??
            (object.payment_status === 'paid'
              ? { targetStatus: 'active', periodEnd: snapshot?.currentPeriodEnd ?? null }
              : { targetStatus: 'pending', periodEnd: snapshot?.currentPeriodEnd ?? null });
          break;
        }
        case 'invoice.paid': {
          subscriptionId = stringId(object.subscription);
          customerId = stringId(object.customer);
          method = methodFromInvoice(object);
          snapshot = await retrieveSnapshot(subscriptionId);
          tenantHint =
            snapshot?.metadataTenantId ??
            metadataTenantId(recordOf(recordOf(object.parent)?.subscription_details));
          effect =
            snapshot?.status === 'canceled' || snapshot?.status === 'incomplete_expired'
              ? { targetStatus: 'canceled', periodEnd: snapshot.currentPeriodEnd }
              : {
                  targetStatus: 'active',
                  periodEnd: snapshot?.currentPeriodEnd ?? invoicePeriodEnd(object),
                };
          break;
        }
        case 'invoice.payment_failed': {
          subscriptionId = stringId(object.subscription);
          customerId = stringId(object.customer);
          snapshot = await retrieveSnapshot(subscriptionId);
          tenantHint = snapshot?.metadataTenantId ?? null;
          effect =
            snapshot?.status === 'canceled' || snapshot?.status === 'incomplete_expired'
              ? { targetStatus: 'canceled', periodEnd: snapshot.currentPeriodEnd }
              : { targetStatus: 'pending', periodEnd: snapshot?.currentPeriodEnd ?? null };
          break;
        }
        case 'customer.subscription.updated':
        case 'customer.subscription.deleted': {
          subscriptionId = stringId(object.id);
          customerId = stringId(object.customer);
          const payloadSnapshot = snapshotFromSubscriptionObject(object);
          snapshot = (await retrieveSnapshot(subscriptionId)) ?? payloadSnapshot;
          tenantHint = snapshot?.metadataTenantId ?? metadataTenantId(object);
          effect =
            event.type === 'customer.subscription.deleted'
              ? { targetStatus: 'canceled', periodEnd: snapshot?.currentPeriodEnd ?? null }
              : snapshot
                ? effectFromSnapshot(snapshot)
                : null;
          break;
        }
        case 'mandate.updated': {
          // Mandato revogado do Pix Automático: o meio de pagamento se
          // perdeu e a assinatura volta ao estado pendente. O objeto
          // Mandate não traz Customer; a empresa é resolvida pelo Customer
          // do PaymentMethod do mandato. Sem resolver, ignora.
          if (object.status === 'active') return { status: 'ignored' };
          customerId = stringId(object.customer);
          if (!customerId) {
            const paymentMethodId = stringId(object.payment_method);
            if (paymentMethodId) {
              customerId = await retrievePaymentMethodCustomer(paymentMethodId);
            }
          }
          if (!customerId) return { status: 'ignored' };
          effect = { targetStatus: 'pending', periodEnd: null };
          break;
        }
        default:
          return { status: 'ignored' };
      }

      if (!effect?.targetStatus) return { status: 'ignored' };
      // A empresa é ligada só pelos identificadores guardados no cadastro;
      // o tenant do metadata só confere (divergência é ignorada no banco).
      const result = await database.applyBillingWebhookEvent({
        eventKey: event.id,
        eventType: event.type,
        provider: 'stripe',
        providerSubscriptionId: subscriptionId,
        providerCustomerId: customerId,
        providerIdentifier: null,
        targetStatus: effect.targetStatus,
        periodEnd: effect.periodEnd,
        now: clock(),
        expectedTenantId: tenantHint,
        externalSubscriptionId: subscriptionId ?? snapshot?.id ?? null,
        externalCustomerId: customerId ?? snapshot?.customerId ?? null,
        method,
        ...(snapshot ? { cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd } : {}),
      });
      if (result.status === 'processed' && result.subscriptionStatus === 'canceled') {
        await release(result.tenantId);
      }
      if (
        result.status === 'ignored' &&
        'extraSubscriptionId' in result &&
        snapshot?.status !== 'canceled' &&
        snapshot?.status !== 'incomplete_expired'
      ) {
        await cancelExtraSubscription({
          tenantId: result.tenantId,
          trackedSubscriptionId: result.trackedSubscriptionId,
          extraSubscriptionId: result.extraSubscriptionId,
        });
      }
      return result.status === 'processed'
        ? { status: 'processed', tenantId: result.tenantId }
        : { status: result.status };
    },

    async runLifecycle(): Promise<number> {
      const now = clock();
      const transitions = await database.runBillingLifecycle(now);
      const pendingRelease = await database.listBillingSubscriptionsPendingKapsoRelease();
      for (const tenantId of pendingRelease) {
        await release(tenantId);
      }
      return transitions.length;
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
