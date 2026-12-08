import { readFile } from 'node:fs/promises';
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

const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('human handoff control without panel takeover', () => {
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
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  async function conversationFor(whatsappUserId: string) {
    const result = await pool.query<{ id: string }>(
      `SELECT conversations.id
       FROM conversations
       JOIN contacts
         ON contacts.tenant_id = conversations.tenant_id
        AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, whatsappUserId],
    );
    return result.rows[0]?.id ?? '';
  }

  it('keeps an explicit takeover until Devolver para a IA and then queues the latest waiting message', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    expect(
      (await postWebhook(app, payload('wamid.ticket199.start', '5513995000199', 'Oi'))).statusCode,
    ).toBe(200);
    const conversationId = await conversationFor('5513995000199');
    expect(conversationId).not.toBe('');

    const database = createDatabase(databaseUrl!);
    try {
      await expect(
        database.takeoverConversation('auth-daniel', tenantId, conversationId),
      ).resolves.toEqual(expect.objectContaining({ controlState: 'HUMAN_ACTIVE' }));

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
        [tenantId, conversationId],
      );

      // Assumir conversa não volta sozinho, nem depois da janela de 15 minutos.
      await database.resumeResolvedHandoffs();

      const state = await pool.query<{
        control_state: string;
        human_owner_auth_subject: string | null;
      }>(
        `SELECT control_state, human_owner_auth_subject
         FROM conversations WHERE tenant_id = $1 AND id = $2`,
        [tenantId, conversationId],
      );
      expect(state.rows[0]).toEqual({
        control_state: 'HUMAN_ACTIVE',
        human_owner_auth_subject: 'auth-daniel',
      });

      // Devolver para a IA devolve na hora e mantém a mensagem em fila.
      await expect(
        database.returnConversationToAi('auth-daniel', tenantId, conversationId),
      ).resolves.toEqual(expect.objectContaining({ controlState: 'AI_ACTIVE' }));

      const job = await pool.query<{
        latest_external_message_id: string;
        generation: string;
        processed_generation: string;
      }>(
        `SELECT latest_external_message_id, generation, processed_generation
         FROM conversation_jobs WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, conversationId],
      );
      expect(job.rows[0]?.latest_external_message_id).toBe('wamid.ticket199.waiting');
      expect(Number(job.rows[0]?.generation)).toBeGreaterThan(
        Number(job.rows[0]?.processed_generation),
      );
      const audit = await pool.query<{ action: string; actor_auth_subject: string | null }>(
        `SELECT action, actor_auth_subject FROM audit_events
         WHERE tenant_id = $1 AND target_id = $2
           AND action = 'CONVERSATION_RETURNED_TO_AI'`,
        [tenantId, conversationId],
      );
      expect(audit.rows).toEqual([
        { action: 'CONVERSATION_RETURNED_TO_AI', actor_auth_subject: 'auth-daniel' },
      ]);
    } finally {
      await database.close();
      await app.close();
    }
  });

  async function openHumanRequest(
    database: ReturnType<typeof createDatabase>,
    conversationId: string,
  ) {
    await database.ensureActionablePendency({
      tenantId,
      kind: 'HUMAN_REQUEST',
      dedupeKey: conversationId,
      targetType: 'CONVERSATION',
      targetId: conversationId,
      conversationId,
      requiredPermission: 'ASSUMIR_CHAT',
      reasonCode: 'Resposta automática bloqueada por regra comercial.',
    });
  }

  /** Uma ação humana coloca a conversa na janela de 15 minutos. */
  async function markHumanActivity(conversationId: string) {
    await pool.query(
      `UPDATE conversations
       SET control_state = 'HUMAN_ACTIVE', control_mode = 'HUMAN_ACTIVITY',
           human_owner_auth_subject = NULL, control_updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
  }

  async function controlState(conversationId: string) {
    const state = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    return state.rows[0]?.control_state;
  }

  async function openPendencies(conversationId: string) {
    const open = await pool.query(
      `SELECT 1 FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    return open.rowCount;
  }

  it('resolves a human request when the owner replies in the app and returns to AI 15 minutes later', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.ticket-echo.start', '5513995000301', 'Oi')))
          .statusCode,
      ).toBe(200);
      const conversationId = await conversationFor('5513995000301');
      await openHumanRequest(database, conversationId);
      // Pendência aberta não cala a IA; só uma ação humana inicia a janela.
      expect(await controlState(conversationId)).toBe('AI_ACTIVE');
      await markHumanActivity(conversationId);
      expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');

      // Janela vencida: a IA volta mesmo com a Pendência aberta.
      await pool.query(
        `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, conversationId],
      );
      await database.resumeResolvedHandoffs();
      expect(await controlState(conversationId)).toBe('AI_ACTIVE');

      // `opened_at` vem do relógio do PostgreSQL (microssegundos) e o eco
      // carrega um Date do Node (milissegundos, com outro relógio). O +1 ms
      // cobre esse corte e mantém a resposta do dono comprovadamente depois
      // do pedido, sem depender do relógio do processo de teste.
      const ownerReplyAt = await pool.query<{ sent_at: Date }>(
        `SELECT now() + interval '1 millisecond' AS sent_at`,
      );
      await database.ingestWhatsAppAppEchoes(phoneNumberId, [
        {
          externalMessageId: 'wamid.ticket-echo.owner',
          to: '5513995000301',
          messageType: 'text',
          textBody: 'Oi, aqui é o Daniel. Já te ajudo.',
          sentAt: ownerReplyAt.rows[0]!.sent_at,
        },
      ]);
      expect(await openPendencies(conversationId)).toBe(0);
      // A resposta reinicia os 15 minutos: a IA ainda não volta.
      await database.resumeResolvedHandoffs();
      expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');

      await pool.query(
        `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, conversationId],
      );
      await database.resumeResolvedHandoffs();
      expect(await controlState(conversationId)).toBe('AI_ACTIVE');
    } finally {
      await database.close();
      await app.close();
    }
  });

  it('keeps a human request open when a late echo carries an older owner reply', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.ticket-late.start', '5513995000304', 'Oi')))
          .statusCode,
      ).toBe(200);
      const conversationId = await conversationFor('5513995000304');
      await openHumanRequest(database, conversationId);
      await markHumanActivity(conversationId);
      await database.ingestWhatsAppAppEchoes(phoneNumberId, [
        {
          externalMessageId: 'wamid.ticket-late.owner',
          to: '5513995000304',
          messageType: 'text',
          textBody: 'Resposta enviada antes do pedido',
          sentAt: new Date(Date.now() - 10 * 60_000),
        },
      ]);
      expect(await openPendencies(conversationId)).toBe(1);
      expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');
    } finally {
      await database.close();
      await app.close();
    }
  });

  it('returns the conversation to AI from the panel and queues the waiting message', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.ticket-return.start', '5513995000302', 'Oi')))
          .statusCode,
      ).toBe(200);
      const conversationId = await conversationFor('5513995000302');
      await openHumanRequest(database, conversationId);
      await markHumanActivity(conversationId);
      expect(
        (await postWebhook(app, payload('wamid.ticket-return.waiting', '5513995000302', 'oie')))
          .statusCode,
      ).toBe(200);

      const center = await app.inject({
        method: 'GET',
        url: '/api/action-center',
        headers: { cookie: fakeNeonSessionCookie('auth-daniel') },
      });
      const waiting = center
        .json()
        .humanAttention.items.find(
          (item: { conversationId: string }) => item.conversationId === conversationId,
        );
      expect(waiting.contact).toEqual({
        name: 'Cliente Takeover',
        whatsappUserId: '5513995000302',
      });

      const anonymous = await app.inject({
        method: 'POST',
        url: `/api/conversations/${conversationId}/return-to-ai`,
      });
      expect(anonymous.statusCode).toBe(401);
      expect(await controlState(conversationId)).toBe('HUMAN_ACTIVE');

      const returned = await app.inject({
        method: 'POST',
        url: `/api/conversations/${conversationId}/return-to-ai`,
        headers: { cookie: fakeNeonSessionCookie('auth-daniel') },
      });
      expect(returned.statusCode).toBe(200);
      expect(returned.json()).toEqual({ controlState: 'AI_ACTIVE', replyQueued: true });
      expect(await controlState(conversationId)).toBe('AI_ACTIVE');
      expect(await openPendencies(conversationId)).toBe(0);

      const job = await pool.query<{
        latest_external_message_id: string;
        generation: string;
        processed_generation: string;
      }>(
        `SELECT latest_external_message_id, generation, processed_generation
         FROM conversation_jobs WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, conversationId],
      );
      expect(job.rows[0]?.latest_external_message_id).toBe('wamid.ticket-return.waiting');
      expect(Number(job.rows[0]?.generation)).toBeGreaterThan(
        Number(job.rows[0]?.processed_generation),
      );
      const audit = await pool.query<{ actor_auth_subject: string | null }>(
        `SELECT actor_auth_subject FROM audit_events
         WHERE tenant_id = $1 AND target_id = $2 AND action = 'CONVERSATION_RETURNED_TO_AI'`,
        [tenantId, conversationId],
      );
      expect(audit.rows).toEqual([{ actor_auth_subject: 'auth-daniel' }]);
    } finally {
      await database.close();
      await app.close();
    }
  });

  it('keeps the app echo reminder when the panel returns the conversation to AI', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.ticket-return-echo.start', '5513995000305', 'Oi')))
          .statusCode,
      ).toBe(200);
      const conversationId = await conversationFor('5513995000305');
      // A resposta recente do dono pelo app pausa a IA por 15 minutos.
      await database.ingestWhatsAppAppEchoes(phoneNumberId, [
        {
          externalMessageId: 'wamid.ticket-return-echo.owner',
          to: '5513995000305',
          messageType: 'text',
          textBody: 'Oi, aqui é o Daniel. Já te ajudo.',
          sentAt: new Date(),
        },
      ]);
      await openHumanRequest(database, conversationId);
      await markHumanActivity(conversationId);

      // O lembrete de 10 dias da integração é outro relógio: não pode ser zerado.
      const reminder = new Date('2026-01-02T03:04:05.000Z');
      await pool.query(
        `UPDATE whatsapp_integrations SET last_app_echo_at = $2 WHERE phone_number_id = $1`,
        [phoneNumberId, reminder],
      );

      expect(
        (
          await postWebhook(
            app,
            payload('wamid.ticket-return-echo.waiting', '5513995000305', 'oie'),
          )
        ).statusCode,
      ).toBe(200);

      const returned = await app.inject({
        method: 'POST',
        url: `/api/conversations/${conversationId}/return-to-ai`,
        headers: { cookie: fakeNeonSessionCookie('auth-daniel') },
      });
      expect(returned.statusCode).toBe(200);

      const conversation = await pool.query<{ last_app_echo_at: Date | null }>(
        `SELECT last_app_echo_at FROM conversations WHERE tenant_id = $1 AND id = $2`,
        [tenantId, conversationId],
      );
      expect(conversation.rows[0]?.last_app_echo_at).toBeNull();
      const integration = await pool.query<{ last_app_echo_at: Date | null }>(
        `SELECT last_app_echo_at FROM whatsapp_integrations WHERE phone_number_id = $1`,
        [phoneNumberId],
      );
      expect(integration.rows[0]?.last_app_echo_at).toEqual(reminder);
      await expect(database.conversationAppReplyPaused(tenantId, conversationId)).resolves.toBe(
        false,
      );
      const job = await pool.query<{ generation: string; processed_generation: string }>(
        `SELECT generation, processed_generation
         FROM conversation_jobs WHERE tenant_id = $1 AND conversation_id = $2`,
        [tenantId, conversationId],
      );
      expect(Number(job.rows[0]?.generation)).toBeGreaterThan(
        Number(job.rows[0]?.processed_generation),
      );
    } finally {
      await database.close();
      await app.close();
    }
  });

  it('keeps answering with an open quote Pendência and leaves the value with the owner', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.ticket-quote.start', '5513995000303', 'Oi')))
          .statusCode,
      ).toBe(200);
      const conversationId = await conversationFor('5513995000303');
      await database.ensureActionablePendency({
        tenantId,
        kind: 'QUOTE_REQUEST',
        dedupeKey: conversationId,
        targetType: 'CONVERSATION',
        targetId: conversationId,
        conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: null,
      });
      // A Pendência aberta não cala a IA nem muda o controle sozinha.
      await expect(database.conversationSilence(tenantId, conversationId)).resolves.toEqual({
        silent: false,
      });
      expect(await controlState(conversationId)).toBe('AI_ACTIVE');
      expect(await openPendencies(conversationId)).toBe(1);
    } finally {
      await database.close();
      await app.close();
    }
  });

  it('blocks a ready AI decision when a person controls the conversation before send', async () => {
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
    const conversationId = await conversationFor('5513995000002');

    await pool.query(
      `UPDATE conversation_jobs
       SET decision = $3::jsonb, decision_generation = generation,
           processing_generation = NULL, claim_token = NULL, lease_until = NULL,
           available_at = now(), send_state = 'NONE'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId, JSON.stringify(decision)],
    );

    const database = createDatabase(databaseUrl!);
    try {
      await expect(
        database.takeoverConversation('auth-daniel', tenantId, conversationId),
      ).resolves.toEqual(expect.objectContaining({ controlState: 'HUMAN_ACTIVE' }));
    } finally {
      await database.close();
      await ingestOnly.close();
    }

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
