import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { BillingSubscriptionSummary, BillingTrial, createDatabase } from '@pulso/database';
import type { ActorScope } from '@pulso/database';
import { AmploPayError, type AmploPayClient, type AmploPayCustomer } from './amplopay-client.js';

type Database = ReturnType<typeof createDatabase>;

export type BillingConfig = {
  planId: string;
  amountCents: number;
  cardCheckoutEnabled: boolean;
  webOrigin: string;
  alertEmail: string;
  webhookToken: string;
  callbackUrl?: string;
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

const customerSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    email: z.string().trim().email().max(320),
    phone: z.string().trim().min(8).max(32),
    document: z.string().trim().min(11).max(20),
  })
  .strict();

export type BillingCustomerInput = z.infer<typeof customerSchema>;

const subscriptionSchema = z
  .object({
    id: z.string().min(1).optional(),
    identifier: z.string().min(1).optional(),
    currentPeriodEnd: z.string().datetime({ offset: true }).optional(),
    nextChargeAt: z.string().datetime({ offset: true }).optional(),
    periodEnd: z.string().datetime({ offset: true }).optional(),
    expiresAt: z.string().datetime({ offset: true }).optional(),
  })
  .passthrough()
  .optional();

export const amploPayWebhookSchema = z
  .object({
    event: z.string().min(1).max(120),
    token: z.string().min(1).max(512),
    id: z.string().min(1).optional(),
    eventId: z.string().min(1).optional(),
    client: z
      .object({ id: z.string().min(1).optional() })
      .passthrough()
      .optional(),
    transaction: z
      .object({
        id: z.string().min(1).optional(),
        identifier: z.string().min(1).optional(),
        status: z.string().optional(),
        payedAt: z.string().datetime({ offset: true }).optional(),
      })
      .passthrough()
      .optional(),
    subscription: subscriptionSchema,
  })
  .passthrough();

export type AmploPayWebhook = z.infer<typeof amploPayWebhookSchema>;

export function validAmploPayToken(expected: string, received: string): boolean {
  const expectedBytes = Buffer.from(expected, 'utf8');
  const receivedBytes = Buffer.from(received, 'utf8');
  return (
    expectedBytes.length === receivedBytes.length && timingSafeEqual(expectedBytes, receivedBytes)
  );
}

