import { Pool } from 'pg';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { BillingAlert } from '../src/billing/service.js';
import { createStripeBillingClient } from '../src/billing/stripe-client.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'c4300000-0000-4000-8000-000000000001';
const tenantB = 'c4300000-0000-4000-8000-000000000002';
const secretKey = 'sk_test_fake_secret_key';
const webhookSecret = 'whsec_fake_webhook_secret';
const billingConfig = {
  planId: 'plano-mensal-pulso',
  amountCents: 19700,
  priceId: 'price_fake_plano_mensal',
  webOrigin: 'http://127.0.0.1:5173',
  alertEmail: 'plataforma@example.test',
  webhookSecret,
};

function subscriptionObject(input: {
  id: string;
  customerId: string;
  status: string;
  periodEnd: Date;
  tenantId: string;
  cancelAtPeriodEnd?: boolean | undefined;
}) {
  return {
    id: input.id,
    object: 'subscription',
    customer: input.customerId,
    status: input.status,
    cancel_at_period_end: input.cancelAtPeriodEnd ?? false,
    metadata: { tenant_id: input.tenantId },
    items: {
      object: 'list',
      data: [
        {
          id: `si_${input.id}`,
          current_period_end: Math.floor(input.periodEnd.getTime() / 1000),
        },
      ],
    },
  };
}

function createFakeStripeSdk() {
  const subscriptions = new Map<string, Record<string, unknown>>();
  const paymentMethods = new Map<string, string>();
  const paymentMethodLookups: string[] = [];
  const canceledSubscriptions: string[] = [];
  const real = new Stripe(secretKey);
  const sdk = {
    customers: { create: async () => ({ id: 'cus_fake' }) },
    paymentMethods: {
      retrieve: async (id: string) => {
        paymentMethodLookups.push(id);
        const customerId = paymentMethods.get(id);
        if (!customerId) throw new Error(`no such payment method: ${id}`);
        return { id, customer: customerId };
      },
    },
    checkout: {
      sessions: {
        create: async () => ({
          id: 'cs_fake',
          url: 'https://checkout.stripe.test/c/x',
          subscription: null,
          customer: null,
        }),
        retrieve: async (id: string) => ({ id, status: 'open' }),
        expire: async (id: string) => ({ id, status: 'expired' }),
      },
    },
    billingPortal: {
      sessions: {
        create: async () => ({ id: 'bps_fake', url: 'https://billing.stripe.test/p/x' }),
      },
    },
    subscriptions: {
      retrieve: async (id: string) => {
        const subscription = subscriptions.get(id);
        if (!subscription) throw new Error(`no such subscription: ${id}`);
        return subscription;
      },
      update: async (id: string) => ({ id }),
      cancel: async (id: string) => {
        canceledSubscriptions.push(id);
        const subscription = subscriptions.get(id);
        if (subscription) subscription.status = 'canceled';
        return { id };
      },
    },
    webhooks: real.webhooks,
  };
  return {
    sdk: sdk as unknown as Stripe,
    subscriptions,
    paymentMethodLookups,
    canceledSubscriptions,
    setPaymentMethod(id: string, customerId: string) {
      paymentMethods.set(id, customerId);
    },
    setSubscription(
      id: string,
      state: {
        customerId?: string;
        status?: string;
        periodEnd?: Date;
        tenantId?: string;
        cancelAtPeriodEnd?: boolean;
      },
    ) {
      const current = subscriptions.get(id) as
        | {
            customer?: string;
            status?: string;
            metadata?: { tenant_id?: string };
            items?: { data?: Array<{ current_period_end?: number }> };
          }
        | undefined;
      subscriptions.set(
        id,
        subscriptionObject({
          id,
          customerId: state.customerId ?? current?.customer ?? 'cus_a',
          status: state.status ?? current?.status ?? 'active',
          periodEnd:
            state.periodEnd ??
            new Date((current?.items?.data?.[0]?.current_period_end ?? 0) * 1000),
          tenantId: state.tenantId ?? current?.metadata?.tenant_id ?? tenantA,
          cancelAtPeriodEnd: state.cancelAtPeriodEnd,
        }),
      );
    },
  };
}

