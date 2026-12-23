import Stripe from 'stripe';

/** Versão de API que o SDK 23.x publica; inclui o Pix Automático (dahlia+). */
export const STRIPE_API_VERSION = '2026-11-18.endive';

export class StripeBillingError extends Error {
  constructor(readonly kind: 'invalid_signature' | 'provider_error') {
    super(kind === 'invalid_signature' ? 'stripe_invalid_signature' : 'stripe_provider_error');
    this.name = 'StripeBillingError';
  }
}

export type StripeSubscriptionSnapshot = {
  id: string;
  customerId: string | null;
  status: string;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  metadataTenantId: string | null;
};

export type StripeWebhookEventLike = {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
};

export type StripeBillingClient = {
  createCustomer(input: {
    name: string;
    email: string;
    phone?: string;
    tenantId: string;
  }): Promise<{ id: string }>;
  createCheckoutSession(input: {
    customerId: string;
    priceId: string;
    amountCents: number;
    /** Cupom do preço de inauguração: vale só na primeira fatura. */
    couponId: string | null;
    tenantId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<{
    id: string;
    url: string;
    subscriptionId: string | null;
    customerId: string | null;
  }>;
  createPortalSession(input: {
    customerId: string;
    returnUrl: string;
  }): Promise<{ id: string; url: string }>;
  retrieveSubscription(subscriptionId: string): Promise<StripeSubscriptionSnapshot>;
  /** O cliente já teve assinatura que passou do primeiro pagamento? */
  hasStartedSubscription(customerId: string): Promise<boolean>;
  /**
   * Expira a sessão de Checkout em aberto antes de criar outra. Se a sessão
   * já concluiu, quem chamou não cria sessão nova: a assinatura dela é a
   * que vale e chega pelo webhook.
   */
  expireCheckoutSession(sessionId: string): Promise<'expired' | 'already_completed'>;
  cancelSubscriptionAtPeriodEnd(subscriptionId: string): Promise<void>;
  /** Cancela já (sem esperar o período): usado só na assinatura extra duplicada. */
  cancelSubscription(subscriptionId: string): Promise<void>;
  retrievePaymentMethod(
    paymentMethodId: string,
  ): Promise<{ id: string; customerId: string | null }>;
  constructWebhookEvent(rawBody: Buffer | string, signature: string): StripeWebhookEventLike;
};

function stringId(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value && typeof value === 'object') {
    const id = (value as { id?: unknown }).id;
    return typeof id === 'string' && id.length > 0 ? id : null;
  }
  return null;
}

/**
 * Normaliza um objeto Subscription da Stripe (lido pela API ou vindo num
 * evento). Na API atual o fim do período vive em cada item da assinatura.
 */
export function snapshotFromSubscriptionObject(
  object: Record<string, unknown>,
): StripeSubscriptionSnapshot | null {
  const id = stringId(object.id);
  if (!id) return null;
  let currentPeriodEnd: Date | null = null;
  const items = object.items as { data?: Array<Record<string, unknown>> } | undefined;
  for (const item of items?.data ?? []) {
    const end = item.current_period_end;
    if (typeof end === 'number' && Number.isFinite(end)) {
      const date = new Date(end * 1000);
      if (!currentPeriodEnd || date > currentPeriodEnd) currentPeriodEnd = date;
    }
  }
  const metadata = object.metadata as Record<string, unknown> | undefined;
  return {
    id,
    customerId: stringId(object.customer),
    status: typeof object.status === 'string' ? object.status : '',
    currentPeriodEnd,
    cancelAtPeriodEnd: object.cancel_at_period_end === true,
    metadataTenantId:
      typeof metadata?.tenant_id === 'string' && metadata.tenant_id.length > 0
        ? metadata.tenant_id
        : null,
  };
}

export function createStripeBillingClient(
  stripe: Stripe,
  webhookSecret: string,
): StripeBillingClient {
  async function providerCall<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof StripeBillingError) throw error;
      throw new StripeBillingError('provider_error');
    }
  }

  return {
    async createCustomer(input) {
      const customer = await providerCall(() =>
        stripe.customers.create({
          name: input.name,
          email: input.email,
          ...(input.phone ? { phone: input.phone } : {}),
          metadata: { tenant_id: input.tenantId },
        }),
      );
      return { id: customer.id };
    },

    async createCheckoutSession(input) {
      const session = await providerCall(() =>
        stripe.checkout.sessions.create({
          mode: 'subscription',
          customer: input.customerId,
          line_items: [{ price: input.priceId, quantity: 1 }],
          ...(input.couponId ? { discounts: [{ coupon: input.couponId }] } : {}),
          allowed_payment_method_types: ['card', 'pix'],
          // Em modo subscription a Stripe recusa `amount_type`: o mandato herda o
          // valor fixo da assinatura (verificado em produção em 16/12/2026).
          // `amount` é o teto mensal, então cobre o 1º mês mais barato.
          payment_method_options: {
            pix: {
              mandate_options: {
                amount: input.amountCents,
                payment_schedule: 'monthly',
              },
            },
          },
          subscription_data: { metadata: { tenant_id: input.tenantId } },
          metadata: { tenant_id: input.tenantId },
          client_reference_id: input.tenantId,
          success_url: input.successUrl,
          cancel_url: input.cancelUrl,
        }),
      );
      if (!session.url) throw new StripeBillingError('provider_error');
      return {
        id: session.id,
        url: session.url,
        subscriptionId: stringId(session.subscription),
        customerId: stringId(session.customer),
      };
    },

    async createPortalSession(input) {
      const session = await providerCall(() =>
        stripe.billingPortal.sessions.create({
          customer: input.customerId,
          return_url: input.returnUrl,
        }),
      );
      return { id: session.id, url: session.url };
    },

    async retrieveSubscription(subscriptionId) {
      const subscription = await providerCall(() => stripe.subscriptions.retrieve(subscriptionId));
      const snapshot = snapshotFromSubscriptionObject(
        subscription as unknown as Record<string, unknown>,
      );
      if (!snapshot) throw new StripeBillingError('provider_error');
      return snapshot;
    },

    async hasStartedSubscription(customerId) {
      const subscriptions = await providerCall(() =>
        stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 }),
      );
      return subscriptions.data.some(
        (subscription) =>
          subscription.status !== 'incomplete' && subscription.status !== 'incomplete_expired',
      );
    },

    async cancelSubscriptionAtPeriodEnd(subscriptionId) {
      await providerCall(() =>
        stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: true }),
      );
    },

    async expireCheckoutSession(sessionId) {
      const session = await providerCall(() => stripe.checkout.sessions.retrieve(sessionId));
      if (session.status === 'complete') return 'already_completed';
      if (session.status === 'expired') return 'expired';
      try {
        await stripe.checkout.sessions.expire(sessionId);
      } catch (error) {
        // Corrida: a sessão concluiu entre a leitura e a expiração.
        const message = error instanceof Error ? error.message : '';
        if (/already completed/i.test(message)) return 'already_completed';
        throw new StripeBillingError('provider_error');
      }
      return 'expired';
    },

    async cancelSubscription(subscriptionId) {
      await providerCall(() => stripe.subscriptions.cancel(subscriptionId));
    },

    async retrievePaymentMethod(paymentMethodId) {
      const paymentMethod = await providerCall(() =>
        stripe.paymentMethods.retrieve(paymentMethodId),
      );
      return { id: paymentMethod.id, customerId: stringId(paymentMethod.customer) };
    },

    constructWebhookEvent(rawBody, signature) {
      try {
        const event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
        return event as unknown as StripeWebhookEventLike;
      } catch {
        throw new StripeBillingError('invalid_signature');
      }
    },
  };
}

export function createStripeClient(options: { secretKey: string; webhookSecret: string }) {
  const stripe = new Stripe(options.secretKey, { apiVersion: STRIPE_API_VERSION });
  return createStripeBillingClient(stripe, options.webhookSecret);
}
