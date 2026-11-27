import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createGoogleCalendarSettingsStore,
  DEFAULT_AGENDA_SETTINGS,
} from '../src/google-calendar-settings.js';
import { migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'e5000000-0000-4000-8000-000000000001';
const tenantB = 'e5000000-0000-4000-8000-000000000002';
const ownerA = 'auth-agenda-settings-owner-a';
const memberA = 'auth-agenda-settings-member-a';
const ownerB = 'auth-agenda-settings-owner-b';
const password = 'agenda-settings-rls-test';

const settings = {
  timeZone: 'America/Sao_Paulo' as const,
  pixHoldMinutes: 30 as const,
  weeklyHours: [
    { weekday: 1, open: '09:00', close: '18:00', breaks: [{ start: '12:00', end: '13:00' }] },
  ],
  services: [
    { catalogItemId: 'svc_corte', name: 'Corte de cabelo', durationMinutes: 30, capacity: 1 },
    { catalogItemId: 'svc_barba', name: 'Barba', durationMinutes: 45, capacity: 3 },
  ],
};

describeWithDatabase('Google Calendar agenda settings store', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createGoogleCalendarSettingsStore>;
  let transactions: ReturnType<typeof createTenantTransaction>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'agenda-owner-a@example.test', 'Dono A'),
         ($2, 'agenda-member-a@example.test', 'Membro A'),
         ($3, 'agenda-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'agenda-settings-tenant-a', 'Empresa Agenda A'),
         ($2, 'agenda-settings-tenant-b', 'Empresa Agenda B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE
       SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, memberA, tenantB, ownerB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_roles WHERE rolname = 'pulso_agenda_settings_rls_test'
        ) THEN
          CREATE ROLE pulso_agenda_settings_rls_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_agenda_settings_rls_test`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
         TO pulso_agenda_settings_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_agenda_settings_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_agenda_settings_rls_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
    store = createGoogleCalendarSettingsStore(rlsPool);
    transactions = createTenantTransaction(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM google_calendar_settings WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
    await admin.query(`DELETE FROM audit_events WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  it('returns the defaults until the owner saves', async () => {
    await expect(store.getAgendaSettings(tenantA)).resolves.toEqual(DEFAULT_AGENDA_SETTINGS);

    await expect(store.saveAgendaSettings(tenantA, settings, ownerA)).resolves.toBe('saved');
    await expect(store.getAgendaSettings(tenantA)).resolves.toEqual(settings);
  });

  it('saves the current values again and audits the owner', async () => {
    await store.saveAgendaSettings(tenantA, settings, ownerA);
    await store.saveAgendaSettings(
      tenantA,
      { ...settings, pixHoldMinutes: 60, weeklyHours: [], services: [] },
      ownerA,
    );

    await expect(store.getAgendaSettings(tenantA)).resolves.toEqual({
      ...settings,
      pixHoldMinutes: 60,
      weeklyHours: [],
      services: [],
    });

    const stored = await admin.query<{ updated_by: string }>(
      `SELECT updated_by FROM google_calendar_settings WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(stored.rows).toEqual([{ updated_by: ownerA }]);
    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(audit.rows).toEqual([
      { action: 'GOOGLE_CALENDAR_SETTINGS_UPDATED' },
      { action: 'GOOGLE_CALENDAR_SETTINGS_UPDATED' },
    ]);
  });

  it('refuses a member and keeps each tenant row apart', async () => {
    await expect(store.saveAgendaSettings(tenantA, settings, memberA)).resolves.toBe('forbidden');
    await expect(store.getAgendaSettings(tenantA)).resolves.toEqual(DEFAULT_AGENDA_SETTINGS);

    await store.saveAgendaSettings(tenantA, settings, ownerA);
    await expect(store.getAgendaSettings(tenantB)).resolves.toEqual(DEFAULT_AGENDA_SETTINGS);

    await expect(
      store.saveAgendaSettings(tenantB, { ...settings, pixHoldMinutes: 15 }, ownerB),
    ).resolves.toBe('saved');
    await expect(store.getAgendaSettings(tenantA)).resolves.toEqual(settings);
    await expect(store.getAgendaSettings(tenantB)).resolves.toEqual({
      ...settings,
      pixHoldMinutes: 15,
    });
  });

  it('hides the other tenant row even from a direct RLS query', async () => {
    await store.saveAgendaSettings(tenantA, settings, ownerA);

    const visible = await transactions.asTenantActor(
      { authSubject: ownerB, tenantId: tenantB },
      async (client) =>
        (
          await client.query<{ tenant_id: string }>(
            'SELECT tenant_id FROM google_calendar_settings',
          )
        ).rows,
    );
    expect(visible).toEqual([]);

    const own = await transactions.asWorker(
      'sales',
      tenantA,
      async (client) =>
        (
          await client.query<{ pix_hold_minutes: number }>(
            'SELECT pix_hold_minutes FROM google_calendar_settings',
          )
        ).rows,
    );
    expect(own).toEqual([{ pix_hold_minutes: 30 }]);
  });
});
