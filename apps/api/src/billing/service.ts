import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { BillingSubscriptionSummary, BillingTrial, createDatabase } from '@pulso/database';
import type { ActorScope } from '@pulso/database';
import { AsaasError, type AsaasClient, type AsaasCustomer } from './asaas-client.js';

type Database = ReturnType<typeof createDatabase>;

export type BillingConfig = {
  planId: string;
  amountCents: number;
  cardCheckoutEnabled: boolean;
  webOrigin: string;
  alertEmail: string;
  webhookToken: string;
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

// O painel envia `document`; `cpfCnpj` é aceito como nome direto do campo do
// Asaas. Um dos dois é obrigatório e o outro é preenchido a partir dele.
const customerSchema = z
  .object({
    name: z.string().trim().min(2).max(160),
    email: z.string().trim().email().max(320),
    phone: z.string().trim().min(8).max(32),
    document: z.string().trim().min(11).max(20).optional(),
    cpfCnpj: z.string().trim().min(11).max(20).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.document ?? value.cpfCnpj), {
    message: 'document or cpfCnpj is required',
  })
  .transform((value) => ({
    name: value.name,
    email: value.email,
    phone: value.phone,
    document: value.document ?? value.cpfCnpj!,
    cpfCnpj: value.cpfCnpj ?? value.document!,
  }));

export type BillingCustomerInput = z.infer<typeof customerSchema>;

// Campos que o Asaas pode mandar como null (ex.: externalReference de uma
// cobrança avulsa) são nullish: null nunca derruba o parse do evento.
const asaasPaymentSchema = z
  .object({
    id: z.string().min(1).optional(),
    subscription: z.string().min(1).nullish(),
    externalReference: z.string().min(1).nullish(),
    dueDate: z.string().min(1).nullish(),
    paymentDate: z.string().min(1).nullish(),
    clientPaymentDate: z.string().min(1).nullish(),
    confirmedDate: z.string().min(1).nullish(),
  })
  .passthrough()
  .optional();

const asaasSubscriptionSchema = z
  .object({
    id: z.string().min(1).optional(),
    externalReference: z.string().min(1).nullish(),
    nextDueDate: z.string().min(1).nullish(),
  })
  .passthrough()
  .optional();

export const asaasWebhookSchema = z
  .object({
    id: z.string().min(1).optional(),
    event: z.string().min(1).max(120),
    payment: asaasPaymentSchema,
    subscription: asaasSubscriptionSchema,
  })
  .passthrough();

export type AsaasWebhook = z.infer<typeof asaasWebhookSchema>;

export function validAsaasToken(expected: string, received: string): boolean {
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

/** O Asaas mistura `YYYY-MM-DD`, `YYYY-MM-DD HH:mm:ss` e ISO com offset. */
function parseAsaasDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T00:00:00.000Z`
    : value.includes('T')
      ? value
      : `${value.replace(' ', 'T')}.000Z`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function payloadPeriodEnd(payload: AsaasWebhook): Date | null {
  const dueDate = parseAsaasDate(payload.payment?.dueDate);
  if (dueDate) return addOneMonth(dueDate);
  const paidAt =
    parseAsaasDate(payload.payment?.paymentDate) ??
    parseAsaasDate(payload.payment?.confirmedDate) ??
    parseAsaasDate(payload.payment?.clientPaymentDate);
  if (paidAt) return addOneMonth(paidAt);
  const nextDue = parseAsaasDate(payload.subscription?.nextDueDate);
  return nextDue ? addOneMonth(nextDue) : null;
}

export function eventKeyFor(payload: AsaasWebhook): string {
  if (payload.id) return payload.id;
  if (payload.payment?.id) return `${payload.event}:${payload.payment.id}`;
  const subscriptionId = payload.subscription?.id ?? payload.payment?.subscription ?? null;
  const periodMarker = payload.payment?.dueDate ?? payload.subscription?.nextDueDate ?? '';
  if (subscriptionId) return `${payload.event}:${subscriptionId}:${periodMarker}`;
  return `sha256:${createHash('sha256').update(JSON.stringify(payload)).digest('hex')}`;
}

export function billingEffect(
  payload: AsaasWebhook,
  now: Date,
): {
  targetStatus: 'active' | 'pending' | 'canceled' | null;
  periodEnd: Date | null;
} {
  switch (payload.event) {
    case 'PAYMENT_RECEIVED':
    case 'PAYMENT_CONFIRMED':
      return {
        targetStatus: 'active',
        periodEnd: payloadPeriodEnd(payload) ?? addOneMonth(now),
      };
    case 'PAYMENT_OVERDUE':
      return { targetStatus: 'pending', periodEnd: null };
    case 'SUBSCRIPTION_DELETED':
    case 'SUBSCRIPTION_INACTIVATED':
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
  client: AsaasClient | null;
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

  function customer(input: BillingCustomerInput): AsaasCustomer {
    return {
      name: input.name,
      email: input.email,
      phone: input.phone,
      cpfCnpj: input.cpfCnpj,
    };
  }

  function nextDueDate(): string {
    return clock().toISOString().slice(0, 10);
  }

  /**
   * Uma assinatura criada no Asaas sem linha no banco cobraria o cliente sem
   * registro nosso. Quando o cadastro falha (corrida entre duas abas, troca de
   * papel), a assinatura recém-criada é desfeita no provedor.
   */
  async function discardProviderSubscription(
    provider: AsaasClient,
    externalSubscriptionId: string,
    tenantId: string,
  ): Promise<void> {
    try {
      await provider.cancelSubscription(externalSubscriptionId);
    } catch (error) {
      options.logger?.error(
        {
          event: 'billing_orphan_subscription_cancel_failed',
          tenantId,
          externalSubscriptionId,
          reason: error instanceof Error ? error.message : 'unknown error',
        },
        'billing orphan subscription cancel failed',
      );
    }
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
          customer: customer(input),
          nextDueDate: nextDueDate(),
        });
      } catch (error) {
        if (error instanceof AsaasError) return { status: 'provider_error' };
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
      if (created.status !== 'ok') {
        await discardProviderSubscription(client, result.externalSubscriptionId, tenantId);
        return { status: created.status };
      }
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
      let result;
      try {
        // O cartão é digitado só na página hospedada do Asaas (invoiceUrl);
        // a Pulso nunca recebe número de cartão.
        result = await client.createCardSubscription({
          identifier: providerIdentifier,
          amountCents: config.amountCents,
          customer: customer(input),
          nextDueDate: nextDueDate(),
        });
      } catch (error) {
        if (error instanceof AsaasError) return { status: 'provider_error' };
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
          externalSubscriptionId: result.externalSubscriptionId,
          externalCustomerId: result.externalCustomerId,
          pixCode: null,
          pixImage: null,
        },
        scope,
      );
      if (created.status !== 'ok') {
        await discardProviderSubscription(client, result.externalSubscriptionId, tenantId);
        return { status: created.status };
      }
      return { status: 'ok', checkoutUrl: result.invoiceUrl };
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
      // Assinatura do Asaas é cancelada pela API antes do alerta; se a API
      // falhar, a intenção já ficou no banco e a nova tentativa repete a
      // chamada (DELETE é repetível) antes de enviar o alerta.
      if (
        requested.provider === 'asaas' &&
        requested.externalSubscriptionId &&
        requested.subscription.status !== 'canceled'
      ) {
        if (!client) return { status: 'provider_error' };
        try {
          await client.cancelSubscription(requested.externalSubscriptionId);
        } catch (error) {
          if (error instanceof AsaasError) return { status: 'provider_error' };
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
      payload: AsaasWebhook,
    ): Promise<{ status: 'processed' | 'duplicate' | 'ignored' | 'not_found'; tenantId?: string }> {
      if (!billingEnabled) return { status: 'ignored' };
      const now = clock();
      const effect = billingEffect(payload, now);
      if (effect.targetStatus === null) return { status: 'ignored' };
      // A empresa é ligada só pelo id da assinatura ou pelo externalReference
      // guardados no cadastro (provider_identifier). O customer id nunca é
      // usado como chave: o mesmo pagador pode atender mais de uma empresa.
      const result = await database.applyBillingWebhookEvent({
        eventKey: eventKeyFor(payload),
        eventType: payload.event,
        provider: 'asaas',
        providerSubscriptionId: payload.subscription?.id ?? payload.payment?.subscription ?? null,
        providerCustomerId: null,
        providerIdentifier:
          payload.subscription?.externalReference ?? payload.payment?.externalReference ?? null,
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
