import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createBillingStore } from '../src/billing.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'c4100000-0000-4000-8000-000000000001';
const tenantB = 'c4100000-0000-4000-8000-000000000002';
const ownerA = 'auth-billing-owner-a';
const memberA = 'auth-billing-member-a';
const ownerB = 'auth-billing-owner-b';
const password = 'billing-subscriptions-test';

describeWithDatabase('billing subscriptions', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createBillingStore>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'billing-owner-a@example.test', 'Dono A'),
         ($2, 'billing-member-a@example.test', 'Integrante A'),
         ($3, 'billing-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'billing-tenant-a', 'Empresa Cobrança A'),
         ($2, 'billing-tenant-b', 'Empresa Cobrança B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true, role = EXCLUDED.role`,
      [tenantA, ownerA, memberA, tenantB, ownerB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_billing_rls_test') THEN
          CREATE ROLE pulso_billing_rls_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_billing_rls_test`,
      `GRANT SELECT, INSERT, UPDATE ON
         billing_subscriptions, billing_webhook_events, memberships, tenants,
         membership_permissions, tenant_invitations
       TO pulso_billing_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_billing_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_billing_rls_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
    store = createBillingStore(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM billing_webhook_events`);
    await admin.query(`DELETE FROM billing_subscriptions WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  async function createPix(identifier = `pix-${Math.random()}`) {
    return store.createBillingSubscription(ownerA, tenantA, {
      method: 'pix',
      planId: 'plano-mensal',
      amountCents: 9700,
      providerIdentifier: identifier,
      externalSubscriptionId: `sub-${identifier}`,
      externalCustomerId: `customer-${identifier}`,
      pixCode: '0002010102112653BR.GOV.BCB.PIX',
      pixImage: 'https://app.amplopay.com/api/v1/pix/qr/abc',
    });
  }

  it('lets only the company owner create and read its subscription', async () => {
    const created = await createPix('owner-only');
    expect(created.status).toBe('ok');
    if (created.status !== 'ok') return;
    expect(created.subscription).toMatchObject({
      tenantId: tenantA,
      status: 'pending',
      method: 'pix',
      planId: 'plano-mensal',
      amountCents: 9700,
      banner: false,
      pix: {
        code: '0002010102112653BR.GOV.BCB.PIX',
        image: 'https://app.amplopay.com/api/v1/pix/qr/abc',
      },
    });

    await expect(store.getBillingSubscription(memberA, tenantA)).resolves.toEqual({
      status: 'forbidden',
    });
    await expect(store.getBillingSubscription(ownerB, tenantA)).resolves.toEqual({
      status: 'forbidden',
    });
    await expect(store.getBillingSubscription(ownerB, tenantB)).resolves.toEqual({
      status: 'ok',
      subscription: null,
    });
    const own = await store.getBillingSubscription(ownerA, tenantA);
    expect(own).toMatchObject({ status: 'ok', subscription: { tenantId: tenantA } });
  });

  it('is idempotent and resolves the tenant only from stored provider ids', async () => {
    await createPix('webhook-key');
    const now = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    const event = {
      eventKey: 'TRANSACTION_PAID:tx-1',
      eventType: 'TRANSACTION_PAID',
      providerSubscriptionId: 'sub-webhook-key',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active' as const,
      periodEnd,
      now,
    };
    await expect(store.applyBillingWebhookEvent(event)).resolves.toMatchObject({
      status: 'processed',
      tenantId: tenantA,
      subscriptionStatus: 'active',
    });
    await expect(store.applyBillingWebhookEvent(event)).resolves.toEqual({ status: 'duplicate' });
    const row = await admin.query<{ status: string; current_period_end: Date; pix_code: string }>(
      `SELECT status, current_period_end, pix_code FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]?.status).toBe('active');
    expect(row.rows[0]?.current_period_end.toISOString()).toBe(periodEnd.toISOString());
    expect(row.rows[0]?.pix_code).toBeNull();

    await expect(
      store.applyBillingWebhookEvent({
        ...event,
        eventKey: 'TRANSACTION_PAID:unknown',
        providerSubscriptionId: 'sub-inexistente',
      }),
    ).resolves.toEqual({ status: 'not_found' });
  });

  it('keeps AI on during 5 days of grace, pauses after, resumes on payment and cancels at 30 days', async () => {
    await createPix('grace');
    const start = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-grace',
      eventType: 'SUBSCRIPTION_STARTED',
      providerSubscriptionId: 'sub-grace',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: start,
    });
    await store.applyBillingWebhookEvent({
      eventKey: 'renewal-pending-grace',
      eventType: 'SUBSCRIPTION_RENEWAL_PENDING',
      providerSubscriptionId: 'sub-grace',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'pending',
      periodEnd: null,
      now: periodEnd,
    });

    const day4 = new Date(periodEnd.getTime() + 4 * 24 * 60 * 60 * 1000);
    await expect(store.subscriptionAllowsAi(tenantA, day4)).resolves.toBe(true);
    const pending = await store.getBillingSubscription(ownerA, tenantA, 'TENANT', day4);
    expect(pending).toMatchObject({
      status: 'ok',
      subscription: { status: 'pending', banner: true, daysOfGraceLeft: 1 },
    });
    expect((await store.runBillingLifecycle(day4)).length).toBe(0);

    const day6 = new Date(periodEnd.getTime() + 6 * 24 * 60 * 60 * 1000);
    await expect(store.runBillingLifecycle(day6)).resolves.toContainEqual({
      tenantId: tenantA,
      from: 'pending',
      to: 'paused',
    });
    await expect(store.subscriptionAllowsAi(tenantA, day6)).resolves.toBe(false);

    const paid = new Date(periodEnd.getTime() + 6 * 24 * 60 * 60 * 1000);
    const nextPeriodEnd = new Date('2027-01-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'TRANSACTION_PAID:grace-reactivation',
      eventType: 'TRANSACTION_PAID',
      providerSubscriptionId: 'sub-grace',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd: nextPeriodEnd,
      now: paid,
    });
    await expect(store.subscriptionAllowsAi(tenantA, paid)).resolves.toBe(true);

    const day31 = new Date(nextPeriodEnd.getTime() + 31 * 24 * 60 * 60 * 1000);
    await expect(store.runBillingLifecycle(day31)).resolves.toContainEqual({
      tenantId: tenantA,
      from: 'active',
      to: 'canceled',
    });
    await expect(store.subscriptionAllowsAi(tenantA, day31)).resolves.toBe(false);
    await expect(store.listBillingSubscriptionsPendingKapsoRelease()).resolves.toContain(tenantA);
    await store.markBillingKapsoReleased(tenantA, day31);
    await expect(store.listBillingSubscriptionsPendingKapsoRelease()).resolves.not.toContain(
      tenantA,
    );
  });

  it('cancels only at the paid period end and sends the alert claim once', async () => {
    await createPix('cancel');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-cancel',
      eventType: 'SUBSCRIPTION_STARTED',
      providerSubscriptionId: 'sub-cancel',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: new Date('2026-11-14T12:00:00.000Z'),
    });

    const requested = await store.requestBillingCancellation(ownerA, tenantA, 'TENANT', periodEnd);
    expect(requested).toMatchObject({
      status: 'ok',
      alertPending: true,
      subscription: { status: 'active', cancelAtPeriodEnd: true },
    });
    const beforeEnd = new Date(periodEnd.getTime() - 60_000);
    expect(await store.runBillingLifecycle(beforeEnd)).toHaveLength(0);
    await expect(store.claimBillingCancelAlert(tenantA, beforeEnd)).resolves.toBe(true);
    await expect(store.claimBillingCancelAlert(tenantA, beforeEnd)).resolves.toBe(false);
    await expect(store.runBillingLifecycle(periodEnd)).resolves.toContainEqual({
      tenantId: tenantA,
      from: 'active',
      to: 'canceled',
    });
    await expect(store.listBillingSubscriptionsPendingKapsoRelease()).resolves.toContain(tenantA);
  });

  it('honors the paid period of a canceled webhook before ending access', async () => {
    await createPix('cancel-webhook');
    const start = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-cancel-webhook',
      eventType: 'SUBSCRIPTION_STARTED',
      providerSubscriptionId: 'sub-cancel-webhook',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: start,
    });

    const cancelDuringPeriod = {
      eventKey: 'SUBSCRIPTION_CANCELED:sub-cancel-webhook',
      eventType: 'SUBSCRIPTION_CANCELED',
      providerSubscriptionId: 'sub-cancel-webhook',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'canceled' as const,
      periodEnd: null,
      now: new Date('2026-11-20T12:00:00.000Z'),
    };
    await expect(store.applyBillingWebhookEvent(cancelDuringPeriod)).resolves.toMatchObject({
      status: 'processed',
      tenantId: tenantA,
      subscriptionStatus: 'active',
    });
    const deferred = await admin.query<{
      status: string;
      cancel_at_period_end: boolean;
      kapso_released_at: Date | null;
    }>(
      `SELECT status, cancel_at_period_end, kapso_released_at
       FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(deferred.rows[0]).toEqual({
      status: 'active',
      cancel_at_period_end: true,
      kapso_released_at: null,
    });
    await expect(store.subscriptionAllowsAi(tenantA, cancelDuringPeriod.now)).resolves.toBe(true);
    await expect(store.listBillingSubscriptionsPendingKapsoRelease()).resolves.not.toContain(
      tenantA,
    );
    await expect(store.applyBillingWebhookEvent(cancelDuringPeriod)).resolves.toEqual({
      status: 'duplicate',
    });

    await expect(store.runBillingLifecycle(periodEnd)).resolves.toContainEqual({
      tenantId: tenantA,
      from: 'active',
      to: 'canceled',
    });
    await expect(store.listBillingSubscriptionsPendingKapsoRelease()).resolves.toContain(tenantA);

    const pastEnd = new Date('2026-11-01T12:00:00.000Z');
    await admin.query(
      `UPDATE billing_subscriptions
       SET status = 'active', current_period_end = $2, cancel_at_period_end = false,
           kapso_released_at = NULL
       WHERE tenant_id = $1`,
      [tenantA, pastEnd],
    );
    await expect(
      store.applyBillingWebhookEvent({
        ...cancelDuringPeriod,
        eventKey: 'SUBSCRIPTION_CANCELED:sub-cancel-webhook:past',
        now: new Date('2026-11-15T12:00:00.000Z'),
      }),
    ).resolves.toMatchObject({ status: 'processed', subscriptionStatus: 'canceled' });
    const ended = await admin.query<{ status: string; cancel_at_period_end: boolean }>(
      `SELECT status, cancel_at_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(ended.rows[0]).toEqual({ status: 'canceled', cancel_at_period_end: false });

    await admin.query(
      `UPDATE billing_subscriptions
       SET status = 'pending', current_period_end = NULL, cancel_at_period_end = false
       WHERE tenant_id = $1`,
      [tenantA],
    );
    await expect(
      store.applyBillingWebhookEvent({
        ...cancelDuringPeriod,
        eventKey: 'SUBSCRIPTION_CANCELED:sub-cancel-webhook:no-period',
      }),
    ).resolves.toMatchObject({ status: 'processed', subscriptionStatus: 'canceled' });
  });

  it('does not block a company without a subscription', async () => {
    await expect(store.subscriptionAllowsAi(tenantB, new Date())).resolves.toBe(true);
    await expect(store.getBillingTenantOwner(tenantB)).resolves.toBe(ownerB);
  });
});