function addOneMonth(date: Date): Date {
  const next = new Date(date.getTime());
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

function payloadPeriodEnd(payload: AmploPayWebhook): Date | null {
  const value =
    payload.subscription?.currentPeriodEnd ??
    payload.subscription?.nextChargeAt ??
    payload.subscription?.periodEnd ??
    payload.subscription?.expiresAt;
  if (value) return new Date(value);
  if (
    (payload.event === 'SUBSCRIPTION_STARTED' ||
      payload.event === 'TRANSACTION_PAID' ||
      payload.event === 'SUBSCRIPTION_RENEWED') &&
    payload.transaction?.payedAt
  ) {
    return addOneMonth(new Date(payload.transaction.payedAt));
  }
  return null;
}

export function eventKeyFor(payload: AmploPayWebhook): string {
  const subscriptionId = payload.subscription?.id ?? null;
  const periodMarker =
    payload.subscription?.currentPeriodEnd ??
    payload.subscription?.nextChargeAt ??
    payload.subscription?.periodEnd ??
    payload.subscription?.expiresAt ??
    payload.transaction?.payedAt ??
    '';
  if (payload.eventId) return payload.eventId;
  if (payload.transaction?.id) return `${payload.event}:${payload.transaction.id}`;
  if (payload.id) return `${payload.event}:${payload.id}:${periodMarker}`;
  if (subscriptionId) return `${payload.event}:${subscriptionId}:${periodMarker}`;
  const withoutToken = Object.fromEntries(
    Object.entries(payload).filter(([key]) => key !== 'token'),
  );
  return `sha256:${createHash('sha256').update(JSON.stringify(withoutToken)).digest('hex')}`;
}

export function billingEffect(
  payload: AmploPayWebhook,
  now: Date,
): {
  targetStatus: 'active' | 'pending' | 'canceled' | null;
  periodEnd: Date | null;
} {
  switch (payload.event) {
    case 'SUBSCRIPTION_STARTED':
    case 'TRANSACTION_PAID':
    case 'SUBSCRIPTION_RENEWED':
      return {
        targetStatus: 'active',
        periodEnd: payloadPeriodEnd(payload) ?? addOneMonth(now),
      };
    case 'SUBSCRIPTION_RENEWAL_PENDING':
    case 'SUBSCRIPTION_EXPIRED':
      return { targetStatus: 'pending', periodEnd: null };
    case 'SUBSCRIPTION_CANCELED':
      return { targetStatus: 'canceled', periodEnd: null };
    default:
      return { targetStatus: null, periodEnd: null };
  }
}

export function parseBillingCustomer(input: unknown): BillingCustomerInput | null {
  const parsed = customerSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export function createBillingService(options: {
  database: Database;
  client: AmploPayClient | null;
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

  function customer(input: BillingCustomerInput): AmploPayCustomer {
    return input;
  }

  return {
    async getSubscription(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | {
          status: 'ok';
          subscription: BillingSubscriptionSummary | null;
          cardCheckoutAvailable: boolean;
          billingEnabled: boolean;
          trial: BillingTrialView;
        }
      | { status: 'forbidden' }
    > {
      const result = await database.getBillingSubscription(authSubject, tenantId, scope, clock());
      if (result.status === 'forbidden') return result;
      const access = await database.getBillingAccess(authSubject, tenantId, scope, clock());
      if (access.status === 'forbidden') return { status: 'forbidden' };
      return {
        ...result,
        cardCheckoutAvailable: billingEnabled && (config?.cardCheckoutEnabled ?? false),
        billingEnabled,
        trial: billingTrialView(access.trial),
      };
    },

    async createPixSubscription(
      authSubject: string,
      tenantId: string,
      input: BillingCustomerInput,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | {
          status: 'ok';
          subscription: BillingSubscriptionSummary;
          pix: { code: string; image: string | null };
        }
      | { status: 'forbidden' | 'conflict' | 'provider_error' | 'disabled' }
    > {
      if (!billingEnabled || !client || !config) return { status: 'disabled' };
      const current = await database.getBillingSubscription(authSubject, tenantId, scope, clock());
      if (current.status === 'forbidden') return { status: 'forbidden' };
      if (current.subscription && current.subscription.status !== 'canceled') {
        return { status: 'conflict' };
      }
      const providerIdentifier = randomUUID();
      let result;
      try {
        result = await client.createPixSubscription({
          identifier: providerIdentifier,
          amountCents: config.amountCents,
          planId: config.planId,
          customer: customer(input),
          ...(config.callbackUrl ? { callbackUrl: config.callbackUrl } : {}),
        });
      } catch (error) {
        if (error instanceof AmploPayError) return { status: 'provider_error' };
        throw error;
      }
      const created = await database.createBillingSubscription(
        authSubject,
        tenantId,
        {
          method: 'pix',
          planId: config.planId,
          amountCents: config.amountCents,
          providerIdentifier,
          externalSubscriptionId: result.externalSubscriptionId,
          externalCustomerId: result.externalCustomerId,
          pixCode: result.pixCode,
          pixImage: result.pixImage,
        },
        scope,
      );
      if (created.status !== 'ok') return { status: created.status };
      return {
        status: 'ok',
        subscription: created.subscription,
        pix: { code: result.pixCode, image: result.pixImage },
      };
    },

    async createCardCheckout(
      authSubject: string,
      tenantId: string,
      input: BillingCustomerInput,
      scope: ActorScope = 'TENANT',
    ): Promise<
      | { status: 'ok'; checkoutUrl: string }
      | { status: 'forbidden' | 'conflict' | 'provider_error' | 'not_available' | 'disabled' }
    > {
      if (!billingEnabled || !client || !config) return { status: 'disabled' };
      if (!config.cardCheckoutEnabled) return { status: 'not_available' };
      const current = await database.getBillingSubscription(authSubject, tenantId, scope, clock());
      if (current.status === 'forbidden') return { status: 'forbidden' };
      if (current.subscription && current.subscription.status !== 'canceled') {
        return { status: 'conflict' };
      }
      const providerIdentifier = randomUUID();
      const thankYouUrl = new URL(config.webOrigin);
      thankYouUrl.hash = 'configuracoes';
      const thankYouPage = thankYouUrl.toString();
      let result;
      try {
        result = await client.createCheckout({
          identifier: providerIdentifier,
          planId: config.planId,
          amountCents: config.amountCents,
          customer: customer(input),
          thankYouPage,
        });
      } catch (error) {
        if (error instanceof AmploPayError) return { status: 'provider_error' };
        throw error;
      }
      const created = await database.createBillingSubscription(
        authSubject,
        tenantId,
        {
          method: 'card',
          planId: config.planId,
          amountCents: config.amountCents,
          providerIdentifier,
          externalSubscriptionId: providerIdentifier,
          externalCustomerId: null,
          pixCode: null,
          pixImage: null,
        },
        scope,
      );
      if (created.status !== 'ok') return { status: created.status };
      return { status: 'ok', checkoutUrl: result.checkoutUrl };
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
      payload: AmploPayWebhook,
    ): Promise<{ status: 'processed' | 'duplicate' | 'ignored' | 'not_found'; tenantId?: string }> {
      if (!billingEnabled) return { status: 'ignored' };
      const now = clock();
      const effect = billingEffect(payload, now);
      if (effect.targetStatus === null) return { status: 'ignored' };
      const result = await database.applyBillingWebhookEvent({
        eventKey: eventKeyFor(payload),
        eventType: payload.event,
        providerSubscriptionId: payload.subscription?.id ?? null,
        providerCustomerId: payload.client?.id ?? null,
        providerIdentifier:
          payload.subscription?.identifier ?? payload.transaction?.identifier ?? null,
        targetStatus: effect.targetStatus,
        periodEnd: effect.periodEnd,
        now,
      });
      if (result.status === 'processed' && result.subscriptionStatus === 'canceled') {
        await release(result.tenantId);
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
