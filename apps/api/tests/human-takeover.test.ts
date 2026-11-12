import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
import { webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const tenantId = '11111111-1111-4111-8111-111111111111';
const phoneNumberId = 'phone-robinson-ticket50';
const appSecret = 'meta-app-secret-ticket-50';
const verifyToken = 'verify-token-ticket-50';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

function payload(id: string, from: string, body: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket50',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Takeover' }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp: '1725000500',
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

const { postWebhook } = webhookHelpers(appSecret);

type TestApp = Awaited<ReturnType<typeof buildApp>>;

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));

  function absorb(raw: string | string[] | undefined) {
    for (const value of Array.isArray(raw) ? raw : raw ? [raw] : []) {
      const first = value.split(';', 1)[0]!;
      const equals = first.indexOf('=');
      if (equals <= 0) continue;
      const name = first.slice(0, equals);
      const cookieValue = first.slice(equals + 1);
      if (cookieValue) cookies.set(name, cookieValue);
      else cookies.delete(name);
    }
  }

  return {
    async inject(app: TestApp, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const headers = { ...(options.headers ?? {}), cookie };
      const response = await app.inject({ ...options, headers });
      absorb(response.headers['set-cookie']);
      return response;
    },
  };
}

describe('human takeover auth boundary', () => {
  it('rejects an unauthenticated takeover request', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl ?? 'postgresql://invalid:invalid@127.0.0.1:1/invalid',
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/conversations/11111111-1111-4111-8111-111111111111/takeover',
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});

const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('human takeover tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: [
        'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md',
        'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md',
      ],
      publishedBy: 'test-operator',
    });
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES ('auth-member-ticket50', 'member@example.test', 'Integrante Teste')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
      VALUES ($1, 'auth-member-ticket50', 'MEMBER')
      ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId],
    );
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('lets Daniel take over, reply through Meta, and return the conversation to AI', async () => {
    const sends: Array<{ phoneNumberId: string; to: string; body: string }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      whatsappSender: async (input) => {
        sends.push(input);
        return { messageId: 'wamid.human.ticket50' };
      },
    });
    const body = payload('wamid.ticket50.human', '5513995000001', 'Quero falar com alguém');
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    const daniel = authenticatedSession('auth-daniel');
    const list = await daniel.inject(app, {
      method: 'GET',
      url: '/api/conversations',
    });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000001',
      );

    const takeover = await daniel.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/takeover`,
    });
    expect(takeover.statusCode).toBe(200);
    expect(takeover.json()).toEqual(expect.objectContaining({ controlState: 'HUMAN_ACTIVE' }));

    const send = await daniel.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/messages`,
      headers: { 'content-type': 'application/json' },
      payload: {
        body: 'Oi! Aqui é o Daniel, posso te ajudar por aqui.',
        idempotencyKey: '50000000-0000-4000-8000-000000000001',
      },
    });
    expect(send.statusCode).toBe(201);
    expect(sends).toEqual([
      {
        phoneNumberId,
        to: '5513995000001',
        body: 'Oi! Aqui é o Daniel, posso te ajudar por aqui.',
      },
    ]);

    const duplicate = await daniel.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/messages`,
      headers: { 'content-type': 'application/json' },
      payload: {
        body: 'Oi! Aqui é o Daniel, posso te ajudar por aqui.',
        idempotencyKey: '50000000-0000-4000-8000-000000000001',
      },
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toMatchObject({ messageId: 'wamid.human.ticket50', duplicate: true });
    expect(sends).toHaveLength(1);

    const detail = await daniel.inject(app, {
      method: 'GET',
      url: `/api/conversations/${conversation.id}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toEqual(
      expect.objectContaining({
        controlState: 'HUMAN_ACTIVE',
        messages: expect.arrayContaining([
          expect.objectContaining({
            direction: 'OUTBOUND',
            body: 'Oi! Aqui é o Daniel, posso te ajudar por aqui.',
          }),
        ]),
      }),
    );

    const audit = await pool.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1 AND actor_auth_subject = 'auth-daniel'
         AND target_id = $2 ORDER BY created_at`,
      [tenantId, conversation.id],
    );
    expect(audit.rows.map((row) => row.action)).toEqual(
      expect.arrayContaining(['CONVERSATION_TAKEOVER', 'HUMAN_MESSAGE_SENT']),
    );

    const returned = await daniel.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/return-to-ai`,
    });
    expect(returned.statusCode).toBe(200);
    expect(returned.json()).toEqual(expect.objectContaining({ controlState: 'AI_ACTIVE' }));
    await app.close();
  });

  it('automatically returns an inactive manual takeover to AI and queues the latest waiting customer message', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const daniel = authenticatedSession('auth-daniel');
    expect(
      (await postWebhook(app, payload('wamid.ticket199.start', '5513995000199', 'Oi'))).statusCode,
    ).toBe(200);
    const list = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000199',
      );
    expect(
      (
        await daniel.inject(app, {
          method: 'POST',
          url: `/api/conversations/${conversation.id}/takeover`,
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await postWebhook(
          app,
          payload('wamid.ticket199.waiting', '5513995000199', 'Ainda estou aguardando'),
        )
      ).statusCode,
    ).toBe(200);
    await pool.query(
      `UPDATE conversations
       SET control_updated_at = now() - interval '16 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );

    const database = createDatabase(databaseUrl!);
    try {
      await database.autoReturnInactiveHumanConversations();
    } finally {
      await database.close();
    }

    const state = await pool.query<{
      control_state: string;
      human_owner_auth_subject: string | null;
    }>(
      `SELECT control_state, human_owner_auth_subject
       FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );
    expect(state.rows[0]).toEqual({ control_state: 'AI_ACTIVE', human_owner_auth_subject: null });
    const job = await pool.query<{
      latest_external_message_id: string;
      generation: string;
      processed_generation: string;
    }>(
      `SELECT latest_external_message_id, generation, processed_generation
       FROM conversation_jobs WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversation.id],
    );
    expect(job.rows[0]?.latest_external_message_id).toBe('wamid.ticket199.waiting');
    expect(Number(job.rows[0]?.generation)).toBeGreaterThan(
      Number(job.rows[0]?.processed_generation),
    );
    const audit = await pool.query<{ action: string; actor_auth_subject: string | null }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 AND target_id = $2
         AND action = 'CONVERSATION_AUTO_RETURNED_TO_AI'`,
      [tenantId, conversation.id],
    );
    expect(audit.rows).toEqual([
      { action: 'CONVERSATION_AUTO_RETURNED_TO_AI', actor_auth_subject: null },
    ]);
    await app.close();
  });

  it('restarts the 15 minute inactivity window when the owner sends a human reply', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      whatsappSender: async () => ({ messageId: 'wamid.ticket199.human-reply' }),
    });
    const daniel = authenticatedSession('auth-daniel');
    expect(
      (
        await postWebhook(
          app,
          payload('wamid.ticket199.reset', '5513995000200', 'Preciso de ajuda'),
        )
      ).statusCode,
    ).toBe(200);
    const list = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000200',
      );
    expect(
      (
        await daniel.inject(app, {
          method: 'POST',
          url: `/api/conversations/${conversation.id}/takeover`,
        })
      ).statusCode,
    ).toBe(200);
    await pool.query(
      `UPDATE conversations
       SET control_updated_at = now() - interval '16 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );

    const sent = await daniel.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/messages`,
      headers: { 'content-type': 'application/json' },
      payload: {
        body: 'Estou vendo isso pra você agora.',
        idempotencyKey: '50000000-0000-4000-8000-000000000199',
      },
    });
    expect(sent.statusCode).toBe(201);

    const database = createDatabase(databaseUrl!);
    try {
      await database.autoReturnInactiveHumanConversations();
    } finally {
      await database.close();
    }
    const state = await pool.query<{ control_state: string; control_updated_at: Date }>(
      `SELECT control_state, control_updated_at
       FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );
    expect(state.rows[0]?.control_state).toBe('HUMAN_ACTIVE');
    expect(state.rows[0]!.control_updated_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
    await app.close();
  });

  it('blocks a duplicate human send when the first Meta outcome is uncertain', async () => {
    let sendCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      whatsappSender: async () => {
        sendCalls += 1;
        return { failure: 'uncertain', reason: 'Meta send outcome is uncertain' };
      },
    });
    const inbound = payload(
      'wamid.ticket136.uncertain',
      '5513995000013',
      'Preciso de ajuda humana',
    );
    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    const daniel = authenticatedSession('auth-daniel');
    const list = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000013',
      );
    expect(
      (
        await daniel.inject(app, {
          method: 'POST',
          url: `/api/conversations/${conversation.id}/takeover`,
        })
      ).statusCode,
    ).toBe(200);

    const request = {
      method: 'POST' as const,
      url: `/api/conversations/${conversation.id}/messages`,
      headers: { 'content-type': 'application/json' },
      payload: {
        body: 'Vou seguir com você por aqui.',
        idempotencyKey: '50000000-0000-4000-8000-000000000013',
      },
    };
    const first = await daniel.inject(app, request);
    expect(first.statusCode).toBe(502);
    expect(first.json()).toEqual({ error: 'message_send_uncertain' });

    const repeated = await daniel.inject(app, {
      ...request,
      payload: {
        ...request.payload,
        idempotencyKey: '50000000-0000-4000-8000-000000000014',
      },
    });
    expect(repeated.statusCode).toBe(409);
    expect(repeated.json()).toEqual({ error: 'message_send_uncertain' });
    expect(sendCalls).toBe(1);

    const attempt = await pool.query<{ status: string }>(
      `SELECT status FROM human_message_attempts
       WHERE tenant_id = $1 AND conversation_id = $2
         AND idempotency_key = '50000000-0000-4000-8000-000000000013'`,
      [tenantId, conversation.id],
    );
    expect(attempt.rows[0]?.status).toBe('UNCERTAIN');

    await pool.query(
      `UPDATE conversations
       SET control_updated_at = now() - interval '16 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );
    const database = createDatabase(databaseUrl!);
    try {
      await database.autoReturnInactiveHumanConversations();
    } finally {
      await database.close();
    }
    const state = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );
    expect(state.rows[0]?.control_state).toBe('HUMAN_ACTIVE');
    await app.close();
  });

  it('marks a permanent Meta failure as failed for a human message', async () => {
    let sendCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      whatsappSender: async () => {
        sendCalls += 1;
        return { failure: 'permanent', reason: 'Meta rejected message with HTTP 400' };
      },
    });
    const inbound = payload(
      'wamid.ticket136.permanent',
      '5513995000015',
      'Preciso de ajuda humana',
    );
    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    const daniel = authenticatedSession('auth-daniel');
    const list = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000015',
      );
    expect(
      (
        await daniel.inject(app, {
          method: 'POST',
          url: `/api/conversations/${conversation.id}/takeover`,
        })
      ).statusCode,
    ).toBe(200);

    const failed = await daniel.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/messages`,
      headers: { 'content-type': 'application/json' },
      payload: {
        body: 'Vou seguir com você por aqui.',
        idempotencyKey: '50000000-0000-4000-8000-000000000017',
      },
    });
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toEqual({ error: 'message_send_failed' });
    expect(sendCalls).toBe(1);

    const attempt = await pool.query<{ status: string }>(
      `SELECT status FROM human_message_attempts
       WHERE tenant_id = $1 AND conversation_id = $2
         AND idempotency_key = '50000000-0000-4000-8000-000000000017'`,
      [tenantId, conversation.id],
    );
    expect(attempt.rows[0]?.status).toBe('FAILED');

    await pool.query(
      `UPDATE conversations
       SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL, control_updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversation.id],
    );
    await app.close();
  });

  it('blocks retrying a failed key while another key for the same message is uncertain', async () => {
    let sendCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      whatsappSender: async () => {
        sendCalls += 1;
        return sendCalls === 1
          ? { failure: 'retryable', reason: 'Meta rate limited the request' }
          : { failure: 'uncertain', reason: 'Meta send outcome is uncertain' };
      },
    });
    const inbound = payload(
      'wamid.ticket136.failed-then-uncertain',
      '5513995000014',
      'Quero falar com alguém',
    );
    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    const daniel = authenticatedSession('auth-daniel');
    const list = await daniel.inject(app, { method: 'GET', url: '/api/conversations' });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000014',
      );
    expect(
      (
        await daniel.inject(app, {
          method: 'POST',
          url: `/api/conversations/${conversation.id}/takeover`,
        })
      ).statusCode,
    ).toBe(200);

    const body = 'Vou seguir com você por aqui.';
    const firstKey = '50000000-0000-4000-8000-000000000015';
    const secondKey = '50000000-0000-4000-8000-000000000016';
    const send = (idempotencyKey: string) =>
      daniel.inject(app, {
        method: 'POST',
        url: `/api/conversations/${conversation.id}/messages`,
        headers: { 'content-type': 'application/json' },
        payload: { body, idempotencyKey },
      });

    const failed = await send(firstKey);
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toEqual({ error: 'message_send_failed' });

    const uncertain = await send(secondKey);
    expect(uncertain.statusCode).toBe(502);
    expect(uncertain.json()).toEqual({ error: 'message_send_uncertain' });

    const retryOldKey = await send(firstKey);
    expect(retryOldKey.statusCode).toBe(409);
    expect(retryOldKey.json()).toEqual({ error: 'message_send_uncertain' });
    expect(sendCalls).toBe(2);

    await app.close();
  });

  it('blocks a member without ASSUMIR_CHAT even when the request is manipulated', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const member = authenticatedSession('auth-member-ticket50');
    const session = await member.inject(app, { method: 'GET', url: '/api/auth/get-session' });
    expect(session.statusCode).toBe(200);
    const response = await member.inject(app, {
      method: 'POST',
      url: '/api/conversations/11111111-1111-4111-8111-111111111111/takeover?tenant_id=11111111-1111-4111-8111-111111111111',
    });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  it('blocks a ready AI decision when Daniel wins the takeover race before send', async () => {
    const sends: string[] = [];
    const decision: SalesTurnDecision = {
      reply_parts: ['Resposta que não pode sair depois do takeover.'],
      intent: 'TESTE_CORRIDA',
      commercial_stage: 'DISCOVERY',
      temperature: 'MORNO',
      signals: ['teste'],
      classification_reason: 'teste',
      objection: null,
      facts_learned: [],
      media_observations: [],
      knowledge_sources_used: ['playbook:0.4'],
      knowledge_status: 'SUFFICIENT',
      missing_required_fields: [],
      next_best_action: 'Responder',
      proposed_action: 'REPLY_ONLY',
      handoff: { requested: false, reason: null },
      memory_updates: [],
      opportunity_updates: [],
    };
    const ingestOnly = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const body = payload('wamid.ticket50.race', '5513995000002', 'Pode me responder?');
    expect((await postWebhook(ingestOnly, body)).statusCode).toBe(200);
    const daniel = authenticatedSession('auth-daniel');
    const list = await daniel.inject(ingestOnly, {
      method: 'GET',
      url: '/api/conversations',
    });
    const conversation = list
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995000002',
      );

    await pool.query(
      `UPDATE conversation_jobs
       SET decision = $3::jsonb, decision_generation = generation,
           processing_generation = NULL, claim_token = NULL, lease_until = NULL,
           available_at = now(), send_state = 'NONE'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversation.id, JSON.stringify(decision)],
    );

    const takeover = await daniel.inject(ingestOnly, {
      method: 'POST',
      url: `/api/conversations/${conversation.id}/takeover`,
    });
    expect(takeover.statusCode).toBe(200);
    await ingestOnly.close();

    const worker = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => decision,
        sendWhatsAppText: async ({ to }) => {
          sends.push(to);
          return { messageId: 'should-not-send-ticket50-race' };
        },
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(sends).not.toContain('5513995000002');
    await worker.close();
  });
});
