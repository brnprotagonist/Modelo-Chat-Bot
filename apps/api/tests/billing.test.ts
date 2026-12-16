import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { AsaasError, createAsaasClient, type AsaasFetch } from '../src/billing/asaas-client.js';
import {
  createBillingService,
  validAsaasToken,
  type BillingAlert,
} from '../src/billing/service.js';
import { parseAsaasEnv, parseEnv, requireAsaasEnv } from '../src/config/env.js';
import { processSalesJob } from '../src/sales/worker.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'c4200000-0000-4000-8000-000000000001';
const tenantB = 'c4200000-0000-4000-8000-000000000002';
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
const memberCookie = fakeNeonSessionCookie('auth-member-ticket50');
const ownerBCookie = fakeNeonSessionCookie('auth-platform-owner-b');
const secretKey = 'super-secret-asaas-key';
const webhookToken = 'webhook-token-123456';
const customer = {
  name: 'João da Silva',
  email: 'joao@email.com',
  phone: '(11) 99999-9999',
  document: '123.456.789-00',
};

type FakeAsaasCall = {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
};

/** Asaas falso no nível do HTTP: o cliente real monta URL, headers e parse. */
function createFakeAsaas() {
  const calls: FakeAsaasCall[] = [];
  const customers: Array<Record<string, unknown>> = [];
  const subscriptions = new Map<string, Record<string, unknown>>();
  const payments = new Map<string, Record<string, unknown>>();
  let customerSeq = 0;
  let subscriptionSeq = 0;
  let paymentSeq = 0;
  let failDeletes = 0;
  let failPixQr = 0;

  const fetchImpl: AsaasFetch = async (url, init) => {
    const parsedUrl = new URL(url);
    const path = parsedUrl.pathname;
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ method: init.method, url, headers: init.headers, body });
    const json = (data: unknown, status = 200) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => data,
    });

    if (init.method === 'GET' && path === '/v3/customers') {
      const email = parsedUrl.searchParams.get('email');
      return json({ object: 'list', data: customers.filter((c) => c.email === email) });
    }
    if (init.method === 'POST' && path === '/v3/customers') {
      customerSeq += 1;
      const created = { id: `cus_fake_${customerSeq}`, ...(body ?? {}) };
      customers.push(created);
      return json(created);
    }
    if (init.method === 'POST' && path === '/v3/subscriptions') {
      subscriptionSeq += 1;
      paymentSeq += 1;
      const subscription = {
        id: `sub_fake_${subscriptionSeq}`,
        object: 'subscription',
        ...(body ?? {}),
      };
      subscriptions.set(subscription.id, subscription);
      payments.set(subscription.id, {
        id: `pay_fake_${paymentSeq}`,
        object: 'payment',
        subscription: subscription.id,
        billingType: body?.billingType,
        invoiceUrl: `https://www.asaas.com/i/pay_fake_${paymentSeq}`,
      });
      return json(subscription);
    }
    const subscriptionPayments = /^\/v3\/subscriptions\/([^/]+)\/payments$/.exec(path);
    if (init.method === 'GET' && subscriptionPayments) {
      const payment = payments.get(decodeURIComponent(subscriptionPayments[1]!));
      return json({ object: 'list', data: payment ? [payment] : [] });
    }
    const pixQr = /^\/v3\/payments\/([^/]+)\/pixQrCode$/.exec(path);
    if (init.method === 'GET' && pixQr) {
      if (failPixQr > 0) {
        failPixQr -= 1;
        return json({ errors: [{ code: 'x', description: 'QR code indisponível' }] }, 500);
      }
      const paymentId = decodeURIComponent(pixQr[1]!);
      return json({
        payload: `0002010102122653BR.GOV.BCB.PIX-${paymentId}`,
        encodedImage:
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
        expirationDate: '2027-01-01 23:59:59',
      });
    }
    const deleteSubscription = /^\/v3\/subscriptions\/([^/]+)$/.exec(path);
    if (init.method === 'DELETE' && deleteSubscription) {
      const subscriptionId = decodeURIComponent(deleteSubscription[1]!);
      if (subscriptionId === 'sub_ausente') return json({ deleted: false }, 404);
      if (failDeletes > 0) {
        failDeletes -= 1;
        return json({ errors: [{ code: 'x', description: 'falha simulada' }] }, 500);
      }
      return json({ deleted: true, id: subscriptionId });
    }
    return json({ errors: [{ code: 'not_found', description: path }] }, 404);
  };

  return {
    fetch: fetchImpl,
    calls,
    customers,
    subscriptions,
    failNextDeletes(count: number) {
      failDeletes = count;
    },
    failNextPixQr(count = 1) {
      failPixQr = count;
    },
    subscriptionPosts() {
      return calls.filter((c) => c.method === 'POST' && c.url.endsWith('/v3/subscriptions'));
    },
    customerPosts() {
      return calls.filter((c) => c.method === 'POST' && c.url.endsWith('/v3/customers'));
    },
    deleteCalls() {
      return calls.filter((c) => c.method === 'DELETE');
    },
    subscriptionByExternalReference(reference: string) {
      return [...subscriptions.values()].find((s) => s.externalReference === reference);
    },
  };
}

