import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'a3900000-0000-4000-8000-000000000001';
const tenantB = 'a3900000-0000-4000-8000-000000000002';

withDatabase('tour views', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const headers = (subject: string) => ({ cookie: fakeNeonSessionCookie(subject) });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO tenants(id,slug,name) VALUES
       ($1,'tour-tenant-a','Empresa A'),($2,'tour-tenant-b','Empresa B')`,
      [tenantA, tenantB],
    );
    await pool.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('crm-owner','crm-owner@example.test'),
      ('crm-member','crm-member@example.test'),
      ('crm-other','crm-other@example.test')`);
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
       ($1,'crm-owner','OWNER'),($1,'crm-member','MEMBER'),($2,'crm-other','OWNER')`,
      [tenantA, tenantB],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'tour-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      dataLifecycleWorker: false,
    });
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM tour_views');
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  it('requires an authenticated tenant member and a known screen', async () => {
    expect((await app.inject({ url: '/api/tour' })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/tour/hoje',
          headers: headers('crm-owner'),
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/tour/nao-existe',
          headers: headers('crm-owner'),
        })
      ).statusCode,
    ).toBe(400);
    // Sub-etapa/aba é chave própria: grava sem confundir com a Etapa 1.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/tour/assistente/testar',
          headers: headers('crm-owner'),
        })
      ).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: '/api/tour', headers: headers('crm-owner') })).json()).toEqual({
      seen: ['hoje', 'assistente/testar'],
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/tour/assistente/nao-existe',
          headers: headers('crm-owner'),
        })
      ).statusCode,
    ).toBe(400);
  });

  it('keeps the tour per user and screen inside the same company', async () => {
    const owner = headers('crm-owner');
    const member = headers('crm-member');

    expect((await app.inject({ url: '/api/tour', headers: member })).json()).toEqual({
      seen: [],
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/tour/conversas',
          headers: owner,
        })
      ).json(),
    ).toEqual({ seen: ['conversas'] });

    expect((await app.inject({ url: '/api/tour', headers: owner })).json()).toEqual({
      seen: ['conversas'],
    });
    expect((await app.inject({ url: '/api/tour', headers: member })).json()).toEqual({
      seen: [],
    });

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/tour/conversas',
          headers: member,
        })
      ).json(),
    ).toEqual({ seen: ['conversas'] });
    expect((await app.inject({ url: '/api/tour', headers: owner })).json()).toEqual({
      seen: ['conversas'],
    });
  });

  it('resets only the current user and screen for "Rever o tour"', async () => {
    const owner = headers('crm-owner');
    const member = headers('crm-member');
    await app.inject({ method: 'POST', url: '/api/tour/hoje', headers: owner });
    await app.inject({ method: 'POST', url: '/api/tour/crm', headers: owner });
    await app.inject({ method: 'POST', url: '/api/tour/conversas', headers: member });

    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/tour/conversas',
          headers: owner,
        })
      ).json(),
    ).toEqual({ seen: ['hoje', 'crm'] });
    expect((await app.inject({ url: '/api/tour', headers: member })).json()).toEqual({
      seen: ['conversas'],
    });
  });

  it('does not read or write another tenant through the API', async () => {
    const ownerA = headers('crm-owner');
    const ownerB = headers('crm-other');

    await app.inject({ method: 'POST', url: '/api/tour/hoje', headers: ownerA });
    await app.inject({ method: 'POST', url: '/api/tour/crm', headers: ownerA });

    expect((await app.inject({ url: '/api/tour', headers: ownerB })).json()).toEqual({
      seen: [],
    });
    expect(
      (await app.inject({ method: 'POST', url: '/api/tour/perfil', headers: ownerB })).json(),
    ).toEqual({ seen: ['perfil'] });
    expect((await app.inject({ url: '/api/tour', headers: ownerA })).json()).toEqual({
      seen: ['hoje', 'crm'],
    });
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/tour/perfil',
          headers: ownerA,
        })
      ).json(),
    ).toEqual({ seen: ['hoje', 'crm'] });

    const rows = await pool.query<{ tenant_id: string; auth_subject: string; screen: string }>(
      `SELECT tenant_id, auth_subject, screen FROM tour_views ORDER BY tenant_id, auth_subject, screen`,
    );
    expect(rows.rows).toEqual([
      { tenant_id: tenantA, auth_subject: 'crm-owner', screen: 'crm' },
      { tenant_id: tenantA, auth_subject: 'crm-owner', screen: 'hoje' },
      { tenant_id: tenantB, auth_subject: 'crm-other', screen: 'perfil' },
    ]);
  });
});
