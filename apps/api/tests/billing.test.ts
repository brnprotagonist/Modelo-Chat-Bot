import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { AmploPayClient, AmploPayCustomer } from '../src/billing/amplopay-client.js';
import { createAmploPayClient } from '../src/billing/amplopay-client.js';
import type { BillingAlert } from '../src/billing/service.js';
import { parseAmploPayEnv, parseEnv, requireAmploPayEnv } from '../src/config/env.js';
import { processSalesJob } from '../src/sales/worker.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'c4200000-0000-4000-8000-000000000001';
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
const memberCookie = fakeNeonSessionCookie('auth-member-ticket50');
const ownerBCookie = fakeNeonSessionCookie('auth-platform-owner-b');
const secretKey = 'super-secret-amplopay-key';
const webhookToken = 'webhook-token-123456';
const customer = {
  name: 'João da Silva',
  email: 'joao@email.com',
  phone: '(11) 99999-9999',
  document: '123.456.789-00',
};

class FakeAmploPayClient implements AmploPayClient {
  pixCalls: Array<{
    identifier: string;
    amountCents: number;
    planId: string;
    customer: AmploPayCustomer;
    callbackUrl?: string;
  }> = [];
  checkoutCalls: Array<{
    identifier: string;
    planId: string;
    amountCents: number;
    customer: AmploPayCustomer;
    thankYouPage: string;
  }> = [];

  async createPixSubscription(input: {
    identifier: string;
    amountCents: number;
    planId: string;
    customer: AmploPayCustomer;
    callbackUrl?: string;
  }) {
    this.pixCalls.push(input);
    return {
      externalSubscriptionId: 'sub-api-1',
      externalCustomerId: 'client-api-1',
      pixCode: '0002010102112653BR.GOV.BCB.PIX',
      pixImage: 'https://app.amplopay.com/api/v1/pix/qr/abc',
    };
  }

  async createCheckout(input: {
    identifier: string;
    planId: string;
    amountCents: number;
    customer: AmploPayCustomer;
    thankYouPage: string;
  }) {
    this.checkoutCalls.push(input);
    return { checkoutUrl: 'https://app.amplopay.com/checkout/ckxyz123?session=abc' };
  }
}

