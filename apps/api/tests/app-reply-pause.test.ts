import { createHmac, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  APP_REPLY_AI_PAUSE_MS,
  APP_REPLY_PAUSE_REASON,
  appReplyPauseActive,
  createDatabase,
  migrate,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ClaimedSalesJob } from '@pulso/database';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { processSalesJob } from '../src/sales/worker.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const appSecret = 'meta-app-secret-app-reply-pause';
const verifyToken = 'verify-token-app-reply-pause';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const tenantA = 'b4000000-0000-4000-8000-000000000001';
const tenantB = 'b4000000-0000-4000-8000-000000000002';
const phoneA = 'phone-app-reply-a';
const phoneB = 'phone-app-reply-b';

function signature(body: string) {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

function echoPayload(
  phoneNumberId: string,
  input: { id: string; to: string; timestamp: number; body?: string },
) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-app-reply',
        changes: [
          {
            field: 'smb_message_echoes',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              message_echoes: [
                {
                  from: '5513000000000',
                  to: input.to,
                  id: input.id,
                  timestamp: String(input.timestamp),
                  type: 'text',
                  text: { body: input.body ?? 'Respondo pelo app' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function inboundPayload(
  phoneNumberId: string,
  input: { id: string; from: string; timestamp: number; body?: string },
) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-app-reply',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente App Reply' }, wa_id: input.from }],
              messages: [
                {
                  from: input.from,
                  id: input.id,
                  timestamp: String(input.timestamp),
                  type: 'text',
                  text: { body: input.body ?? 'Oi' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

const validDecision: SalesTurnDecision = {
  reply_parts: ['Claro, posso ajudar com isso.'],
  intent: 'ORCAMENTO',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente pediu ajuda'],
  classification_reason: 'Mensagem inicial do cliente.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:test-app-reply'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Continuar o atendimento.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

const nowSeconds = () => Math.floor(Date.now() / 1000);

describeWithDatabase('WhatsApp Business App reply pause', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let restrictedDatabase: ReturnType<typeof createDatabase>;

  async function post(body: string) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
      payload: body,
    });
  }

  async function conversationOf(contact: string, tenantId = tenantA) {
    const result = await admin.query<{ id: string }>(
      `SELECT conversations.id FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
         AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, contact],
    );
    return result.rows[0]?.id ?? null;
  }

  async function jobCount(conversationId: string) {
    const result = await admin.query(`SELECT 1 FROM conversation_jobs WHERE conversation_id = $1`, [
      conversationId,
    ]);
    return result.rowCount ?? 0;
  }

  async function claimJob(conversationId: string): Promise<ClaimedSalesJob> {
    const token = randomUUID();
    const result = await admin.query<{
      id: string;
      tenant_id: string;
      conversation_id: string;
      phone_number_id: string;
      latest_external_message_id: string;
      generation: string;
      claim_token: string;
    }>(
      `UPDATE conversation_jobs
       SET processing_generation = generation, claim_token = $2,
           lease_until = now() + interval '2 minutes', available_at = now()
       WHERE conversation_id = $1
       RETURNING id, tenant_id, conversation_id, phone_number_id,
                 latest_external_message_id, generation, claim_token`,
      [conversationId, token],
    );
    const row = result.rows[0];
    if (!row) throw new Error('expected a claimed job');
    return {
      id: row.id,
      tenantId: row.tenant_id,
      conversationId: row.conversation_id,
      phoneNumberId: row.phone_number_id,
      latestExternalMessageId: row.latest_external_message_id,
      generation: Number(row.generation),
      claimToken: row.claim_token,
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
  }

  async function lastAppEchoAt(conversationId: string) {
    const result = await admin.query<{ last_app_echo_at: Date | null }>(
      `SELECT last_app_echo_at FROM conversations WHERE id = $1`,
      [conversationId],
    );
    return result.rows[0]?.last_app_echo_at ?? null;
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-platform-admin', 'platform-app-reply@example.test', 'Plataforma Pulso')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled) VALUES
         ($1, 'app-reply-a', 'Empresa App Reply A', true),
         ($2, 'app-reply-b', 'Empresa App Reply B', true)`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES
         ($1, $3), ($2, $4)`,
      [tenantA, tenantB, phoneA, phoneB],
    );
    for (const tenantId of [tenantA, tenantB]) {
      await admin.query(
        `WITH version AS (
           INSERT INTO playbook_versions (
             tenant_id, version, content_markdown, content_sha256, source_refs, published_by
           ) VALUES ($1, 'test-app-reply', '# Playbook de teste', repeat('a', 64), '[]', 'test')
           RETURNING id
         )
         INSERT INTO active_playbooks (tenant_id, playbook_version_id)
         SELECT $1, id FROM version`,
        [tenantId],
      );
    }
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    database = createDatabase(databaseUrl!);
    // O papel de teste abaixo roda sob RLS de verdade: o superusuário local
    // ignora as policies e nunca veria o 42501 de produção.
    await admin.query(
      `DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pulso_echo_rls_test') THEN CREATE ROLE pulso_echo_rls_test NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$`,
    );
    const schema = (await admin.query('SELECT quote_ident(current_schema()) AS name')).rows[0]!
      .name as string;
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO pulso_echo_rls_test`);
    await admin.query(
      `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO pulso_echo_rls_test`,
    );
    await admin.query(
      `GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO pulso_echo_rls_test`,
    );
    const restrictedUrl = new URL(databaseUrl!);
    restrictedUrl.searchParams.set(
      'options',
      (restrictedUrl.searchParams.get('options') ?? '') + ' -c role=pulso_echo_rls_test',
    );
    restrictedDatabase = createDatabase(restrictedUrl.toString());
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await restrictedDatabase.close();
    await database.close();
    await app.close();
    await admin.end();
  });

  it('treats the 15 minute constant as the only pause duration', () => {
    const lastEcho = new Date('2026-11-14T12:00:00.000Z');
    expect(APP_REPLY_AI_PAUSE_MS).toBe(15 * 60 * 1000);
    expect(appReplyPauseActive(lastEcho, new Date('2026-11-14T12:14:59.999Z'))).toBe(true);
    expect(appReplyPauseActive(lastEcho, new Date('2026-11-14T12:15:00.000Z'))).toBe(false);
    expect(appReplyPauseActive(null, new Date('2026-11-14T12:00:00.000Z'))).toBe(false);
  });

  it('blocks AI answers for 15 minutes and answers only the next message after the window', async () => {
    const now = nowSeconds();
    const contact = '5513997000101';
    expect(
      (
        await post(
          echoPayload(phoneA, {
            id: 'wamid.echo.window',
            to: contact,
            timestamp: now - 14 * 60,
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (await post(inboundPayload(phoneA, { id: 'wamid.in.window', from: contact, timestamp: now })))
        .statusCode,
    ).toBe(200);
    const conversationId = await conversationOf(contact);
    expect(conversationId).not.toBeNull();
    expect(await jobCount(conversationId!)).toBe(0);

    await admin.query(
      `UPDATE conversations SET last_app_echo_at = now() - interval '16 minutes' WHERE id = $1`,
      [conversationId],
    );
    expect(await jobCount(conversationId!)).toBe(0);

    await post(
      inboundPayload(phoneA, {
        id: 'wamid.in.after',
        from: contact,
        timestamp: now + 1,
        body: 'Ainda tem?',
      }),
    );
    expect(await jobCount(conversationId!)).toBe(1);

    const job = await claimJob(conversationId!);
    const sends: string[] = [];
    const order: string[] = [];
    // A Etapa roda depois do envio: o lease já precisa estar marcado como
    // liquidado antes dela, senão a renovação de 30 s vira `sales_lease_lost`
    // falso (achado de latência de 09/12/2026).
    let stageRanBeforeSettling = false;
    const databaseWithStageCheck = new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'moveContactStageForAI') {
          return async (...args: unknown[]) => {
            if (!order.includes('settling')) stageRanBeforeSettling = true;
            order.push('stage');
            return Reflect.apply(target.moveContactStageForAI, target, args);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const outcome = await processSalesJob({
      database: databaseWithStageCheck,
      job,
      adapters: {
        decide: async () => validDecision,
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          order.push('send');
          return { messageId: `wamid.out.after.${sends.length}` };
        },
      },
      onSettling: () => {
        if (!order.includes('settling')) order.push('settling');
      },
    });
    expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    expect(sends).toEqual(['Claro, posso ajudar com isso.']);
    expect(stageRanBeforeSettling).toBe(false);
    expect(order).toEqual(['send', 'settling', 'stage']);
    // Depois da liquidação a reserva já foi solta: o worker não pode chamar isso de perda.
    expect(await database.renewSalesLease(job)).toBe(false);
  });

  it('restarts the window on a new echo inside it', async () => {
    const now = nowSeconds();
    const contact = '5513997000102';
    await post(
      echoPayload(phoneA, { id: 'wamid.echo.old', to: contact, timestamp: now - 20 * 60 }),
    );
    await post(
      echoPayload(phoneA, { id: 'wamid.echo.new', to: contact, timestamp: now - 10 * 60 }),
    );
    const conversationId = await conversationOf(contact);
    expect(conversationId).not.toBeNull();
    expect((await lastAppEchoAt(conversationId!))!.getTime()).toBe((now - 10 * 60) * 1000);

    await admin.query(
      `UPDATE conversations SET last_app_echo_at = now() - interval '9 minutes' WHERE id = $1`,
      [conversationId],
    );
    await post(inboundPayload(phoneA, { id: 'wamid.in.restart', from: contact, timestamp: now }));
    expect(await jobCount(conversationId!)).toBe(0);
  });

  it('discards a generation pending when the echo arrives and never sends it', async () => {
    const now = nowSeconds();
    const contact = '5513997000103';
    await post(
      inboundPayload(phoneA, { id: 'wamid.in.pending', from: contact, timestamp: now - 60 }),
    );
    const conversationId = await conversationOf(contact);
    const job = await claimJob(conversationId!);
    await post(echoPayload(phoneA, { id: 'wamid.echo.pending', to: contact, timestamp: now - 30 }));

    let decideCalls = 0;
    let sendCalls = 0;
    const outcome = await processSalesJob({
      database,
      job,
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return validDecision;
        },
        sendWhatsAppText: async () => {
          sendCalls += 1;
          return { messageId: 'must-not-send' };
        },
      },
    });
    expect(outcome).toEqual({ outcome: 'without_send', reason: APP_REPLY_PAUSE_REASON });
    expect(decideCalls).toBe(0);
    expect(sendCalls).toBe(0);
    const row = await admin.query<{ processed_generation: string; generation: string }>(
      `SELECT processed_generation, generation FROM conversation_jobs WHERE id = $1`,
      [job.id],
    );
    expect(Number(row.rows[0]!.processed_generation)).toBe(Number(row.rows[0]!.generation));
  });

  it('does not pause for an echo of a message Pulso sent through the API', async () => {
    const now = nowSeconds();
    const contact = '5513997000104';
    await post(
      inboundPayload(phoneA, { id: 'wamid.in.api-echo', from: contact, timestamp: now - 60 }),
    );
    const conversationId = await conversationOf(contact);
    await admin.query(`DELETE FROM conversation_jobs WHERE conversation_id = $1`, [conversationId]);
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, 'wamid.api.send', 'OUTBOUND', 'text', 'Enviado pela Pulso', now())`,
      [tenantA, conversationId],
    );
    await post(echoPayload(phoneA, { id: 'wamid.api.send', to: contact, timestamp: now - 20 }));
    expect(await lastAppEchoAt(conversationId!)).toBeNull();

    await post(
      inboundPayload(phoneA, { id: 'wamid.in.api-echo.after', from: contact, timestamp: now }),
    );
    expect(await jobCount(conversationId!)).toBe(1);
  });

  it('never pauses another conversation or another tenant', async () => {
    const now = nowSeconds();
    const pausedContact = '5513997000105';
    const otherContact = '5513997000106';
    const otherTenantContact = '5513997000107';
    await post(
      echoPayload(phoneA, { id: 'wamid.echo.isolation', to: pausedContact, timestamp: now - 60 }),
    );
    await post(
      inboundPayload(phoneA, { id: 'wamid.in.isolation', from: otherContact, timestamp: now }),
    );
    await post(
      inboundPayload(phoneB, {
        id: 'wamid.in.isolation.b',
        from: otherTenantContact,
        timestamp: now,
      }),
    );
    expect(await jobCount((await conversationOf(otherContact))!)).toBe(1);
    expect(await jobCount((await conversationOf(otherTenantContact, tenantB))!)).toBe(1);
    expect(await jobCount((await conversationOf(pausedContact))!)).toBe(0);
  });

  it('stores the echo once as a human outbound message even on webhook replay', async () => {
    const now = nowSeconds();
    const contact = '5513997000108';
    const body = echoPayload(phoneA, {
      id: 'wamid.echo.replay',
      to: contact,
      timestamp: now - 120,
      body: 'Vou te atender por aqui',
    });
    expect((await post(body)).statusCode).toBe(200);
    expect((await post(body)).statusCode).toBe(200);
    const conversationId = await conversationOf(contact);
    const messages = await admin.query<{
      direction: string;
      text_body: string;
      count: number;
    }>(
      `SELECT direction, text_body, count(*) OVER ()::int AS count
       FROM messages WHERE tenant_id = $1 AND external_message_id = 'wamid.echo.replay'`,
      [tenantA],
    );
    expect(messages.rowCount).toBe(1);
    expect(messages.rows[0]).toMatchObject({
      direction: 'OUTBOUND',
      text_body: 'Vou te atender por aqui',
    });
    expect((await lastAppEchoAt(conversationId!))!.getTime()).toBe((now - 120) * 1000);
  });

  it('records an echo for a Comprou contact under RLS and pauses the AI without touching the stage', async () => {
    const contact = '5513997000201';
    const contactRow = await admin.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, stage)
       VALUES ($1, $2, 'Comprou') RETURNING id`,
      [tenantA, contact],
    );
    const contactId = contactRow.rows[0]!.id;
    const conversationRow = await admin.query<{ id: string }>(
      `INSERT INTO conversations (tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3) RETURNING id`,
      [tenantA, contactId, phoneA],
    );
    const conversationId = conversationRow.rows[0]!.id;
    const echo = {
      externalMessageId: 'wamid.echo.comprou.rls',
      to: contact,
      messageType: 'text',
      textBody: 'Obrigado, cliente antigo!',
      sentAt: new Date(),
    };
    expect(await restrictedDatabase.ingestWhatsAppAppEchoes(phoneA, [echo])).toBe(true);
    expect(await restrictedDatabase.ingestWhatsAppAppEchoes(phoneA, [echo])).toBe(true);

    const messages = await admin.query<{ direction: string; text_body: string }>(
      `SELECT direction, text_body FROM messages
       WHERE tenant_id = $1 AND external_message_id = 'wamid.echo.comprou.rls'`,
      [tenantA],
    );
    expect(messages.rows).toEqual([
      { direction: 'OUTBOUND', text_body: 'Obrigado, cliente antigo!' },
    ]);
    const stage = await admin.query<{ stage: string }>(`SELECT stage FROM contacts WHERE id = $1`, [
      contactId,
    ]);
    expect(stage.rows[0]!.stage).toBe('Comprou');
    expect(await restrictedDatabase.conversationAppReplyPaused(tenantA, conversationId)).toBe(true);
  });

  it('creates contact, conversation and outbound message for an unseen echo recipient under RLS', async () => {
    const contact = '5513997000202';
    expect(
      await restrictedDatabase.ingestWhatsAppAppEchoes(phoneA, [
        {
          externalMessageId: 'wamid.echo.unseen.rls',
          to: contact,
          messageType: 'text',
          textBody: 'Primeiro contato pelo app',
          sentAt: new Date(),
        },
      ]),
    ).toBe(true);

    const found = await admin.query<{
      conversation_id: string;
      stage: string;
      direction: string;
    }>(
      `SELECT conversations.id AS conversation_id, contacts.stage, messages.direction
       FROM contacts
       JOIN conversations ON conversations.tenant_id = contacts.tenant_id
         AND conversations.contact_id = contacts.id
       JOIN messages ON messages.tenant_id = contacts.tenant_id
         AND messages.conversation_id = conversations.id
       WHERE contacts.tenant_id = $1 AND contacts.whatsapp_user_id = $2
         AND messages.external_message_id = 'wamid.echo.unseen.rls'`,
      [tenantA, contact],
    );
    expect(found.rows).toHaveLength(1);
    expect(found.rows[0]).toMatchObject({ stage: 'Novo', direction: 'OUTBOUND' });
    expect(
      await restrictedDatabase.conversationAppReplyPaused(tenantA, found.rows[0]!.conversation_id),
    ).toBe(true);
  });
});
