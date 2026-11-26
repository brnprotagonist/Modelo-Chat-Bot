import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenant = 'a3080000-0000-4000-8000-000000000001';
const other = 'a3080000-0000-4000-8000-000000000002';
const conversation = 'c3080000-0000-4000-8000-000000000001';
const foreignConversation = 'c3080000-0000-4000-8000-000000000002';
const emptyConversation = 'c3080000-0000-4000-8000-000000000003';
const contact = 'd3080000-0000-4000-8000-000000000001';
const otherContact = 'd3080000-0000-4000-8000-000000000002';
const emptyContact = 'd3080000-0000-4000-8000-000000000003';
const endpoint = '/api/conversations/' + conversation + '/messages';
const owner = { cookie: fakeNeonSessionCookie('auth-assistant-owner') };
const member = { cookie: fakeNeonSessionCookie('auth-assistant-member') };
const foreign = { cookie: fakeNeonSessionCookie('auth-assistant-other') };

withDatabase('Conversation messages API with restricted runtime credentials', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl!);
    await pool.query(
      "INSERT INTO tenants(id,slug,name) VALUES ($1,'history-api-a','Histórico A'),($2,'history-api-b','Histórico B')",
      [tenant, other],
    );
    await pool.query(`INSERT INTO admin_identities(auth_subject,email) VALUES
      ('auth-assistant-owner','assistant-owner@example.test'),('auth-assistant-member','assistant-member@example.test'),
      ('auth-assistant-other','assistant-other@example.test'),('auth-platform-admin','platform@example.test')`);
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
      ($1,'auth-assistant-owner','OWNER'),($1,'auth-assistant-member','MEMBER'),($2,'auth-assistant-other','OWNER')`,
      [tenant, other],
    );
    await pool.query(
      "INSERT INTO platform_admins(auth_subject,is_active) VALUES ('auth-platform-admin',true)",
    );
    for (const row of [
      [contact, tenant, '5511900308991', 'Histórico A'],
      [otherContact, other, '5511900308992', 'Histórico B'],
      [emptyContact, tenant, '5511900308993', 'Histórico vazio'],
    ]) {
      await pool.query(
        'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name) VALUES ($1,$2,$3,$4)',
        row,
      );
    }
    for (const row of [
      [conversation, tenant, contact],
      [foreignConversation, other, otherContact],
      [emptyConversation, tenant, emptyContact],
    ]) {
      await pool.query('INSERT INTO conversations(id,tenant_id,contact_id) VALUES ($1,$2,$3)', row);
    }
    await pool.query(
      `INSERT INTO messages(id,tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
      SELECT ('f3080000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,$1,$2,'history-api-'||i,'INBOUND','text','Histórico '||i,
        '2026-10-01T12:00:00Z'::timestamptz+i*interval '1 second' FROM generate_series(1,205)i`,
      [tenant, conversation],
    );
    await pool.query(
      `INSERT INTO message_media(tenant_id,message_id,external_media_id,kind,storage_key,storage_status,transcript)
      VALUES ($1,'f3080000-0000-4000-8000-000000000001','history-api-media','AUDIO','fixture/history-audio','STORED','Transcrição privada da fixture')`,
      [tenant],
    );
    await pool.query(`DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pulso_history_api_308') THEN
      CREATE ROLE pulso_history_api_308 LOGIN PASSWORD 'disposable-history-api' NOBYPASSRLS;
    END IF; END $$`);
    const schema = (await pool.query<{ name: string }>('SELECT current_schema() AS name')).rows[0]!
      .name;
    expect(schema).toMatch(/^[a-z0-9_]+$/);
    await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO pulso_history_api_308`);
    await pool.query(
      `GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_history_api_308`,
    );
    await pool.query('REVOKE INSERT,UPDATE ON schema_migrations FROM pulso_history_api_308');
    const restricted = new URL(databaseUrl!);
    restricted.username = 'pulso_history_api_308';
    restricted.password = 'disposable-history-api';
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: restricted.toString(),
      requireRestrictedDatabaseRole: true,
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

  const supportHeaders = {
    cookie: fakeNeonSessionCookie('auth-platform-admin'),
    'x-pulso-support-tenant': tenant,
  };
  const initial = async () => {
    const response = await app.inject({
      url: '/api/conversations/' + conversation,
      headers: owner,
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.json();
  };
  it('requires an authenticated company before exposing a page', async () => {
    expect((await app.inject({ url: endpoint })).statusCode).toBe(401);
    expect(
      (
        await app.inject({
          url: endpoint,
          headers: { cookie: fakeNeonSessionCookie('auth-team-helper') },
        })
      ).statusCode,
    ).toBe(403);
  });
  it('returns a silenced conversation to AI under RLS, only with ASSUMIR_CHAT and only in its tenant', async () => {
    for (const [id, tenantId] of [
      [emptyConversation, tenant],
      [foreignConversation, other],
    ] as const) {
      await pool.query(
        `UPDATE conversations SET control_state = 'HUMAN_ACTIVE', control_updated_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, id],
      );
      await pool.query(
        `INSERT INTO actionable_pendencies (
           tenant_id, kind, dedupe_key, target_type, target_id, conversation_id, required_permission
         ) VALUES ($1,'HUMAN_REQUEST',$2,'CONVERSATION',$3,$3,'ASSUMIR_CHAT')`,
        [tenantId, `return-to-ai-${id}`, id],
      );
    }
    const state = async (id: string) =>
      (
        await pool.query<{ control_state: string; open: string }>(
          `SELECT control_state,
                  (SELECT count(*) FROM actionable_pendencies
                   WHERE conversation_id = conversations.id AND status = 'OPEN')::text AS open
           FROM conversations WHERE id = $1`,
          [id],
        )
      ).rows[0];
    const returnToAi = (id: string, headers: Record<string, string>) =>
      app.inject({ method: 'POST', url: `/api/conversations/${id}/return-to-ai`, headers });

    expect((await returnToAi(emptyConversation, member)).statusCode).toBe(403);
    expect((await returnToAi(emptyConversation, foreign)).statusCode).toBe(404);
    expect((await returnToAi(foreignConversation, owner)).statusCode).toBe(404);
    expect(await state(emptyConversation)).toEqual({ control_state: 'HUMAN_ACTIVE', open: '1' });
    expect(await state(foreignConversation)).toEqual({ control_state: 'HUMAN_ACTIVE', open: '1' });

    const returned = await returnToAi(emptyConversation, owner);
    expect(returned.statusCode, returned.body).toBe(200);
    expect(await state(emptyConversation)).toEqual({ control_state: 'AI_ACTIVE', open: '0' });
    expect(await state(foreignConversation)).toEqual({ control_state: 'HUMAN_ACTIVE', open: '1' });
  });
  it('answers 404 for removed takeover and human message routes', async () => {
    const removed = [
      { method: 'POST' as const, url: `/api/conversations/${conversation}/takeover` },
      {
        method: 'POST' as const,
        url: `/api/conversations/${conversation}/messages`,
        payload: {
          body: 'Mensagem livre não deve mais sair.',
          idempotencyKey: '50000000-0000-4000-8000-000000000341',
        },
      },
    ];
    for (const request of removed) {
      const response = await app.inject({ ...request, headers: owner });
      expect(response.statusCode, request.url).toBe(404);
    }
  });
  it('walks the full205 message history and preserves the latest100 contract', async () => {
    const first = await initial();
    expect(first.messages).toHaveLength(100);
    const next = await app.inject({
      url: endpoint + '?before=' + first.messagePage.nextCursor,
      headers: owner,
    });
    expect(next.statusCode, next.body).toBe(200);
    expect(next.headers['cache-control']).toContain('no-store');
    expect(next.json().conversationId).toBe(conversation);
    expect(next.json().messages).toHaveLength(100);
    const last = await app.inject({
      url: endpoint + '?before=' + next.json().nextCursor,
      headers: owner,
    });
    expect(last.statusCode, last.body).toBe(200);
    expect(last.json().messages).toHaveLength(5);
    expect(last.json().nextCursor).toBeNull();
    const messages = [...last.json().messages, ...next.json().messages, ...first.messages];
    expect(messages.map((m: { body: string }) => m.body)).toEqual(
      Array.from({ length: 205 }, (_, i) => 'Histórico ' + (i + 1)),
    );
    expect(new Set(messages.map((m: { id: string }) => m.id)).size).toBe(205);
    expect(
      (
        await pool.query('SELECT count(*)::int AS n FROM ai_usage_calls WHERE tenant_id=$1', [
          tenant,
        ])
      ).rows[0].n,
    ).toBe(0);
  });
  it('permits member and explicit support reads while isolating foreign companies', async () => {
    for (const headers of [member, supportHeaders]) {
      const response = await app.inject({ url: endpoint, headers });
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().messages).toHaveLength(100);
    }
    expect((await app.inject({ url: endpoint, headers: foreign })).statusCode).toBe(404);
    expect(
      (
        await app.inject({
          url: endpoint,
          headers: { ...foreign, 'x-pulso-support-tenant': tenant },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          url: endpoint.replace(conversation, foreignConversation),
          headers: owner,
        })
      ).statusCode,
    ).toBe(404);
  });
  it('rejects invalid identifiers, cursor bindings and client supplied bounds', async () => {
    const first = await initial();
    for (const query of [
      'before=!',
      'before=' + 'a'.repeat(800),
      'limit=1000',
      'offset=0',
      'tenantId=' + other,
    ]) {
      expect((await app.inject({ url: endpoint + '?' + query, headers: owner })).statusCode).toBe(
        400,
      );
    }
    expect(
      (await app.inject({ url: endpoint.replace(conversation, 'not-a-uuid'), headers: owner }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          url:
            endpoint.replace(conversation, emptyConversation) +
            '?before=' +
            first.messagePage.nextCursor,
          headers: owner,
        })
      ).statusCode,
    ).toBe(400);
    const empty = await app.inject({
      url: endpoint.replace(conversation, emptyConversation),
      headers: owner,
    });
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json()).toEqual({
      conversationId: emptyConversation,
      messages: [],
      nextCursor: null,
    });
  });
  it('blocks a suspended company before reading messages', async () => {
    await pool.query("UPDATE tenants SET operational_status='SUSPENDED' WHERE id=$1", [tenant]);
    try {
      const response = await app.inject({ url: endpoint, headers: owner });
      expect(response.statusCode, response.body).toBe(423);
      expect(response.json()).toMatchObject({ error: 'tenant_suspended' });
    } finally {
      await pool.query("UPDATE tenants SET operational_status='ACTIVE' WHERE id=$1", [tenant]);
    }
  });
  it('revalidates privacy deletion instead of reviving old content on the same cursor', async () => {
    const first = await initial();
    const second = await app.inject({
      url: endpoint + '?before=' + first.messagePage.nextCursor,
      headers: owner,
    });
    expect(second.statusCode, second.body).toBe(200);
    const before = second.json().nextCursor;
    const request = await database.createPrivacyRequest(
      'auth-assistant-owner',
      tenant,
      contact,
      'DELETION',
      'history-api',
    );
    if (request.status !== 'created') throw new Error('privacy fixture required');
    expect(
      (
        await database.resolvePrivacyRequest(
          'auth-assistant-owner',
          tenant,
          request.request.id,
          { resolutionSummary: 'Exclusão solicitada na fixture API.', correction: null },
          'history-api',
        )
      ).status,
    ).toBe('resolved');
    const response = await app.inject({ url: endpoint + '?before=' + before, headers: owner });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().messages).toHaveLength(5);
    expect(response.json().messages.every((m: { body: null }) => m.body === null)).toBe(true);
    expect(response.json().messages[0].media).toMatchObject({
      transcript: null,
      filename: null,
      contentExpired: true,
    });
  });
});
