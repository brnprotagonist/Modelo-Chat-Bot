import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  type NotificationDispatch,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '44444444-4444-4444-8444-444444444444';
const phoneNumberId = 'phone-handoff-338';
const appSecret = 'meta-app-secret-handoff-338';
const verifyToken = 'verify-token-handoff-338';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const contactPhone = '5513995100338';

const handoffDecision: SalesTurnDecision = {
  reply_parts: ['Vou chamar uma pessoa da equipe para continuar com você por aqui.'],
  intent: 'PEDIDO_HUMANO',
  commercial_stage: 'HUMAN_REQUESTED',
  temperature: 'MORNO',
  signals: ['cliente pediu uma pessoa'],
  classification_reason: 'O cliente pediu atendimento humano.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Equipe deve assumir a conversa.',
  proposed_action: 'HANDOFF',
  handoff: {
    requested: true,
    reason_code: 'CUSTOMER_ASKED_PERSON',
    reason: 'Cliente pediu atendimento humano.',
  },
  memory_updates: [],
  opportunity_updates: [],
};

const replyDecision: SalesTurnDecision = {
  ...handoffDecision,
  reply_parts: ['Claro, sigo por aqui com você.'],
  intent: 'DUVIDA',
  commercial_stage: 'DISCOVERY',
  classification_reason: 'Dúvida simples respondida pelo Playbook.',
  next_best_action: 'Continuar o atendimento.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
};

function payload(id: string, body: string, timestamp: string, from = contactPhone) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-handoff-338',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Handoff' }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp,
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
const waitFor = createWaitFor(8_000);

