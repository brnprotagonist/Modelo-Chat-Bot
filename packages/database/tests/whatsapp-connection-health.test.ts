import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { createCompanyProfileStore } from '../src/company-profile.js';
import { createKapsoConnectionStore } from '../src/kapso-connection.js';
import { createOperationalAlertStore } from '../src/operational-alerts.js';
import { createPlatformStore } from '../src/platform.js';
import { createSettingsStore } from '../src/settings.js';
import { createSetupAssistantStore } from '../src/setup-assistant.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `whatsapp_health_${randomUUID().replaceAll('-', '')}`;
const tenantA = 'c4000000-0000-4000-8000-0000000000a1';
const tenantB = 'c4000000-0000-4000-8000-0000000000a2';
const platformAdmin = 'auth-platform-admin';
const ownerA = 'auth-whatsapp-health-owner-a';
const ownerB = 'auth-whatsapp-health-owner-b';
const password = 'whatsapp-health-test';
const phoneA = 'phone-health-a';
const phoneB = 'phone-health-b';

describeWithDatabase('WhatsApp connection health', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let connections: ReturnType<typeof createKapsoConnectionStore>;
  let alerts: ReturnType<typeof createOperationalAlertStore>;
  let companyProfile: ReturnType<typeof createCompanyProfileStore>;
  let setupAssistant: ReturnType<typeof createSetupAssistantStore>;
  let settings: ReturnType<typeof createSettingsStore>;
  let platform: ReturnType<typeof createPlatformStore>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    const root = new Pool({ connectionString: databaseUrl });
    await root.query(`CREATE SCHEMA "${schema}"`);
    await root.end();
    const scoped = new URL(databaseUrl);
    scoped.searchParams.set(
      'options',
      `${scoped.searchParams.get('options') ?? ''} -c search_path=${schema}`.trim(),
    );
    await migrate(scoped.toString());
    admin = new Pool({ connectionString: scoped.toString() });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'platform-health@example.test', 'Plataforma Pulso'),
         ($2, 'health-owner-a@example.test', 'Dono A'),
         ($3, 'health-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin, ownerA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'whatsapp-health-db-a', 'Empresa Saúde A'),
         ($2, 'whatsapp-health-db-b', 'Empresa Saúde B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($3, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, ownerA, tenantB, ownerB],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_whatsapp_health_test') THEN
          CREATE ROLE pulso_whatsapp_health_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA "${schema}" TO pulso_whatsapp_health_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_whatsapp_health_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO pulso_whatsapp_health_test`,
    ]);

    const url = new URL(databaseUrl);
    url.searchParams.set('options', `-c search_path=${schema}`);
    url.username = 'pulso_whatsapp_health_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
    connections = createKapsoConnectionStore(rlsPool);
    alerts = createOperationalAlertStore(rlsPool);
    companyProfile = createCompanyProfileStore(rlsPool);
    setupAssistant = createSetupAssistantStore(rlsPool);
    settings = createSettingsStore(rlsPool);
    platform = createPlatformStore(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM conversations WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await admin.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(`DELETE FROM operational_alerts WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(`DELETE FROM kapso_accounts WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function insertIntegration(input: {
    tenantId: string;
    phoneNumberId: string;
    kapsoAccountId?: string | null;
    disconnectedAt?: Date | null;
    healthStatus?: 'connected' | 'attention' | 'disconnected' | null;
    healthCheckedAt?: Date | null;
    healthReasonCode?: string | null;
    healthSourceEvent?: string | null;
    lastAppEchoAt?: Date | null;
    echoReminderSentAt?: Date | null;
  }): Promise<void> {
    await admin.query(
      `INSERT INTO whatsapp_integrations (
         tenant_id, phone_number_id, display_phone_number, connected_at, kapso_account_id,
         disconnected_at, health_status, health_checked_at, health_reason_code,
         health_source_event, last_app_echo_at, echo_reminder_sent_at
       ) VALUES ($1, $2, $3, now(), $4, $5, $6, $7, $8, $9, $10, $11)`,
      [
        input.tenantId,
        input.phoneNumberId,
        `+55 11 9${input.phoneNumberId.slice(-4).padStart(4, '0')}`,
        input.kapsoAccountId ?? null,
        input.disconnectedAt ?? null,
        input.healthStatus ?? null,
        input.healthCheckedAt ?? null,
        input.healthReasonCode ?? null,
        input.healthSourceEvent ?? null,
        input.lastAppEchoAt ?? null,
        input.echoReminderSentAt ?? null,
      ],
    );
  }

  type StoredIntegration = {
    disconnected_at: Date | null;
    health_status: string | null;
    health_checks: unknown;
    health_checked_at: Date | null;
    health_reason_code: string | null;
    health_source_event: string | null;
    last_app_echo_at: Date | null;
    echo_reminder_sent_at: Date | null;
  };

  async function readIntegration(phoneNumberId: string): Promise<StoredIntegration | null> {
    const result = await admin.query<StoredIntegration>(
      `SELECT disconnected_at, health_status, health_checks, health_checked_at,
              health_reason_code, health_source_event, last_app_echo_at,
              echo_reminder_sent_at
       FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [phoneNumberId],
    );
    return result.rows[0] ?? null;
  }

  it('adds the health columns and accepts the connection_attention alert kind', async () => {
    const columns = await admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'whatsapp_integrations'`,
      [schema],
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual(
      expect.arrayContaining([
        'health_status',
        'health_checks',
        'health_checked_at',
        'health_reason_code',
        'health_source_event',
        'last_app_echo_at',
        'echo_reminder_sent_at',
      ]),
    );
    const alertColumns = await admin.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = $1 AND table_name = 'operational_alerts'`,
      [schema],
    );
    expect(alertColumns.rows.map((row) => row.column_name)).toContain('last_notified_at');

    const created = await alerts.createAlert({
      kind: 'connection_attention',
      tenantId: tenantA,
      kapsoAccountId: null,
      period: '2026-11',
      occurrence: `${phoneA}-attention`,
      message: 'O canal precisa de atenção.',
      actionUrl: null,
    });
    expect(created?.kind).toBe('connection_attention');
    const stored = await admin.query<{ kind: string }>(
      `SELECT kind FROM operational_alerts WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(stored.rows.map((row) => row.kind)).toEqual(['connection_attention']);
  });

  it('reports never, connected, attention and disconnected from the real state', async () => {
    async function readState() {
      const profile = await companyProfile.getCompanyProfile(ownerA, tenantA);
      const progress = await setupAssistant.getSetupProgress(ownerA, tenantA);
      const tenantSettings = await settings.getTenantSettings(ownerA, tenantA);
      const tenants = await platform.listPlatformTenants(platformAdmin);
      const summary = tenants.find((tenant) => tenant.id === tenantA);
      if (!summary) throw new Error('tenant A missing from the platform list');
      return {
        profile: profile?.whatsapp,
        connected: progress.status === 'ok' ? progress.progress.facts.whatsappConnected : null,
        settings: tenantSettings.whatsapp,
        platform: summary.whatsappConnected,
      };
    }

    await expect(readState()).resolves.toMatchObject({
      profile: { status: 'not_connected', state: 'never', number: null, checkedAt: null },
      connected: false,
      settings: { connected: false, integrationCount: 0 },
      platform: false,
    });

    await insertIntegration({ tenantId: tenantA, phoneNumberId: phoneA });
    await expect(readState()).resolves.toMatchObject({
      profile: { status: 'connected', state: 'connected' },
      connected: true,
      settings: { connected: true, integrationCount: 1 },
      platform: true,
    });

    const checkedAt = new Date('2026-11-22T12:00:00Z');
    await admin.query(
      `UPDATE whatsapp_integrations
       SET health_status = 'attention', health_checked_at = $2,
           health_reason_code = 'messaging_limited'
       WHERE phone_number_id = $1`,
      [phoneA, checkedAt],
    );
    await expect(readState()).resolves.toMatchObject({
      profile: {
        status: 'connected',
        state: 'attention',
        checkedAt,
        reasonCode: 'messaging_limited',
      },
      connected: true,
      settings: { connected: true, integrationCount: 1 },
      platform: true,
    });

    await admin.query(
      `UPDATE whatsapp_integrations
       SET health_status = 'disconnected', health_reason_code = 'phone_disconnected'
       WHERE phone_number_id = $1`,
      [phoneA],
    );
    await expect(readState()).resolves.toMatchObject({
      profile: {
        status: 'disconnected',
        state: 'disconnected',
        reasonCode: 'phone_disconnected',
      },
      connected: false,
      settings: { connected: false, integrationCount: 0 },
      platform: false,
    });

    await admin.query(
      `UPDATE whatsapp_integrations
       SET health_status = NULL, health_reason_code = NULL, disconnected_at = now()
       WHERE phone_number_id = $1`,
      [phoneA],
    );
    await expect(readState()).resolves.toMatchObject({
      profile: { status: 'disconnected', state: 'disconnected' },
      connected: false,
      settings: { connected: false, integrationCount: 0 },
      platform: false,
    });

    await expect(connections.getWhatsappConnectionState(tenantB)).resolves.toEqual({
      state: 'never',
      checkedAt: null,
      reasonCode: null,
      sourceEvent: null,
      integrationId: null,
    });
  });

  it('returns from a drop to connected and resolves the open connection_down alert', async () => {
    await insertIntegration({ tenantId: tenantA, phoneNumberId: phoneA });
    const downAt = new Date('2026-11-20T10:00:00Z');
    const upAt = new Date('2026-11-20T12:00:00Z');
    await alerts.createAlert({
      kind: 'connection_down',
      tenantId: tenantA,
      kapsoAccountId: null,
      period: '2026-11',
      occurrence: phoneA,
      message: 'Conexão caiu.',
      actionUrl: null,
      createdAt: downAt,
    });

    await expect(
      connections.applyWhatsappLifecycleEvent({
        tenantId: tenantA,
        integrationId: phoneA,
        kind: 'down',
        reasonCode: 'ACCOUNT_DISCONNECTED',
        sourceEvent: 'whatsapp.phone_number.disconnected',
        at: downAt,
      }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      disconnected_at: downAt,
      health_status: 'disconnected',
      health_checked_at: downAt,
      health_reason_code: 'ACCOUNT_DISCONNECTED',
      health_source_event: 'whatsapp.phone_number.disconnected',
    });

    // Repetir a queda não muda o estado nem reescreve a primeira data.
    const repeatedAt = new Date('2026-11-20T11:00:00Z');
    await expect(
      connections.applyWhatsappLifecycleEvent({
        tenantId: tenantA,
        integrationId: phoneA,
        kind: 'down',
        reasonCode: 'ACCOUNT_DISCONNECTED',
        sourceEvent: 'whatsapp.phone_number.disconnected',
        at: repeatedAt,
      }),
    ).resolves.toBe(false);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      disconnected_at: downAt,
      health_checked_at: repeatedAt,
    });
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'disconnected',
      reasonCode: 'ACCOUNT_DISCONNECTED',
      integrationId: phoneA,
    });

    await expect(
      connections.applyWhatsappLifecycleEvent({
        tenantId: tenantA,
        integrationId: phoneA,
        kind: 'up',
        reasonCode: null,
        sourceEvent: 'whatsapp.phone_number.reconnected',
        at: upAt,
      }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      disconnected_at: null,
      health_status: 'connected',
      health_reason_code: null,
      health_source_event: 'whatsapp.phone_number.reconnected',
    });
    const resolved = await admin.query<{ resolved_at: Date | null }>(
      `SELECT resolved_at FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'connection_down'`,
      [tenantA],
    );
    expect(resolved.rows[0]?.resolved_at).toEqual(upAt);

    await expect(
      connections.applyWhatsappLifecycleEvent({
        tenantId: tenantA,
        integrationId: phoneA,
        kind: 'up',
        reasonCode: null,
        sourceEvent: 'whatsapp.phone_number.reconnected',
        at: new Date('2026-11-20T13:00:00Z'),
      }),
    ).resolves.toBe(false);
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      reasonCode: null,
    });
  });

  it('keeps the latest app echo and opens a new reminder cycle', async () => {
    const first = new Date('2026-11-21T08:00:00Z');
    const reminder = new Date('2026-11-21T08:30:00Z');
    const newer = new Date('2026-11-21T09:00:00Z');
    await insertIntegration({ tenantId: tenantA, phoneNumberId: phoneA });

    await expect(
      connections.recordAppEcho({ tenantId: tenantA, integrationId: phoneA, at: first }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({ last_app_echo_at: first });

    await admin.query(
      `UPDATE whatsapp_integrations SET echo_reminder_sent_at = $2 WHERE phone_number_id = $1`,
      [phoneA, reminder],
    );

    // Eco anterior ao lembrete não reabre o ciclo nem diminui o último eco.
    await expect(
      connections.recordAppEcho({
        tenantId: tenantA,
        integrationId: phoneA,
        at: new Date('2026-11-21T07:00:00Z'),
      }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      last_app_echo_at: first,
      echo_reminder_sent_at: reminder,
    });

    // Eco depois do lembrete reabre o ciclo.
    await expect(
      connections.recordAppEcho({ tenantId: tenantA, integrationId: phoneA, at: newer }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      last_app_echo_at: newer,
      echo_reminder_sent_at: null,
    });

    await expect(
      connections.recordAppEcho({ tenantId: tenantA, integrationId: phoneA, at: first }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      last_app_echo_at: newer,
      echo_reminder_sent_at: null,
    });
  });

  it('records probe results without reviving a number that dropped', async () => {
    const droppedAt = new Date('2026-11-19T10:00:00Z');
    const checkedAt = new Date('2026-11-19T11:00:00Z');
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: phoneA,
      disconnectedAt: droppedAt,
      healthStatus: 'disconnected',
      healthReasonCode: 'PRIMARY_INACTIVITY',
    });

    const checks = { phone_number_connection: 'CONNECTED', messaging_health: 'AVAILABLE' };
    await expect(
      connections.recordWhatsappHealth({
        tenantId: tenantA,
        integrationId: phoneA,
        status: 'connected',
        checks,
        checkedAt,
        reasonCode: 'stale_reason',
      }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      disconnected_at: droppedAt,
      health_status: 'disconnected',
      health_checks: checks,
      health_checked_at: checkedAt,
      health_reason_code: 'PRIMARY_INACTIVITY',
    });
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'disconnected',
      reasonCode: 'PRIMARY_INACTIVITY',
      integrationId: phoneA,
    });

    await expect(
      connections.recordWhatsappHealth({
        tenantId: tenantA,
        integrationId: phoneA,
        status: 'attention',
        checks: { status: 'degraded' },
        checkedAt: new Date('2026-11-19T12:00:00Z'),
        reasonCode: 'degraded',
      }),
    ).resolves.toBe(true);
    await expect(readIntegration(phoneA)).resolves.toMatchObject({
      health_status: 'disconnected',
      health_reason_code: 'PRIMARY_INACTIVITY',
    });

    // Sem queda aberta, o probe grava o estado e o motivo que encontrou.
    await insertIntegration({ tenantId: tenantB, phoneNumberId: 'phone-health-live' });
    await expect(
      connections.recordWhatsappHealth({
        tenantId: tenantB,
        integrationId: 'phone-health-live',
        status: 'attention',
        checks: { status: 'degraded' },
        checkedAt,
        reasonCode: 'degraded',
      }),
    ).resolves.toBe(true);
    await expect(readIntegration('phone-health-live')).resolves.toMatchObject({
      health_status: 'attention',
      health_reason_code: 'degraded',
    });

    await expect(
      connections.recordWhatsappHealth({
        tenantId: tenantA,
        integrationId: 'phone-health-missing',
        status: 'connected',
        checks,
        checkedAt,
        reasonCode: null,
      }),
    ).resolves.toBe(false);
  });

  it('lists every integration with the Kapso project key used by the probe', async () => {
    const account = await admin.query<{ id: string }>(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, kapso_webhook_id, status, tenant_id, reserved_at,
         created_by_auth_subject
       ) VALUES ('Conta Saúde A', 'cipher-key', 'ab12', 'cipher-secret',
                 'project-health-a', 'webhook-health-a', 'in_use', $1, now(), $2)
       RETURNING id`,
      [tenantA, platformAdmin],
    );
    const accountId = account.rows[0]!.id;
    const checkedAt = new Date('2026-11-22T09:00:00Z');
    const echoAt = new Date('2026-11-22T08:00:00Z');
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: phoneA,
      kapsoAccountId: accountId,
      healthStatus: 'attention',
      healthCheckedAt: checkedAt,
      lastAppEchoAt: echoAt,
    });
    await insertIntegration({ tenantId: tenantB, phoneNumberId: phoneB });

    const targets = await connections.listIntegrationsForHealthProbe();
    const targetA = targets.find((target) => target.integrationId === phoneA);
    const targetB = targets.find((target) => target.integrationId === phoneB);
    expect(targetA).toEqual({
      tenantId: tenantA,
      integrationId: phoneA,
      phoneNumberId: phoneA,
      kapsoAccountId: accountId,
      kapsoProjectId: 'project-health-a',
      coexistence: null,
      healthCheckedAt: checkedAt,
      lastAppEchoAt: echoAt,
      echoReminderSentAt: null,
    });
    expect(targetB).toMatchObject({
      tenantId: tenantB,
      integrationId: phoneB,
      kapsoAccountId: null,
      kapsoProjectId: null,
    });
  });

  it('never lets a tenant or a worker read or update another tenant health', async () => {
    const bDroppedAt = new Date('2026-11-18T10:00:00Z');
    await insertIntegration({ tenantId: tenantA, phoneNumberId: phoneA });
    await insertIntegration({
      tenantId: tenantB,
      phoneNumberId: phoneB,
      disconnectedAt: bDroppedAt,
      healthStatus: 'disconnected',
      healthReasonCode: 'ACCOUNT_DISCONNECTED',
      healthSourceEvent: 'whatsapp.phone_number.disconnected',
    });

    // O Proprietário de A não enxerga nem altera o canal de B.
    await expect(companyProfile.getCompanyProfile(ownerA, tenantB)).resolves.toBeNull();
    await expect(setupAssistant.getSetupProgress(ownerA, tenantB)).resolves.toEqual({
      status: 'forbidden',
    });
    await expect(
      connections.recordWhatsappHealth({
        tenantId: tenantA,
        integrationId: phoneB,
        status: 'connected',
        checks: {},
        checkedAt: new Date(),
        reasonCode: null,
      }),
    ).resolves.toBe(false);
    await expect(
      connections.applyWhatsappLifecycleEvent({
        tenantId: tenantA,
        integrationId: phoneB,
        kind: 'up',
        reasonCode: null,
        sourceEvent: 'whatsapp.phone_number.reconnected',
        at: new Date(),
      }),
    ).resolves.toBe(false);
    await expect(
      connections.recordAppEcho({ tenantId: tenantA, integrationId: phoneB, at: new Date() }),
    ).resolves.toBe(false);

    const transactions = createTenantTransaction(rlsPool);
    for (const worker of ['alerts', 'kapso'] as const) {
      const read = await transactions.asWorker(worker, tenantA, async (client) => {
        const result = await client.query(
          `SELECT phone_number_id FROM whatsapp_integrations WHERE tenant_id = $1`,
          [tenantB],
        );
        return result.rowCount;
      });
      expect(read).toBe(0);
      const update = await transactions.asWorker(worker, tenantA, async (client) => {
        const result = await client.query(
          `UPDATE whatsapp_integrations
           SET health_status = 'connected', disconnected_at = NULL
           WHERE tenant_id = $1`,
          [tenantB],
        );
        return result.rowCount;
      });
      expect(update).toBe(0);
    }

    const tenantUpdate = await transactions.asTenantActor(
      { authSubject: ownerA, tenantId: tenantB, scope: 'TENANT' },
      async (client) => {
        const result = await client.query(
          `UPDATE whatsapp_integrations SET health_status = 'connected'
           WHERE tenant_id = $1`,
          [tenantB],
        );
        return result.rowCount;
      },
    );
    expect(tenantUpdate).toBe(0);

    // O canal de B segue exatamente como estava.
    await expect(readIntegration(phoneB)).resolves.toMatchObject({
      disconnected_at: bDroppedAt,
      health_status: 'disconnected',
      health_reason_code: 'ACCOUNT_DISCONNECTED',
      health_source_event: 'whatsapp.phone_number.disconnected',
    });
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      integrationId: phoneA,
    });
    await expect(connections.getWhatsappConnectionState(tenantB)).resolves.toMatchObject({
      state: 'disconnected',
      integrationId: phoneB,
    });
  });
});
