import { Buffer } from 'node:buffer';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import {
  GOOGLE_CALENDAR_REVOKE_ENDPOINT,
  GOOGLE_CALENDAR_SCOPES,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  signGoogleCalendarOAuthState,
  verifyGoogleCalendarOAuthState,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';
import { decryptSecret } from '../src/kapso/crypto.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'd5000000-0000-4000-8000-000000000001';
const otherTenantId = 'd5000000-0000-4000-8000-000000000002';
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
const memberCookie = fakeNeonSessionCookie('auth-e2e-team-member');
const otherCookie = fakeNeonSessionCookie('auth-platform-owner-b');
const cookieSecret = 'integrations-test-cookie-secret-longer-than-32-bytes';
const encryptionKeyHex = '22'.repeat(32);
const panelUrl = 'http://127.0.0.1:5173';
const callbackPath = '/api/integrations/google-calendar/callback';
const successRedirect = `${panelUrl}/?google=connected#perfil/integracoes`;
const errorRedirect = `${panelUrl}/?google=error#perfil/integracoes`;

const googleCalls: Array<{ url: string; body: string | undefined }> = [];
let tokenMode: 'ok' | 'error' = 'ok';

function fakeGoogleIdToken(email: string) {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ email, email_verified: true })}.test`;
}

const googleFetch: GoogleCalendarFetch = async (url, init) => {
  googleCalls.push({ url, body: init.body });
  if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
    if (tokenMode === 'error') {
      return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'access-437',
        refresh_token: 'refresh-437',
        id_token: fakeGoogleIdToken('dono-google@example.test'),
        scope: GOOGLE_CALENDAR_SCOPES.join(' '),
      }),
    };
  }
  if (url === GOOGLE_CALENDAR_REVOKE_ENDPOINT) {
    return { ok: true, status: 200, json: async () => ({}) };
  }
  throw new Error(`unexpected Google call: ${url}`);
};

describeWithDatabase('Google Calendar integration routes', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let unavailableApp: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-platform-owner-a', 'owner-a@example.test', 'Owner A'),
       ('auth-platform-owner-b', 'owner-b@example.test', 'Owner B'),
       ('auth-e2e-team-member', 'member-a@example.test', 'Membro A')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'integrations-google-437', 'Empresa Google 437'),
       ($2, 'integrations-google-437-other', 'Empresa Google 437 Outra')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
       ($1, 'auth-platform-owner-a', 'OWNER', true),
       ($1, 'auth-e2e-team-member', 'MEMBER', true),
       ($2, 'auth-platform-owner-b', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantId, otherTenantId],
    );
    authServer = await startFakeNeonAuth();
    const base = {
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: panelUrl,
      metaAppSecret: 'integrations-app-secret',
      metaWebhookVerifyToken: 'integrations-verify-token',
      kapsoKeyEncryptionKey: encryptionKeyHex,
    } as const;
    app = await buildApp({
      ...base,
      googleCalendar: {
        clientId: 'google-client-437',
        clientSecret: 'google-client-secret-437',
        fetch: googleFetch,
      },
    });
    unavailableApp = await buildApp(base);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    googleCalls.length = 0;
    tokenMode = 'ok';
    await pool.query(`DELETE FROM google_calendar_oauth_states WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
    await pool.query(
      `DELETE FROM tenant_google_calendar_connections WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantId, otherTenantId]],
    );
    await pool.query(`DELETE FROM audit_events WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await unavailableApp?.close();
    await app?.close();
    if (authServer) await authServer.close();
    await pool.end();
  });

  async function startConnection(cookie = ownerCookie) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/start',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const url = new URL((response.json() as { url: string }).url);
    const state = url.searchParams.get('state');
    expect(state).toBeTruthy();
    return { url, state: state! };
  }

  async function callback(state: string, code = 'code-437') {
    return app.inject({
      method: 'GET',
      url: `${callbackPath}?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`,
    });
  }

  it('returns the state with Google unavailable when credentials are missing', async () => {
    const state = await unavailableApp.inject({
      method: 'GET',
      url: '/api/integrations',
      headers: { cookie: ownerCookie },
    });
    expect(state.statusCode).toBe(200);
    expect(state.json()).toEqual({
      googleCalendar: {
        available: false,
        connected: false,
        accountEmail: null,
        connectedAt: null,
      },
    });

    const start = await unavailableApp.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/start',
      headers: { cookie: ownerCookie },
    });
    expect(start.statusCode).toBe(503);
    expect(start.json()).toEqual({ error: 'google_calendar_unavailable' });
  });

  it('builds the Google consent URL with offline access, PKCE and the registered redirect', async () => {
    const { url } = await startConnection();
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.pathname).toBe('/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('google-client-437');
    expect(url.searchParams.get('redirect_uri')).toBe(`${panelUrl}${callbackPath}`);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('include_granted_scopes')).toBe('true');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const scope = url.searchParams.get('scope') ?? '';
    expect(scope).toContain('https://www.googleapis.com/auth/calendar.events');
    expect(scope).toContain('https://www.googleapis.com/auth/calendar.freebusy');
    expect(scope).toContain('openid');
    expect(scope).toContain('email');
  });

  it('connects, stores the refresh token encrypted and returns only the account state', async () => {
    const { state } = await startConnection();
    const connected = await callback(state);
    expect(connected.statusCode).toBe(302);
    expect(connected.headers.location).toBe(successRedirect);

    const stored = await pool.query<{
      account_email: string;
      refresh_token_ciphertext: string;
      scopes: string[];
      connected_at: Date;
      disconnected_at: Date | null;
    }>(
      `SELECT account_email, refresh_token_ciphertext, scopes, connected_at, disconnected_at
       FROM tenant_google_calendar_connections WHERE tenant_id = $1`,
      [tenantId],
    );
    const row = stored.rows[0]!;
    expect(row.account_email).toBe('dono-google@example.test');
    expect(row.refresh_token_ciphertext).not.toBe('refresh-437');
    expect(row.refresh_token_ciphertext).toMatch(/^v1\./);
    expect(decryptSecret(row.refresh_token_ciphertext, Buffer.from(encryptionKeyHex, 'hex'))).toBe(
      'refresh-437',
    );
    expect(row.scopes).toEqual(expect.arrayContaining([...GOOGLE_CALENDAR_SCOPES]));
    expect(row.connected_at).toBeInstanceOf(Date);
    expect(row.disconnected_at).toBeNull();

    const stateResponse = await app.inject({
      method: 'GET',
      url: '/api/integrations',
      headers: { cookie: ownerCookie },
    });
    expect(stateResponse.statusCode).toBe(200);
    expect(stateResponse.body).not.toContain('refresh-437');
    expect(stateResponse.body).not.toContain('access-437');
    expect(stateResponse.body).not.toContain(row.refresh_token_ciphertext);
    expect(stateResponse.json()).toEqual({
      googleCalendar: {
        available: true,
        connected: true,
        accountEmail: 'dono-google@example.test',
        connectedAt: expect.any(String),
      },
    });

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantId],
    );
    expect(audit.rows).toEqual([{ action: 'GOOGLE_CALENDAR_CONNECTED' }]);
  });

  it('refuses a tampered state without calling Google or saving a connection', async () => {
    const { state } = await startConnection();
    const [payload, signature] = state.split('.');
    const tampered = `${payload}.${signature?.startsWith('A') ? 'B' : 'A'}${signature?.slice(1)}`;
    const response = await callback(tampered);
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(errorRedirect);
    expect(googleCalls).toEqual([]);
    const rows = await pool.query(`SELECT 1 FROM tenant_google_calendar_connections`);
    expect(rows.rowCount).toBe(0);
  });

  it('refuses an expired state without calling Google', async () => {
    const { state } = await startConnection();
    await pool.query(
      `UPDATE google_calendar_oauth_states
       SET expires_at = now() - interval '1 second' WHERE tenant_id = $1`,
      [tenantId],
    );
    const expired = await callback(state);
    expect(expired.statusCode).toBe(302);
    expect(expired.headers.location).toBe(errorRedirect);
    expect(googleCalls).toEqual([]);
  });

  it('refuses a reused state and keeps the first connection', async () => {
    const { state } = await startConnection();
    expect((await callback(state)).headers.location).toBe(successRedirect);
    const reused = await callback(state);
    expect(reused.statusCode).toBe(302);
    expect(reused.headers.location).toBe(errorRedirect);
    expect(googleCalls.filter((call) => call.url.includes('/token'))).toHaveLength(1);
    const rows = await pool.query<{ account_email: string }>(
      `SELECT account_email FROM tenant_google_calendar_connections WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(rows.rows).toEqual([{ account_email: 'dono-google@example.test' }]);
  });

  it('keeps the token out of the database when Google fails the exchange', async () => {
    tokenMode = 'error';
    const { state } = await startConnection();
    const response = await callback(state);
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(errorRedirect);
    const rows = await pool.query(`SELECT 1 FROM tenant_google_calendar_connections`);
    expect(rows.rowCount).toBe(0);
  });

  it('refuses members and never exposes another tenant connection', async () => {
    const memberStart = await app.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/start',
      headers: { cookie: memberCookie },
    });
    expect(memberStart.statusCode).toBe(403);
    expect(memberStart.json()).toEqual({ error: 'owner_required' });
    const memberState = await app.inject({
      method: 'GET',
      url: '/api/integrations',
      headers: { cookie: memberCookie },
    });
    expect(memberState.statusCode).toBe(403);
    expect(memberState.json()).toEqual({ error: 'owner_required' });
    const memberDisconnect = await app.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/disconnect',
      headers: { cookie: memberCookie },
    });
    expect(memberDisconnect.statusCode).toBe(403);

    const { state } = await startConnection();
    await callback(state);

    const otherState = await app.inject({
      method: 'GET',
      url: '/api/integrations',
      headers: { cookie: otherCookie },
    });
    expect(otherState.json()).toEqual({
      googleCalendar: {
        available: true,
        connected: false,
        accountEmail: null,
        connectedAt: null,
      },
    });

    const otherDisconnect = await app.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/disconnect',
      headers: { cookie: otherCookie },
    });
    expect(otherDisconnect.statusCode).toBe(200);
    expect(otherDisconnect.json()).toEqual({ status: 'already_disconnected' });

    const stillConnected = await app.inject({
      method: 'GET',
      url: '/api/integrations',
      headers: { cookie: ownerCookie },
    });
    expect(stillConnected.json().googleCalendar.connected).toBe(true);
  });

  it('revokes at Google and clears the connection, idempotently', async () => {
    const { state } = await startConnection();
    await callback(state);
    googleCalls.length = 0;

    const disconnected = await app.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/disconnect',
      headers: { cookie: ownerCookie },
    });
    expect(disconnected.statusCode).toBe(200);
    expect(disconnected.json()).toEqual({ status: 'disconnected' });
    const revoke = googleCalls.find((call) => call.url === GOOGLE_CALENDAR_REVOKE_ENDPOINT);
    expect(revoke?.body).toContain(encodeURIComponent('refresh-437'));

    const stored = await pool.query<{
      account_email: string | null;
      refresh_token_ciphertext: string | null;
      disconnected_at: Date | null;
    }>(
      `SELECT account_email, refresh_token_ciphertext, disconnected_at
       FROM tenant_google_calendar_connections WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(stored.rows[0]).toEqual({
      account_email: null,
      refresh_token_ciphertext: null,
      disconnected_at: expect.any(Date),
    });

    const after = await app.inject({
      method: 'GET',
      url: '/api/integrations',
      headers: { cookie: ownerCookie },
    });
    expect(after.json().googleCalendar.connected).toBe(false);

    const repeated = await app.inject({
      method: 'POST',
      url: '/api/integrations/google-calendar/disconnect',
      headers: { cookie: ownerCookie },
    });
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual({ status: 'already_disconnected' });
    expect(googleCalls.filter((call) => call.url === GOOGLE_CALENDAR_REVOKE_ENDPOINT)).toHaveLength(
      1,
    );
  });
});

describe('Google Calendar OAuth state signature', () => {
  const payload = {
    tenantId,
    authSubject: 'auth-platform-owner-a',
    nonce: 'n'.repeat(43),
    expiresAt: Date.now() + 60_000,
  };

  it('accepts a fresh signature and refuses tampering, expiry or another secret', () => {
    const state = signGoogleCalendarOAuthState(payload, cookieSecret);
    expect(verifyGoogleCalendarOAuthState(state, cookieSecret)).toEqual(payload);

    const [, signature] = state.split('.');
    const tampered = `${state.slice(0, state.lastIndexOf('.') + 1)}${
      signature?.startsWith('A') ? 'B' : 'A'
    }${signature?.slice(1)}`;
    expect(verifyGoogleCalendarOAuthState(tampered, cookieSecret)).toBeNull();
    expect(verifyGoogleCalendarOAuthState(state, 'another-secret-that-is-long-enough')).toBeNull();
    expect(verifyGoogleCalendarOAuthState(state, cookieSecret, payload.expiresAt)).toBeNull();
  });
});
