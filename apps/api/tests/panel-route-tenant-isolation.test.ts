import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'a3280000-0000-4000-8000-000000000001';
const tenantB = 'a3280000-0000-4000-8000-000000000002';
const contactA = 'a3280000-0000-4000-8000-000000000003';
const contactB = 'a3280000-0000-4000-8000-000000000004';
const conversationA = 'a3280000-0000-4000-8000-000000000005';
const conversationB = 'a3280000-0000-4000-8000-000000000006';
const quoteB = 'a3280000-0000-4000-8000-000000000007';
const opportunityB = 'a3280000-0000-4000-8000-000000000008';

const assistantDraft = {
  assistantName: 'Lia',
  personality: 'FRIENDLY_CLOSE' as const,
  objectiveText: 'Entender a necessidade e coletar dados para solicitar um orçamento.',
  instructionsText: 'Pergunte uma coisa por vez e peça detalhes antes do orçamento.',
};

withDatabase('panel route tenant isolation', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const headers = (subject: string) => ({ cookie: fakeNeonSessionCookie(subject) });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      "INSERT INTO tenants(id,slug,name) VALUES($1,'panel-route-a','Tenant A'),($2,'panel-route-b','Tenant B')",
      [tenantA, tenantB],
    );
    await pool.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('crm-owner','crm-owner@example.test'),('crm-other','crm-other@example.test')`);
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
      ($1,'crm-owner','OWNER'),($2,'crm-other','OWNER')`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name) VALUES
      ($1,$3,'5531900000001','Contato A'),($2,$4,'5531900000002','Contato B')`,
      [contactA, contactB, tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO conversations(id,tenant_id,contact_id) VALUES
      ($1,$3,$5),($2,$4,$6)`,
      [conversationA, conversationB, tenantA, tenantB, contactA, contactB],
    );
    await pool.query(
      `INSERT INTO messages(tenant_id,conversation_id,external_message_id,message_type,text_body,sent_at,direction)
      VALUES($1,$2,'panel-ext-b','text','oi',now(),'INBOUND')`,
      [tenantB, conversationB],
    );
    await pool.query(
      `INSERT INTO opportunities(id,tenant_id,conversation_id,contact_id,commercial_stage,temperature,signals,signal_history,classification_reason,next_best_action,proposed_action,summary)
      VALUES($1,$2,$3,$4,'EM_ATENDIMENTO','MORNO','[]','[]','teste','teste','NONE','{}')`,
      [opportunityB, tenantB, conversationB, contactB],
    );
    await pool.query(
      `INSERT INTO quote_requests(id,tenant_id,contact_id,conversation_id,opportunity_id,source_external_message_id,scope_snapshot,scope_fingerprint)
      VALUES($1,$2,$3,$4,$5,'panel-ext-b','{}','fingerprint')`,
      [quoteB, tenantB, contactB, conversationB, opportunityB],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'panel-route-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      dataLifecycleWorker: false,
      assistantDraftEnabled: true,
    });
  });
  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  it('keeps conversations and action center inside the resolved tenant', async () => {
    const foreign = await app.inject({
      url: '/api/conversations/' + conversationB,
      headers: headers('crm-owner'),
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'conversation_not_found' });
    expect(
      (await app.inject({ url: '/api/conversations', headers: headers('crm-owner') }))
        .json()
        .map((item: { id: string }) => item.id),
    ).toEqual([conversationA]);
    expect(
      (await app.inject({ url: '/api/conversations', headers: headers('crm-other') }))
        .json()
        .map((item: { id: string }) => item.id),
    ).toEqual([conversationB]);
    expect(
      (await app.inject({ url: '/api/action-center', headers: headers('crm-owner') })).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: '/api/conversations/' + conversationA })).statusCode).toBe(401);
  });

  it('keeps clients and opportunities inside the resolved tenant', async () => {
    const foreign = await app.inject({
      url: '/api/clients/' + contactB,
      headers: headers('crm-owner'),
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'client_not_found' });
    expect(
      (await app.inject({ url: '/api/clients?includeLeads=true', headers: headers('crm-owner') }))
        .json()
        .map((item: { id: string }) => item.id),
    ).toEqual([contactA]);
    const lost = await app.inject({
      method: 'POST',
      url: '/api/opportunities/' + opportunityB + '/lost',
      headers: headers('crm-owner'),
      payload: { reason: 'NO_FIT' },
    });
    expect(lost.statusCode).toBe(404);
    expect(lost.json()).toEqual({ error: 'opportunity_not_found' });
  });

  it('keeps metrics counting only the resolved tenant', async () => {
    const query = 'from=2020-01-01T00:00:00.000Z&to=2030-01-01T00:00:00.000Z';
    expect(
      (await app.inject({ url: '/api/metrics?' + query, headers: headers('crm-owner') })).json()
        .customersServed,
    ).toBe(0);
    expect(
      (await app.inject({ url: '/api/metrics?' + query, headers: headers('crm-other') })).json()
        .customersServed,
    ).toBe(1);
  });

  it('keeps quotes inside the resolved tenant', async () => {
    const foreign = await app.inject({
      url: '/api/quote-requests/' + quoteB,
      headers: headers('crm-owner'),
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'quote_not_found' });
    const own = await app.inject({
      url: '/api/quote-requests/' + quoteB,
      headers: headers('crm-other'),
    });
    expect(own.statusCode).toBe(200);
    expect(own.json().id).toBe(quoteB);
  });

  it('keeps privacy requests inside the resolved tenant', async () => {
    const foreign = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers: headers('crm-owner'),
      payload: { contactId: contactB, type: 'ACCESS' },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'contact_not_found' });
    const created = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers: headers('crm-other'),
      payload: { contactId: contactB, type: 'ACCESS' },
    });
    expect(created.statusCode).toBe(201);
    const denied = await app.inject({
      url: '/api/privacy-requests/' + created.json().id,
      headers: headers('crm-owner'),
    });
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toEqual({ error: 'privacy_request_not_found' });
  });

  it('keeps team settings inside the resolved tenant', async () => {
    const foreign = await app.inject({
      method: 'PUT',
      url: '/api/settings/team/crm-other/permissions',
      headers: headers('crm-owner'),
      payload: { permissions: [] },
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'team_member_not_found' });
  });

  it('keeps the assistant draft inside the resolved tenant', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant',
      headers: headers('crm-other'),
      payload: { ...assistantDraft, revision: 0 },
    });
    expect(saved.statusCode).toBe(200);
    expect(
      (await app.inject({ url: '/api/settings/assistant', headers: headers('crm-owner') })).json()
        .draft,
    ).toBeNull();
    expect(
      (await app.inject({ url: '/api/settings/assistant', headers: headers('crm-other') })).json()
        .draft,
    ).toMatchObject({ assistantName: 'Lia', revision: 1 });
  });
});
