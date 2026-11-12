import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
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
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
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
  handoff: { requested: true, reason: 'Cliente pediu atendimento humano.' },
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

function payload(id: string, body: string, timestamp: string) {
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
              contacts: [{ profile: { name: 'Cliente Handoff' }, wa_id: contactPhone }],
              messages: [
                {
                  from: contactPhone,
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

type TestApp = Awaited<ReturnType<typeof buildApp>>;

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));
  return {
    async inject(app: TestApp, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      for (const value of response.headers['set-cookie'] ?? []) {
        const first = Array.isArray(value) ? value[0]! : value;
        const [name, ...rest] = first.split('=');
        if (name && rest.length) cookies.set(name, rest.join('=').split(';', 1)[0]!);
      }
      return response;
    },
  };
}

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
      `INSERT INTO tenants (id, slug, name) VALUES ($1, 'handoff-338', 'Handoff 338')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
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

  it('silences while the Pendência is open, resumes 15 minutes after the human action, and reminds every 30 minutes', async () => {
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
    const owner = authenticatedSession('auth-notify-owner');
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        (await postWebhook(app, payload('wamid.338.1', 'Quero falar com uma pessoa', '1725006001')))
          .statusCode,
      ).toBe(200);
      await waitFor(() => sends.length === 1);
      expect(sends[0]).toBe(handoffDecision.reply_parts[0]);

      const conversation = await pool.query<{
        id: string;
        control_state: string;
      }>(
        `SELECT conversations.id, conversations.control_state
         FROM conversations
         JOIN contacts ON contacts.tenant_id = conversations.tenant_id
                     AND contacts.id = conversations.contact_id
         WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
        [tenantId, contactPhone],
      );
      const conversationId = conversation.rows[0]!.id;
      expect(conversation.rows[0]?.control_state).toBe('HUMAN_ACTIVE');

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

      // Nova mensagem do cliente durante a Pendência aberta não gera resposta.
      expect(
        (await postWebhook(app, payload('wamid.338.2', 'Alguém aí?', '1725006002'))).statusCode,
      ).toBe(200);
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(sends).toHaveLength(1);

      const takeover = await owner.inject(app, {
        method: 'POST',
        url: `/api/conversations/${conversationId}/takeover`,
      });
      expect(takeover.statusCode).toBe(200);

      // Ainda dentro dos 15 minutos após a ação humana.
      await expect(database.resumeResolvedHandoffs()).resolves.toBe(0);
      const stillSilent = await pool.query<{ control_state: string }>(
        'SELECT control_state FROM conversations WHERE id = $1',
        [conversationId],
      );
      expect(stillSilent.rows[0]?.control_state).toBe('HUMAN_ACTIVE');

      await pool.query(
        `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
         WHERE id = $1`,
        [conversationId],
      );
      await expect(database.resumeResolvedHandoffs()).resolves.toBe(1);
      await waitFor(() => sends.length === 2);
      expect(sends[1]).toBe(replyDecision.reply_parts[0]);

      const resumed = await pool.query<{ control_state: string }>(
        'SELECT control_state FROM conversations WHERE id = $1',
        [conversationId],
      );
      expect(resumed.rows[0]?.control_state).toBe('AI_ACTIVE');
    } finally {
      await database.close();
      await app.close();
    }
  }, 20_000);
});
