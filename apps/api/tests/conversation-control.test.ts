import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenant = 'a3850000-0000-4000-8000-000000000001';
const other = 'a3850000-0000-4000-8000-000000000002';
const aiConversation = 'c3850000-0000-4000-8000-000000000001';
const humanConversation = 'c3850000-0000-4000-8000-000000000002';
const pendencyConversation = 'c3850000-0000-4000-8000-000000000003';
const foreignConversation = 'c3850000-0000-4000-8000-000000000004';
const uncertainConversation = 'c3850000-0000-4000-8000-000000000005';
const uncertainQuoteRequest = 'e3850000-0000-4000-8000-000000000001';
const owner = { cookie: fakeNeonSessionCookie('auth-assistant-owner') };
const foreign = { cookie: fakeNeonSessionCookie('auth-assistant-other') };

withDatabase('Conversation control API (#385)', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl!);
    await pool.query(
      "INSERT INTO tenants(id,slug,name) VALUES ($1,'control-a','Controle A'),($2,'control-b','Controle B')",
      [tenant, other],
    );
    await pool.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('auth-assistant-owner','control-owner@example.test'),('auth-assistant-other','control-other@example.test')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
      ($1,'auth-assistant-owner','OWNER'),($2,'auth-assistant-other','OWNER')`,
      [tenant, other],
    );
    for (const [index, conversation] of [
      aiConversation,
      humanConversation,
      pendencyConversation,
      foreignConversation,
      uncertainConversation,
    ].entries()) {
      const contact = `d3850000-0000-4000-8000-00000000000${index + 1}`;
      const tenantId = conversation === foreignConversation ? other : tenant;
      await pool.query(
        'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name) VALUES ($1,$2,$3,$4)',
        [contact, tenantId, `551190038500${index + 1}`, `Controle ${index + 1}`],
      );
      await pool.query('INSERT INTO conversations(id,tenant_id,contact_id) VALUES ($1,$2,$3)', [
        conversation,
        tenantId,
        contact,
      ]);
    }
    await pool.query(
      `UPDATE conversations SET control_state='HUMAN_ACTIVE',
         control_updated_at = now() - interval '12 minutes'
       WHERE id = ANY($1::uuid[])`,
      [[humanConversation, pendencyConversation]],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, opened_at
       ) VALUES ($1,'HUMAN_REQUEST','control-385',$2,$3,$4,'ASSUMIR_CHAT', now() - interval '3 minutes')`,
      [tenant, 'CONVERSATION', pendencyConversation, pendencyConversation],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at
       ) VALUES ($1,'CRITICAL_BLOCK',$2,'CONVERSATION',$3,$4,'ASSUMIR_CHAT','QUOTE_SEND_UNCERTAIN', now() - interval '2 minutes')`,
      [tenant, `quote-send:${uncertainQuoteRequest}`, uncertainConversation, uncertainConversation],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'usage-test-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test-only',
      metaWebhookVerifyToken: 'test-only',
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await database?.close();
    await pool?.end();
  });

  it('requires an authenticated company', async () => {
    expect((await app.inject({ url: '/api/conversation-control' })).statusCode).toBe(401);
  });

  it('returns the control state, the last human action and the open pendency per tenant', async () => {
    const response = await app.inject({ url: '/api/conversation-control', headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    const items = response.json() as Array<{
      conversationId: string;
      controlState: string;
      controlUpdatedAt: string;
      openPendency: {
        kind: string;
        reasonCode: string | null;
        quoteRequestId: string | null;
        openedAt: string;
      } | null;
    }>;

    expect(items.map((item) => item.conversationId).sort()).toEqual(
      [aiConversation, humanConversation, pendencyConversation, uncertainConversation].sort(),
    );
    const byId = new Map(items.map((item) => [item.conversationId, item]));
    expect(byId.get(aiConversation)?.controlState).toBe('AI_ACTIVE');
    expect(byId.get(aiConversation)?.openPendency).toBeNull();
    expect(byId.get(humanConversation)?.controlState).toBe('HUMAN_ACTIVE');
    expect(byId.get(humanConversation)?.openPendency).toBeNull();
    expect(byId.get(pendencyConversation)?.openPendency?.kind).toBe('HUMAN_REQUEST');
    expect(byId.get(pendencyConversation)?.openPendency?.reasonCode).toBeNull();
    expect(byId.get(pendencyConversation)?.openPendency?.quoteRequestId).toBeNull();
    // O envio incerto aparece na faixa com motivo e solicitação, sem mudar o
    // controle: a IA segue atendendo o resto da conversa.
    expect(byId.get(uncertainConversation)?.controlState).toBe('AI_ACTIVE');
    expect(byId.get(uncertainConversation)?.openPendency).toEqual(
      expect.objectContaining({
        kind: 'CRITICAL_BLOCK',
        reasonCode: 'QUOTE_SEND_UNCERTAIN',
        quoteRequestId: uncertainQuoteRequest,
      }),
    );
    const remainingMs =
      Date.parse(byId.get(humanConversation)!.controlUpdatedAt) + 15 * 60_000 - Date.now();
    expect(remainingMs).toBeGreaterThan(2 * 60_000);
    expect(remainingMs).toBeLessThanOrEqual(3 * 60_000);
  });

  it('never includes another tenant conversation', async () => {
    const response = await app.inject({ url: '/api/conversation-control', headers: foreign });
    expect(response.statusCode, response.body).toBe(200);
    const items = response.json() as Array<{ conversationId: string }>;
    expect(items.map((item) => item.conversationId)).toEqual([foreignConversation]);
  });
});
