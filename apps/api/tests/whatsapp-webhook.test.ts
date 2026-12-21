import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { configureWhatsAppIntegration, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import {
  parseWhatsAppEchoes,
  parseWhatsAppStatuses,
  parseWhatsAppWebhook,
} from '../src/whatsapp/webhook.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';
import { webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const appSecret = 'meta-app-secret-ticket-48';
const verifyToken = 'verify-token-ticket-48';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

const { signature } = webhookHelpers(appSecret);

function messagePayload(phoneNumberId: string, messageIds: string[], from: string, name: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-test',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name }, wa_id: from }],
              messages: messageIds.map((id, index) => ({
                from,
                id,
                timestamp: String(1_725_000_000 + index),
                type: 'text',
                text: {
                  body: index === 0 ? 'Oi, quero reformar meu sofá' : 'Posso mandar as medidas?',
                },
              })),
            },
          },
        ],
      },
    ],
  };
}

describe('Meta webhook parsing', () => {
  it('parses a reply button as visible text plus a stable interaction id', () => {
    const parsed = parseWhatsAppWebhook(
      Buffer.from(
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              changes: [
                {
                  field: 'messages',
                  value: {
                    messaging_product: 'whatsapp',
                    metadata: { phone_number_id: 'phone-entry' },
                    contacts: [{ profile: { name: 'Cliente' }, wa_id: '5513999991111' }],
                    messages: [
                      {
                        from: '5513999991111',
                        id: 'wamid.button.hire',
                        timestamp: '1725000000',
                        type: 'interactive',
                        interactive: {
                          type: 'button_reply',
                          button_reply: { id: 'HIRE', title: 'Quero contratar' },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        }),
      ),
    );

    expect(parsed.get('phone-entry')).toEqual([
      expect.objectContaining({
        externalMessageId: 'wamid.button.hire',
        messageType: 'interactive',
        textBody: 'Quero contratar',
        interaction: { id: 'HIRE', title: 'Quero contratar' },
      }),
    ]);
  });

  it('ignores group and community messages and keeps the individual chat', () => {
    const payload = messagePayload('phone-groups', ['wamid.private'], '5511999990001', 'Cliente');
    const value = payload.entry[0]!.changes[0]!.value;
    value.messages.push(
      {
        ...value.messages[0]!,
        id: 'wamid.group',
        group_id: '120363000000000001',
      } as (typeof value.messages)[number],
      {
        ...value.messages[0]!,
        id: 'wamid.jid',
        from: '120363000000000002@g.us',
      },
    );
    const raw = Buffer.from(JSON.stringify(payload));

    expect(
      parseWhatsAppWebhook(raw)
        .get('phone-groups')
        ?.map((m) => m.externalMessageId),
    ).toEqual(['wamid.private']);
  });

  it('does not let an owner message in a group pause a customer chat', () => {
    const echo = (id: string, extra: Record<string, unknown>) => ({
      id,
      to: '5511999990001',
      timestamp: '1725000000',
      type: 'text',
      text: { body: 'Bom dia, pessoal' },
      ...extra,
    });
    const raw = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'smb_message_echoes',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: 'phone-groups' },
                  message_echoes: [
                    echo('wamid.echo.private', {}),
                    echo('wamid.echo.group', { group_id: '120363000000000001' }),
                    echo('wamid.echo.jid', { to: '120363000000000002@g.us' }),
                  ],
                },
              },
            ],
          },
        ],
      }),
    );

    expect(parseWhatsAppEchoes(raw).map((item) => item.externalMessageId)).toEqual([
      'wamid.echo.private',
    ]);
  });
});

describe('Meta webhook verification', () => {
  it('returns the challenge only for the configured verify token', async () => {
    const app = await buildApp({
      databaseUrl: 'postgresql://invalid:invalid@127.0.0.1:1/unused',
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });

    const valid = await app.inject({
      method: 'GET',
      url: `/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=12345`,
    });
    expect(valid.statusCode).toBe(200);
    expect(valid.body).toBe('12345');

    const invalid = await app.inject({
      method: 'GET',
      url: '/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345',
    });
    expect(invalid.statusCode).toBe(403);
    await app.close();
  });

  it('parses delivery status, phone number and Meta error codes without retaining provider text', () => {
    const body = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        entry: [
          {
            changes: [
              {
                field: 'messages',
                value: {
                  messaging_product: 'whatsapp',
                  metadata: { phone_number_id: 'phone-controlled' },
                  statuses: [
                    {
                      id: 'wamid.controlled.outbound',
                      status: 'failed',
                      timestamp: '1725005101',
                      errors: [{ code: 131026, title: 'Message undeliverable' }],
                    },
                  ],
                },
              },
            ],
          },
        ],
      }),
    );

    expect(parseWhatsAppStatuses(body)).toEqual([
      {
        phoneNumberId: 'phone-controlled',
        externalMessageId: 'wamid.controlled.outbound',
        status: 'FAILED',
        occurredAt: new Date(1_725_005_101_000),
        errorCodes: [131026],
      },
    ]);
  });

  it('rejects a POST with an invalid signature before touching persistence', async () => {
    const app = await buildApp({
      databaseUrl: 'postgresql://invalid:invalid@127.0.0.1:1/unused',
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const body = JSON.stringify(
      messagePayload('phone-robinson', ['wamid.invalid'], '5513999999999', 'Cliente'),
    );
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': 'sha256=invalid' },
      payload: body,
    });
    expect(response.statusCode).toBe(401);
    await app.close();
  });
});