describeWithDatabase('billing routes', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cardApp: Awaited<ReturnType<typeof buildApp>>;
  let disabledApp: Awaited<ReturnType<typeof buildApp>>;
  const client = new FakeAmploPayClient();
  let cardProviderIdentifier = '';
  const alerts: BillingAlert[] = [];
  const releases: string[] = [];
  const logs: string[] = [];
  const billingConfig = {
    planId: 'plano-mensal-pulso',
    amountCents: 9700,
    cardCheckoutEnabled: false,
    webOrigin: 'http://127.0.0.1:5173',
    alertEmail: 'plataforma@example.test',
    webhookToken,
    callbackUrl: 'https://api.example.test/webhooks/amplopay',
  };

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-owner-a', 'owner-a@example.test', 'Dono A'),
         ('auth-member-ticket50', 'member@example.test', 'Integrante A'),
         ('auth-platform-owner-b', 'owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'billing-api-a', 'Empresa API A'),
         ('c4200000-0000-4000-8000-000000000002', 'billing-api-b', 'Empresa API B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, 'auth-platform-owner-a', 'OWNER', true),
         ($1, 'auth-member-ticket50', 'MEMBER', true),
         ('c4200000-0000-4000-8000-000000000002', 'auth-platform-owner-b', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA],
    );
    authServer = await startFakeNeonAuth();
    const common = {
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      amploPayClient: client,
      billingAlertEmail: async (message: BillingAlert) => {
        alerts.push(message);
      },
      releaseKapsoAccount: async (tenantId: string) => {
        releases.push(tenantId);
        return 'released' as const;
      },
      logger: { write: (message: string) => logs.push(message) },
    };
    app = await buildApp({ ...common, billingConfig });
    cardApp = await buildApp({
      ...common,
      billingConfig: { ...billingConfig, cardCheckoutEnabled: true },
    });
    disabledApp = await buildApp({ ...common, billingEnabled: false });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await cardApp.close();
    await disabledApp.close();
    await authServer.close();
    await pool.end();
  });

  async function createPix() {
    return app.inject({
      method: 'POST',
      url: '/api/billing/pix-subscription',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: customer,
    });
  }

  it('creates the Pix subscription with config price and returns QR plus copy-and-paste code', async () => {
    const response = await createPix();
    expect(response.statusCode).toBe(201);
    const body = response.json() as {
      subscription: Record<string, unknown>;
      pix: { code: string; image: string };
    };
    expect(body.subscription).toMatchObject({
      status: 'pending',
      method: 'pix',
      planId: 'plano-mensal-pulso',
      amountCents: 9700,
      pix: { code: '0002010102112653BR.GOV.BCB.PIX' },
    });
    expect(body.pix).toEqual({
      code: '0002010102112653BR.GOV.BCB.PIX',
      image: 'https://app.amplopay.com/api/v1/pix/qr/abc',
    });
    expect(client.pixCalls.at(-1)).toMatchObject({
      amountCents: 9700,
      planId: 'plano-mensal-pulso',
      callbackUrl: 'https://api.example.test/webhooks/amplopay',
      customer,
    });
    expect(JSON.stringify(body)).not.toContain(secretKey);
  });

  it('keeps the subscription owner-only and never exposes another company', async () => {
    const member = await app.inject({
      method: 'POST',
      url: '/api/billing/pix-subscription',
      headers: { cookie: memberCookie, 'content-type': 'application/json' },
      payload: customer,
    });
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'owner_required' });

    const other = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerBCookie },
    });
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual({
      subscription: null,
      cardCheckoutAvailable: false,
      billingEnabled: true,
      trial: { startedAt: null, endsAt: null, active: false, expired: false, exempt: false },
    });

    const own = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerCookie },
    });
    expect(own.json()).toMatchObject({
      subscription: { tenantId: tenantA, planId: 'plano-mensal-pulso' },
    });
  });

  it('reports card checkout availability from the flag on the subscription read', async () => {
    const off = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerBCookie },
    });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toMatchObject({ cardCheckoutAvailable: false });

    const on = await cardApp.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerBCookie },
    });
    expect(on.statusCode).toBe(200);
    expect(on.json()).toMatchObject({ cardCheckoutAvailable: true });
  });

  it('rejects a second subscription and the card path when the flag is off', async () => {
    const duplicate = await createPix();
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toEqual({ error: 'subscription_already_exists' });

    const card = await app.inject({
      method: 'POST',
      url: '/api/billing/card-checkout',
      headers: { cookie: ownerCookie, 'content-type': 'application/json' },
      payload: customer,
    });
    expect(card.statusCode).toBe(503);
    expect(card.json()).toEqual({ error: 'card_checkout_not_available' });
    expect(client.checkoutCalls).toHaveLength(0);
  });

  it('rejects the card path when the flag is off before any card data exists', async () => {
    const cardData = await app.inject({
      method: 'POST',
      url: '/api/billing/card-checkout',
      headers: { cookie: ownerBCookie, 'content-type': 'application/json' },
      payload: { ...customer, card: { number: '4111111111111111', cvv: '123' } },
    });
    expect(cardData.statusCode).toBe(400);
    expect(cardData.json()).toEqual({ error: 'invalid_billing_customer' });
  });

  it('creates the hosted checkout with Pulso colors when the flag is on', async () => {
    const card = await cardApp.inject({
      method: 'POST',
      url: '/api/billing/card-checkout',
      headers: { cookie: ownerBCookie, 'content-type': 'application/json' },
      payload: customer,
    });
    expect(card.statusCode).toBe(201);
    expect(card.json()).toEqual({
      checkoutUrl: 'https://app.amplopay.com/checkout/ckxyz123?session=abc',
    });
    const checkout = client.checkoutCalls.at(-1);
    expect(checkout).toMatchObject({
      planId: 'plano-mensal-pulso',
      amountCents: 9700,
      thankYouPage: 'http://127.0.0.1:5173/#configuracoes',
      customer,
    });
    expect(checkout?.identifier).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    cardProviderIdentifier = checkout!.identifier;
    expect(JSON.stringify(card.json())).not.toContain(secretKey);
  });

  it('activates the card subscription through the identifier sent to checkout', async () => {
    expect(cardProviderIdentifier).not.toBe('');
    const paid = await cardApp.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: {
        event: 'TRANSACTION_PAID',
        token: webhookToken,
        id: 'evt-card-paid-1',
        transaction: {
          id: 'card-transaction-1',
          identifier: cardProviderIdentifier,
          status: 'COMPLETED',
          paymentMethod: 'CREDIT_CARD',
          payedAt: '2026-11-14T12:00:00.000Z',
        },
      },
    });
    expect(paid.statusCode).toBe(200);
    expect(paid.json()).toEqual({ status: 'processed' });
    const row = await pool.query<{ tenant_id: string; status: string; method: string }>(
      `SELECT tenant_id, status, method FROM billing_subscriptions
       WHERE tenant_id = 'c4200000-0000-4000-8000-000000000002'`,
    );
    expect(row.rows[0]).toEqual({
      tenant_id: 'c4200000-0000-4000-8000-000000000002',
      status: 'active',
      method: 'card',
    });
  });

  it('validates the webhook token and is idempotent across replays', async () => {
    const futurePeriodEnd = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();
    const paid = {
      event: 'TRANSACTION_PAID',
      token: webhookToken,
      id: 'evt-paid-1',
      client: { id: 'client-api-1', name: 'João da Silva' },
      transaction: {
        id: '1pned18asp',
        status: 'COMPLETED',
        paymentMethod: 'PIX',
        amount: 97,
        currency: 'BRL',
        createdAt: '2026-11-14T12:00:00.000Z',
        payedAt: '2026-11-14T12:00:00.000Z',
        identifier: 'ignored-if-subscription-id-exists',
        pixInformation: { qrCode: '00020101br.gov.bcb.pix2563pix', endToEndId: 'E123' },
      },
      subscription: { id: 'sub-api-1', currentPeriodEnd: futurePeriodEnd },
      orderItems: [],
    };
    const invalid = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: { ...paid, token: 'wrong-token' },
    });
    expect(invalid.statusCode).toBe(401);
    const pending = await pool.query<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(pending.rows[0]?.status).toBe('pending');

    const processed = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: paid,
    });
    expect(processed.statusCode).toBe(200);
    expect(processed.json()).toEqual({ status: 'processed' });

    const renewalPending = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: {
        event: 'SUBSCRIPTION_RENEWAL_PENDING',
        token: webhookToken,
        subscription: { id: 'sub-api-1' },
      },
    });
    expect(renewalPending.json()).toEqual({ status: 'processed' });

    const replay = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: paid,
    });
    expect(replay.json()).toEqual({ status: 'duplicate' });
    const afterReplay = await pool.query<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(afterReplay.rows[0]?.status).toBe('pending');

    const unknown = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: { event: 'SESSION_CREATED', token: webhookToken, id: 'evt-unknown' },
    });
    expect(unknown.json()).toEqual({ status: 'ignored' });

    const canceled = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: {
        event: 'SUBSCRIPTION_CANCELED',
        token: webhookToken,
        id: 'evt-canceled-1',
        subscription: { id: 'sub-api-1' },
      },
    });
    expect(canceled.json()).toEqual({ status: 'processed' });
    expect(releases).not.toContain(tenantA);
    const keptUntilPeriodEnd = await pool.query<{
      status: string;
      cancel_at_period_end: boolean;
    }>(`SELECT status, cancel_at_period_end FROM billing_subscriptions WHERE tenant_id = $1`, [
      tenantA,
    ]);
    expect(keptUntilPeriodEnd.rows[0]).toEqual({ status: 'pending', cancel_at_period_end: true });

    const secretLeak = logs.join('\n');
    expect(secretLeak).not.toContain(secretKey);
    expect(secretLeak).not.toContain(webhookToken);
  });

  it('releases the Kapso account only after the paid period on a canceled webhook', async () => {
    releases.length = 0;
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, current_period_end
       ) VALUES ($1, 'pix', 'active', 'plano-mensal-pulso', 9700, 'provider-cancel-window',
         'sub-cancel-window', now() + interval '10 days')
       ON CONFLICT (tenant_id) DO UPDATE SET status = 'active', method = 'pix',
         external_subscription_id = 'sub-cancel-window', cancel_at_period_end = false,
         kapso_released_at = NULL, current_period_end = now() + interval '10 days'`,
      [tenantA],
    );
    const cancelPayload = {
      event: 'SUBSCRIPTION_CANCELED',
      token: webhookToken,
      id: 'evt-cancel-window-1',
      subscription: { id: 'sub-cancel-window' },
    };

    const duringPeriod = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: cancelPayload,
    });
    expect(duringPeriod.json()).toEqual({ status: 'processed' });
    expect(releases).toEqual([]);
    const deferred = await pool.query<{ status: string; cancel_at_period_end: boolean }>(
      `SELECT status, cancel_at_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(deferred.rows[0]).toEqual({ status: 'active', cancel_at_period_end: true });

    const replay = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: cancelPayload,
    });
    expect(replay.json()).toEqual({ status: 'duplicate' });
    expect(releases).toEqual([]);

    await pool.query(
      `UPDATE billing_subscriptions SET current_period_end = now() - interval '1 day'
       WHERE tenant_id = $1`,
      [tenantA],
    );
    const afterPeriod = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: { ...cancelPayload, id: 'evt-cancel-window-2' },
    });
    expect(afterPeriod.json()).toEqual({ status: 'processed' });
    expect(releases).toEqual([tenantA]);
    const ended = await pool.query<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(ended.rows[0]!.status).toBe('canceled');

    const afterReplay = await app.inject({
      method: 'POST',
      url: '/webhooks/amplopay',
      headers: { 'content-type': 'application/json' },
      payload: { ...cancelPayload, id: 'evt-cancel-window-2' },
    });
    expect(afterReplay.json()).toEqual({ status: 'duplicate' });
    expect(releases).toEqual([tenantA]);
  });

  it('returns the exemption flag from the subscription read even with billing off', async () => {
    const tenantB = 'c4200000-0000-4000-8000-000000000002';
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
        trial: { exempt: true, active: true, expired: false, endsAt: null },
      });
    } finally {
      await pool.query(
        `UPDATE tenants SET billing_exempt = false, trial_started_at = NULL WHERE id = $1`,
        [tenantB],
      );
    }
  });

  it('serves the subscription read with billing disabled and refuses to create charges', async () => {
    const read = await disabledApp.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie: ownerCookie },
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({
      billingEnabled: false,
      cardCheckoutAvailable: false,
      trial: { startedAt: null, endsAt: null, active: false, expired: false },
    });

    for (const path of [
      '/api/billing/pix-subscription',
      '/api/billing/card-checkout',
      '/api/billing/cancel',
    ]) {
      const response = await disabledApp.inject(
        path === '/api/billing/cancel'
          ? {
              method: 'POST',
              url: path,
              headers: { cookie: ownerCookie },
            }
          : {
              method: 'POST',
              url: path,
              headers: { cookie: ownerCookie, 'content-type': 'application/json' },
              payload: customer,
            },
      );
      expect(response.statusCode).toBe(503);
      expect(response.json()).toEqual({ error: 'billing_disabled' });
    }
  });

  it('sends the platform cancellation alert exactly once', async () => {
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, current_period_end
       ) VALUES ($1, 'card', 'active', 'plano-mensal-pulso', 9700, 'provider-cancel',
         'sub-cancel-api', '2026-12-14T12:00:00.000Z')
       ON CONFLICT (tenant_id) DO UPDATE SET status = 'active',
         current_period_end = '2026-12-14T12:00:00.000Z'`,
      [tenantA],
    );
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
      amountCents: 9700,
    });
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

describe('AmploPay client', () => {
  it('sends the documented Pix subscription payload and parses the QR response', async () => {
    const calls: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> =
      [];
    const client = createAmploPayClient({
      baseUrl: 'https://app.amplopay.com/api/v1',
      publicKey: 'public-key',
      secretKey,
      fetch: async (url, init) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            transactionId: 'clwuwmn4i0007emp9lgn66u1h',
            status: 'OK',
            fee: 2.5,
            order: { id: 'cm92389', url: 'https://app.amplopay.com/order/1' },
            pix: {
              code: '00020101021126530014BR.GOV.BCB.PIX...',
              image: 'https://app.amplopay.com/api/v1/pix/qr/000201...',
              base64: '',
            },
            subscription: { id: 'sub-from-response' },
          }),
        };
      },
    });
    const result = await client.createPixSubscription({
      identifier: 'assinatura-123',
      amountCents: 9700,
      planId: 'plano-mensal',
      customer,
      callbackUrl: 'https://example.com/webhooks/payment',
    });
    expect(calls[0]?.url).toBe('https://app.amplopay.com/api/v1/gateway/pix/subscription');
    expect(calls[0]?.init.headers).toMatchObject({
      'x-public-key': 'public-key',
      'x-secret-key': secretKey,
    });
    expect(JSON.parse(calls[0]!.init.body)).toEqual({
      identifier: 'assinatura-123',
      amount: 97,
      client: customer,
      product: { id: 'plano-mensal', name: 'Plano Pulso', price: 97 },
      subscription: { periodicityType: 'MONTHS', periodicity: 1, firstChargeIn: 0 },
      callbackUrl: 'https://example.com/webhooks/payment',
    });
    expect(result).toEqual({
      externalSubscriptionId: 'sub-from-response',
      externalCustomerId: null,
      pixCode: '00020101021126530014BR.GOV.BCB.PIX...',
      pixImage: 'https://app.amplopay.com/api/v1/pix/qr/000201...',
    });
  });

  it('sends the subscription identifier on the hosted checkout payload', async () => {
    const calls: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> =
      [];
    const client = createAmploPayClient({
      baseUrl: 'https://app.amplopay.com/api/v1',
      publicKey: 'public-key',
      secretKey,
      fetch: async (url, init) => {
        calls.push({ url, init });
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            checkoutUrl: 'https://app.amplopay.com/checkout/c1',
          }),
        };
      },
    });
    await client.createCheckout({
      identifier: 'assinatura-card-123',
      planId: 'plano-mensal',
      amountCents: 9700,
      customer,
      thankYouPage: 'https://painel.example.test/#configuracoes',
    });
    expect(calls[0]?.url).toBe('https://app.amplopay.com/api/v1/gateway/checkout');
    expect(JSON.parse(calls[0]!.init.body)).toMatchObject({
      identifier: 'assinatura-card-123',
      product: { externalId: 'plano-mensal' },
    });
  });

  it('reads price and plan only from validated env', () => {
    const env = parseAmploPayEnv({
      AMPLOPAY_PUBLIC_KEY: 'public',
      AMPLOPAY_SECRET_KEY: 'secret',
      AMPLOPAY_WEBHOOK_TOKEN: 'token-123456',
      AMPLOPAY_PLAN_ID: 'plano-env',
      AMPLOPAY_PLAN_PRICE_CENTS: '12345',
      PLATFORM_ALERT_EMAIL: 'alerta@example.test',
      AMPLOPAY_CALLBACK_URL: '',
    });
    expect(env).toMatchObject({
      AMPLOPAY_PLAN_ID: 'plano-env',
      AMPLOPAY_PLAN_PRICE_CENTS: 12345,
      AMPLOPAY_CARD_CHECKOUT_ENABLED: false,
    });
    expect(env?.AMPLOPAY_CALLBACK_URL).toBeUndefined();
    expect(parseAmploPayEnv({})).toBeNull();
  });

  it('defaults BILLING_ENABLED off so the API starts without any AmploPay variable', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://localhost/pulso_controlled',
      NEON_AUTH_BASE_URL: 'https://auth.example.test',
      NEON_AUTH_COOKIE_SECRET: 'controlled-environment-cookie-secret-32-bytes',
      WEB_ORIGIN: 'https://panel.example.test',
      META_APP_SECRET: 'placeholder-not-a-real-secret',
      META_WEBHOOK_VERIFY_TOKEN: 'placeholder-not-a-real-token',
    });
    expect(env.BILLING_ENABLED).toBe(false);
    expect(
      parseEnv({
        BILLING_ENABLED: 'true',
        DATABASE_URL: 'postgresql://localhost/pulso_controlled',
        NEON_AUTH_BASE_URL: 'https://auth.example.test',
        NEON_AUTH_COOKIE_SECRET: 'controlled-environment-cookie-secret-32-bytes',
        WEB_ORIGIN: 'https://panel.example.test',
        META_APP_SECRET: 'placeholder-not-a-real-secret',
        META_WEBHOOK_VERIFY_TOKEN: 'placeholder-not-a-real-token',
      }).BILLING_ENABLED,
    ).toBe(true);
    expect(() => requireAmploPayEnv(true, { BILLING_ENABLED: 'true' })).toThrow(
      /BILLING_ENABLED=true requires/,
    );
    expect(requireAmploPayEnv(false, {})).toBeNull();
  });
});
