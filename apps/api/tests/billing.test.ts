import { Pool } from 'pg';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createBillingService, type BillingAlert } from '../src/billing/service.js';
import { createStripeBillingClient, StripeBillingError } from '../src/billing/stripe-client.js';
import { parseEnv, parseStripeEnv, requireStripeEnv } from '../src/config/env.js';
import { processSalesJob } from '../src/sales/worker.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'c4200000-0000-4000-8000-000000000001';
const tenantB = 'c4200000-0000-4000-8000-000000000002';
const tenantC = 'c4200000-0000-4000-8000-000000000003';
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
const memberCookie = fakeNeonSessionCookie('auth-member-ticket50');
const ownerBCookie = fakeNeonSessionCookie('auth-platform-owner-b');
const ownerCCookie = fakeNeonSessionCookie('auth-other');
const secretKey = 'sk_test_fake_secret_key';
const webhookSecret = 'whsec_fake_webhook_secret';
const customer = {
  name: 'João da Silva',
  email: 'joao@email.com',
  phone: '(11) 99999-9999',
  document: '123.456.789-00',
};

type FakeStripeCall = {
  method: string;
  params: Record<string, unknown> | null;
  id?: string;
};

function subscriptionObject(input: {
  id: string;
  customerId: string;
  status: string;
  periodEnd: Date;
  tenantId: string;
  cancelAtPeriodEnd?: boolean;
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

/** Stripe falso no nível do SDK: o adapter real monta os parâmetros. */
function createFakeStripeSdk() {
  const calls: FakeStripeCall[] = [];
  const subscriptions = new Map<string, Record<string, unknown>>();
  const sessions = new Map<
    string,
    { id: string; status: string; subscriptionId: string | null; customer: string }
  >();
  const real = new Stripe(secretKey);
  let customerSeq = 0;
  let sessionSeq = 0;
  let portalSeq = 0;
  let failUpdates = 0;
  let failCustomers = 0;

  const sdk = {
    customers: {
      create: async (params: Record<string, unknown>) => {
        calls.push({ method: 'customers.create', params });
        if (failCustomers > 0) {
          failCustomers -= 1;
          throw new Error('stripe customers.create failed');
        }
        customerSeq += 1;
        return { id: `cus_fake_${customerSeq}` };
      },
    },
    checkout: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          calls.push({ method: 'checkout.sessions.create', params });
          sessionSeq += 1;
          const subscriptionData = params.subscription_data as
            { metadata?: { tenant_id?: string } } | undefined;
          const subscriptionId = `sub_fake_${sessionSeq}`;
          subscriptions.set(
            subscriptionId,
            subscriptionObject({
              id: subscriptionId,
              customerId: String(params.customer),
              status: 'incomplete',
              periodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
              tenantId: subscriptionData?.metadata?.tenant_id ?? '',
            }),
          );
          const sessionId = `cs_fake_${sessionSeq}`;
          sessions.set(sessionId, {
            id: sessionId,
            status: 'open',
            subscriptionId,
            customer: String(params.customer),
          });
          return {
            id: sessionId,
            url: `https://checkout.stripe.test/c/${sessionId}`,
            subscription: subscriptionId,
            customer: params.customer,
          };
        },
        retrieve: async (id: string) => {
          calls.push({ method: 'checkout.sessions.retrieve', params: null, id });
          const session = sessions.get(id);
          if (!session) throw new Error(`no such checkout session: ${id}`);
          return {
            id: session.id,
            status: session.status,
            subscription: session.subscriptionId,
            customer: session.customer,
          };
        },
        expire: async (id: string) => {
          calls.push({ method: 'checkout.sessions.expire', params: null, id });
          const session = sessions.get(id);
          if (!session) throw new Error(`no such checkout session: ${id}`);
          if (session.status === 'complete') {
            throw new Error('Checkout Session has already completed.');
          }
          session.status = 'expired';
          return {
            id: session.id,
            status: session.status,
            subscription: session.subscriptionId,
            customer: session.customer,
          };
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          calls.push({ method: 'billingPortal.sessions.create', params });
          portalSeq += 1;
          return {
            id: `bps_fake_${portalSeq}`,
            url: `https://billing.stripe.test/p/bps_fake_${portalSeq}`,
          };
        },
      },
    },
    subscriptions: {
      list: async (params: { customer: string }) => ({
        data: [...subscriptions.values()].filter((item) => item.customer === params.customer),
      }),
      retrieve: async (id: string) => {
        calls.push({ method: 'subscriptions.retrieve', params: null, id });
        const subscription = subscriptions.get(id);
        if (!subscription) throw new Error(`no such subscription: ${id}`);
        return subscription;
      },
      update: async (id: string, params: Record<string, unknown>) => {
        calls.push({ method: 'subscriptions.update', params, id });
        if (failUpdates > 0) {
          failUpdates -= 1;
          throw new Error('stripe subscriptions.update failed');
        }
        const subscription = subscriptions.get(id);
        if (subscription) {
          subscription.cancel_at_period_end = params.cancel_at_period_end === true;
        }
        return subscription ?? { id };
      },
    },
    webhooks: real.webhooks,
  };

  return {
    sdk: sdk as unknown as Stripe,
    calls,
    subscriptions,
    failNextUpdates(count: number) {
      failUpdates = count;
    },
    failNextCustomers(count = 1) {
      failCustomers = count;
    },
    customerCreates() {
      return calls.filter((c) => c.method === 'customers.create');
    },
    checkoutCreates() {
      return calls.filter((c) => c.method === 'checkout.sessions.create');
    },
    portalCreates() {
      return calls.filter((c) => c.method === 'billingPortal.sessions.create');
    },
    subscriptionUpdates() {
      return calls.filter((c) => c.method === 'subscriptions.update');
    },
    checkoutExpires() {
      return calls
        .filter((c) => c.method === 'checkout.sessions.expire')
        .map((c) => c.id as string);
    },
    setCheckoutSessionStatus(id: string, status: string) {
      const current = sessions.get(id);
      sessions.set(id, {
        id,
        status,
        subscriptionId: current?.subscriptionId ?? `sub_${id}`,
        customer: current?.customer ?? 'cus_fake_1',
      });
    },
    setSubscription(
      id: string,
      state: Partial<{
        customerId: string;
        status: string;
        periodEnd: Date;
        tenantId: string;
      }>,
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
          customerId: state.customerId ?? current?.customer ?? 'cus_fake_1',
          status: state.status ?? current?.status ?? 'active',
          periodEnd:
            state.periodEnd ??
            new Date((current?.items?.data?.[0]?.current_period_end ?? 0) * 1000),
          tenantId: state.tenantId ?? current?.metadata?.tenant_id ?? tenantA,
        }),
      );
    },
  };
}

