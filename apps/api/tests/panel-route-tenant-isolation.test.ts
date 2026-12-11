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
const pendencyB = 'a3280000-0000-4000-8000-000000000009';
const knowledgeB = 'a3280000-0000-4000-8000-000000000010';
const paymentB = 'a3280000-0000-4000-8000-000000000011';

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
      crmEnabled: true,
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

  it('keeps the CRM board inside the resolved tenant', async () => {
    const board = await app.inject({ url: '/api/crm/board', headers: headers('crm-owner') });
    expect(board.statusCode, board.body).toBe(200);
    const ids = (board.json().columns as Array<{ items: Array<{ contactId: string }> }>).flatMap(
      (column) => column.items.map((item) => item.contactId),
    );
    expect(ids).toContain(contactA);
    expect(ids).not.toContain(contactB);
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

  it('carries the Pendências action fields only for the tenant that owns them', async () => {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at, request_text
       ) VALUES
       ($1,$3,'HUMAN_REQUEST','isolation-person','CONVERSATION',$4,$4,'ASSUMIR_CHAT',
        'Cliente pediu para falar com uma pessoa', now() - interval '6 minutes',
        'Quero falar com uma pessoa'),
       ($2,$3,'CRITICAL_BLOCK','isolation-question','CONVERSATION',$4,$4,'ASSUMIR_CHAT',
        'KNOWLEDGE_GAP', now() - interval '5 minutes',
        'Vocês entregam no sábado?')`,
      [pendencyB, knowledgeB, tenantB, conversationB],
    );
    await pool.query(
      `INSERT INTO tenant_payment_settings (
         tenant_id, not_identified_message, updated_by_auth_subject
       ) VALUES ($1, 'Confira o comprovante no seu banco.', 'crm-other')`,
      [tenantB],
    );
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, presented_at
       ) VALUES ($1,$2,1,'FINAL',250000,'crm-other','SENT',now())`,
      [tenantB, quoteB],
    );
    await pool.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         quote_request_id, quote_version, source_external_message_id, receipt_received_at
       ) VALUES ($1,$2,$3,$4,$5,$6,1,'panel-ext-b',now())`,
      [paymentB, tenantB, contactB, conversationB, opportunityB, quoteB],
    );
    try {
      const own = await app.inject({ url: '/api/action-center', headers: headers('crm-other') });
      expect(own.statusCode, own.body).toBe(200);
      const body = own.json();
      expect(body.humanAttention.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: pendencyB,
            requestText: 'Quero falar com uma pessoa',
            answerable: true,
          }),
          expect.objectContaining({
            id: knowledgeB,
            requestText: 'Vocês entregam no sábado?',
            answerable: true,
          }),
        ]),
      );
      expect(body.paymentsAwaitingVerification.items).toEqual([
        expect.objectContaining({
          id: paymentB,
          notIdentifiedMessage: 'Confira o comprovante no seu banco.',
        }),
      ]);

      const foreign = await app.inject({
        url: '/api/action-center',
        headers: headers('crm-owner'),
      });
      expect(foreign.statusCode).toBe(200);
      expect(foreign.json().humanAttention.items).toEqual([]);
      expect(foreign.json().paymentsAwaitingVerification.items).toEqual([]);
      expect(foreign.body).not.toContain('Quero falar com uma pessoa');
      expect(foreign.body).not.toContain('Confira o comprovante no seu banco.');
    } finally {
      await pool.query('DELETE FROM payment_verifications WHERE tenant_id=$1 AND id=$2', [
        tenantB,
        paymentB,
      ]);
      await pool.query('DELETE FROM quote_versions WHERE tenant_id=$1 AND quote_request_id=$2', [
        tenantB,
        quoteB,
      ]);
      await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND id = ANY($2)', [
        tenantB,
        [pendencyB, knowledgeB],
      ]);
      await pool.query('DELETE FROM tenant_payment_settings WHERE tenant_id=$1', [tenantB]);
    }
  });
});
