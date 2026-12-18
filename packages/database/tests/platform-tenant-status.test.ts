import { randomUUID } from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createBillingStore } from '../src/billing.js';
import { createPlatformStore } from '../src/platform.js';
import { createTenantTransaction, type TenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const suspendedTenantId = 'a9a9a9a9-a9a9-49a9-89a9-a9a9a9a9a9a1';
const otherTargetId = 'a9a9a9a9-a9a9-49a9-89a9-a9a9a9a9a9a2';
const platformAdminSubject = 'auth-platform-admin';
const ownerSubject = 'auth-status-owner';
const memberSubject = 'auth-status-member';
const nonAdminSubject = 'auth-status-non-admin';

describeWithDatabase('platform tenant operational status audit', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let tenantTransaction: TenantTransaction;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES
         ($1, 'platform@example.test', 'Pulso Platform'),
         ($2, 'status-owner@example.test', 'Dono Status'),
         ($3, 'status-member@example.test', 'Integrante Status'),
         ($4, 'status-non-admin@example.test', 'Sem Autoridade')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdminSubject, ownerSubject, memberSubject, nonAdminSubject],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name, operational_status)
       VALUES ($1, 'tenant-status-suspensao-a9a9', 'Tenant Suspensão', 'ACTIVE')
       ON CONFLICT (id) DO UPDATE SET operational_status = 'ACTIVE'`,
      [suspendedTenantId],
    );
    await admin.query(`DELETE FROM memberships WHERE auth_subject IN ($1, $2)`, [
      ownerSubject,
      memberSubject,
    ]);
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, $2, 'OWNER'), ($1, $3, 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [suspendedTenantId, ownerSubject, memberSubject],
    );
    await admin.query(`DELETE FROM audit_events WHERE tenant_id = $1`, [suspendedTenantId]);
    await admin.query(`DELETE FROM platform_admins WHERE auth_subject = 'auth-status-platform'`);
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active)
       VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdminSubject],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_status_rls_test') THEN
          CREATE ROLE pulso_status_rls_test LOGIN PASSWORD 'tenant-status-test' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_status_rls_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_status_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_status_rls_test`,
    ]);

    const url = new URL(databaseUrl);
    url.username = 'pulso_status_rls_test';
    url.password = 'tenant-status-test';
    rlsPool = new Pool({ connectionString: url.toString() });
    tenantTransaction = createTenantTransaction(rlsPool);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  function insertTenantStatusAudit(
    client: PoolClient,
    input: {
      tenantId: string;
      actorAuthSubject: string;
      action: 'TENANT_SUSPENDED' | 'TENANT_REACTIVATED';
      targetId?: string;
    },
  ) {
    return client.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
       VALUES ($1, $2, $3, 'TENANT', $4)`,
      [input.tenantId, input.actorAuthSubject, input.action, input.targetId ?? input.tenantId],
    );
  }

  it('suspends and reactivates under the restricted runtime role with audit rows', async () => {
    const platform = createPlatformStore(rlsPool);

    await expect(
      platform.setTenantOperationalStatus(platformAdminSubject, suspendedTenantId, 'SUSPENDED'),
    ).resolves.toBe(true);

    const suspended = await admin.query<{
      operational_status: string;
      action: string;
      actor_auth_subject: string;
      actor_scope: string;
      target_type: string;
      target_id: string;
    }>(
      `SELECT tenants.operational_status,
              audit_events.action,
              audit_events.actor_auth_subject,
              audit_events.actor_scope,
              audit_events.target_type,
              audit_events.target_id
       FROM tenants
       JOIN audit_events ON audit_events.tenant_id = tenants.id
       WHERE tenants.id = $1 AND audit_events.action = 'TENANT_SUSPENDED'
       ORDER BY audit_events.created_at DESC
       LIMIT 1`,
      [suspendedTenantId],
    );
    expect(suspended.rows[0]).toMatchObject({
      operational_status: 'SUSPENDED',
      action: 'TENANT_SUSPENDED',
      actor_auth_subject: platformAdminSubject,
      actor_scope: 'PLATFORM',
      target_type: 'TENANT',
      target_id: suspendedTenantId,
    });

    await expect(
      platform.setTenantOperationalStatus(platformAdminSubject, suspendedTenantId, 'ACTIVE'),
    ).resolves.toBe(true);

    const reactivated = await admin.query<{ operational_status: string; action: string }>(
      `SELECT tenants.operational_status, audit_events.action
       FROM tenants
       JOIN audit_events ON audit_events.tenant_id = tenants.id
       WHERE tenants.id = $1 AND audit_events.action = 'TENANT_REACTIVATED'
       ORDER BY audit_events.created_at DESC
       LIMIT 1`,
      [suspendedTenantId],
    );
    expect(reactivated.rows[0]).toMatchObject({
      operational_status: 'ACTIVE',
      action: 'TENANT_REACTIVATED',
    });

    const counts = await admin.query<{ action: string; total: string }>(
      `SELECT action, count(*)::text AS total
       FROM audit_events
       WHERE tenant_id = $1 AND action IN ('TENANT_SUSPENDED', 'TENANT_REACTIVATED')
       GROUP BY action`,
      [suspendedTenantId],
    );
    expect(counts.rows).toEqual(
      expect.arrayContaining([
        { action: 'TENANT_SUSPENDED', total: '1' },
        { action: 'TENANT_REACTIVATED', total: '1' },
      ]),
    );

    // Repeating the current status stays idempotent and writes no extra audit row.
    await expect(
      platform.setTenantOperationalStatus(platformAdminSubject, suspendedTenantId, 'ACTIVE'),
    ).resolves.toBe(true);
    const afterRepeat = await admin.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM audit_events
       WHERE tenant_id = $1 AND action IN ('TENANT_SUSPENDED', 'TENANT_REACTIVATED')`,
      [suspendedTenantId],
    );
    expect(afterRepeat.rows[0]?.total).toBe('2');
  });

  it('toggles the billing exemption with one audit row per real change', async () => {
    const platform = createPlatformStore(rlsPool);
    await admin.query(`UPDATE tenants SET billing_exempt = false WHERE id = $1`, [
      suspendedTenantId,
    ]);
    await admin.query(`DELETE FROM audit_events WHERE tenant_id = $1`, [suspendedTenantId]);

    await expect(
      platform.setTenantBillingExemption(platformAdminSubject, suspendedTenantId, true),
    ).resolves.toBe(true);

    const enabled = await admin.query<{
      billing_exempt: boolean;
      billing_exempt_changed_at: Date | null;
      billing_exempt_changed_by: string | null;
      action: string;
      actor_auth_subject: string;
      actor_scope: string;
      target_type: string;
      target_id: string;
    }>(
      `SELECT tenants.billing_exempt,
              tenants.billing_exempt_changed_at,
              tenants.billing_exempt_changed_by,
              audit_events.action,
              audit_events.actor_auth_subject,
              audit_events.actor_scope,
              audit_events.target_type,
              audit_events.target_id
       FROM tenants
       JOIN audit_events ON audit_events.tenant_id = tenants.id
       WHERE tenants.id = $1`,
      [suspendedTenantId],
    );
    expect(enabled.rows).toHaveLength(1);
    expect(enabled.rows[0]).toMatchObject({
      billing_exempt: true,
      billing_exempt_changed_by: platformAdminSubject,
      action: 'tenant.billing_exemption.enabled',
      actor_auth_subject: platformAdminSubject,
      actor_scope: 'PLATFORM',
      target_type: 'TENANT',
      target_id: suspendedTenantId,
    });
    expect(enabled.rows[0]!.billing_exempt_changed_at).not.toBeNull();

    // Repetir o mesmo valor responde sucesso e não grava segunda linha.
    await expect(
      platform.setTenantBillingExemption(platformAdminSubject, suspendedTenantId, true),
    ).resolves.toBe(true);
    let audit = await admin.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM audit_events WHERE tenant_id = $1`,
      [suspendedTenantId],
    );
    expect(audit.rows[0]?.total).toBe('1');

    await expect(
      platform.setTenantBillingExemption(platformAdminSubject, suspendedTenantId, false),
    ).resolves.toBe(true);
    audit = await admin.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM audit_events WHERE tenant_id = $1`,
      [suspendedTenantId],
    );
    expect(audit.rows[0]?.total).toBe('2');
    const actions = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`,
      [suspendedTenantId],
    );
    expect(actions.rows.map((row) => row.action)).toEqual([
      'tenant.billing_exemption.enabled',
      'tenant.billing_exemption.disabled',
    ]);

    await expect(
      platform.setTenantBillingExemption(platformAdminSubject, otherTargetId, true),
    ).resolves.toBe(false);
  });

  it('gives 5 days of grace when the exemption is removed and derives the billing state', async () => {
    const platform = createPlatformStore(rlsPool);
    const billing = createBillingStore(admin);
    const tenantId = suspendedTenantId;
    const dayMs = 24 * 60 * 60 * 1000;
    try {
      await admin.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [tenantId]);
      await admin.query(
        `UPDATE tenants
         SET billing_exempt = false, billing_exempt_grace_ends_at = NULL,
             trial_eligible = true, trial_started_at = now() - interval '8 days'
         WHERE id = $1`,
        [tenantId],
      );
      const now = new Date();
      // Teste vencido e sem assinatura: o portão fecha antes da isenção.
      await expect(billing.subscriptionAllowsAi(tenantId, now)).resolves.toBe(false);

      await expect(
        platform.setTenantBillingExemption(platformAdminSubject, tenantId, true),
      ).resolves.toBe(true);
      await expect(billing.subscriptionAllowsAi(tenantId, now)).resolves.toBe(true);
      const exemptList = await platform.listPlatformTenants(platformAdminSubject);
      expect(exemptList.find((tenant) => tenant.id === tenantId)?.billing).toEqual({
        state: 'exempt',
        daysLeft: null,
        graceEndsAt: null,
      });

      const removalWindowStart = Date.now();
      await expect(
        platform.setTenantBillingExemption(platformAdminSubject, tenantId, false),
      ).resolves.toBe(true);
      const removalWindowEnd = Date.now();
      const stored = await admin.query<{ billing_exempt_grace_ends_at: Date | null }>(
        `SELECT billing_exempt_grace_ends_at FROM tenants WHERE id = $1`,
        [tenantId],
      );
      const graceEndsAt = stored.rows[0]!.billing_exempt_grace_ends_at!;
      expect(graceEndsAt.getTime()).toBeGreaterThanOrEqual(removalWindowStart + 5 * dayMs);
      expect(graceEndsAt.getTime()).toBeLessThanOrEqual(removalWindowEnd + 5 * dayMs);

      // Dentro da tolerância a IA responde; depois dela, pausa.
      await expect(
        billing.subscriptionAllowsAi(tenantId, new Date(graceEndsAt.getTime() - 60_000)),
      ).resolves.toBe(true);
      await expect(
        billing.subscriptionAllowsAi(tenantId, new Date(graceEndsAt.getTime() + 60_000)),
      ).resolves.toBe(false);

      // Repetir a remoção não estende a tolerância.
      await expect(
        platform.setTenantBillingExemption(platformAdminSubject, tenantId, false),
      ).resolves.toBe(true);
      const repeated = await admin.query<{ billing_exempt_grace_ends_at: Date }>(
        `SELECT billing_exempt_grace_ends_at FROM tenants WHERE id = $1`,
        [tenantId],
      );
      expect(repeated.rows[0]!.billing_exempt_grace_ends_at.getTime()).toBe(graceEndsAt.getTime());

      const pendingList = await platform.listPlatformTenants(platformAdminSubject);
      expect(pendingList.find((tenant) => tenant.id === tenantId)?.billing).toEqual({
        state: 'pending',
        daysLeft: 5,
        graceEndsAt: graceEndsAt.toISOString(),
      });
      const detail = await platform.getPlatformTenant(platformAdminSubject, tenantId);
      expect(detail?.billing).toEqual({
        state: 'pending',
        daysLeft: 5,
        graceEndsAt: graceEndsAt.toISOString(),
      });

      // Isentar de novo limpa a tolerância.
      await expect(
        platform.setTenantBillingExemption(platformAdminSubject, tenantId, true),
      ).resolves.toBe(true);
      const cleared = await admin.query<{ billing_exempt_grace_ends_at: Date | null }>(
        `SELECT billing_exempt_grace_ends_at FROM tenants WHERE id = $1`,
        [tenantId],
      );
      expect(cleared.rows[0]!.billing_exempt_grace_ends_at).toBeNull();

      // Projeção do teste em andamento e da assinatura ativa.
      await admin.query(
        `UPDATE tenants
         SET billing_exempt = false, billing_exempt_grace_ends_at = NULL,
             trial_started_at = now() - interval '2 days'
         WHERE id = $1`,
        [tenantId],
      );
      const trialList = await platform.listPlatformTenants(platformAdminSubject);
      expect(trialList.find((tenant) => tenant.id === tenantId)?.billing).toEqual({
        state: 'trial',
        daysLeft: 5,
        graceEndsAt: null,
      });

      await admin.query(
        `UPDATE tenants SET trial_started_at = now() - interval '30 days' WHERE id = $1`,
        [tenantId],
      );
      await admin.query(
        `INSERT INTO billing_subscriptions (
           tenant_id, method, status, plan_id, amount_cents, provider_identifier,
           current_period_end
         ) VALUES ($1, 'card', 'active', 'plano-mensal', 19700, 'provider-grace-state', now() + interval '10 days')`,
        [tenantId],
      );
      const activeList = await platform.listPlatformTenants(platformAdminSubject);
      expect(activeList.find((tenant) => tenant.id === tenantId)?.billing).toEqual({
        state: 'active',
        daysLeft: null,
        graceEndsAt: null,
      });
    } finally {
      await admin.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [tenantId]);
      await admin.query(
        `UPDATE tenants
         SET billing_exempt = false, billing_exempt_grace_ends_at = NULL,
             trial_eligible = false, trial_started_at = NULL
         WHERE id = $1`,
        [tenantId],
      );
    }
  });

  it('keeps the billing exemption out of every tenant-writable path', async () => {
    await admin.query(`UPDATE tenants SET billing_exempt = false WHERE id = $1`, [
      suspendedTenantId,
    ]);

    const setExemption = (client: PoolClient) =>
      client.query(`UPDATE tenants SET billing_exempt = true WHERE id = $1`, [suspendedTenantId]);

    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: ownerSubject, tenantId: suspendedTenantId },
        setExemption,
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // A tolerância pós-isenção tem a mesma guarda: o dono não a zera nem a cria.
    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: ownerSubject, tenantId: suspendedTenantId },
        (client) =>
          client.query(
            `UPDATE tenants SET billing_exempt_grace_ends_at = now() + interval '5 days'
             WHERE id = $1`,
            [suspendedTenantId],
          ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // O worker de cobrança só lê `tenants`; não tem política de UPDATE.
    const workerUpdate = await tenantTransaction.asWorker(
      'billing',
      suspendedTenantId,
      setExemption,
    );
    expect(workerUpdate.rowCount).toBe(0);
    const afterWorker = await admin.query<{ billing_exempt: boolean }>(
      `SELECT billing_exempt FROM tenants WHERE id = $1`,
      [suspendedTenantId],
    );
    expect(afterWorker.rows[0]?.billing_exempt).toBe(false);

    // O principal de catálogo sem autoridade de plataforma não alcança a linha.
    const nonAdmin = await tenantTransaction.asPulsoOperator(nonAdminSubject, setExemption);
    expect(nonAdmin.rowCount).toBe(0);
    const unchanged = await admin.query<{ billing_exempt: boolean }>(
      `SELECT billing_exempt FROM tenants WHERE id = $1`,
      [suspendedTenantId],
    );
    expect(unchanged.rows[0]?.billing_exempt).toBe(false);
  });

  it('rejects tenant status audit rows from principals that cannot suspend', async () => {
    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: ownerSubject, tenantId: suspendedTenantId },
        (client) =>
          insertTenantStatusAudit(client, {
            tenantId: suspendedTenantId,
            actorAuthSubject: ownerSubject,
            action: 'TENANT_SUSPENDED',
          }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: memberSubject, tenantId: suspendedTenantId },
        (client) =>
          insertTenantStatusAudit(client, {
            tenantId: suspendedTenantId,
            actorAuthSubject: memberSubject,
            action: 'TENANT_REACTIVATED',
          }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      tenantTransaction.asPulsoOperator(nonAdminSubject, (client) =>
        insertTenantStatusAudit(client, {
          tenantId: suspendedTenantId,
          actorAuthSubject: nonAdminSubject,
          action: 'TENANT_SUSPENDED',
        }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // Platform support acts inside the tenant but cannot suspend it.
    await expect(
      tenantTransaction.asPulsoSupport(platformAdminSubject, suspendedTenantId, (client) =>
        insertTenantStatusAudit(client, {
          tenantId: suspendedTenantId,
          actorAuthSubject: platformAdminSubject,
          action: 'TENANT_SUSPENDED',
        }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // The platform catalog principal may write only the tenant lifecycle rows,
    // for the tenant it targets and with the acting platform admin as actor.
    await expect(
      tenantTransaction.asPulsoOperator(platformAdminSubject, (client) =>
        client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
           VALUES ($1, $2, 'QUOTE_APPROVED', 'QUOTE_REQUEST', $1)`,
          [suspendedTenantId, platformAdminSubject],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      tenantTransaction.asPulsoOperator(platformAdminSubject, (client) =>
        insertTenantStatusAudit(client, {
          tenantId: suspendedTenantId,
          actorAuthSubject: platformAdminSubject,
          action: 'TENANT_SUSPENDED',
          targetId: otherTargetId,
        }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    await expect(
      tenantTransaction.asPulsoOperator(platformAdminSubject, (client) =>
        insertTenantStatusAudit(client, {
          tenantId: suspendedTenantId,
          actorAuthSubject: ownerSubject,
          action: 'TENANT_REACTIVATED',
        }),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // A isenção de cobrança também não é forjada por integrante nem por suporte.
    const insertBillingExemptionAudit = (client: PoolClient, actor: string) =>
      client.query(
        `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
         VALUES ($1, $2, 'tenant.billing_exemption.enabled', 'TENANT', $1)`,
        [suspendedTenantId, actor],
      );
    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: ownerSubject, tenantId: suspendedTenantId },
        (client) => insertBillingExemptionAudit(client, ownerSubject),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      tenantTransaction.asPulsoSupport(platformAdminSubject, suspendedTenantId, (client) =>
        insertBillingExemptionAudit(client, platformAdminSubject),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('creates tenants with segment, owner whatsapp and each billing choice', async () => {
    const platform = createPlatformStore(rlsPool);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const input = (name: string, ownerEmail: string) => ({
      name,
      ownerName: 'Dono F2',
      ownerEmail,
      tokenSha256: `${randomUUID().replaceAll('-', '')}${randomUUID().replaceAll('-', '')}`,
      expiresAt,
    });

    const trial = await platform.createPlatformTenantWithOwnerInvitation(platformAdminSubject, {
      ...input('Tenant Status Criação Teste', 'criacao-teste-f2@example.test'),
      segment: ' Clínica de estética ',
      ownerWhatsapp: '(11) 98765-4321',
      billingChoice: 'trial',
    });
    expect(trial).not.toBeNull();
    expect(trial!.tenant).toMatchObject({
      segment: 'Clínica de estética',
      ownerWhatsapp: '+5511987654321',
      billingExempt: false,
      billing: { state: 'trial', daysLeft: 7, graceEndsAt: null },
    });
    const trialRow = await admin.query<{
      trial_eligible: boolean;
      billing_exempt: boolean;
      segment: string | null;
      owner_whatsapp: string | null;
    }>(
      `SELECT trial_eligible, billing_exempt, segment, owner_whatsapp
       FROM tenants WHERE id = $1`,
      [trial!.tenant.id],
    );
    expect(trialRow.rows[0]).toEqual({
      trial_eligible: true,
      billing_exempt: false,
      segment: 'Clínica de estética',
      owner_whatsapp: '+5511987654321',
    });

    const exempt = await platform.createPlatformTenantWithOwnerInvitation(platformAdminSubject, {
      ...input('Tenant Status Criação Isenta', 'criacao-isenta-f2@example.test'),
      billingChoice: 'exempt',
    });
    expect(exempt).not.toBeNull();
    expect(exempt!.tenant).toMatchObject({
      segment: null,
      ownerWhatsapp: null,
      billingExempt: true,
      billing: { state: 'exempt', daysLeft: null, graceEndsAt: null },
    });
    const exemptRow = await admin.query<{
      trial_eligible: boolean;
      billing_exempt: boolean;
      billing_exempt_changed_at: Date | null;
      billing_exempt_changed_by: string | null;
    }>(
      `SELECT trial_eligible, billing_exempt, billing_exempt_changed_at, billing_exempt_changed_by
       FROM tenants WHERE id = $1`,
      [exempt!.tenant.id],
    );
    expect(exemptRow.rows[0]).toMatchObject({
      trial_eligible: false,
      billing_exempt: true,
      billing_exempt_changed_by: platformAdminSubject,
    });
    expect(exemptRow.rows[0]!.billing_exempt_changed_at).not.toBeNull();
    const exemptAudit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1`,
      [exempt!.tenant.id],
    );
    expect(exemptAudit.rows).toEqual([{ action: 'tenant.billing_exemption.enabled' }]);

    const normal = await platform.createPlatformTenantWithOwnerInvitation(
      platformAdminSubject,
      input('Tenant Status Criação Normal', 'criacao-normal-f2@example.test'),
    );
    expect(normal).not.toBeNull();
    expect(normal!.tenant).toMatchObject({
      segment: null,
      ownerWhatsapp: null,
      billingExempt: false,
      billing: { state: 'normal', daysLeft: null, graceEndsAt: null },
    });
    const normalAudit = await admin.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM audit_events
       WHERE tenant_id = $1 AND action LIKE 'tenant.billing_exemption.%'`,
      [normal!.tenant.id],
    );
    expect(normalAudit.rows[0]?.total).toBe('0');
  });

  it('sets and clears the tenant segment through the platform store', async () => {
    const platform = createPlatformStore(rlsPool);
    await expect(
      platform.setTenantSegment(platformAdminSubject, suspendedTenantId, ' Barbearia '),
    ).resolves.toBe(true);
    const updated = await platform.getPlatformTenant(platformAdminSubject, suspendedTenantId);
    expect(updated?.segment).toBe('Barbearia');

    await expect(
      platform.setTenantSegment(platformAdminSubject, suspendedTenantId, null),
    ).resolves.toBe(true);
    const cleared = await platform.getPlatformTenant(platformAdminSubject, suspendedTenantId);
    expect(cleared?.segment).toBeNull();

    // Repetir o valor limpo não é erro; empresa inexistente responde false.
    await expect(
      platform.setTenantSegment(platformAdminSubject, suspendedTenantId, ''),
    ).resolves.toBe(true);
    await expect(
      platform.setTenantSegment(platformAdminSubject, otherTargetId, 'Barbearia'),
    ).resolves.toBe(false);
  });

  it('records owner notices with audit under the platform catalog and lists the last 5', async () => {
    const platform = createPlatformStore(rlsPool);
    await admin.query(`DELETE FROM tenant_owner_notices WHERE tenant_id = $1`, [suspendedTenantId]);
    await admin.query(
      `DELETE FROM audit_events WHERE tenant_id = $1 AND action = 'platform.owner_notice.sent'`,
      [suspendedTenantId],
    );

    // Sem autoridade de plataforma nada é gravado nem lido.
    await expect(
      platform.claimOwnerNotice(nonAdminSubject, suspendedTenantId, {
        recipientEmail: 'status-owner@example.test',
        body: 'Não deveria gravar.',
        requestId: randomUUID(),
      }),
    ).resolves.toBeNull();
    await expect(platform.listOwnerNotices(nonAdminSubject, suspendedTenantId)).resolves.toEqual(
      [],
    );

    const longBody = 'Aviso importante sobre a sua empresa. '.repeat(5).trim();
    const firstRequestId = randomUUID();
    const recorded = await platform.claimOwnerNotice(platformAdminSubject, suspendedTenantId, {
      recipientEmail: 'status-owner@example.test',
      body: longBody,
      requestId: firstRequestId,
    });
    expect(recorded).toMatchObject({
      outcome: 'claimed',
      excerpt: longBody.slice(0, 120),
      to: 'status-owner@example.test',
    });
    expect(recorded!.createdAt).toBeInstanceOf(Date);
    // Repetir o mesmo requestId antes do envio responde em andamento; depois
    // do envio, responde o mesmo aviso sem gravar outro.
    await expect(
      platform.claimOwnerNotice(platformAdminSubject, suspendedTenantId, {
        recipientEmail: 'status-owner@example.test',
        body: longBody,
        requestId: firstRequestId,
      }),
    ).resolves.toMatchObject({ outcome: 'in_progress' });
    await expect(
      platform.completeOwnerNotice(platformAdminSubject, suspendedTenantId, firstRequestId),
    ).resolves.toBe(true);
    await expect(
      platform.claimOwnerNotice(platformAdminSubject, suspendedTenantId, {
        recipientEmail: 'outro@example.test',
        body: 'Texto diferente com o mesmo pedido.',
        requestId: firstRequestId,
      }),
    ).resolves.toMatchObject({
      outcome: 'already_sent',
      excerpt: longBody.slice(0, 120),
      to: 'status-owner@example.test',
    });

    const notices = await admin.query<{
      sent_by: string;
      recipient_email: string;
      body_excerpt: string;
    }>(
      `SELECT sent_by, recipient_email, body_excerpt
       FROM tenant_owner_notices WHERE tenant_id = $1`,
      [suspendedTenantId],
    );
    expect(notices.rows).toEqual([
      {
        sent_by: platformAdminSubject,
        recipient_email: 'status-owner@example.test',
        body_excerpt: longBody.slice(0, 120),
      },
    ]);
    const audit = await admin.query<{
      actor_auth_subject: string;
      actor_scope: string;
      target_type: string;
      target_id: string;
    }>(
      `SELECT actor_auth_subject, actor_scope, target_type, target_id
       FROM audit_events
       WHERE tenant_id = $1 AND action = 'platform.owner_notice.sent'`,
      [suspendedTenantId],
    );
    expect(audit.rows).toEqual([
      {
        actor_auth_subject: platformAdminSubject,
        actor_scope: 'PLATFORM',
        target_type: 'TENANT',
        target_id: suspendedTenantId,
      },
    ]);

    for (let index = 2; index <= 7; index += 1) {
      const requestId = randomUUID();
      await platform.claimOwnerNotice(platformAdminSubject, suspendedTenantId, {
        recipientEmail: 'status-owner@example.test',
        body: `Aviso ${index}`,
        requestId,
      });
      await platform.completeOwnerNotice(platformAdminSubject, suspendedTenantId, requestId);
    }
    const listed = await platform.listOwnerNotices(platformAdminSubject, suspendedTenantId);
    expect(listed).toHaveLength(5);
    expect(listed.map((notice) => notice.excerpt)).toEqual([
      'Aviso 7',
      'Aviso 6',
      'Aviso 5',
      'Aviso 4',
      'Aviso 3',
    ]);

    // Nem a tabela de avisos nem a linha de auditoria são forjáveis pelo dono.
    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: ownerSubject, tenantId: suspendedTenantId },
        (client) =>
          client.query(
            `INSERT INTO tenant_owner_notices (
               tenant_id, sent_by, recipient_email, body_excerpt, request_id
             ) VALUES ($1, $2, 'status-owner@example.test', 'Forjado', gen_random_uuid())`,
            [suspendedTenantId, ownerSubject],
          ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      tenantTransaction.asTenantActor(
        { authSubject: ownerSubject, tenantId: suspendedTenantId },
        (client) =>
          client.query(
            `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
             VALUES ($1, $2, 'platform.owner_notice.sent', 'TENANT', $1)`,
            [suspendedTenantId, ownerSubject],
          ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