describeWithDatabase('handoff silencioso', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ('auth-notify-owner', 'handoff-owner@example.test'),
         ('auth-notify-chat', 'handoff-member@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled) VALUES ($1, 'handoff-338', 'Handoff 338', true)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, ai_enabled = true`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
         ($1, 'auth-notify-owner', 'OWNER'),
         ($1, 'auth-notify-chat', 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission)
       VALUES ($1, 'auth-notify-chat', 'ASSUMIR_CHAT')
       ON CONFLICT DO NOTHING`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: ['docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md'],
      publishedBy: 'test-operator',
    });
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('keeps the AI answering with the Pendência open, reminds every 30 minutes, and resumes 15 minutes after the human action', async () => {
    const sends: string[] = [];
    const notifications: Omit<NotificationDispatch, 'attemptId' | 'reasonCode'>[] = [];
    let turn = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => (++turn === 1 ? handoffDecision : replyDecision),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.handoff.338.${sends.length}` };
        },
      },
      notificationAdapter: {
        send: async (input) => {
          notifications.push(input);
        },
      },
    });
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.338.1', 'Quero falar com uma pessoa', '1725006001')))
          .statusCode,
      ).toBe(200);
      await waitFor(() => sends.length === 1);
      expect(sends[0]).toBe(HANDOFF_CUSTOMER_MESSAGES.PERSON);

      // O aviso sai e a Pendência abre; a Pendência aberta não cala a IA (#459).
      const readConversation = () =>
        pool.query<{ id: string; control_state: string }>(
          `SELECT conversations.id, conversations.control_state
           FROM conversations
           JOIN contacts ON contacts.tenant_id = conversations.tenant_id
                       AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
          [tenantId, contactPhone],
        );
      await waitFor(async () => (await readConversation()).rows[0]?.control_state === 'AI_ACTIVE');
      const conversation = await readConversation();
      const conversationId = conversation.rows[0]!.id;
      expect(conversation.rows[0]?.control_state).toBe('AI_ACTIVE');
      await expect(database.conversationSilence(tenantId, conversationId)).resolves.toEqual({
        silent: false,
      });

      await waitFor(async () => {
        const open = await pool.query(
          `SELECT 1 FROM actionable_pendencies
           WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
          [tenantId, conversationId],
        );
        return open.rowCount === 1;
      });
      const pendency = await pool.query<{ id: string }>(
        `SELECT id FROM actionable_pendencies
         WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
        [tenantId, conversationId],
      );
      const pendencyId = pendency.rows[0]!.id;

      await waitFor(
        () =>
          notifications.filter((item) => item.pendencyId === pendencyId && item.attemptNumber === 1)
            .length === 2,
      );

      // Nunca dois lembretes na mesma janela de 30 minutos.
      const cadence = await pool.query<{ remaining_ms: number }>(
        `SELECT EXTRACT(EPOCH FROM next_notification_at - now()) * 1000 AS remaining_ms
         FROM actionable_pendencies WHERE id = $1`,
        [pendencyId],
      );
      expect(Number(cadence.rows[0]?.remaining_ms)).toBeGreaterThan(29 * 60 * 1_000);
      expect(await database.claimNotificationDispatches()).toEqual([]);

      // Nova mensagem do cliente com a Pendência aberta continua recebendo resposta.
      expect(
        (await postWebhook(app, payload('wamid.338.2', 'Alguém aí?', '1725006002'))).statusCode,
      ).toBe(200);
      await waitFor(() => sends.length === 2);
      expect(sends[1]).toBe(replyDecision.reply_parts[0]);

      await expect(
        database.takeoverConversation('auth-notify-owner', tenantId, conversationId),
      ).resolves.toEqual(expect.objectContaining({ controlState: 'HUMAN_ACTIVE' }));

      // Assumir conversa explícito não volta sozinho.
      await pool.query(
        `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
         WHERE id = $1`,
        [conversationId],
      );
      await expect(database.resumeResolvedHandoffs()).resolves.toBe(0);
      const stillSilent = await pool.query<{ control_state: string }>(
        'SELECT control_state FROM conversations WHERE id = $1',
        [conversationId],
      );
      expect(stillSilent.rows[0]?.control_state).toBe('HUMAN_ACTIVE');

      await expect(
        database.returnConversationToAi('auth-notify-owner', tenantId, conversationId),
      ).resolves.toEqual(expect.objectContaining({ controlState: 'AI_ACTIVE' }));

      const resumed = await pool.query<{ control_state: string }>(
        'SELECT control_state FROM conversations WHERE id = $1',
        [conversationId],
      );
      expect(resumed.rows[0]?.control_state).toBe('AI_ACTIVE');

      // Devolver para a IA responde a mensagem que ficou sem resposta durante o
      // silêncio. O turno termina aqui para a próxima conversa começar limpa.
      await waitFor(() => sends.length === 3);
      expect(sends[2]).toBe(replyDecision.reply_parts[0]);
    } finally {
      await database.close();
      await app.close();
    }
  }, 20_000);

  it.each([
    {
      label: 'HUMAN_REQUEST',
      from: '5513995100339',
      decision: {
        ...handoffDecision,
        reply_parts: ['Vou chamar uma pessoa da equipe para continuar com você por aqui.'],
      } satisfies SalesTurnDecision,
      pendencyKind: 'HUMAN_REQUEST',
      reasonCode: 'Cliente pediu para falar com uma pessoa',
    },
    {
      label: 'CLOSED_REASON_OVER_GAP',
      from: '5513995100340',
      decision: {
        ...handoffDecision,
        reply_parts: ['Essa informação eu preciso confirmar antes de te orientar.'],
        knowledge_status: 'GAP',
        next_best_action: 'Responsável humano deve confirmar a informação ausente.',
        handoff: {
          requested: true,
          reason_code: 'CUSTOMER_ASKED_PERSON',
          reason: 'Lacuna de conhecimento.',
        },
      } satisfies SalesTurnDecision,
      // O motivo fechado com Pendência própria vence a lacuna de conhecimento:
      // o dono vê o pedido de pessoa, não uma pergunta genérica (#466).
      pendencyKind: 'HUMAN_REQUEST',
      reasonCode: 'Cliente pediu para falar com uma pessoa',
    },
    {
      label: 'KNOWLEDGE_CONFLICT',
      from: '5513995100341',
      decision: {
        ...handoffDecision,
        reply_parts: ['Preciso confirmar com o responsável qual informação vale.'],
        knowledge_status: 'CONFLICT',
        next_best_action: 'Responsável humano deve resolver o conflito de fontes.',
        handoff: {
          requested: true,
          reason_code: 'CUSTOMER_ASKED_PERSON',
          reason: 'Conflito de conhecimento.',
        },
      } satisfies SalesTurnDecision,
      pendencyKind: 'CRITICAL_BLOCK',
      reasonCode: 'KNOWLEDGE_CONFLICT',
    },
  ])(
    'sends one team-notified message for $label and keeps answering the next turn',
    async ({ from, decision, pendencyKind, reasonCode }) => {
      const sends: string[] = [];
      const notifications: Omit<NotificationDispatch, 'attemptId' | 'reasonCode'>[] = [];
      let decideCalls = 0;
      let turn = 0;
      const app = await buildApp({
        databaseUrl: databaseUrl!,
        neonAuthBaseUrl: authServer.baseUrl,
        authCookieSecret: cookieSecret,
        webOrigin: 'http://127.0.0.1:5173',
        metaAppSecret: appSecret,
        metaWebhookVerifyToken: verifyToken,
        salesAdapters: {
          decide: async () => {
            decideCalls += 1;
            turn += 1;
            return turn === 1 ? decision : replyDecision;
          },
          sendWhatsAppText: async ({ body }) => {
            sends.push(body);
            return { messageId: `wamid.handoff.notice.${sends.length}` };
          },
        },
        notificationAdapter: {
          send: async (input) => {
            notifications.push(input);
          },
        },
      });
      try {
        expect(
          (
            await postWebhook(
              app,
              payload(`wamid.notice.${from}.1`, 'Quero falar com uma pessoa', '1725006101', from),
            )
          ).statusCode,
        ).toBe(200);
        await waitFor(() => sends.length === 1);
        expect(sends).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
        expect(decideCalls).toBe(1);

        // A Pendência aberta não cala a IA (#459).
        const readConversation = () =>
          pool.query<{ id: string; control_state: string }>(
            `SELECT conversations.id, conversations.control_state
             FROM conversations
             JOIN contacts ON contacts.tenant_id = conversations.tenant_id
                         AND contacts.id = conversations.contact_id
             WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
            [tenantId, from],
          );
        await waitFor(
          async () => (await readConversation()).rows[0]?.control_state === 'AI_ACTIVE',
        );
        const conversation = await readConversation();
        const conversationId = conversation.rows[0]!.id;
        expect(conversation.rows[0]?.control_state).toBe('AI_ACTIVE');
        await waitFor(async () => {
          const open = await pool.query(
            `SELECT 1 FROM actionable_pendencies
             WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
            [tenantId, conversationId],
          );
          return open.rowCount === 1;
        });
        const pendency = await pool.query<{ id: string; kind: string; reason_code: string }>(
          `SELECT id, kind, reason_code FROM actionable_pendencies
           WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
          [tenantId, conversationId],
        );
        expect(pendency.rows).toEqual([
          { id: expect.any(String), kind: pendencyKind, reason_code: reasonCode },
        ]);
        const pendencyId = pendency.rows[0]!.id;
        await waitFor(
          () =>
            notifications.filter(
              (item) => item.pendencyId === pendencyId && item.attemptNumber === 1,
            ).length === 2,
        );

        // A próxima mensagem do cliente recebe resposta da IA, não silêncio.
        expect(
          (
            await postWebhook(
              app,
              payload(`wamid.notice.${from}.2`, 'Alguém aí?', '1725006102', from),
            )
          ).statusCode,
        ).toBe(200);
        await waitFor(() => sends.length === 2);
        expect(sends[1]).toBe(replyDecision.reply_parts[0]);
        expect(decideCalls).toBe(2);

        // Lembrete ao dono não gera mensagem ao cliente.
        await forceNotificationDue(pendencyId);
        await waitFor(
          () =>
            notifications.filter(
              (item) => item.pendencyId === pendencyId && item.attemptNumber === 2,
            ).length === 2,
        );
        expect(sends).toHaveLength(2);

        // Retry do job já entregue reusa a decisão salva e não reenvia o aviso.
        await pool.query(
          `UPDATE conversation_jobs
           SET processed_generation = generation - 1, available_at = now() - interval '1 second'
           WHERE tenant_id = $1 AND conversation_id = $2`,
          [tenantId, conversationId],
        );
        await waitFor(async () => {
          const retried = await pool.query<{ processed: boolean }>(
            `SELECT processed_generation = generation AS processed
             FROM conversation_jobs
             WHERE tenant_id = $1 AND conversation_id = $2`,
            [tenantId, conversationId],
          );
          return retried.rows[0]?.processed === true;
        });
        expect(sends).toHaveLength(2);
        expect(decideCalls).toBe(2);
      } finally {
        await app.close();
      }
    },
    20_000,
  );

  async function forceNotificationDue(pendencyId: string) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
      await client.query(
        `UPDATE actionable_pendencies SET next_notification_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, pendencyId],
      );
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  }
});