describeWithDatabase('stripe webhook', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const fake = createFakeStripeSdk();
  const signer = new Stripe(secretKey);
  const releases: string[] = [];
  const alerts: BillingAlert[] = [];
  let commonOptions: Parameters<typeof buildApp>[0];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-webhook-owner-a', 'owner-a@example.test', 'Dono A'),
         ('auth-webhook-owner-b', 'owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'webhook-stripe-a', 'Empresa Webhook A'),
         ($2, 'webhook-stripe-b', 'Empresa Webhook B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, 'auth-webhook-owner-a', 'OWNER', true),
         ($2, 'auth-webhook-owner-b', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, tenantB],
    );
    authServer = await startFakeNeonAuth();
    commonOptions = {
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      stripeClient: createStripeBillingClient(fake.sdk, webhookSecret),
      billingAlertEmail: async (message: BillingAlert) => {
        alerts.push(message);
      },
      releaseKapsoAccount: async (tenantId: string) => {
        releases.push(tenantId);
        return 'released' as const;
      },
    };
    app = await buildApp({ ...commonOptions, billingConfig });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await authServer.close();
    await pool.end();
  });

  async function seedSubscription(
    input: {
      tenantId?: string;
      status?: string;
      periodEnd?: Date | null;
      externalSubscriptionId?: string | null;
      externalCustomerId?: string | null;
      method?: string | null;
    } = {},
  ) {
    const tenantId = input.tenantId ?? tenantA;
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [tenantId]);
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, external_customer_id, current_period_end
       ) VALUES ($1, 'stripe', $2, $3, 'plano-mensal-pulso', 19700, $4, $5, $6, $7)`,
      [
        tenantId,
        input.method ?? null,
        input.status ?? 'pending',
        `provider-${tenantId}`,
        'externalSubscriptionId' in input ? input.externalSubscriptionId : 'sub_a',
        input.externalCustomerId ?? 'cus_a',
        input.periodEnd ?? null,
      ],
    );
  }

  function signedEvent(event: Record<string, unknown>) {
    const payload = JSON.stringify(event);
    const header = signer.webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
    return app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      headers: { 'stripe-signature': header, 'content-type': 'application/json' },
      payload,
    });
  }

  function invoicePaidEvent(id: string) {
    return {
      id,
      type: 'invoice.paid',
      data: {
        object: {
          id: `in_${id}`,
          object: 'invoice',
          customer: 'cus_a',
          subscription: 'sub_a',
          payments: { data: [{ payment: { payment_method_type: 'pix' } }] },
        },
      },
    };
  }

  async function billingRow(tenantId = tenantA) {
    const row = await pool.query<{
      status: string;
      method: string | null;
      current_period_end: Date | null;
      cancel_at_period_end: boolean;
      external_subscription_id: string | null;
    }>(
      `SELECT status, method, current_period_end, cancel_at_period_end, external_subscription_id
       FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantId],
    );
    return row.rows[0];
  }

  it('rejects a bad signature with 400 and records nothing', async () => {
    await seedSubscription({ status: 'pending' });
    const eventsBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_webhook_events WHERE provider = 'stripe'`,
    );
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      headers: {
        'stripe-signature': 't=1700000000,v1=deadbeef',
        'content-type': 'application/json',
      },
      payload: JSON.stringify(invoicePaidEvent('evt_bad_sig')),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_stripe_signature' });
    const eventsAfter = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_webhook_events WHERE provider = 'stripe'`,
    );
    expect(eventsAfter.rows[0]?.count).toBe(eventsBefore.rows[0]?.count);
    expect((await billingRow())?.status).toBe('pending');
  });

  it('activates on invoice.paid with the period end re-read from Stripe, once per event', async () => {
    await seedSubscription({ status: 'pending' });
    const periodEnd = new Date('2027-01-15T12:00:00.000Z');
    fake.setSubscription('sub_a', { status: 'active', periodEnd, tenantId: tenantA });

    const first = await signedEvent(invoicePaidEvent('evt_paid_1'));
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ status: 'processed' });
    expect(await billingRow()).toMatchObject({
      status: 'active',
      method: 'pix',
      current_period_end: periodEnd,
    });

    const replay = await signedEvent(invoicePaidEvent('evt_paid_1'));
    expect(replay.json()).toEqual({ status: 'duplicate' });
    expect((await billingRow())?.current_period_end).toEqual(periodEnd);
  });

  it('moves to pending on payment failure and past_due, and recovers on the next paid invoice', async () => {
    await seedSubscription({
      status: 'active',
      periodEnd: new Date('2027-01-15T12:00:00.000Z'),
    });
    fake.setSubscription('sub_a', {
      status: 'past_due',
      periodEnd: new Date('2027-01-15T12:00:00.000Z'),
      tenantId: tenantA,
    });
    const failed = await signedEvent({
      id: 'evt_failed_1',
      type: 'invoice.payment_failed',
      data: {
        object: { id: 'in_failed_1', object: 'invoice', customer: 'cus_a', subscription: 'sub_a' },
      },
    });
    expect(failed.json()).toEqual({ status: 'processed' });
    expect((await billingRow())?.status).toBe('pending');

    const pastDue = await signedEvent({
      id: 'evt_sub_past_due_1',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_a',
          object: 'subscription',
          customer: 'cus_a',
          status: 'past_due',
          cancel_at_period_end: false,
          metadata: { tenant_id: tenantA },
          items: {
            data: [
              {
                current_period_end: Math.floor(
                  new Date('2027-01-15T12:00:00.000Z').getTime() / 1000,
                ),
              },
            ],
          },
        },
      },
    });
    expect(pastDue.json()).toEqual({ status: 'processed' });
    expect((await billingRow())?.status).toBe('pending');

    fake.setSubscription('sub_a', {
      status: 'active',
      periodEnd: new Date('2027-02-15T12:00:00.000Z'),
      tenantId: tenantA,
    });
    const recovered = await signedEvent(invoicePaidEvent('evt_paid_recovery'));
    expect(recovered.json()).toEqual({ status: 'processed' });
    expect(await billingRow()).toMatchObject({
      status: 'active',
      current_period_end: new Date('2027-02-15T12:00:00.000Z'),
    });
  });

  it('keeps the subscription active with cancel_at_period_end on subscription.updated', async () => {
    await seedSubscription({
      status: 'active',
      periodEnd: new Date('2027-02-15T12:00:00.000Z'),
    });
    fake.setSubscription('sub_a', {
      status: 'active',
      periodEnd: new Date('2027-02-15T12:00:00.000Z'),
      tenantId: tenantA,
      cancelAtPeriodEnd: true,
    });
    const response = await signedEvent({
      id: 'evt_sub_cancel_at_end_1',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_a',
          object: 'subscription',
          customer: 'cus_a',
          status: 'active',
          cancel_at_period_end: true,
          metadata: { tenant_id: tenantA },
          items: {
            data: [
              {
                current_period_end: Math.floor(
                  new Date('2027-02-15T12:00:00.000Z').getTime() / 1000,
                ),
              },
            ],
          },
        },
      },
    });
    expect(response.json()).toEqual({ status: 'processed' });
    expect(await billingRow()).toMatchObject({ status: 'active', cancel_at_period_end: true });
  });

  it('cancels on customer.subscription.deleted after the paid period and releases the account', async () => {
    releases.length = 0;
    await seedSubscription({
      status: 'active',
      periodEnd: new Date('2026-01-01T12:00:00.000Z'),
    });
    fake.setSubscription('sub_a', {
      status: 'canceled',
      periodEnd: new Date('2026-01-01T12:00:00.000Z'),
      tenantId: tenantA,
    });
    const response = await signedEvent({
      id: 'evt_deleted_1',
      type: 'customer.subscription.deleted',
      data: {
        object: {
          id: 'sub_a',
          object: 'subscription',
          customer: 'cus_a',
          status: 'canceled',
          cancel_at_period_end: false,
          metadata: { tenant_id: tenantA },
          items: {
            data: [
              {
                current_period_end: Math.floor(
                  new Date('2026-01-01T12:00:00.000Z').getTime() / 1000,
                ),
              },
            ],
          },
        },
      },
    });
    expect(response.json()).toEqual({ status: 'processed' });
    expect((await billingRow())?.status).toBe('canceled');
    expect(releases).toEqual([tenantA]);
  });

  it('does not move the period end backwards nor resurrect a canceled subscription', async () => {
    await seedSubscription({
      status: 'active',
      periodEnd: new Date('2027-03-10T12:00:00.000Z'),
    });
    fake.setSubscription('sub_a', {
      status: 'active',
      periodEnd: new Date('2027-02-10T12:00:00.000Z'),
      tenantId: tenantA,
    });
    const older = await signedEvent(invoicePaidEvent('evt_paid_older'));
    expect(older.json()).toEqual({ status: 'processed' });
    expect((await billingRow())?.current_period_end).toEqual(new Date('2027-03-10T12:00:00.000Z'));

    await pool.query(`UPDATE billing_subscriptions SET status = 'canceled' WHERE tenant_id = $1`, [
      tenantA,
    ]);
    const late = await signedEvent(invoicePaidEvent('evt_paid_after_cancel'));
    expect(late.json()).toEqual({ status: 'ignored' });
    expect((await billingRow())?.status).toBe('canceled');
  });

  it('ignores an event whose subscription metadata belongs to another tenant', async () => {
    await seedSubscription({
      status: 'pending',
      periodEnd: new Date('2027-01-15T12:00:00.000Z'),
    });
    fake.setSubscription('sub_a', {
      status: 'active',
      periodEnd: new Date('2027-05-15T12:00:00.000Z'),
      tenantId: tenantB,
    });
    const response = await signedEvent(invoicePaidEvent('evt_cross_tenant'));
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await billingRow()).toMatchObject({
      status: 'pending',
      current_period_end: new Date('2027-01-15T12:00:00.000Z'),
    });
  });

  it('returns 200 ignored for unknown event types', async () => {
    const response = await signedEvent({
      id: 'evt_unknown_1',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1', object: 'payment_intent' } },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
  });

  it('treats a revoked Pix Automático mandate as a lost payment method', async () => {
    await seedSubscription({
      status: 'active',
      periodEnd: new Date('2027-02-15T12:00:00.000Z'),
    });
    const response = await signedEvent({
      id: 'evt_mandate_revoked_1',
      type: 'mandate.updated',
      data: {
        object: {
          id: 'pm_mandate_1',
          object: 'mandate',
          status: 'revoked',
          customer: 'cus_a',
          payment_method_details: { type: 'pix' },
        },
      },
    });
    expect(response.json()).toEqual({ status: 'processed' });
    expect((await billingRow())?.status).toBe('pending');
  });

  it('resolves a revoked mandate through the payment method customer', async () => {
    await seedSubscription({
      status: 'active',
      periodEnd: new Date('2027-02-15T12:00:00.000Z'),
    });
    fake.setPaymentMethod('pm_pix_revoked', 'cus_a');
    const lookupsBefore = fake.paymentMethodLookups.length;
    const response = await signedEvent({
      id: 'evt_mandate_pm_1',
      type: 'mandate.updated',
      data: {
        object: {
          id: 'mandate_pm_1',
          object: 'mandate',
          status: 'revoked',
          payment_method: 'pm_pix_revoked',
          payment_method_details: { type: 'pix' },
        },
      },
    });
    expect(response.json()).toEqual({ status: 'processed' });
    expect((await billingRow())?.status).toBe('pending');
    expect(fake.paymentMethodLookups.slice(lookupsBefore)).toEqual(['pm_pix_revoked']);

    const unknown = await signedEvent({
      id: 'evt_mandate_pm_unknown',
      type: 'mandate.updated',
      data: {
        object: {
          id: 'mandate_pm_unknown',
          object: 'mandate',
          status: 'revoked',
          payment_method: 'pm_desconhecido',
          payment_method_details: { type: 'pix' },
        },
      },
    });
    expect(unknown.json()).toEqual({ status: 'ignored' });
    expect((await billingRow())?.status).toBe('pending');
  });

  it('cancels a second completed checkout subscription and alerts the platform', async () => {
    const periodEnd = new Date('2027-03-15T12:00:00.000Z');
    await seedSubscription({ status: 'active', periodEnd });
    fake.setSubscription('sub_extra', {
      customerId: 'cus_a',
      status: 'active',
      periodEnd,
      tenantId: tenantA,
    });
    const cancelsBefore = fake.canceledSubscriptions.length;
    const alertsBefore = alerts.length;

    const response = await signedEvent({
      id: 'evt_checkout_extra_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_extra_1',
          object: 'checkout.session',
          mode: 'subscription',
          customer: 'cus_a',
          subscription: 'sub_extra',
          payment_status: 'paid',
          metadata: { tenant_id: tenantA },
          client_reference_id: tenantA,
        },
      },
    });

    expect(response.json()).toEqual({ status: 'ignored' });
    expect(fake.canceledSubscriptions.slice(cancelsBefore)).toEqual(['sub_extra']);
    expect(fake.subscriptions.get('sub_extra')?.status).toBe('canceled');
    expect(alerts).toHaveLength(alertsBefore + 1);
    expect(alerts.at(-1)).toMatchObject({ tenantId: tenantA });
    expect(await billingRow()).toMatchObject({
      status: 'active',
      external_subscription_id: 'sub_a',
    });
  });

  it('stores the subscription id learned from checkout.session.completed', async () => {
    await seedSubscription({ status: 'pending', externalSubscriptionId: null });
    const periodEnd = new Date('2027-02-01T12:00:00.000Z');
    fake.setSubscription('sub_new_a', {
      customerId: 'cus_a',
      status: 'active',
      periodEnd,
      tenantId: tenantA,
    });
    const response = await signedEvent({
      id: 'evt_checkout_completed_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_fake_1',
          object: 'checkout.session',
          mode: 'subscription',
          customer: 'cus_a',
          subscription: 'sub_new_a',
          payment_status: 'paid',
          metadata: { tenant_id: tenantA },
          client_reference_id: tenantA,
        },
      },
    });
    expect(response.json()).toEqual({ status: 'processed' });
    expect(await billingRow()).toMatchObject({
      status: 'active',
      external_subscription_id: 'sub_new_a',
      current_period_end: periodEnd,
    });
  });

  it('does not register the webhook route without Stripe configuration', async () => {
    const unconfiguredOptions = { ...commonOptions };
    delete unconfiguredOptions.stripeClient;
    delete unconfiguredOptions.billingAlertEmail;
    const unconfigured = await buildApp(unconfiguredOptions);
    try {
      const response = await unconfigured.inject({
        method: 'POST',
        url: '/webhooks/stripe',
        headers: { 'content-type': 'application/json' },
        payload: '{}',
      });
      expect(response.statusCode).toBe(404);
    } finally {
      await unconfigured.close();
    }
    expect(fakeNeonSessionCookie('auth-webhook-owner-a')).toBeTruthy();
  });
});
