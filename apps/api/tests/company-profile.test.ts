import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = '35235235-2352-4352-8352-352352352352';
const otherTenantId = '35235235-2352-4352-8352-352352352353';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const businessHours = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  open: weekday >= 1 && weekday <= 5,
  opensAt: '08:00',
  closesAt: '18:00',
}));
const profile = {
  name: 'Tapeçaria Perfil 352',
  address: 'Rua das Flores, 100 - Santos/SP',
  phone: '(13) 3333-4444',
  businessHours,
};

describeWithDatabase('company profile', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-profile-352-owner', 'profile-352-owner@example.test', 'Owner Perfil'),
       ('auth-profile-352-member', 'profile-352-member@example.test', 'Membro Perfil'),
       ('auth-profile-352-cross', 'profile-352-cross@example.test', 'Owner Outro Perfil')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-352-profile', 'Tenant Perfil 352'),
       ($2, 'ticket-352-profile-other', 'Outro Tenant Perfil 352')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
       ($1, 'auth-profile-352-owner', 'OWNER', true),
       ($1, 'auth-profile-352-member', 'MEMBER', true),
       ($2, 'auth-profile-352-cross', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId, otherTenantId],
    );
    await pool.query(`DELETE FROM tenant_company_profiles WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantId, otherTenantId],
    ]);
    await pool.query(`DELETE FROM whatsapp_integrations WHERE tenant_id = $1`, [tenantId]);
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'company-profile-app-secret',
      metaWebhookVerifyToken: 'company-profile-verify-token',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    if (authServer) await authServer.close();
    await pool.end();
  });

  it('saves name, address, phone and business hours for the owner', async () => {
    const cookie = fakeNeonSessionCookie('auth-profile-352-owner');
    const before = await app.inject({
      method: 'GET',
      url: '/api/company-profile',
      headers: { cookie },
    });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toEqual({
      name: 'Tenant Perfil 352',
      address: '',
      phone: '',
      businessHours: [],
      canEdit: true,
      whatsapp: {
        status: 'not_connected',
        number: null,
        state: 'never',
        checkedAt: null,
        reason: null,
        reasonCode: null,
        sourceEvent: null,
      },
    });

    const saved = await app.inject({
      method: 'PUT',
      url: '/api/company-profile',
      headers: { cookie, 'content-type': 'application/json' },
      payload: profile,
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ ...profile, canEdit: true });

    const stored = await pool.query(`SELECT name FROM tenants WHERE id = $1`, [tenantId]);
    expect(stored.rows[0].name).toBe(profile.name);
    const other = await pool.query(`SELECT name FROM tenants WHERE id = $1`, [otherTenantId]);
    expect(other.rows[0].name).toBe('Outro Tenant Perfil 352');
  });

  it('lets a member read and refuses a member edit', async () => {
    const cookie = fakeNeonSessionCookie('auth-profile-352-member');
    const read = await app.inject({
      method: 'GET',
      url: '/api/company-profile',
      headers: { cookie },
    });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ ...profile, canEdit: false });

    const refused = await app.inject({
      method: 'PUT',
      url: '/api/company-profile',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { ...profile, name: 'Nome do membro' },
    });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: 'owner_required' });
    const stored = await pool.query(`SELECT name FROM tenants WHERE id = $1`, [tenantId]);
    expect(stored.rows[0].name).toBe(profile.name);
  });

  it('rejects invalid business hours', async () => {
    const response = await app.inject({
      method: 'PUT',
      url: '/api/company-profile',
      headers: {
        cookie: fakeNeonSessionCookie('auth-profile-352-owner'),
        'content-type': 'application/json',
      },
      payload: { ...profile, businessHours: [{ ...businessHours[0], opensAt: '25:00' }] },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_company_profile' });
  });

  it('reports the WhatsApp number and a dropped connection', async () => {
    const cookie = fakeNeonSessionCookie('auth-profile-352-owner');
    await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id, display_phone_number, connected_at)
       VALUES ($1, 'phone-profile-352', '+55 13 99999-0352', now())`,
      [tenantId],
    );
    const connected = await app.inject({
      method: 'GET',
      url: '/api/company-profile',
      headers: { cookie },
    });
    expect(connected.json().whatsapp).toEqual({
      status: 'connected',
      number: '+55 13 99999-0352',
      state: 'connected',
      checkedAt: null,
      reason: null,
      reasonCode: null,
      sourceEvent: null,
    });

    await pool.query(
      `UPDATE whatsapp_integrations SET disconnected_at = now() WHERE phone_number_id = 'phone-profile-352'`,
    );
    const dropped = await app.inject({
      method: 'GET',
      url: '/api/company-profile',
      headers: { cookie },
    });
    expect(dropped.json().whatsapp.status).toBe('disconnected');
    expect(dropped.json().whatsapp.state).toBe('disconnected');
  });
});

describe('business hours stay out of the Sales Brain', () => {
  function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? sourceFiles(join(directory, entry.name))
        : entry.name.endsWith('.ts')
          ? [join(directory, entry.name)]
          : [],
    );
  }

  it('keeps the company profile out of the Context Pack and the Eve agent', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const files = [
      ...sourceFiles(join(root, 'api/src/sales')),
      ...sourceFiles(join(root, 'eve-agent/agent')),
    ];
    expect(files.length).toBeGreaterThan(0);
    const leaking = files.filter((file) =>
      /business_hours|businessHours|tenant_company_profiles|getCompanyProfile/.test(
        readFileSync(file, 'utf8'),
      ),
    );
    expect(leaking).toEqual([]);
  });
});
