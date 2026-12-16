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
      `INSERT INTO tenants (id, slug, name, created_by_auth_subject) VALUES
         ($1, 'billing-tenant-a', 'Empresa Cobrança A', NULL),
         ($2, 'billing-tenant-b', 'Empresa Cobrança B', NULL),
         ($3, 'billing-tenant-c', 'Empresa Teste Grátis C', $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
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
         billing_exempt = false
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

  async function createPix(identifier = `pix-${Math.random()}`) {
    return store.createBillingSubscription(ownerA, tenantA, {
      method: 'pix',
      planId: 'plano-mensal',
      amountCents: 9700,
      providerIdentifier: identifier,
      externalSubscriptionId: `sub-${identifier}`,
      externalCustomerId: `customer-${identifier}`,
      pixCode: '0002010102112653BR.GOV.BCB.PIX',
      pixImage: 'https://www.asaas.com/i/pix-qr-abc',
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
        image: 'https://www.asaas.com/i/pix-qr-abc',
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

  it('uses asaas as the provider default and keeps provider rows from before the migration valid', async () => {
    await createPix('provider-asaas');
    const created = await admin.query<{ provider: string }>(
      `SELECT provider FROM billing_subscriptions WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(created.rows[0]?.provider).toBe('asaas');

    await admin.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier,
         external_subscription_id
       ) VALUES ($1, 'amplopay', 'pix', 'pending', 'plano-mensal', 9700, 'provider-legado', 'sub-legado')`,
      [tenantB],
    );
    await expect(store.getBillingSubscription(ownerB, tenantB)).resolves.toMatchObject({
      status: 'ok',
      subscription: { tenantId: tenantB, status: 'pending' },
    });

    await expect(
      admin.query(
        `INSERT INTO billing_subscriptions (
           tenant_id, provider, method, status, plan_id, amount_cents, provider_identifier
         ) VALUES ($1, 'outro-provedor', 'pix', 'pending', 'plano-mensal', 9700, 'provider-invalido')`,
        [tenantC],
      ),
    ).rejects.toThrow();

    await admin.query(
      `INSERT INTO billing_webhook_events (event_key, event_type, external_subscription_id)
       VALUES ('evt-provider-default', 'PAYMENT_RECEIVED', 'sub-provider-asaas')`,
    );
    const event = await admin.query<{ provider: string }>(
      `SELECT provider FROM billing_webhook_events WHERE event_key = 'evt-provider-default'`,
    );
    expect(event.rows[0]?.provider).toBe('asaas');
  });

  it('is idempotent and resolves the tenant only from stored provider ids', async () => {
    await createPix('webhook-key');
    const now = new Date('2026-11-14T12:00:00.000Z');
    const periodEnd = new Date('2026-12-14T12:00:00.000Z');
    const event = {
      eventKey: 'PAYMENT_RECEIVED:tx-1',
      eventType: 'PAYMENT_RECEIVED',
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
        eventKey: 'PAYMENT_RECEIVED:unknown',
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
      eventType: 'PAYMENT_RECEIVED',
      providerSubscriptionId: 'sub-grace',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: start,
    });
    await store.applyBillingWebhookEvent({
      eventKey: 'renewal-pending-grace',
      eventType: 'PAYMENT_OVERDUE',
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
      eventKey: 'PAYMENT_RECEIVED:grace-reactivation',
      eventType: 'PAYMENT_RECEIVED',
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
      eventType: 'PAYMENT_RECEIVED',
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
      eventType: 'PAYMENT_RECEIVED',
      providerSubscriptionId: 'sub-cancel-webhook',
      providerCustomerId: null,
      providerIdentifier: null,
      targetStatus: 'active',
      periodEnd,
      now: start,
    });

    const cancelDuringPeriod = {
      eventKey: 'SUBSCRIPTION_DELETED:sub-cancel-webhook',
      eventType: 'SUBSCRIPTION_DELETED',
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
        eventKey: 'SUBSCRIPTION_DELETED:sub-cancel-webhook:past',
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
        eventKey: 'SUBSCRIPTION_DELETED:sub-cancel-webhook:no-period',
      }),
    ).resolves.toMatchObject({ status: 'processed', subscriptionStatus: 'canceled' });
  });

  it('never moves the paid period back when the month-1 receipt arrives after month 2 is confirmed', async () => {
    await createPix('out-of-order');
    const at = (value: string) => new Date(value);
    const confirmed = (payment: string, periodEnd: string, now: string) =>
      store.applyBillingWebhookEvent({
        eventKey: `PAYMENT_CONFIRMED:${payment}`,
        eventType: 'PAYMENT_CONFIRMED',
        providerSubscriptionId: 'sub-out-of-order',
        providerCustomerId: null,
        providerIdentifier: null,
        targetStatus: 'active',
        periodEnd: at(periodEnd),
        now: at(now),
      });

    // Cartão aprovado: o Asaas confirma o mês 1 e, um mês depois, o mês 2.
    await expect(
      confirmed('pay_1', '2027-02-10T00:00:00.000Z', '2027-01-10T12:00:00.000Z'),
    ).resolves.toMatchObject({
      status: 'processed',
      subscriptionStatus: 'active',
    });
    await confirmed('pay_2', '2027-03-10T00:00:00.000Z', '2027-02-10T12:00:00.000Z');

    // O RECEIVED do mês 1 liquida em 11/02 e traz vencimento 10/01, ou seja,
    // fim de período 10/02: mais antigo que o mês 2 já confirmado.
    await expect(
      store.applyBillingWebhookEvent({
        eventKey: 'PAYMENT_RECEIVED:pay_1',
        eventType: 'PAYMENT_RECEIVED',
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
    expect(await store.runBillingLifecycle(at('2027-02-16T12:00:00.000Z'))).toHaveLength(0);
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
    await createPix('canceled-guard');
    await store.applyBillingWebhookEvent({
      eventKey: 'SUBSCRIPTION_DELETED:sub-canceled-guard',
      eventType: 'SUBSCRIPTION_DELETED',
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
        eventKey: 'PAYMENT_RECEIVED:late-canceled',
        eventType: 'PAYMENT_RECEIVED',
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
       ) VALUES ($1, 'pix', 'active', 'plano-mensal', 9700, $2, $3)`,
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
});
