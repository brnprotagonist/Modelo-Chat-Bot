import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import { createCompanyProfileStore } from '../src/company-profile.js';
import { createKapsoAccountStore } from '../src/kapso-accounts.js';
import { createKapsoConnectionStore } from '../src/kapso-connection.js';
import { createSettingsStore } from '../src/settings.js';
import { createSetupAssistantStore } from '../src/setup-assistant.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `whatsapp_swap_${randomUUID().replaceAll('-', '')}`;
const tenantA = 'c7000000-0000-4000-8000-000000000001';
const tenantB = 'c7000000-0000-4000-8000-000000000002';
const platformAdmin = 'auth-platform-admin';
const ownerA = 'auth-whatsapp-swap-owner-a';
const memberA = 'auth-whatsapp-swap-member-a';
const ownerB = 'auth-whatsapp-swap-owner-b';
const password = 'whatsapp-swap-test';
const oldPhoneA = 'phone-swap-old-a';
const newPhoneA = 'phone-swap-new-a';
const phoneB = 'phone-swap-b';

describeWithDatabase('WhatsApp number swap', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let scopedUrl: string;
  let database: ReturnType<typeof createDatabase>;
  let accounts: ReturnType<typeof createKapsoAccountStore>;
  let connections: ReturnType<typeof createKapsoConnectionStore>;
  let companyProfile: ReturnType<typeof createCompanyProfileStore>;
  let setupAssistant: ReturnType<typeof createSetupAssistantStore>;
  let settings: ReturnType<typeof createSettingsStore>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    const root = new Pool({ connectionString: databaseUrl });
    await root.query(`CREATE SCHEMA "${schema}"`);
    await root.end();
    scopedUrl = (() => {
      const scoped = new URL(databaseUrl);
      scoped.searchParams.set(
        'options',
        `${scoped.searchParams.get('options') ?? ''} -c search_path=${schema}`.trim(),
      );
      return scoped.toString();
    })();
    await migrate(scopedUrl);
    admin = new Pool({ connectionString: scopedUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'platform-swap@example.test', 'Plataforma Pulso'),
         ($2, 'swap-owner-a@example.test', 'Dono A'),
         ($3, 'swap-member-a@example.test', 'Integrante A'),
         ($4, 'swap-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin, ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'whatsapp-swap-db-a', 'Empresa Troca A'),
         ($2, 'whatsapp-swap-db-b', 'Empresa Troca B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, ownerA, memberA, tenantB, ownerB],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_whatsapp_swap_test') THEN
          CREATE ROLE pulso_whatsapp_swap_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA "${schema}" TO pulso_whatsapp_swap_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_whatsapp_swap_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO pulso_whatsapp_swap_test`,
    ]);

    const url = new URL(scopedUrl);
    url.username = 'pulso_whatsapp_swap_test';
    url.password = password;
    const rlsUrl = url.toString();
    rlsPool = new Pool({ connectionString: rlsUrl });
    database = createDatabase(rlsUrl);
    accounts = createKapsoAccountStore(rlsPool);
    connections = createKapsoConnectionStore(rlsPool);
    companyProfile = createCompanyProfileStore(rlsPool);
    setupAssistant = createSetupAssistantStore(rlsPool);
    settings = createSettingsStore(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM conversations WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await admin.query(`DELETE FROM contacts WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await admin.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(`DELETE FROM kapso_accounts`);
    await admin.query(`DELETE FROM audit_events WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await admin.query(`DELETE FROM operational_alerts WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
  });

  afterAll(async () => {
    if (database) await database.close();
    if (rlsPool) await rlsPool.end();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function createAccount(input: {
    tenantId: string;
    phoneNumberId: string;
    customerId?: string | null;
    projectId: string;
  }) {
    const created = await admin.query<{ id: string }>(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, kapso_webhook_id, status, tenant_id, phone_number_id,
         kapso_customer_id, reserved_at, created_by_auth_subject
       ) VALUES ($1, 'cipher-key', 'ab12', 'cipher-secret', $2, $3, 'in_use', $4, $5, $6, now(), $7)
       RETURNING id`,
      [
        `Conta ${input.tenantId}`,
        input.projectId,
        `webhook-${input.projectId}`,
        input.tenantId,
        input.phoneNumberId,
        input.customerId ?? null,
        platformAdmin,
      ],
    );
    return created.rows[0]!.id;
  }

  async function insertIntegration(input: {
    tenantId: string;
    phoneNumberId: string;
    kapsoAccountId?: string | null;
    swap?: boolean;
  }) {
    await admin.query(
      `INSERT INTO whatsapp_integrations (
         phone_number_id, tenant_id, provider, kapso_account_id,
         webhook_secret_ciphertext, connected_at, disconnected_at,
         health_status, health_reason_code, health_source_event
       ) VALUES ($1, $2, 'kapso', $3, 'cipher-number-secret', now(), $4, $5, $6, $6)`,
      [
        input.phoneNumberId,
        input.tenantId,
        input.kapsoAccountId ?? null,
        input.swap ? new Date() : null,
        input.swap ? 'disconnected' : null,
        input.swap ? 'owner_number_swap' : null,
      ],
    );
  }

  async function readAccount(accountId: string) {
    const result = await admin.query<{
      status: string;
      tenant_id: string | null;
      phone_number_id: string | null;
      kapso_customer_id: string | null;
    }>(
      `SELECT status, tenant_id, phone_number_id, kapso_customer_id
       FROM kapso_accounts WHERE id = $1`,
      [accountId],
    );
    return result.rows[0]!;
  }

  async function readIntegration(phoneNumberId: string) {
    const result = await admin.query<{
      kapso_account_id: string | null;
      disconnected_at: Date | null;
      health_status: string | null;
      health_reason_code: string | null;
      health_source_event: string | null;
    }>(
      `SELECT kapso_account_id, disconnected_at, health_status, health_reason_code,
              health_source_event
       FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [phoneNumberId],
    );
    return result.rows[0] ?? null;
  }

  it('swaps the number in the same account and audits the owner', async () => {
    const accountId = await createAccount({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      customerId: 'customer-swap-a',
      projectId: 'project-swap-a',
    });
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      kapsoAccountId: accountId,
    });

    await expect(accounts.disconnectKapsoNumberForTenant(ownerA, tenantA)).resolves.toBe(
      'disconnected',
    );

    await expect(readAccount(accountId)).resolves.toEqual({
      status: 'in_use',
      tenant_id: tenantA,
      phone_number_id: null,
      kapso_customer_id: 'customer-swap-a',
    });
    const swapped = await readIntegration(oldPhoneA);
    expect(swapped).toMatchObject({
      kapso_account_id: null,
      health_status: 'disconnected',
      health_reason_code: 'owner_number_swap',
      health_source_event: 'owner_number_swap',
    });
    expect(swapped!.disconnected_at).not.toBeNull();

    const audit = await admin.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(audit.rows).toEqual([
      { action: 'WHATSAPP_NUMBER_DISCONNECTED', actor_auth_subject: ownerA },
    ]);

    // O canal não é uma queda: sem travessão vermelho, a empresa fica sem número.
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toEqual({
      state: 'never',
      checkedAt: null,
      reasonCode: null,
      sourceEvent: null,
      integrationId: null,
    });

    // Repetir a troca não quebra nem audita de novo.
    await expect(accounts.disconnectKapsoNumberForTenant(ownerA, tenantA)).resolves.toBe(
      'already_disconnected',
    );
    const afterRepeat = await admin.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM audit_events WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(afterRepeat.rows[0]!.count).toBe('1');
  });

  it('refuses a member and never touches another tenant', async () => {
    const accountA = await createAccount({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      customerId: 'customer-swap-a',
      projectId: 'project-swap-a',
    });
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      kapsoAccountId: accountA,
    });
    const accountB = await createAccount({
      tenantId: tenantB,
      phoneNumberId: phoneB,
      customerId: 'customer-swap-b',
      projectId: 'project-swap-b',
    });
    await insertIntegration({
      tenantId: tenantB,
      phoneNumberId: phoneB,
      kapsoAccountId: accountB,
    });

    await expect(accounts.disconnectKapsoNumberForTenant(memberA, tenantA)).resolves.toBe(
      'not_found',
    );
    await expect(accounts.disconnectKapsoNumberForTenant(ownerA, tenantB)).resolves.toBe(
      'not_found',
    );
    await expect(readAccount(accountA)).resolves.toMatchObject({
      status: 'in_use',
      phone_number_id: oldPhoneA,
    });
    await expect(readIntegration(oldPhoneA)).resolves.toMatchObject({
      kapso_account_id: accountA,
      health_reason_code: null,
    });
    const audit = await admin.query(`SELECT 1 FROM audit_events WHERE tenant_id = $1`, [tenantA]);
    expect(audit.rowCount).toBe(0);

    // A troca de A não alcança o canal de B.
    await expect(accounts.disconnectKapsoNumberForTenant(ownerA, tenantA)).resolves.toBe(
      'disconnected',
    );
    await expect(readIntegration(phoneB)).resolves.toMatchObject({
      kapso_account_id: accountB,
      disconnected_at: null,
      health_reason_code: null,
    });
    await expect(connections.getWhatsappConnectionState(tenantB)).resolves.toMatchObject({
      state: 'connected',
      integrationId: phoneB,
    });
  });

  it('shows never for the swapped number and connected for the new one', async () => {
    const accountId = await createAccount({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      customerId: 'customer-swap-a',
      projectId: 'project-swap-a',
    });
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      kapsoAccountId: accountId,
    });
    await accounts.disconnectKapsoNumberForTenant(ownerA, tenantA);

    async function readState() {
      const profile = await companyProfile.getCompanyProfile(ownerA, tenantA);
      const progress = await setupAssistant.getSetupProgress(ownerA, tenantA);
      const tenantSettings = await settings.getTenantSettings(ownerA, tenantA);
      return {
        profile: profile?.whatsapp,
        connected: progress.status === 'ok' ? progress.progress.facts.whatsappConnected : null,
        settings: tenantSettings.whatsapp,
      };
    }

    await expect(readState()).resolves.toMatchObject({
      profile: { status: 'not_connected', state: 'never', number: null },
      connected: false,
      settings: { connected: false, integrationCount: 0 },
    });

    // O número novo divide a empresa com o antigo; o estado é o do canal vivo.
    await admin.query(`UPDATE kapso_accounts SET phone_number_id = $2 WHERE id = $1`, [
      accountId,
      newPhoneA,
    ]);
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: newPhoneA,
      kapsoAccountId: accountId,
    });

    await expect(readState()).resolves.toMatchObject({
      profile: { status: 'connected', state: 'connected' },
      connected: true,
      settings: { connected: true, integrationCount: 1 },
    });
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      integrationId: newPhoneA,
    });
    // As notificações da empresa saem pelo número novo, não pelo trocado.
    await expect(database.getWhatsAppChannelForTenant(tenantA)).resolves.toMatchObject({
      phoneNumberId: newPhoneA,
    });
  });

  it('leaves the swapped number out of the probe and ignores its lifecycle events', async () => {
    const accountId = await createAccount({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      customerId: 'customer-swap-a',
      projectId: 'project-swap-a',
    });
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      kapsoAccountId: accountId,
    });
    await accounts.disconnectKapsoNumberForTenant(ownerA, tenantA);
    const before = await readIntegration(oldPhoneA);

    const targets = await connections.listIntegrationsForHealthProbe();
    expect(targets.map((target) => target.integrationId)).not.toContain(oldPhoneA);

    await expect(
      connections.applyWhatsappLifecycleEvent({
        tenantId: tenantA,
        integrationId: oldPhoneA,
        kind: 'down',
        reasonCode: 'whatsapp.phone_number.deleted',
        sourceEvent: 'whatsapp.phone_number.deleted',
        at: new Date('2026-11-23T15:00:00Z'),
      }),
    ).resolves.toBe(false);
    await expect(readIntegration(oldPhoneA)).resolves.toEqual(before);
    await expect(connections.isWhatsappNumberSwapped(oldPhoneA)).resolves.toBe(true);
  });

  it('brings the old number back when Kapso creates it again', async () => {
    const accountId = await createAccount({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      customerId: 'customer-swap-a',
      projectId: 'project-swap-a',
    });
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      kapsoAccountId: accountId,
    });
    await accounts.disconnectKapsoNumberForTenant(ownerA, tenantA);

    await expect(
      connections.recordKapsoPhoneNumberCreated(accountId, {
        projectId: 'project-swap-a',
        phoneNumberId: oldPhoneA,
        businessAccountId: 'waba-swap-a',
        displayPhoneNumber: '+55 11 90000 0001',
        customerId: 'customer-swap-a',
        eventKey: 'created-again-a',
        eventType: 'whatsapp.phone_number.created',
        webhookSecretCiphertext: 'cipher-number-secret-2',
      }),
    ).resolves.toEqual({ status: 'processed', tenantId: tenantA });
    await expect(connections.isWhatsappNumberSwapped(oldPhoneA)).resolves.toBe(false);
    await expect(readIntegration(oldPhoneA)).resolves.toMatchObject({
      kapso_account_id: accountId,
      disconnected_at: null,
      health_status: null,
      health_reason_code: null,
      health_source_event: null,
    });
    await expect(connections.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      integrationId: oldPhoneA,
    });
  });

  it('accepts and ignores a message for the old number', async () => {
    const accountId = await createAccount({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      customerId: 'customer-swap-a',
      projectId: 'project-swap-a',
    });
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: oldPhoneA,
      kapsoAccountId: accountId,
    });
    await accounts.disconnectKapsoNumberForTenant(ownerA, tenantA);

    const message = {
      externalMessageId: 'wamid.swap-old-1',
      from: '5511900000777',
      contactName: 'Cliente do número antigo',
      messageType: 'text',
      textBody: 'Oi, ainda atende?',
      interaction: null,
      media: null,
      sentAt: new Date('2026-11-23T15:10:00Z'),
    };
    await expect(database.ingestWhatsAppMessages(oldPhoneA, [message])).resolves.toBe(true);
    const counts = await admin.query<{
      contacts: string;
      conversations: string;
      messages: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM contacts WHERE tenant_id = $1) AS contacts,
         (SELECT count(*)::text FROM conversations WHERE tenant_id = $1) AS conversations,
         (SELECT count(*)::text FROM messages WHERE tenant_id = $1) AS messages`,
      [tenantA],
    );
    expect(counts.rows[0]).toEqual({ contacts: '0', conversations: '0', messages: '0' });

    // O número novo continua entrando normalmente.
    await admin.query(`UPDATE kapso_accounts SET phone_number_id = $2 WHERE id = $1`, [
      accountId,
      newPhoneA,
    ]);
    await insertIntegration({
      tenantId: tenantA,
      phoneNumberId: newPhoneA,
      kapsoAccountId: accountId,
    });
    await expect(
      database.ingestWhatsAppMessages(newPhoneA, [
        { ...message, externalMessageId: 'wamid.swap-new-1' },
      ]),
    ).resolves.toBe(true);
    const after = await admin.query<{ conversations: string; messages: string }>(
      `SELECT
         (SELECT count(*)::text FROM conversations WHERE tenant_id = $1) AS conversations,
         (SELECT count(*)::text FROM messages WHERE tenant_id = $1) AS messages`,
      [tenantA],
    );
    expect(after.rows[0]).toEqual({ conversations: '1', messages: '1' });
  });
});