const fake = createFakeStripeSdk();
const stripeClient = createStripeBillingClient(fake.sdk, webhookSecret);

const billingConfig = {
  planId: 'plano-mensal-pulso',
  amountCents: 19700,
  priceId: 'price_fake_plano_mensal',
  intro: { amountCents: 7990, couponId: 'inauguracao' },
  webOrigin: 'http://127.0.0.1:5173',
  alertEmail: 'plataforma@example.test',
  webhookSecret,
};

describeWithDatabase('billing routes', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let disabledApp: Awaited<ReturnType<typeof buildApp>>;
  const alerts: BillingAlert[] = [];
  const releases: string[] = [];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-owner-a', 'owner-a@example.test', 'Dono A'),
         ('auth-member-ticket50', 'member@example.test', 'Integrante A'),
         ('auth-platform-owner-b', 'owner-b@example.test', 'Dono B'),
         ('auth-other', 'other@example.test', 'Dono C')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'billing-api-a', 'Empresa API A'),
         ($2, 'billing-api-b', 'Empresa API B'),
         ($3, 'billing-api-c', 'Empresa API C')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB, tenantC],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, 'auth-platform-owner-a', 'OWNER', true),
         ($1, 'auth-member-ticket50', 'MEMBER', true),
         ($2, 'auth-platform-owner-b', 'OWNER', true),
         ($3, 'auth-other', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, tenantB, tenantC],
    );
    authServer = await startFakeNeonAuth();
    const common = {
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      stripeClient,
      billingAlertEmail: async (message: BillingAlert) => {
        alerts.push(message);
      },
      releaseKapsoAccount: async (tenantId: string) => {
        releases.push(tenantId);
        return 'released' as const;
      },
    };
    app = await buildApp({ ...common, billingConfig });
    disabledApp = await buildApp({ ...common, billingEnabled: false });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await disabledApp.close();
    await authServer.close();
    await pool.end();
  });

  function checkout(
    cookie: string,
    path = '/api/billing/checkout',
    payload: Record<string, unknown> = customer,
    target: typeof app = app,
  ) {
    return target.inject({
      method: 'POST',
      url: path,
      headers: { cookie, 'content-type': 'application/json' },
      payload,
    });
  }

  it('creates the Stripe customer and a subscription Checkout with card and Pix Automático', async () => {
    const response = await checkout(ownerCookie);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      checkoutUrl: 'https://checkout.stripe.test/c/cs_fake_1',
    });

    const customerCreate = fake.customerCreates().at(-1)!;
    expect(customerCreate.params).toEqual({
      name: 'João da Silva',
      email: 'joao@email.com',
      phone: '(11) 99999-9999',
      metadata: { tenant_id: tenantA },
    });

    const session = fake.checkoutCreates().at(-1)!;
    expect(session.params).toMatchObject({
      mode: 'subscription',
      customer: 'cus_fake_1',
      line_items: [{ price: 'price_fake_plano_mensal', quantity: 1 }],
      discounts: [{ coupon: 'inauguracao' }],
      allowed_payment_method_types: ['card', 'pix'],
      payment_method_options: {
        pix: {
          mandate_options: { amount: 19700, payment_schedule: 'monthly' },
        },
      },
      subscription_data: { metadata: { tenant_id: tenantA } },
      metadata: { tenant_id: tenantA },
      client_reference_id: tenantA,
    });
    expect(session.params?.success_url).toContain('#perfil/assinatura?checkout=success');
    expect(session.params?.cancel_url).toContain('#perfil/assinatura?checkout=cancelled');

    const row = await pool.query<{
      provider: string;
      status: string;
      method: string | null;
      external_subscription_id: string;
      external_customer_id: string;
      checkout_session_id: string;
    }>(
      `SELECT provider, status, method, external_subscription_id, external_customer_id,
              checkout_session_id
       FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]).toEqual({
      provider: 'stripe',
      status: 'pending',
      method: null,
      external_subscription_id: 'sub_fake_1',
      external_customer_id: 'cus_fake_1',
      checkout_session_id: 'cs_fake_1',
    });
    expect(JSON.stringify(response.json())).not.toContain(secretKey);
    expect(JSON.stringify(fake.calls)).not.toContain('123.456.789-00');
  });

  it('keeps the subscription owner-only and never exposes another company', async () => {
    const member = await checkout(memberCookie);
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'owner_required' });

    const portalMember = await app.inject({
      method: 'POST',
      url: '/api/billing/portal',
      headers: { cookie: memberCookie },
    });
    expect(portalMember.statusCode).toBe(403);
    expect(portalMember.json()).toEqual({ error: 'owner_required' });

    const other = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerCCookie },
    });
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual({
      subscription: null,
      cardCheckoutAvailable: true,
      checkoutAvailable: true,
      billingEnabled: true,
      trial: { startedAt: null, endsAt: null, active: false, expired: false, exempt: false },
      introOffer: { introCents: 7990, planCents: 19700 },
    });

    const own = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerCookie },
    });
    expect(own.json()).toMatchObject({
      subscription: {
        tenantId: tenantA,
        planId: 'plano-mensal-pulso',
        externalCustomerId: 'cus_fake_1',
      },
    });
    expect(own.json().subscription).not.toHaveProperty('pix');
  });

  it('allows a new checkout after an abandoned one and rejects card data in the payload', async () => {
    // A primeira sessão (cs_fake_1) foi abandonada: pendente, sem pagamento.
    const customersBefore = fake.customerCreates().length;
    const retry = await checkout(ownerCookie);
    expect(retry.statusCode).toBe(201);
    expect(retry.json()).toEqual({
      checkoutUrl: 'https://checkout.stripe.test/c/cs_fake_2',
    });
    expect(fake.customerCreates()).toHaveLength(customersBefore);
    expect(fake.checkoutCreates().at(-1)?.params).toMatchObject({ customer: 'cus_fake_1' });
    // A sessão abandonada (cs_fake_1) foi expirada antes da nova ser criada.
    expect(fake.checkoutExpires()).toEqual(['cs_fake_1']);
    const row = await pool.query<{
      status: string;
      external_subscription_id: string;
      checkout_session_id: string;
    }>(
      `SELECT status, external_subscription_id, checkout_session_id
       FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]).toEqual({
      status: 'pending',
      external_subscription_id: 'sub_fake_2',
      checkout_session_id: 'cs_fake_2',
    });

    const cardData = await checkout(ownerBCookie, '/api/billing/card-checkout', {
      ...customer,
      card: { number: '4111111111111111', cvv: '123' },
    });
    expect(cardData.statusCode).toBe(400);
    expect(cardData.json()).toEqual({ error: 'invalid_billing_customer' });

    // Sem documento/telefone o checkout abre: a Stripe pede só nome e e-mail.
    const minimal = await checkout(ownerBCookie, '/api/billing/card-checkout', {
      name: customer.name,
      email: customer.email,
    });
    expect(minimal.statusCode).toBe(201);
    expect(minimal.json()).toEqual({
      checkoutUrl: 'https://checkout.stripe.test/c/cs_fake_3',
    });
    expect(JSON.stringify(fake.calls)).not.toContain('4111111111111111');
  });

  it('retries an abandoned checkout for the same customer but conflicts when there is payment history', async () => {
    // Estado real de abandono: a primeira sessão foi criada pela API e
    // nunca concluída (pendente, sem pagamento, sessão guardada).
    const first = await checkout(ownerCCookie);
    expect(first.statusCode).toBe(201);
    const firstSessionId = String(first.json().checkoutUrl).split('/').at(-1);
    const beforeRetry = await pool.query<{
      external_subscription_id: string;
      external_customer_id: string;
    }>(
      `SELECT external_subscription_id, external_customer_id
       FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantC],
    );
    const customerC = beforeRetry.rows[0]!.external_customer_id;

    const customersBefore = fake.customerCreates().length;
    const sessionsBefore = fake.checkoutCreates().length;
    const retry = await checkout(ownerCCookie);
    expect(retry.statusCode).toBe(201);
    expect(fake.customerCreates()).toHaveLength(customersBefore);
    expect(fake.checkoutCreates()).toHaveLength(sessionsBefore + 1);
    expect(fake.checkoutCreates().at(-1)?.params).toMatchObject({ customer: customerC });
    // A sessão abandonada foi expirada antes da nova existir.
    expect(fake.checkoutExpires()).toContain(firstSessionId);
    const replaced = await pool.query<{
      external_subscription_id: string;
      method: string | null;
      checkout_session_id: string;
    }>(
      `SELECT external_subscription_id, method, checkout_session_id
       FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantC],
    );
    expect(replaced.rows[0]?.method).toBeNull();
    expect(replaced.rows[0]?.external_subscription_id).not.toBe(
      beforeRetry.rows[0]!.external_subscription_id,
    );
    expect(replaced.rows[0]?.checkout_session_id).toBe(
      String(retry.json().checkoutUrl).split('/').at(-1),
    );

    // Pendente com pagamento anterior (equivalente local de past_due): 409.
    await pool.query(
      `UPDATE billing_subscriptions
       SET method = 'card', current_period_end = now() - interval '1 day'
       WHERE tenant_id = $1`,
      [tenantC],
    );
    const pastDue = await checkout(ownerCCookie);
    expect(pastDue.statusCode).toBe(409);
    expect(pastDue.json()).toEqual({ error: 'subscription_already_exists' });

    // Ativa: 409 e nenhuma sessão nova.
    await pool.query(`UPDATE billing_subscriptions SET status = 'active' WHERE tenant_id = $1`, [
      tenantC,
    ]);
    const sessionsNow = fake.checkoutCreates().length;
    const active = await checkout(ownerCCookie);
    expect(active.statusCode).toBe(409);
    expect(active.json()).toEqual({ error: 'subscription_already_exists' });
    expect(fake.checkoutCreates()).toHaveLength(sessionsNow);
  });

  it('creates no new session when the abandoned checkout already completed', async () => {
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, external_customer_id, checkout_session_id
       ) VALUES ($1, 'stripe', NULL, 'pending', 'plano-mensal-pulso', 19700,
         'provider-completed-c', 'sub_completed_c', 'cus_completed_c', 'cs_completed_c')
       ON CONFLICT (tenant_id) DO UPDATE SET provider = 'stripe', method = NULL,
         status = 'pending', external_subscription_id = 'sub_completed_c',
         external_customer_id = 'cus_completed_c', checkout_session_id = 'cs_completed_c',
         current_period_end = NULL, cancel_at_period_end = false`,
      [tenantC],
    );
    fake.setCheckoutSessionStatus('cs_completed_c', 'complete');

    const sessionsBefore = fake.checkoutCreates().length;
    const response = await checkout(ownerCCookie);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: 'subscription_already_exists' });
    expect(fake.checkoutCreates()).toHaveLength(sessionsBefore);
    expect(fake.checkoutExpires()).not.toContain('cs_completed_c');
  });

  it('reuses the stored Stripe customer when a canceled company subscribes again', async () => {
    await pool.query(
      `UPDATE billing_subscriptions
       SET status = 'canceled', external_customer_id = 'cus_existing_b'
       WHERE tenant_id = $1`,
      [tenantB],
    );
    const customersBefore = fake.customerCreates().length;
    const again = await checkout(ownerBCookie);
    expect(again.statusCode).toBe(201);
    expect(fake.customerCreates()).toHaveLength(customersBefore);
    expect(fake.checkoutCreates().at(-1)?.params).toMatchObject({ customer: 'cus_existing_b' });
  });

  it('gives the intro price once: a company that already subscribed pays the full price', async () => {
    const offer = async () =>
      (
        await app.inject({
          method: 'GET',
          url: '/api/billing/subscription',
          headers: { cookie: ownerBCookie },
        })
      ).json().introOffer;
    expect(await offer()).toEqual({ introCents: 7990, planCents: 19700 });

    fake.setSubscription('sub_antiga_b', {
      customerId: 'cus_existing_b',
      status: 'canceled',
      periodEnd: new Date('2026-12-01T00:00:00Z'),
      tenantId: tenantB,
    });
    await pool.query(
      `UPDATE billing_subscriptions
       SET status = 'canceled', method = 'card', current_period_end = '2026-12-01'
       WHERE tenant_id = $1`,
      [tenantB],
    );
    expect(await offer()).toBeNull();
    expect((await checkout(ownerBCookie)).statusCode).toBe(201);
    expect(fake.checkoutCreates().at(-1)?.params).not.toHaveProperty('discounts');
  });

  it('opens the Customer Portal for the tenant customer and 404s without a subscription', async () => {
    const portal = await app.inject({
      method: 'POST',
      url: '/api/billing/portal',
      headers: { cookie: ownerCookie },
    });
    expect(portal.statusCode).toBe(201);
    expect(portal.json()).toEqual({ portalUrl: 'https://billing.stripe.test/p/bps_fake_1' });
    expect(fake.portalCreates().at(-1)?.params).toMatchObject({
      customer: 'cus_fake_1',
      return_url: expect.stringContaining('#perfil/assinatura'),
    });

    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [tenantC]);
    const missing = await app.inject({
      method: 'POST',
      url: '/api/billing/portal',
      headers: { cookie: ownerCCookie },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({ error: 'subscription_not_found' });
  });

  it('returns the exemption flag from the subscription read even with billing off', async () => {
    await pool.query(
      `UPDATE tenants SET billing_exempt = true, trial_started_at = now() - interval '10 days'
       WHERE id = $1`,
      [tenantB],
    );
    try {
      const read = await disabledApp.inject({
        method: 'GET',
        url: '/api/billing/subscription',
        headers: { cookie: ownerBCookie },
      });
      expect(read.statusCode).toBe(200);
      expect(read.json()).toMatchObject({
        billingEnabled: false,
        checkoutAvailable: false,
        trial: { exempt: true, active: true, expired: false, endsAt: null },
      });
    } finally {
      await pool.query(
        `UPDATE tenants SET billing_exempt = false, trial_started_at = NULL WHERE id = $1`,
        [tenantB],
      );
    }
  });

  it('serves the subscription read with billing disabled and refuses to charge', async () => {
    const read = await disabledApp.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerCookie },
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      billingEnabled: false,
      cardCheckoutAvailable: false,
      checkoutAvailable: false,
      trial: { startedAt: null, endsAt: null, active: false, expired: false },
    });

    for (const path of [
      '/api/billing/checkout',
      '/api/billing/card-checkout',
      '/api/billing/pix-subscription',
      '/api/billing/portal',
      '/api/billing/cancel',
    ]) {
      const response = await disabledApp.inject({
        method: 'POST',
        url: path,
        headers: { cookie: ownerCookie, 'content-type': 'application/json' },
        payload: customer,
      });
      expect(response.statusCode, path).toBe(503);
      expect(response.json(), path).toEqual({ error: 'billing_disabled' });
    }
  });

  it('cancels at period end in the Stripe and in the database, alerting exactly once', async () => {
    const periodEnd = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, external_customer_id, current_period_end
       ) VALUES ($1, 'stripe', 'card', 'active', 'plano-mensal-pulso', 19700, 'provider-cancel',
         'sub_fake_1', 'cus_fake_1', $2)
       ON CONFLICT (tenant_id) DO UPDATE SET provider = 'stripe', status = 'active',
         external_subscription_id = 'sub_fake_1', provider_identifier = 'provider-cancel',
         cancel_at_period_end = false, cancel_alert_sent_at = NULL, current_period_end = $2`,
      [tenantA, periodEnd],
    );
    const updatesBefore = fake.subscriptionUpdates().length;
    const before = alerts.length;
    const first = await app.inject({
      method: 'POST',
      url: '/api/billing/cancel',
      headers: { cookie: ownerCookie },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      subscription: { status: 'active', cancelAtPeriodEnd: true },
    });
    expect(fake.subscriptionUpdates()).toHaveLength(updatesBefore + 1);
    expect(fake.subscriptionUpdates().at(-1)).toMatchObject({
      id: 'sub_fake_1',
      params: { cancel_at_period_end: true },
    });

    const second = await app.inject({
      method: 'POST',
      url: '/api/billing/cancel',
      headers: { cookie: ownerCookie },
    });
    expect(second.statusCode).toBe(200);
    expect(alerts).toHaveLength(before + 1);
    expect(alerts.at(-1)).toMatchObject({
      to: 'plataforma@example.test',
      tenantId: tenantA,
      amountCents: 19700,
    });
    const row = await pool.query<{ cancel_at_period_end: boolean }>(
      `SELECT cancel_at_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]?.cancel_at_period_end).toBe(true);
  });

  it('returns provider_error when the Stripe cancel fails and a retry completes it', async () => {
    await pool.query(
      `UPDATE billing_subscriptions
       SET cancel_at_period_end = false, cancel_alert_sent_at = NULL, status = 'active'
       WHERE tenant_id = $1`,
      [tenantA],
    );
    const before = alerts.length;
    fake.failNextUpdates(1);
    const failed = await app.inject({
      method: 'POST',
      url: '/api/billing/cancel',
      headers: { cookie: ownerCookie },
    });
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toEqual({ error: 'stripe_unavailable' });
    expect(alerts).toHaveLength(before);

    const retried = await app.inject({
      method: 'POST',
      url: '/api/billing/cancel',
      headers: { cookie: ownerCookie },
    });
    expect(retried.statusCode).toBe(200);
    expect(alerts).toHaveLength(before + 1);
  });
});

describe('sales worker billing gate', () => {
  it('does not call the model or send when the subscription blocks the AI', async () => {
    let decideCalls = 0;
    let settled = false;
    const database = {
      tenantAiEnabled: async () => true,
      subscriptionAllowsAi: async () => false,
      settleSalesJob: async () => {
        settled = true;
      },
      syncHandoffFromOpenPendencies: async () => {},
    };
    const outcome = await processSalesJob({
      database: database as never,
      adapters: {
        model: 'test',
        decide: async () => {
          decideCalls += 1;
          throw new Error('model must not be called');
        },
        sendWhatsAppText: async () => {
          throw new Error('WhatsApp must not be called');
        },
      },
      job: {
        id: 'job-billing-gate',
        tenantId: 'tenant-billing-gate',
        conversationId: 'conversation-billing-gate',
        generation: 1,
        decisionGeneration: 0,
        sendState: 'NONE',
      } as never,
    });
    expect(outcome).toEqual({
      outcome: 'without_send',
      reason: 'Subscription does not allow AI replies',
    });
    expect(decideCalls).toBe(0);
    expect(settled).toBe(true);
  });
});

describe('Stripe billing service', () => {
  const billingCustomer = {
    name: 'João da Silva',
    email: 'joao@email.com',
    phone: '(11) 99999-9999',
    document: '123.456.789-00',
    cpfCnpj: '123.456.789-00',
  };

  function serviceWith(database: Record<string, unknown>, sdk: Stripe) {
    return createBillingService({
      database: database as never,
      client: createStripeBillingClient(sdk, webhookSecret),
      config: billingConfig,
      billingEnabled: true,
      alertEmail: null,
      releaseKapsoAccount: async () => 'released',
    });
  }

  it('cancels the Stripe subscription when the local signup loses the race', async () => {
    const localFake = createFakeStripeSdk();
    const service = serviceWith(
      {
        getBillingSubscription: async () => ({ status: 'ok', subscription: null }),
        createBillingSubscription: async () => ({ status: 'conflict' }),
      },
      localFake.sdk,
    );
    await expect(
      service.createCheckout('auth-race', 'tenant-race', billingCustomer),
    ).resolves.toEqual({ status: 'conflict' });
    expect(localFake.subscriptionUpdates()).toEqual([
      { method: 'subscriptions.update', params: { cancel_at_period_end: true }, id: 'sub_fake_1' },
    ]);
  });

  it('maps Stripe failures to provider_error without leaking the secret key', async () => {
    const localFake = createFakeStripeSdk();
    localFake.failNextCustomers();
    const service = serviceWith(
      {
        getBillingSubscription: async () => ({ status: 'ok', subscription: null }),
      },
      localFake.sdk,
    );
    await expect(
      service.createCheckout('auth-fail', 'tenant-fail', billingCustomer),
    ).resolves.toEqual({ status: 'provider_error' });
    const client = createStripeBillingClient(localFake.sdk, webhookSecret);
    await expect(
      client.createCustomer({ name: 'x', email: 'x@example.test', tenantId: 't' }),
    ).resolves.toMatchObject({
      id: expect.stringMatching(/^cus_fake_/),
    });
    expect(() => {
      throw new StripeBillingError('provider_error');
    }).toThrow('stripe_provider_error');
  });

  it('rejects a bad webhook signature in the adapter', () => {
    const localFake = createFakeStripeSdk();
    const client = createStripeBillingClient(localFake.sdk, webhookSecret);
    expect(() => client.constructWebhookEvent('{"id":"evt_x"}', 't=1,v1=bad')).toThrowError(
      StripeBillingError,
    );
  });
});

describe('Stripe env', () => {
  it('reads price only from validated env and defaults to 19700 cents', () => {
    const env = parseStripeEnv({
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_PRICE_ID: 'price_x',
      PLATFORM_ALERT_EMAIL: 'alerta@example.test',
    });
    expect(env).toMatchObject({
      STRIPE_PRICE_ID: 'price_x',
      STRIPE_PLAN_PRICE_CENTS: 19700,
    });
    const priced = parseStripeEnv({
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_PRICE_ID: 'price_x',
      STRIPE_PLAN_PRICE_CENTS: '12345',
      PLATFORM_ALERT_EMAIL: 'alerta@example.test',
    });
    expect(priced?.STRIPE_PLAN_PRICE_CENTS).toBe(12345);
    expect(parseStripeEnv({})).toBeNull();
    // PLATFORM_ALERT_EMAIL sozinho não configura cobrança: ele também serve
    // aos alertas operacionais e não pode derrubar a API com BILLING_ENABLED=false.
    expect(parseStripeEnv({ PLATFORM_ALERT_EMAIL: 'alerta@example.test' })).toBeNull();
  });

  it('requires the intro price and its coupon together, below the plan price', () => {
    const base = {
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_PRICE_ID: 'price_x',
      PLATFORM_ALERT_EMAIL: 'alerta@example.test',
    };
    const coupon = { STRIPE_INTRO_COUPON_ID: 'inauguracao' };
    expect(parseStripeEnv({ ...base, ...coupon, STRIPE_INTRO_PRICE_CENTS: '7990' })).toMatchObject({
      STRIPE_INTRO_PRICE_CENTS: 7990,
      STRIPE_INTRO_COUPON_ID: 'inauguracao',
    });
    expect(() => parseStripeEnv({ ...base, ...coupon })).toThrow();
    expect(() => parseStripeEnv({ ...base, STRIPE_INTRO_PRICE_CENTS: '7990' })).toThrow();
    expect(() =>
      parseStripeEnv({ ...base, ...coupon, STRIPE_INTRO_PRICE_CENTS: '19700' }),
    ).toThrow();
  });

  it('defaults BILLING_ENABLED off so the API starts without any STRIPE variable', () => {
    const base = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/pulso_controlled',
      NEON_AUTH_BASE_URL: 'https://auth.example.test',
      NEON_AUTH_COOKIE_SECRET: 'controlled-environment-cookie-secret-32-bytes',
      WEB_ORIGIN: 'https://panel.example.test',
      META_APP_SECRET: 'placeholder-not-a-real-secret',
      META_WEBHOOK_VERIFY_TOKEN: 'placeholder-not-a-real-token',
    };
    expect(parseEnv(base).BILLING_ENABLED).toBe(false);
    expect(parseEnv({ ...base, BILLING_ENABLED: 'true' }).BILLING_ENABLED).toBe(true);
    expect(() => requireStripeEnv(true, { BILLING_ENABLED: 'true' })).toThrow(
      /BILLING_ENABLED=true requires STRIPE_SECRET_KEY/,
    );
    expect(requireStripeEnv(false, {})).toBeNull();
  });
});
