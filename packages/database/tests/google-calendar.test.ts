import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createGoogleCalendarStore } from '../src/google-calendar.js';
import { migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'c5000000-0000-4000-8000-000000000001';
const tenantB = 'c5000000-0000-4000-8000-000000000002';
const ownerA = 'auth-google-calendar-owner-a';
const memberA = 'auth-google-calendar-member-a';
const ownerB = 'auth-google-calendar-owner-b';
const password = 'google-calendar-rls-test';
const nonceHash = 'a'.repeat(64);
const browserTokenHash = 'f'.repeat(64);
const codeVerifier = 'b'.repeat(43);

describeWithDatabase('Google Calendar connection store', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createGoogleCalendarStore>;
  let transactions: ReturnType<typeof createTenantTransaction>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'google-owner-a@example.test', 'Dono A'),
         ($2, 'google-member-a@example.test', 'Membro A'),
         ($3, 'google-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, memberA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'google-calendar-tenant-a', 'Empresa Google A'),
         ($2, 'google-calendar-tenant-b', 'Empresa Google B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($4, $5, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, memberA, tenantB, ownerB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_google_calendar_rls_test') THEN
          CREATE ROLE pulso_google_calendar_rls_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_google_calendar_rls_test`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pulso_google_calendar_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_google_calendar_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_google_calendar_rls_test';
    url.password = password;
    rlsPool = new Pool({ connectionString: url.toString() });
    store = createGoogleCalendarStore(rlsPool);
    transactions = createTenantTransaction(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(
      `DELETE FROM google_calendar_oauth_states WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantA, tenantB]],
    );
    await admin.query(
      `DELETE FROM tenant_google_calendar_connections WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantA, tenantB]],
    );
    await admin.query(`DELETE FROM audit_events WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  async function connect(tenantId = tenantA, owner = ownerA, ciphertext = 'v1.cipher.refresh') {
    return store.saveGoogleCalendarConnection(owner, tenantId, {
      accountEmail: 'dono@example.test',
      refreshTokenCiphertext: ciphertext,
      scopes: ['https://www.googleapis.com/auth/calendar.events'],
    });
  }

  it('saves, reads and keeps the connection inside the owner tenant', async () => {
    await expect(connect()).resolves.toEqual({ status: 'saved', previousCiphertext: null });

    const own = await store.getGoogleCalendarConnection(ownerA, tenantA);
    expect(own).toEqual({
      status: 'ok',
      connection: {
        accountEmail: 'dono@example.test',
        scopes: ['https://www.googleapis.com/auth/calendar.events'],
        connectedAt: expect.any(Date),
        disconnectedAt: null,
        hasRefreshToken: true,
      },
    });

    const other = await store.getGoogleCalendarConnection(ownerB, tenantB);
    expect(other).toEqual({
      status: 'ok',
      connection: {
        accountEmail: null,
        scopes: [],
        connectedAt: null,
        disconnectedAt: null,
        hasRefreshToken: false,
      },
    });

    await expect(store.getGoogleCalendarConnection(memberA, tenantA)).resolves.toEqual({
      status: 'forbidden',
    });
    await expect(
      store.saveGoogleCalendarConnection(memberA, tenantA, {
        accountEmail: 'membro@example.test',
        refreshTokenCiphertext: 'v1.cipher.member',
        scopes: [],
      }),
    ).resolves.toEqual({ status: 'forbidden' });

    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(audit.rows).toEqual([{ action: 'GOOGLE_CALENDAR_CONNECTED' }]);
  });

  it('hides the other tenant row even from a direct RLS query', async () => {
    await connect();
    const visible = await transactions.asTenantActor(
      { authSubject: ownerB, tenantId: tenantB },
      async (client) =>
        (
          await client.query<{ tenant_id: string }>(
            'SELECT tenant_id FROM tenant_google_calendar_connections',
          )
        ).rows,
    );
    expect(visible).toEqual([]);

    const ownRow = await transactions.asTenantActor(
      { authSubject: ownerA, tenantId: tenantA },
      async (client) =>
        (
          await client.query<{ refresh_token_ciphertext: string }>(
            'SELECT refresh_token_ciphertext FROM tenant_google_calendar_connections',
          )
        ).rows,
    );
    expect(ownRow).toEqual([{ refresh_token_ciphertext: 'v1.cipher.refresh' }]);
  });

  it('disconnects only the own connection and is idempotent', async () => {
    await connect();

    await expect(store.disconnectGoogleCalendar(ownerB, tenantB, null)).resolves.toBe(
      'already_disconnected',
    );
    const stillConnected = await store.getGoogleCalendarConnection(ownerA, tenantA);
    expect(stillConnected.status).toBe('ok');
    if (stillConnected.status === 'ok') {
      expect(stillConnected.connection.hasRefreshToken).toBe(true);
    }

    await expect(
      store.disconnectGoogleCalendar(ownerA, tenantA, 'v1.cipher.refresh'),
    ).resolves.toBe('disconnected');
    const cleared = await store.getGoogleCalendarConnection(ownerA, tenantA);
    expect(cleared).toEqual({
      status: 'ok',
      connection: {
        accountEmail: null,
        scopes: [],
        connectedAt: expect.any(Date),
        disconnectedAt: expect.any(Date),
        hasRefreshToken: false,
      },
    });

    await expect(
      store.disconnectGoogleCalendar(ownerA, tenantA, 'v1.cipher.refresh'),
    ).resolves.toBe('already_disconnected');
    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantA],
    );
    expect(audit.rows).toEqual([
      { action: 'GOOGLE_CALENDAR_CONNECTED' },
      { action: 'GOOGLE_CALENDAR_DISCONNECTED' },
    ]);
  });

  it('returns the previous ciphertext on reconnect and refuses a stale disconnect', async () => {
    await connect();
    await expect(connect(tenantA, ownerA, 'v1.cipher.new')).resolves.toEqual({
      status: 'saved',
      previousCiphertext: 'v1.cipher.refresh',
    });

    await expect(
      store.disconnectGoogleCalendar(ownerA, tenantA, 'v1.cipher.refresh'),
    ).resolves.toBe('conflict');
    const kept = await store.getGoogleCalendarConnection(ownerA, tenantA);
    expect(kept.status).toBe('ok');
    if (kept.status === 'ok') expect(kept.connection.hasRefreshToken).toBe(true);

    await expect(store.disconnectGoogleCalendar(ownerA, tenantA, 'v1.cipher.new')).resolves.toBe(
      'disconnected',
    );
  });

  it('consumes an OAuth state only once, before it expires and in the right tenant', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await expect(
      store.createGoogleCalendarOAuthState(ownerA, tenantA, {
        nonceHash,
        browserTokenHash,
        codeVerifier,
        expiresAt,
      }),
    ).resolves.toBe('created');

    await expect(
      store.getGoogleCalendarOAuthStateBinding(ownerA, tenantA, nonceHash),
    ).resolves.toEqual({ status: 'ok', browserTokenHash });

    await expect(
      store.consumeGoogleCalendarOAuthState(ownerA, tenantA, nonceHash),
    ).resolves.toEqual({ status: 'ok', codeVerifier });
    await expect(
      store.consumeGoogleCalendarOAuthState(ownerA, tenantA, nonceHash),
    ).resolves.toEqual({ status: 'invalid' });
    await expect(
      store.getGoogleCalendarOAuthStateBinding(ownerA, tenantA, nonceHash),
    ).resolves.toEqual({ status: 'invalid' });

    await store.createGoogleCalendarOAuthState(ownerA, tenantA, {
      nonceHash: 'c'.repeat(64),
      browserTokenHash,
      codeVerifier,
      expiresAt,
    });
    await admin.query(
      `UPDATE google_calendar_oauth_states SET expires_at = now() - interval '1 second'
       WHERE nonce_hash = $1`,
      ['c'.repeat(64)],
    );
    await expect(
      store.consumeGoogleCalendarOAuthState(ownerA, tenantA, 'c'.repeat(64)),
    ).resolves.toEqual({ status: 'invalid' });

    await store.createGoogleCalendarOAuthState(ownerA, tenantA, {
      nonceHash: 'd'.repeat(64),
      browserTokenHash,
      codeVerifier,
      expiresAt,
    });
    await expect(
      store.consumeGoogleCalendarOAuthState(ownerB, tenantB, 'd'.repeat(64)),
    ).resolves.toEqual({ status: 'invalid' });
    await expect(
      store.createGoogleCalendarOAuthState(memberA, tenantA, {
        nonceHash: 'e'.repeat(64),
        browserTokenHash,
        codeVerifier,
        expiresAt,
      }),
    ).resolves.toBe('forbidden');
  });

  it('deletes every previous state of the tenant when a new attempt starts', async () => {
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
    await store.createGoogleCalendarOAuthState(ownerA, tenantA, {
      nonceHash,
      browserTokenHash,
      codeVerifier,
      expiresAt,
    });
    await store.createGoogleCalendarOAuthState(ownerA, tenantA, {
      nonceHash: 'c'.repeat(64),
      browserTokenHash: 'e'.repeat(64),
      codeVerifier,
      expiresAt,
    });

    await expect(
      store.getGoogleCalendarOAuthStateBinding(ownerA, tenantA, nonceHash),
    ).resolves.toEqual({ status: 'invalid' });
    await expect(
      store.getGoogleCalendarOAuthStateBinding(ownerA, tenantA, 'c'.repeat(64)),
    ).resolves.toEqual({ status: 'ok', browserTokenHash: 'e'.repeat(64) });
  });
});
