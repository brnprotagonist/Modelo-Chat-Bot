import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createBillingStore } from '../src/billing.js';
import { createSetupAssistantStore } from '../src/setup-assistant.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'c4100000-0000-4000-8000-000000000001';
const tenantB = 'c4100000-0000-4000-8000-000000000002';
const tenantC = 'c4100000-0000-4000-8000-000000000003';
const ownerA = 'auth-billing-owner-a';
const memberA = 'auth-billing-member-a';
const ownerB = 'auth-billing-owner-b';
const ownerC = 'auth-billing-owner-c';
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
         ($3, 'billing-owner-b@example.test', 'Dono B'),
         ($4, 'billing-owner-c@example.test', 'Dono C')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, memberA, ownerB, ownerC],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name, created_by_auth_subject, trial_eligible) VALUES
         ($1, 'billing-tenant-a', 'Empresa Cobrança A', NULL, false),
         ($2, 'billing-tenant-b', 'Empresa Cobrança B', NULL, false),
         ($3, 'billing-tenant-c', 'Empresa Teste Grátis C', $4, true)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name,
         trial_eligible = EXCLUDED.trial_eligible`,
      [tenantA, tenantB, tenantC, ownerC],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true),
         ($6, $7, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true, role = EXCLUDED.role`,
      [tenantA, ownerA, memberA, tenantB, ownerB, tenantC, ownerC],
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
    await admin.query(`DELETE FROM billing_subscriptions WHERE tenant_id IN ($1, $2, $3)`, [
      tenantA,
      tenantB,
      tenantC,
    ]);
    await admin.query(
      `UPDATE tenants SET trial_started_at = NULL, ai_enabled = false, ai_enabled_at = NULL,
         billing_exempt = false, billing_exempt_grace_ends_at = NULL
       WHERE id = $1`,
      [tenantC],
    );
    await admin.query(`DELETE FROM assistant_profile_active WHERE tenant_id = $1`, [tenantC]);
    await admin.query(`DELETE FROM assistant_profile_versions WHERE tenant_id = $1`, [tenantC]);
    await admin.query(`DELETE FROM assistant_simulation_usage WHERE tenant_id = $1`, [tenantC]);
    await admin.query(`DELETE FROM whatsapp_integrations WHERE tenant_id = $1`, [tenantC]);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  async function createSubscription(identifier = `stripe-${Math.random()}`) {
    return store.createBillingSubscription(ownerA, tenantA, {
      method: null,
      planId: 'plano-mensal',
      amountCents: 19700,
      providerIdentifier: identifier,
      externalSubscriptionId: `sub-${identifier}`,
      externalCustomerId: `cus_${identifier}`,
    });
  }

  it('lets only the company owner create and read its subscription', async () => {
    const created = await createSubscription('owner-only');
    expect(created.status).toBe('ok');
    if (created.status !== 'ok') return;
    expect(created.subscription).toMatchObject({
      tenantId: tenantA,
      status: 'pending',
      method: null,
      planId: 'plano-mensal',
      amountCents: 19700,
      banner: false,
      externalCustomerId: 'cus_owner-only',
    });
    expect(created.subscription).not.toHaveProperty('pix');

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

  it('uses stripe as the provider default and rejects rows from another provider', async () => {
    await createSubscription('provider-stripe');
    const created = await admin.query<{ provider: string }>(
      `SELECT provider FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(created.rows[0]?.provider).toBe('stripe');

    await expect(
      admin.query(
        `INSERT INTO billing_subscriptions (
           tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier
         ) VALUES ($1, 'outro-provedor', NULL, 'pending', 'plano-mensal', 19700, 'provider-invalido')`,
        [tenantC],
      ),
    ).rejects.toThrow();

    await admin.query(
      `INSERT INTO billing_webhook_events (event_key, event_type, external_subscription_id)
       VALUES ('evt-provider-default', 'invoice.paid', 'sub-provider-stripe')`,
    );
    const event = await admin.query<{ provider: string }>(
      `SELECT provider FROM billing_webhook_events WHERE event_key = 'evt-provider-default'`,
    );
    expect(event.rows[0]?.provider).toBe('stripe');
  });

  it('is idempotent and resolves the tenant only from stored provider ids', async () => {
    await createSubscription('webhook-key');
    const now = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    const event = {
      eventKey: 'invoice.paid:tx-1',
      eventType: 'invoice.paid',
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
    const row = await admin.query<{ status: string; current_period_end: Date }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]?.status).toBe('active');
    expect(row.rows[0]?.current_period_end.toISOString()).toBe(periodEnd.toISOString());

    await expect(
      store.applyBillingWebhookEvent({
        ...event,
        eventKey: 'invoice.paid:unknown',
        providerSubscriptionId: 'sub-inexistente',
      }),
    ).resolves.toEqual({ status: 'not_found' });
  });

  it('keeps AI on during 5 days of grace, pauses after, resumes on payment and cancels at 30 days', async () => {
    await createSubscription('grace');
    const start = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-grace',
      eventType: 'invoice.paid',
      providerSubscriptionId: 'sub-grace',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: start,
    });
    await store.applyBillingWebhookEvent({
      eventKey: 'renewal-pending-grace',
      eventType: 'invoice.payment_failed',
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
      eventKey: 'invoice.paid:grace-reactivation',
      eventType: 'invoice.paid',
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
    await createSubscription('cancel');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-cancel',
      eventType: 'invoice.paid',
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
    await createSubscription('cancel-webhook');
    const start = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-cancel-webhook',
      eventType: 'invoice.paid',
      providerSubscriptionId: 'sub-cancel-webhook',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: start,
    });

    const cancelDuringPeriod = {
      eventKey: 'customer.subscription.deleted:sub-cancel-webhook',
      eventType: 'customer.subscription.deleted',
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
        eventKey: 'customer.subscription.deleted:sub-cancel-webhook:past',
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
        eventKey: 'customer.subscription.deleted:sub-cancel-webhook:no-period',
      }),
    ).resolves.toMatchObject({ status: 'processed', subscriptionStatus: 'canceled' });
  });

  it('never moves the paid period back when an older invoice arrives after month 2 is confirmed', async () => {
    await createSubscription('out-of-order');
    const at = (value: string) => new Date(value);
    const confirmed = (payment: string, periodEnd: string, now: string) =>
      store.applyBillingWebhookEvent({
        eventKey: `invoice.paid:${payment}`,
        eventType: 'invoice.paid',
        providerSubscriptionId: 'sub-out-of-order',
        providerCustomerId: null,
        providerIdentifier: null,
        targetStatus: 'active',
        periodEnd: at(periodEnd),
        now: at(now),
      });

    // O invoice do mês 1 é pago e, um mês depois, o do mês 2.
    await expect(
      confirmed('pay_1', '2027-02-10T00:00:00.000Z', '2027-01-10T12:00:00.000Z'),
    ).resolves.toMatchObject({
      status: 'processed',
      subscriptionStatus: 'active',
    });
    await confirmed('pay_2', '2027-03-10T00:00:00.000Z', '2027-02-10T12:00:00.000Z');

    // Um invoice.paid atrasado do mês 1 traz fim de período 10/02: mais antigo
    // que o mês 2 já confirmado.
    await expect(
      store.applyBillingWebhookEvent({
        eventKey: 'evt-invoice-paid-late:pay_1',
        eventType: 'invoice.paid',
        providerSubscriptionId: 'sub-out-of-order',
        providerCustomerId: null,
        providerIdentifier: null,
        targetStatus: 'active',
        periodEnd: at('2027-02-10T00:00:00.000Z'),
        now: at('2027-02-11T12:00:00.000Z'),
      }),
    ).resolves.toMatchObject({ status: 'processed', subscriptionStatus: 'active' });

    const kept = await admin.query<{ status: string; current_period_end: Date }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(kept.rows[0]?.status).toBe('active');
    expect(kept.rows[0]?.current_period_end.toISOString()).toBe('2027-03-10T00:00:00.000Z');
    // Outras empresas de teste no mesmo banco também podem vencer nesta data.
    const moved = await store.runBillingLifecycle(at('2027-02-16T12:00:00.000Z'));
    expect(moved.filter(({ tenantId }) => tenantId === tenantA)).toEqual([]);
    await expect(store.subscriptionAllowsAi(tenantA, at('2027-02-16T12:00:00.000Z'))).resolves.toBe(
      true,
    );

    // Renovação de verdade, com vencimento mais novo, continua estendendo.
    await confirmed('pay_3', '2027-04-10T00:00:00.000Z', '2027-03-10T12:00:00.000Z');
    const renewed = await admin.query<{ current_period_end: Date }>(
      `SELECT current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(renewed.rows[0]?.current_period_end.toISOString()).toBe('2027-04-10T00:00:00.000Z');
  });

  it('keeps a canceled subscription canceled when a late payment event arrives', async () => {
    await createSubscription('canceled-guard');
    await store.applyBillingWebhookEvent({
      eventKey: 'customer.subscription.deleted:sub-canceled-guard',
      eventType: 'customer.subscription.deleted',
      providerSubscriptionId: 'sub-canceled-guard',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'canceled',
      periodEnd: null,
      now: new Date('2027-01-05T12:00:00.000Z'),
    });
    const canceled = await admin.query<{ status: string }>(
      `SELECT status FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(canceled.rows[0]?.status).toBe('canceled');

    // Pagamento atrasado do provedor não ressuscita a assinatura encerrada.
    await expect(
      store.applyBillingWebhookEvent({
        eventKey: 'invoice.paid:late-canceled',
        eventType: 'invoice.paid',
        providerSubscriptionId: 'sub-canceled-guard',
        providerCustomerId: null,
        providerIdentifier: null,
        targetStatus: 'active',
        periodEnd: new Date('2027-02-10T00:00:00.000Z'),
        now: new Date('2027-01-10T12:00:00.000Z'),
      }),
    ).resolves.toEqual({ status: 'ignored' });

    const row = await admin.query<{ status: string; current_period_end: Date | null }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(row.rows[0]).toEqual({ status: 'canceled', current_period_end: null });
    await expect(
      store.subscriptionAllowsAi(tenantA, new Date('2027-01-10T12:00:00.000Z')),
    ).resolves.toBe(false);
  });

  it('does not block a company without a subscription', async () => {
    await expect(store.subscriptionAllowsAi(tenantB, new Date())).resolves.toBe(true);
    await expect(store.getBillingTenantOwner(tenantB)).resolves.toBe(ownerB);
  });

  it('allows the signup company through the 7-day trial and then only with a valid subscription', async () => {
    const day0 = new Date('2026-11-16T12:00:00.000Z');
    await expect(store.subscriptionAllowsAi(tenantC, day0)).resolves.toBe(true);
    await expect(store.getBillingAccess(ownerC, tenantC, 'TENANT', day0)).resolves.toMatchObject({
      status: 'ok',
      allowsAi: true,
      trial: { startedAt: null, endsAt: null, active: false, expired: false },
    });

    await admin.query(`UPDATE tenants SET trial_started_at = $2 WHERE id = $1`, [tenantC, day0]);
    const day6 = new Date(day0.getTime() + 6 * 24 * 60 * 60 * 1000);
    await expect(store.subscriptionAllowsAi(tenantC, day6)).resolves.toBe(true);
    const during = await store.getBillingAccess(ownerC, tenantC, 'TENANT', day6);
    expect(during).toMatchObject({ status: 'ok', allowsAi: true, trial: { active: true } });
    if (during.status === 'ok') {
      expect(during.trial.endsAt?.toISOString()).toBe('2026-11-23T12:00:00.000Z');
      expect(during.trial.expired).toBe(false);
    }

    const day8 = new Date(day0.getTime() + 8 * 24 * 60 * 60 * 1000);
    await expect(store.subscriptionAllowsAi(tenantC, day8)).resolves.toBe(false);
    await expect(store.getBillingAccess(ownerC, tenantC, 'TENANT', day8)).resolves.toMatchObject({
      status: 'ok',
      allowsAi: false,
      trial: { expired: true, active: false },
    });

    await admin.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end
       ) VALUES ($1, 'card', 'active', 'plano-mensal', 19700, $2, $3)`,
      [tenantC, `provider-trial-${tenantC}`, new Date(day8.getTime() + 20 * 24 * 60 * 60 * 1000)],
    );
    await expect(store.subscriptionAllowsAi(tenantC, day8)).resolves.toBe(true);
  });

  it('keeps the AI answering for a billing-exempt company after the trial and without a subscription', async () => {
    const day0 = new Date('2026-11-16T12:00:00.000Z');
    const day8 = new Date(day0.getTime() + 8 * 24 * 60 * 60 * 1000);
    await admin.query(`UPDATE tenants SET trial_started_at = $2 WHERE id = $1`, [tenantC, day0]);
    await expect(store.subscriptionAllowsAi(tenantC, day8)).resolves.toBe(false);

    await admin.query(`UPDATE tenants SET billing_exempt = true WHERE id = $1`, [tenantC]);
    await expect(store.subscriptionAllowsAi(tenantC, day8)).resolves.toBe(true);
    const exempt = await store.getBillingAccess(ownerC, tenantC, 'TENANT', day8);
    expect(exempt).toMatchObject({
      status: 'ok',
      allowsAi: true,
      trial: { exempt: true, active: true, expired: false, endsAt: null },
    });

    // A isenção não reescreve o início do teste; removê-la devolve o portão.
    const stored = await admin.query<{ trial_started_at: Date; billing_exempt: boolean }>(
      `SELECT trial_started_at, billing_exempt FROM tenants WHERE id = $1`,
      [tenantC],
    );
    expect(stored.rows[0]?.trial_started_at.toISOString()).toBe(day0.toISOString());
    expect(stored.rows[0]?.billing_exempt).toBe(true);

    await admin.query(`UPDATE tenants SET billing_exempt = false WHERE id = $1`, [tenantC]);
    await expect(store.subscriptionAllowsAi(tenantC, day8)).resolves.toBe(false);
    await expect(store.getBillingAccess(ownerC, tenantC, 'TENANT', day8)).resolves.toMatchObject({
      status: 'ok',
      allowsAi: false,
      trial: { exempt: false, expired: true },
    });
  });

  it('records the trial only on the first AI activation and never restarts it', async () => {
    const setup = createSetupAssistantStore(admin);
    await admin.query(
      `INSERT INTO assistant_profile_versions (
         tenant_id, version, draft_revision, assistant_name, personality, objective_text,
         company_configuration, published_by_auth_subject
       ) VALUES ($1, 1, 1, 'Aurora', 'FRIENDLY_CLOSE', 'Vender pães', $3::jsonb, $2)`,
      [
        tenantC,
        ownerC,
        JSON.stringify({
          businessSummary: 'Padaria de bairro.',
          pricingPolicy: 'QUOTE_REQUIRED',
          requiredCustomerData: 'Nome e telefone.',
          handoffRules: 'Chamar uma pessoa para condições especiais.',
          catalogEntries: [],
          commercialPolicy: {
            discount: { offered: false, maxPercentPix: null },
            installments: { offered: false, maxInstallments: null, withInterest: null },
            deposit: { required: false, percent: null },
          },
        }),
      ],
    );
    await admin.query(`INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)`, [
      tenantC,
    ]);
    await admin.query(
      `INSERT INTO assistant_simulation_usage (tenant_id, attempts, last_outcome)
       VALUES ($1, 1, 'SUCCESS')`,
      [tenantC],
    );
    await admin.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
       SELECT $1, $2, 'ASSISTANT_SIMULATION_SUCCESS', 'ASSISTANT_DRAFT', gen_random_uuid()
       FROM generate_series(1, 3)`,
      [tenantC, ownerC],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
      [`trial-phone-${tenantC}`, tenantC],
    );

    const day0 = new Date('2026-11-16T12:00:00.000Z');
    await expect(setup.enableTenantAi(ownerC, tenantC, 'TENANT', day0)).resolves.toEqual({
      status: 'enabled',
    });
    const first = await admin.query<{ trial_started_at: Date }>(
      `SELECT trial_started_at FROM tenants WHERE id = $1`,
      [tenantC],
    );
    expect(first.rows[0]!.trial_started_at.toISOString()).toBe(day0.toISOString());

    await admin.query(`UPDATE tenants SET ai_enabled = false, ai_enabled_at = NULL WHERE id = $1`, [
      tenantC,
    ]);
    const day2 = new Date('2026-11-18T12:00:00.000Z');
    await expect(setup.enableTenantAi(ownerC, tenantC, 'TENANT', day2)).resolves.toEqual({
      status: 'enabled',
    });
    const again = await admin.query<{ trial_started_at: Date }>(
      `SELECT trial_started_at FROM tenants WHERE id = $1`,
      [tenantC],
    );
    expect(again.rows[0]!.trial_started_at).toEqual(first.rows[0]!.trial_started_at);
  });

  it('stores the open checkout session and clears it when the session completes', async () => {
    const created = await store.createBillingSubscription(ownerA, tenantA, {
      method: null,
      planId: 'plano-mensal',
      amountCents: 19700,
      providerIdentifier: 'checkout-session',
      externalSubscriptionId: 'sub-checkout-session',
      externalCustomerId: 'cus_checkout_session',
      checkoutSessionId: 'cs_open_1',
    });
    expect(created).toMatchObject({
      status: 'ok',
      subscription: { checkoutSessionId: 'cs_open_1' },
    });
    const stored = await admin.query<{ checkout_session_id: string }>(
      `SELECT checkout_session_id FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(stored.rows[0]?.checkout_session_id).toBe('cs_open_1');

    await store.applyBillingWebhookEvent({
      eventKey: 'checkout.session.completed:cs_open_1',
      eventType: 'checkout.session.completed',
      providerSubscriptionId: 'sub-checkout-session',
      providerCustomerId: 'cus_checkout_session',
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd: new Date('2027-01-14T12:00:00.000Z'),
      now: new Date('2026-12-15T12:00:00.000Z'),
      externalSubscriptionId: 'sub-checkout-session',
      externalCustomerId: 'cus_checkout_session',
    });
    const completed = await admin.query<{ checkout_session_id: string | null }>(
      `SELECT checkout_session_id FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(completed.rows[0]?.checkout_session_id).toBeNull();
  });

  it('reports a second subscription for the same customer so the service can cancel the extra', async () => {
    await createSubscription('mismatch');
    const now = new Date('2026-12-15T12:00:00.000Z');
    await store.applyBillingWebhookEvent({
      eventKey: 'started-mismatch',
      eventType: 'invoice.paid',
      providerSubscriptionId: 'sub-mismatch',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd: new Date('2027-01-14T12:00:00.000Z'),
      now,
    });

    await expect(
      store.applyBillingWebhookEvent({
        eventKey: 'checkout.session.completed:extra',
        eventType: 'checkout.session.completed',
        providerSubscriptionId: 'sub_extra',
        providerCustomerId: 'cus_mismatch',
        providerIdentifier: null,
        targetStatus: 'active',
        periodEnd: new Date('2027-01-14T12:00:00.000Z'),
        now,
        externalSubscriptionId: 'sub_extra',
        externalCustomerId: 'cus_mismatch',
      }),
    ).resolves.toEqual({
      status: 'ignored',
      tenantId: tenantA,
      trackedSubscriptionId: 'sub-mismatch',
      extraSubscriptionId: 'sub_extra',
    });

    const kept = await admin.query<{ status: string; external_subscription_id: string }>(
      `SELECT status, external_subscription_id FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(kept.rows[0]).toEqual({ status: 'active', external_subscription_id: 'sub-mismatch' });
  });

  it('applies 0076 on the current schema backfilling trial eligibility from signup', async () => {
    const scratchName = `pulso_f2_t1_mig76_${Math.floor(Math.random() * 1_000_000)}`;
    const maintenanceUrl = new URL(databaseUrl!);
    maintenanceUrl.pathname = '/postgres';
    const scratchUrl = new URL(databaseUrl!);
    scratchUrl.pathname = `/${scratchName}`;
    const maintenance = new Pool({ connectionString: maintenanceUrl.toString() });
    try {
      await maintenance.query(`CREATE DATABASE ${scratchName}`);
      await migrate(scratchUrl.toString());
      const scratch = new Pool({ connectionString: scratchUrl.toString() });
      try {
        // Volta ao estado pré-0076 (função do 0070, sem as colunas novas) já
        // com empresas dos dois nascimentos.
        await scratch.query(`
          CREATE OR REPLACE FUNCTION protect_tenant_billing_exemption() RETURNS trigger
          LANGUAGE plpgsql AS $$
          DECLARE
            changed boolean;
          BEGIN
            IF TG_OP = 'INSERT' THEN
              changed := NEW.billing_exempt
                OR NEW.billing_exempt_changed_at IS NOT NULL
                OR NEW.billing_exempt_changed_by IS NOT NULL;
            ELSE
              changed := NEW.billing_exempt IS DISTINCT FROM OLD.billing_exempt
                OR NEW.billing_exempt_changed_at IS DISTINCT FROM OLD.billing_exempt_changed_at
                OR NEW.billing_exempt_changed_by IS DISTINCT FROM OLD.billing_exempt_changed_by;
            END IF;
            IF changed
               AND NOT app_platform_catalog()
               AND NOT has_table_privilege(current_user, 'tenants', 'TRIGGER') THEN
              RAISE EXCEPTION 'billing exemption is platform-admin only'
                USING ERRCODE = 'insufficient_privilege';
            END IF;
            RETURN NEW;
          END;
          $$`);
        await scratch.query(
          `DROP POLICY billing_subscriptions_platform_read ON billing_subscriptions`,
        );
        await scratch.query(`ALTER TABLE tenants DROP COLUMN billing_exempt_grace_ends_at`);
        await scratch.query(`ALTER TABLE tenants DROP COLUMN trial_eligible`);
        const signupTenant = 'd7600000-0000-4000-8000-000000000001';
        const invitedTenant = 'd7600000-0000-4000-8000-000000000002';
        await scratch.query(
          `INSERT INTO tenants (id, slug, name, created_by_auth_subject) VALUES
             ($1, 'mig76-signup', 'Mig76 Signup', 'auth-mig76-signup'),
             ($2, 'mig76-invited', 'Mig76 Invited', NULL)`,
          [signupTenant, invitedTenant],
        );

        const migration = await readFile(
          new URL('../migrations/0076_billing_trial_grace.sql', import.meta.url),
          'utf8',
        );
        await scratch.query(migration);

        const rows = await scratch.query<{
          id: string;
          trial_eligible: boolean;
          billing_exempt_grace_ends_at: Date | null;
        }>(
          `SELECT id, trial_eligible, billing_exempt_grace_ends_at
           FROM tenants WHERE id IN ($1, $2) ORDER BY id`,
          [signupTenant, invitedTenant],
        );
        expect(rows.rows).toEqual([
          { id: signupTenant, trial_eligible: true, billing_exempt_grace_ends_at: null },
          { id: invitedTenant, trial_eligible: false, billing_exempt_grace_ends_at: null },
        ]);
      } finally {
        await scratch.end();
      }
    } finally {
      await maintenance.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
      await maintenance.end();
    }
  });

  it('applies 0074 on a database that already holds an asaas webhook row', async () => {
    const scratchName = `pulso_mig74_${Math.floor(Math.random() * 1_000_000)}`;
    const maintenanceUrl = new URL(databaseUrl!);
    maintenanceUrl.pathname = '/postgres';
    const scratchUrl = new URL(databaseUrl!);
    scratchUrl.pathname = `/${scratchName}`;
    const maintenance = new Pool({ connectionString: maintenanceUrl.toString() });
    try {
      await maintenance.query(`CREATE DATABASE ${scratchName}`);
      await migrate(scratchUrl.toString());
      const scratch = new Pool({ connectionString: scratchUrl.toString() });
      try {
        // Volta ao estado pré-0074 (CHECK do 0073) já com a linha 'asaas'
        // dos smoke tests de ativação em produção.
        await scratch.query(
          `ALTER TABLE billing_webhook_events ALTER COLUMN provider SET DEFAULT 'asaas'`,
        );
        await scratch.query(
          `ALTER TABLE billing_webhook_events DROP CONSTRAINT billing_webhook_events_provider_check`,
        );
        await scratch.query(
          `ALTER TABLE billing_webhook_events
             ADD CONSTRAINT billing_webhook_events_provider_check
             CHECK (provider IN ('amplopay', 'asaas'))`,
        );
        await scratch.query(`ALTER TABLE billing_subscriptions DROP COLUMN checkout_session_id`);
        await scratch.query(`ALTER TABLE billing_subscriptions ADD COLUMN pix_code text`);
        await scratch.query(`ALTER TABLE billing_subscriptions ADD COLUMN pix_image text`);
        await scratch.query(`ALTER TABLE billing_subscriptions ALTER COLUMN method SET NOT NULL`);
        await scratch.query(
          `INSERT INTO billing_webhook_events (provider, event_key, event_type)
           VALUES ('asaas', 'evt-smoke-asaas', 'invoice.paid')`,
        );

        const migration = await readFile(
          new URL('../migrations/0074_billing_stripe.sql', import.meta.url),
          'utf8',
        );
        await scratch.query(migration);

        const kept = await scratch.query<{ provider: string }>(
          `SELECT provider FROM billing_webhook_events WHERE event_key = 'evt-smoke-asaas'`,
        );
        expect(kept.rows[0]?.provider).toBe('asaas');

        await scratch.query(
          `INSERT INTO billing_webhook_events (event_key, event_type)
           VALUES ('evt-nova-stripe', 'invoice.paid')`,
        );
        const created = await scratch.query<{ provider: string }>(
          `SELECT provider FROM billing_webhook_events WHERE event_key = 'evt-nova-stripe'`,
        );
        expect(created.rows[0]?.provider).toBe('stripe');

        const column = await scratch.query(
          `SELECT column_name FROM information_schema.columns
           WHERE table_name = 'billing_subscriptions' AND column_name = 'checkout_session_id'`,
        );
        expect(column.rows).toHaveLength(1);
      } finally {
        await scratch.end();
      }
    } finally {
      await maintenance.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
      await maintenance.end();
    }
  });
});