describeWithDatabase('WhatsApp message ingestion', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, {
      tenantId: '11111111-1111-4111-8111-111111111111',
      phoneNumberId: 'phone-robinson',
    });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES ('auth-other', 'other@example.test', 'Outro Usuário') ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(`INSERT INTO tenants (id, slug, name)
      VALUES ('22222222-2222-4222-8222-222222222222', 'outro-tenant', 'Outro Tenant') ON CONFLICT (id) DO NOTHING`);
    await pool.query(`INSERT INTO memberships (tenant_id, auth_subject, role)
      VALUES ('22222222-2222-4222-8222-222222222222', 'auth-other', 'OWNER') ON CONFLICT (tenant_id, auth_subject) DO NOTHING`);
    await configureWhatsAppIntegration(databaseUrl, {
      tenantId: '22222222-2222-4222-8222-222222222222',
      phoneNumberId: 'phone-other',
    });
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('persists a batched message payload once even when Meta retries it', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const body = JSON.stringify(
      messagePayload(
        'phone-robinson',
        ['wamid.ticket48.1', 'wamid.ticket48.2'],
        '5513991234567',
        'Maria',
      ),
    );

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await app.inject({
        method: 'POST',
        url: '/webhooks/meta/whatsapp',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
        payload: body,
      });
      expect(response.statusCode).toBe(200);
    }

    const persisted = await pool.query<{ count: string; tenant_id: string }>(
      `SELECT count(*)::text AS count, min(tenant_id::text) AS tenant_id
       FROM messages WHERE external_message_id = ANY($1::text[])`,
      [['wamid.ticket48.1', 'wamid.ticket48.2']],
    );
    expect(persisted.rows[0]).toEqual({
      count: '2',
      tenant_id: '11111111-1111-4111-8111-111111111111',
    });
    await app.close();
  });

  it('persists reply button id and title as interaction metadata', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: 'phone-robinson' },
                contacts: [{ profile: { name: 'Contato Botão' }, wa_id: '5513991234599' }],
                messages: [
                  {
                    from: '5513991234599',
                    id: 'wamid.ticket48.button',
                    timestamp: '1725000300',
                    type: 'interactive',
                    interactive: {
                      type: 'button_reply',
                      button_reply: { id: 'HIRE', title: 'Quero contratar' },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
      payload: body,
    });
    expect(response.statusCode).toBe(200);

    const persisted = await pool.query<{
      message_type: string;
      text_body: string | null;
      interactive_reply_id: string | null;
      interactive_reply_title: string | null;
    }>(
      `SELECT message_type, text_body, interactive_reply_id, interactive_reply_title
       FROM messages WHERE external_message_id = 'wamid.ticket48.button'`,
    );
    expect(persisted.rows[0]).toEqual({
      message_type: 'interactive',
      text_body: 'Quero contratar',
      interactive_reply_id: 'HIRE',
      interactive_reply_title: 'Quero contratar',
    });
    await app.close();
  });

  it('does not allow a Phone Number ID to be reassigned to another tenant', async () => {
    await expect(
      configureWhatsAppIntegration(databaseUrl!, {
        tenantId: '22222222-2222-4222-8222-222222222222',
        phoneNumberId: 'phone-robinson',
      }),
    ).rejects.toThrow('already assigned to another tenant');
  });

  it('returns only the authenticated tenant conversations', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const robinsonBody = JSON.stringify(
      messagePayload(
        'phone-robinson',
        ['wamid.ticket48.1', 'wamid.ticket48.2'],
        '5513991234567',
        'Maria',
      ),
    );
    await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': signature(robinsonBody),
      },
      payload: robinsonBody,
    });

    const otherBody = JSON.stringify(
      messagePayload('phone-other', ['wamid.ticket48.other'], '5513888888888', 'Outro Cliente'),
    );
    await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(otherBody) },
      payload: otherBody,
    });

    const signIn = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-in/email',
      headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
      payload: { email: 'daniel@example.test', password: 'segredo-teste' },
    });
    const raw = signIn.headers['set-cookie'];
    const cookies = (Array.isArray(raw) ? raw : [raw])
      .filter(Boolean)
      .map((value) => String(value).split(';')[0])
      .join('; ');
    const conversations = await app.inject({
      method: 'GET',
      url: '/api/conversations?tenant_id=22222222-2222-4222-8222-222222222222',
      headers: { cookie: cookies, origin: 'http://127.0.0.1:5173' },
    });

    expect(conversations.statusCode).toBe(200);
    expect(conversations.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          contact: expect.objectContaining({ name: 'Maria', whatsappUserId: '5513991234567' }),
          lastMessage: expect.objectContaining({ body: 'Posso mandar as medidas?' }),
        }),
      ]),
    );
    expect(JSON.stringify(conversations.json())).not.toContain('Outro Cliente');
    expect(JSON.stringify(conversations.json())).not.toContain('5513888888888');
    await app.close();
  });

  it('ingests inbound messages of the same payload when an echo fails and still answers 500', async () => {
    const logLines: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      logger: {
        write(message: string) {
          logLines.push(message);
        },
      },
    });
    const failingEchoId = 'wamid.echo.isolation.fail';
    const inboundId = 'wamid.in.isolation.fail';
    const from = '5513991234700';
    const now = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-test',
          changes: [
            {
              field: 'smb_message_echoes',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '5513000000000',
                  phone_number_id: 'phone-robinson',
                },
                message_echoes: [
                  {
                    from: '5513000000000',
                    to: from,
                    id: failingEchoId,
                    timestamp: now,
                    type: 'text',
                    text: { body: 'Respondo pelo app segredo-do-eco' },
                  },
                ],
              },
            },
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '5513000000000',
                  phone_number_id: 'phone-robinson',
                },
                contacts: [{ profile: { name: 'Cliente Isolamento' }, wa_id: from }],
                messages: [
                  {
                    from,
                    id: inboundId,
                    timestamp: now,
                    type: 'text',
                    text: { body: 'Oi, ainda está aí?' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const post = () =>
      app.inject({
        method: 'POST',
        url: '/webhooks/meta/whatsapp',
        headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
        payload: body,
      });
    await pool.query(`DROP TRIGGER IF EXISTS pulso_echo_fail_isolation ON messages`);
    await pool.query(`DROP FUNCTION IF EXISTS pulso_echo_fail_isolation_fn()`);
    await pool.query(
      `CREATE FUNCTION pulso_echo_fail_isolation_fn() RETURNS trigger
       LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'echo isolation test failure'
         USING DETAIL = 'Failing row contains (' || NEW.text_body || ')'; END $$`,
    );
    await pool.query(
      `CREATE TRIGGER pulso_echo_fail_isolation BEFORE INSERT ON messages
       FOR EACH ROW WHEN (NEW.external_message_id = '${failingEchoId}')
       EXECUTE FUNCTION pulso_echo_fail_isolation_fn()`,
    );
    try {
      const failed = await post();
      expect(failed.statusCode).toBe(500);
      const inbound = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM messages WHERE external_message_id = $1`,
        [inboundId],
      );
      expect(inbound.rows[0]!.count).toBe('1');
      const echo = await pool.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM messages WHERE external_message_id = $1`,
        [failingEchoId],
      );
      expect(echo.rows[0]!.count).toBe('0');
      // O log do eco falho não pode carregar o corpo da mensagem do dono: o
      // `detail` de um erro do pg traz a linha que falhou, com `text_body`.
      const echoFailureLog = logLines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find((entry) => entry.msg === 'failed to ingest WhatsApp app echoes');
      expect(echoFailureLog).toBeDefined();
      expect(JSON.stringify(echoFailureLog)).not.toContain('segredo-do-eco');
      expect(JSON.stringify(echoFailureLog)).not.toContain('Failing row contains');
      expect(echoFailureLog).not.toHaveProperty('err');
    } finally {
      await pool.query(`DROP TRIGGER IF EXISTS pulso_echo_fail_isolation ON messages`);
      await pool.query(`DROP FUNCTION IF EXISTS pulso_echo_fail_isolation_fn()`);
    }

    const retried = await post();
    expect(retried.statusCode).toBe(200);
    const both = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM messages WHERE external_message_id = ANY($1::text[])`,
      [[failingEchoId, inboundId]],
    );
    expect(both.rows[0]!.count).toBe('2');
    await app.close();
  });
});