function dueDateInDays(days: number): Date {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

function addOneMonth(date: Date): Date {
  const next = new Date(date.getTime());
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

describeWithDatabase('billing routes', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let cardApp: Awaited<ReturnType<typeof buildApp>>;
  let disabledApp: Awaited<ReturnType<typeof buildApp>>;
  const fake = createFakeAsaas();
  const client = createAsaasClient({
    baseUrl: 'https://api-sandbox.asaas.com/v3',
    apiKey: secretKey,
    fetch: fake.fetch,
  });
  let pixProviderIdentifier = '';
  let pixSubscriptionId = '';
  let cardProviderIdentifier = '';
  let cardSubscriptionId = '';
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
      asaasClient: client,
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

  function webhook(payload: Record<string, unknown>, token: string | null = webhookToken) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/asaas',
      headers: {
        'content-type': 'application/json',
        ...(token ? { 'asaas-access-token': token } : {}),
      },
      payload,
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
      pix: { code: '0002010102122653BR.GOV.BCB.PIX-pay_fake_1' },
    });
    expect(body.pix).toEqual({
      code: '0002010102122653BR.GOV.BCB.PIX-pay_fake_1',
      image:
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    });

    const customerPost = fake.customerPosts().at(-1)!;
    expect(customerPost.url).toBe('https://api-sandbox.asaas.com/v3/customers');
    expect(customerPost.headers).toMatchObject({ access_token: secretKey });
    expect(customerPost.body).toEqual({
      name: 'João da Silva',
      email: 'joao@email.com',
      phone: '11999999999',
      cpfCnpj: '12345678900',
    });
    const subscriptionPost = fake.subscriptionPosts().at(-1)!;
    expect(subscriptionPost.url).toBe('https://api-sandbox.asaas.com/v3/subscriptions');
    expect(subscriptionPost.body).toMatchObject({
      billingType: 'PIX',
      value: 97,
      cycle: 'MONTHLY',
      customer: 'cus_fake_1',
    });
    expect(subscriptionPost.body?.nextDueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(subscriptionPost.body).not.toHaveProperty('pixAutomaticAuthorizationMode');
    pixProviderIdentifier = String(subscriptionPost.body?.externalReference);
    expect(pixProviderIdentifier).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    pixSubscriptionId = String(fake.subscriptionByExternalReference(pixProviderIdentifier)?.id);
    expect(pixSubscriptionId).toBe('sub_fake_1');
    const row = await pool.query<{ provider: string }>(
      `SELECT provider FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]?.provider).toBe('asaas');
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
    const subscriptionsBefore = fake.subscriptionPosts().length;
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
    expect(fake.subscriptionPosts()).toHaveLength(subscriptionsBefore);
  });

  it('rejects card data in the customer payload before any card data exists', async () => {
    const cardData = await app.inject({
      method: 'POST',
      url: '/api/billing/card-checkout',
      headers: { cookie: ownerBCookie, 'content-type': 'application/json' },
      payload: { ...customer, card: { number: '4111111111111111', cvv: '123' } },
    });
    expect(cardData.statusCode).toBe(400);
    expect(cardData.json()).toEqual({ error: 'invalid_billing_customer' });
  });

  it('creates the hosted card subscription when the flag is on and reuses the Asaas customer', async () => {
    const customerWithoutDocument = {
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
    };
    const card = await cardApp.inject({
      method: 'POST',
      url: '/api/billing/card-checkout',
      headers: { cookie: ownerBCookie, 'content-type': 'application/json' },
      payload: { ...customerWithoutDocument, cpfCnpj: '123.456.789-00' },
    });
    expect(card.statusCode).toBe(201);
    expect(card.json()).toEqual({ checkoutUrl: 'https://www.asaas.com/i/pay_fake_2' });
    const subscriptionPost = fake.subscriptionPosts().at(-1)!;
    expect(subscriptionPost.body).toMatchObject({
      billingType: 'CREDIT_CARD',
      value: 97,
      cycle: 'MONTHLY',
      customer: 'cus_fake_1',
    });
    // Mesmo e-mail/documento: o cliente do Asaas é reaproveitado, não duplicado.
    expect(fake.customerPosts()).toHaveLength(1);
    cardProviderIdentifier = String(subscriptionPost.body?.externalReference);
    cardSubscriptionId = String(fake.subscriptionByExternalReference(cardProviderIdentifier)?.id);
    expect(cardSubscriptionId).toBe('sub_fake_2');
    expect(JSON.stringify(fake.calls)).not.toContain('4111111111111111');
    expect(JSON.stringify(card.json())).not.toContain(secretKey);
  });

  it('activates the card subscription through the payment subscription id', async () => {
    expect(cardSubscriptionId).not.toBe('');
    const dueDate = dueDateInDays(20);
    const paid = await cardApp.inject({
      method: 'POST',
      url: '/webhooks/asaas',
      headers: { 'content-type': 'application/json', 'asaas-access-token': webhookToken },
      payload: {
        id: 'evt_card_confirmed_1',
        event: 'PAYMENT_CONFIRMED',
        payment: {
          id: 'pay_fake_2',
          subscription: cardSubscriptionId,
          customer: 'cus_fake_1',
          billingType: 'CREDIT_CARD',
          dueDate: dueDate.toISOString().slice(0, 10),
        },
      },
    });
    expect(paid.statusCode).toBe(200);
    expect(paid.json()).toEqual({ status: 'processed' });
    const row = await pool.query<{
      tenant_id: string;
      status: string;
      method: string;
      current_period_end: Date;
    }>(
      `SELECT tenant_id, status, method, current_period_end FROM billing_subscriptions
       WHERE tenant_id = $1`,
      [tenantB],
    );
    expect(row.rows[0]).toMatchObject({
      tenant_id: tenantB,
      status: 'active',
      method: 'card',
    });
    expect(row.rows[0]!.current_period_end.toISOString()).toBe(addOneMonth(dueDate).toISOString());
  });

  it('validates the webhook token, is idempotent, maps events and never touches another company', async () => {
    const dueDate = dueDateInDays(20);
    const dueDateString = dueDate.toISOString().slice(0, 10);
    const expectedPeriodEnd = addOneMonth(dueDate).toISOString();
    const paidEvent = {
      id: 'evt_pix_paid_1',
      event: 'PAYMENT_RECEIVED',
      payment: {
        id: 'pay_fake_1',
        subscription: pixSubscriptionId,
        customer: 'cus_fake_1',
        billingType: 'PIX',
        dueDate: dueDateString,
        paymentDate: '2026-12-15',
      },
    };
    const eventsBefore = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_webhook_events WHERE provider = 'asaas'`,
    );

    const wrongToken = await webhook(paidEvent, 'wrong-token');
    expect(wrongToken.statusCode).toBe(401);
    const missingToken = await webhook(paidEvent, null);
    expect(missingToken.statusCode).toBe(401);
    const eventsAfterWrong = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM billing_webhook_events WHERE provider = 'asaas'`,
    );
    expect(eventsAfterWrong.rows[0]?.count).toBe(eventsBefore.rows[0]?.count);
    const stillPending = await pool.query<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(stillPending.rows[0]?.status).toBe('pending');

    const processed = await webhook(paidEvent);
    expect(processed.statusCode).toBe(200);
    expect(processed.json()).toEqual({ status: 'processed' });
    const active = await pool.query<{ status: string; current_period_end: Date; pix_code: string }>(
      `SELECT status, current_period_end, pix_code FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(active.rows[0]?.status).toBe('active');
    expect(active.rows[0]?.current_period_end.toISOString()).toBe(expectedPeriodEnd);
    expect(active.rows[0]?.pix_code).toBeNull();

    const overdue = await webhook({
      id: 'evt_pix_overdue_1',
      event: 'PAYMENT_OVERDUE',
      payment: {
        id: 'pay_fake_1',
        subscription: pixSubscriptionId,
        dueDate: dueDateString,
        externalReference: null,
        paymentDate: null,
        confirmedDate: null,
      },
    });
    expect(overdue.json()).toEqual({ status: 'processed' });

    const replay = await webhook(paidEvent);
    expect(replay.json()).toEqual({ status: 'duplicate' });
    const afterReplay = await pool.query<{ status: string; current_period_end: Date }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(afterReplay.rows[0]?.status).toBe('pending');
    expect(afterReplay.rows[0]?.current_period_end.toISOString()).toBe(expectedPeriodEnd);

    // Evento da empresa B não altera a empresa A.
    const otherDueDate = dueDateInDays(25);
    const other = await webhook({
      id: 'evt_other_received_1',
      event: 'PAYMENT_RECEIVED',
      payment: {
        id: 'pay_fake_2',
        subscription: cardSubscriptionId,
        dueDate: otherDueDate.toISOString().slice(0, 10),
      },
    });
    expect(other.json()).toEqual({ status: 'processed' });
    const aUnchanged = await pool.query<{ status: string; current_period_end: Date }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(aUnchanged.rows[0]?.status).toBe('pending');
    expect(aUnchanged.rows[0]?.current_period_end.toISOString()).toBe(expectedPeriodEnd);
    const bRow = await pool.query<{ status: string; current_period_end: Date }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantB],
    );
    expect(bRow.rows[0]?.status).toBe('active');
    expect(bRow.rows[0]?.current_period_end.toISOString()).toBe(
      addOneMonth(otherDueDate).toISOString(),
    );

    const unknown = await webhook({
      id: 'evt_unknown_1',
      event: 'PAYMENT_CREATED',
      payment: { id: 'pay_fake_1', subscription: pixSubscriptionId },
    });
    expect(unknown.json()).toEqual({ status: 'ignored' });

    const deleted = await webhook({
      id: 'evt_pix_deleted_1',
      event: 'SUBSCRIPTION_DELETED',
      subscription: { id: pixSubscriptionId, externalReference: pixProviderIdentifier },
    });
    expect(deleted.json()).toEqual({ status: 'processed' });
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

  it('releases the Kapso account only after the paid period on a canceled webhook, linked by externalReference', async () => {
    releases.length = 0;
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, current_period_end
       ) VALUES ($1, 'asaas', 'pix', 'active', 'plano-mensal-pulso', 9700, 'provider-cancel-window',
         'sub-cancel-window', now() + interval '10 days')
       ON CONFLICT (tenant_id) DO UPDATE SET provider = 'asaas', status = 'active', method = 'pix',
         provider_identifier = 'provider-cancel-window',
         external_subscription_id = 'sub-cancel-window', cancel_at_period_end = false,
         kapso_released_at = NULL, current_period_end = now() + interval '10 days'`,
      [tenantA],
    );
    const cancelPayload = {
      id: 'evt-cancel-window-1',
      event: 'SUBSCRIPTION_DELETED',
      subscription: { id: 'sub-inexistente', externalReference: 'provider-cancel-window' },
    };

    const duringPeriod = await webhook(cancelPayload);
    expect(duringPeriod.json()).toEqual({ status: 'processed' });
    expect(releases).toEqual([]);
    const deferred = await pool.query<{ status: string; cancel_at_period_end: boolean }>(
      `SELECT status, cancel_at_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(deferred.rows[0]).toEqual({ status: 'active', cancel_at_period_end: true });

    const replay = await webhook(cancelPayload);
    expect(replay.json()).toEqual({ status: 'duplicate' });
    expect(releases).toEqual([]);

    await pool.query(
      `UPDATE billing_subscriptions SET current_period_end = now() - interval '1 day'
       WHERE tenant_id = $1`,
      [tenantA],
    );
    const afterPeriod = await webhook({
      ...cancelPayload,
      id: 'evt-cancel-window-2',
      subscription: { id: 'sub-cancel-window' },
    });
    expect(afterPeriod.json()).toEqual({ status: 'processed' });
    expect(releases).toEqual([tenantA]);
    const ended = await pool.query<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(ended.rows[0]!.status).toBe('canceled');

    const afterReplay = await webhook({
      ...cancelPayload,
      id: 'evt-cancel-window-2',
      subscription: { id: 'sub-cancel-window' },
    });
    expect(afterReplay.json()).toEqual({ status: 'duplicate' });
    expect(releases).toEqual([tenantA]);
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

  it('cancels in the Asaas and in the database and sends the platform alert exactly once', async () => {
    const periodEnd = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000).toISOString();
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id, current_period_end
       ) VALUES ($1, 'asaas', 'card', 'active', 'plano-mensal-pulso', 9700, 'provider-cancel',
         'sub-cancel-api', $2)
       ON CONFLICT (tenant_id) DO UPDATE SET provider = 'asaas', status = 'active',
         external_subscription_id = 'sub-cancel-api', provider_identifier = 'provider-cancel',
         cancel_at_period_end = false, cancel_alert_sent_at = NULL, current_period_end = $2`,
      [tenantA, periodEnd],
    );
    const deletesBefore = fake.deleteCalls().length;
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
    expect(fake.deleteCalls()).toHaveLength(deletesBefore + 1);
    expect(fake.deleteCalls().at(-1)?.url).toBe(
      'https://api-sandbox.asaas.com/v3/subscriptions/sub-cancel-api',
    );
    expect(fake.deleteCalls().at(-1)?.headers).toMatchObject({ access_token: secretKey });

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
    const row = await pool.query<{ cancel_at_period_end: boolean }>(
      `SELECT cancel_at_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]?.cancel_at_period_end).toBe(true);
  });

  it('returns provider_error when the Asaas cancel fails and a retry completes it', async () => {
    await pool.query(
      `UPDATE billing_subscriptions
       SET cancel_at_period_end = false, cancel_alert_sent_at = NULL, status = 'active'
       WHERE tenant_id = $1`,
      [tenantA],
    );
    const before = alerts.length;
    fake.failNextDeletes(1);
    const failed = await app.inject({
      method: 'POST',
      url: '/api/billing/cancel',
      headers: { cookie: ownerCookie },
    });
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toEqual({ error: 'asaas_unavailable' });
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

describe('Asaas client', () => {
  const asaasCustomer = {
    name: 'João da Silva',
    email: 'joao@email.com',
    phone: '(11) 99999-9999',
    cpfCnpj: '123.456.789-00',
  };

  it('creates or reuses the customer and returns the first Pix charge QR code', async () => {
    const fake = createFakeAsaas();
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: fake.fetch,
    });
    const first = await client.createPixSubscription({
      identifier: 'assinatura-123',
      amountCents: 9700,
      customer: asaasCustomer,
      nextDueDate: '2026-12-20',
    });
    const second = await client.createPixSubscription({
      identifier: 'assinatura-124',
      amountCents: 9700,
      customer: asaasCustomer,
      nextDueDate: '2026-12-20',
    });
    expect(first.pixCode).toBe('0002010102122653BR.GOV.BCB.PIX-pay_fake_1');
    expect(first.pixImage).toMatch(/^data:image\/png;base64,/);
    expect(first.externalSubscriptionId).toBe('sub_fake_1');
    expect(second.externalCustomerId).toBe(first.externalCustomerId);
    expect(fake.customerPosts()).toHaveLength(1);
    expect(
      fake.calls.filter((c) => c.method === 'GET' && c.url.includes('/customers?')),
    ).toHaveLength(2);
    const posts = fake.subscriptionPosts();
    expect(JSON.parse(JSON.stringify(posts[0]?.body))).toEqual({
      customer: 'cus_fake_1',
      billingType: 'PIX',
      value: 97,
      nextDueDate: '2026-12-20',
      cycle: 'MONTHLY',
      description: 'Plano Pulso mensal',
      externalReference: 'assinatura-123',
    });
    expect(fake.calls.at(-1)?.url).toBe(
      'https://api-sandbox.asaas.com/v3/payments/pay_fake_2/pixQrCode',
    );
    for (const call of fake.calls) {
      expect(call.headers.access_token).toBe(secretKey);
      expect(JSON.stringify(call)).not.toContain('123.456.789-00');
    }
  });

  it('returns the hosted invoiceUrl for a card subscription', async () => {
    const fake = createFakeAsaas();
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: fake.fetch,
    });
    const result = await client.createCardSubscription({
      identifier: 'assinatura-card-123',
      amountCents: 9700,
      customer: asaasCustomer,
      nextDueDate: '2026-12-20',
    });
    expect(result).toEqual({
      externalSubscriptionId: 'sub_fake_1',
      externalCustomerId: 'cus_fake_1',
      invoiceUrl: 'https://www.asaas.com/i/pay_fake_1',
    });
    expect(fake.subscriptionPosts().at(-1)?.body).toMatchObject({
      billingType: 'CREDIT_CARD',
      externalReference: 'assinatura-card-123',
    });
  });

  it('waits the 60s the Asaas recommends while the card subscription is validated', async () => {
    const fake = createFakeAsaas();
    const slowFetch: AsaasFetch = async (url, init) => {
      if (init.method === 'POST' && url.endsWith('/v3/subscriptions')) {
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
      return fake.fetch(url, init);
    };
    // O timeout padrão (50ms aqui) abortaria a criação no cartão; a criação
    // no cartão usa um piso de 60s para não gerar assinatura duplicada.
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: slowFetch,
      timeoutMs: 50,
    });
    await expect(
      client.createCardSubscription({
        identifier: 'assinatura-card-lenta',
        amountCents: 9700,
        customer: asaasCustomer,
        nextDueDate: '2026-12-20',
      }),
    ).resolves.toMatchObject({ invoiceUrl: 'https://www.asaas.com/i/pay_fake_1' });
  });

  it('cancels the subscription it created when the first Pix charge has no QR code', async () => {
    const fake = createFakeAsaas();
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: fake.fetch,
    });
    fake.failNextPixQr();
    await expect(
      client.createPixSubscription({
        identifier: 'assinatura-sem-qr',
        amountCents: 9700,
        customer: asaasCustomer,
        nextDueDate: '2026-12-20',
      }),
    ).rejects.toMatchObject({ kind: 'http', status: 500 });
    // Sem QR, a assinatura ficaria cobrando sem linha no banco.
    expect(fake.deleteCalls().at(-1)?.url).toBe(
      'https://api-sandbox.asaas.com/v3/subscriptions/sub_fake_1',
    );
  });

  it('cancels the Asaas subscription when the local signup loses the race', async () => {
    const fake = createFakeAsaas();
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: fake.fetch,
    });
    const service = createBillingService({
      database: {
        getBillingSubscription: async () => ({ status: 'ok', subscription: null }),
        createBillingSubscription: async () => ({ status: 'conflict' }),
      } as never,
      client,
      config: {
        planId: 'plano-mensal-pulso',
        amountCents: 9700,
        cardCheckoutEnabled: false,
        webOrigin: 'https://painel.example.test',
        alertEmail: 'plataforma@example.test',
        webhookToken,
      },
      billingEnabled: true,
      alertEmail: null,
      releaseKapsoAccount: async () => 'released',
    });
    await expect(
      service.createPixSubscription('auth-race', 'tenant-race', {
        name: asaasCustomer.name,
        email: asaasCustomer.email,
        phone: asaasCustomer.phone,
        document: asaasCustomer.cpfCnpj,
        cpfCnpj: asaasCustomer.cpfCnpj,
      }),
    ).resolves.toEqual({ status: 'conflict' });
    expect(fake.deleteCalls()).toHaveLength(1);
    expect(fake.deleteCalls()[0]?.url).toBe(
      'https://api-sandbox.asaas.com/v3/subscriptions/sub_fake_1',
    );
  });

  it('cancels the subscription by id', async () => {
    const fake = createFakeAsaas();
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: fake.fetch,
    });
    await client.cancelSubscription('sub_fake_9');
    expect(fake.deleteCalls().at(-1)?.url).toBe(
      'https://api-sandbox.asaas.com/v3/subscriptions/sub_fake_9',
    );
  });

  it('treats a subscription already removed in the Asaas as canceled', async () => {
    const fake = createFakeAsaas();
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: fake.fetch,
    });
    await expect(client.cancelSubscription('sub_ausente')).resolves.toBeUndefined();
  });

  it('maps http errors to a typed error without the api key', async () => {
    const client = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: async () => ({
        ok: false,
        status: 500,
        json: async () => ({ errors: [{ code: 'x', description: secretKey }] }),
      }),
    });
    await expect(
      client.createPixSubscription({
        identifier: 'x',
        amountCents: 9700,
        customer: asaasCustomer,
        nextDueDate: '2026-12-20',
      }),
    ).rejects.toMatchObject({ kind: 'http', status: 500, message: 'asaas_http_500' });
    await expect(
      client.createPixSubscription({
        identifier: 'x',
        amountCents: 9700,
        customer: asaasCustomer,
        nextDueDate: '2026-12-20',
      }),
    ).rejects.toThrowError(AsaasError);
  });

  it('maps invalid responses and timeouts to typed errors', async () => {
    const invalid = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    });
    await expect(
      invalid.createPixSubscription({
        identifier: 'x',
        amountCents: 9700,
        customer: asaasCustomer,
        nextDueDate: '2026-12-20',
      }),
    ).rejects.toMatchObject({ kind: 'invalid_response' });

    const hanging = createAsaasClient({
      baseUrl: 'https://api-sandbox.asaas.com/v3',
      apiKey: secretKey,
      timeoutMs: 10,
      fetch: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    });
    await expect(
      hanging.createPixSubscription({
        identifier: 'x',
        amountCents: 9700,
        customer: asaasCustomer,
        nextDueDate: '2026-12-20',
      }),
    ).rejects.toMatchObject({ kind: 'http', status: null });
  });

  it('validates the webhook token in constant time', () => {
    expect(validAsaasToken(webhookToken, webhookToken)).toBe(true);
    expect(validAsaasToken(webhookToken, 'webhook-token-123457')).toBe(false);
    expect(validAsaasToken(webhookToken, 'short')).toBe(false);
  });

  it('reads price only from validated env', () => {
    const env = parseAsaasEnv({
      ASAAS_API_KEY: 'key',
      ASAAS_WEBHOOK_TOKEN: 'token-123456',
      ASAAS_PLAN_PRICE_CENTS: '12345',
      ASAAS_CARD_ENABLED: 'true',
      PLATFORM_ALERT_EMAIL: 'alerta@example.test',
      ASAAS_BASE_URL: '',
    });
    expect(env).toMatchObject({
      ASAAS_BASE_URL: 'https://api-sandbox.asaas.com/v3',
      ASAAS_PLAN_PRICE_CENTS: 12345,
      ASAAS_CARD_ENABLED: true,
    });
    expect(parseAsaasEnv({})).toBeNull();
    // PLATFORM_ALERT_EMAIL sozinho não configura cobrança: ele também serve
    // aos alertas operacionais e não pode derrubar a API com BILLING_ENABLED=false.
    expect(parseAsaasEnv({ PLATFORM_ALERT_EMAIL: 'alerta@example.test' })).toBeNull();
  });

  it('defaults BILLING_ENABLED off so the API starts without any ASAAS variable', () => {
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
    expect(() => requireAsaasEnv(true, { BILLING_ENABLED: 'true' })).toThrow(
      /BILLING_ENABLED=true requires ASAAS_API_KEY/,
    );
    expect(requireAsaasEnv(false, {})).toBeNull();
  });
});
