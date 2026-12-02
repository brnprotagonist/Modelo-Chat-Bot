import { createHmac } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const appSecret = 'meta-app-secret-kapso-channel';
const verifyToken = 'verify-token-kapso-channel';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const encryptionKey = 'a'.repeat(64);

const tenantKapso = 'a7000000-0000-4000-8000-000000000001';
const tenantMeta = 'a7000000-0000-4000-8000-000000000002';
const kapsoPhone = 'phone-kapso-channel';
const metaPhone = 'phone-meta-channel';
const kapsoSecret = 'kapso-number-webhook-secret';
const kapsoApiKey = 'kapso-company-api-key';

function kapsoSignature(body: string, secret = kapsoSecret) {
  return createHmac('sha256', secret).update(body).digest('hex');
}

function metaSignature(body: string) {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

function messagePayload(phoneNumberId: string, id: string, from: string, body = 'Oi') {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-kapso-channel',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Canal' }, wa_id: from }],
              messages: [{ from, id, timestamp: '1725000000', type: 'text', text: { body } }],
            },
          },
        ],
      },
    ],
  });
}

function historyPayload(phoneNumberId: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-kapso-channel',
        changes: [
          {
            field: 'history',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              history: [
                {
                  metadata: { phase: 0, chunk_order: 1, progress: 100 },
                  threads: [
                    {
                      id: '5513990000001',
                      context: { wa_id: '5513990000001', user_id: 'US.history' },
                      messages: [
                        {
                          from: '5513990000001',
                          id: 'wamid.history.1',
                          timestamp: '1724000000',
                          type: 'text',
                          text: { body: 'mensagem antiga que n�o deve ser guardada' },
                          history_context: { status: 'READ' },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function echoPayload(phoneNumberId: string) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-kapso-channel',
        changes: [
          {
            field: 'smb_message_echoes',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              message_echoes: [
                {
                  from: '5513000000000',
                  to: '5513990000099',
                  id: 'wamid.echo.1',
                  timestamp: '1725000100',
                  type: 'text',
                  text: { body: 'Resposta do dono pelo app' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

describeWithDatabase('Kapso channel webhook and history import', () => {
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-platform-admin', 'platform-channel@example.test', 'Plataforma Pulso')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled) VALUES
         ($1, 'kapso-channel-a', 'Empresa Kapso A', false),
         ($2, 'kapso-channel-b', 'Empresa Meta B', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantKapso, tenantMeta],
    );
    const account = await pool.query<{ id: string }>(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, kapso_webhook_id, status, tenant_id, reserved_at,
         created_by_auth_subject
       ) VALUES ($1, $2, 'key1', $3, 'project-channel-a', 'webhook-channel-a',
                 'in_use', $4, now(), 'auth-platform-admin')
       RETURNING id`,
      [
        'Conta Canal A',
        encryptSecret(kapsoApiKey, parseEncryptionKey(encryptionKey)),
        encryptSecret(kapsoSecret, parseEncryptionKey(encryptionKey)),
        tenantKapso,
      ],
    );
    await pool.query(
      `INSERT INTO whatsapp_integrations (
         phone_number_id, tenant_id, provider, kapso_account_id,
         webhook_secret_ciphertext, connected_at
       ) VALUES ($1, $2, 'kapso', $3, $4, now())`,
      [
        kapsoPhone,
        tenantKapso,
        account.rows[0]!.id,
        encryptSecret(kapsoSecret, parseEncryptionKey(encryptionKey)),
      ],
    );
    await configureWhatsAppIntegration(databaseUrl, {
      tenantId: tenantMeta,
      phoneNumberId: metaPhone,
    });
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      kapsoKeyEncryptionKey: encryptionKey,
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await pool.end();
  });

  it('ingests a Kapso-signed delivery for the tenant that owns the number', async () => {
    const body = messagePayload(kapsoPhone, 'wamid.kapso.valid', '5513990000010');
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': kapsoSignature(body),
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    const stored = await pool.query<{ tenant_id: string }>(
      `SELECT tenant_id FROM messages WHERE external_message_id = 'wamid.kapso.valid'`,
    );
    expect(stored.rows).toEqual([{ tenant_id: tenantKapso }]);
  });

  it('rejects an invalid Kapso signature without storing anything', async () => {
    const body = messagePayload(kapsoPhone, 'wamid.kapso.invalid', '5513990000011');
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': 'f'.repeat(64) },
      payload: body,
    });
    expect(response.statusCode).toBe(401);
    const stored = await pool.query(
      `SELECT 1 FROM messages WHERE external_message_id = 'wamid.kapso.invalid'`,
    );
    expect(stored.rowCount).toBe(0);
  });

  it('rejects a Kapso delivery for a number that is not a Kapso integration', async () => {
    const body = messagePayload(metaPhone, 'wamid.kapso.cross', '5513990000012');
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': kapsoSignature(body),
      },
      payload: body,
    });
    expect(response.statusCode).toBe(401);
    const stored = await pool.query(
      `SELECT 1 FROM messages WHERE external_message_id = 'wamid.kapso.cross'`,
    );
    expect(stored.rowCount).toBe(0);
  });

  it('keeps direct Cloud API deliveries working with the Meta signature', async () => {
    const body = messagePayload(metaPhone, 'wamid.meta.regression', '5513990000013');
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': metaSignature(body),
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    const stored = await pool.query<{ tenant_id: string }>(
      `SELECT tenant_id FROM messages WHERE external_message_id = 'wamid.meta.regression'`,
    );
    expect(stored.rows).toEqual([{ tenant_id: tenantMeta }]);
  });

  it('imports only contacts from history sync and never creates an attendance', async () => {
    const body = historyPayload(kapsoPhone);
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': kapsoSignature(body),
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);

    const contact = await pool.query(
      `SELECT 1 FROM contacts WHERE tenant_id = $1 AND whatsapp_user_id = '5513990000001'`,
      [tenantKapso],
    );
    expect(contact.rowCount).toBe(1);
    const conversations = await pool.query(
      `SELECT 1 FROM conversations WHERE tenant_id = $1 AND contact_id IN (
         SELECT id FROM contacts WHERE tenant_id = $1 AND whatsapp_user_id = '5513990000001'
       )`,
      [tenantKapso],
    );
    expect(conversations.rowCount).toBe(0);
    const messages = await pool.query(
      `SELECT 1 FROM messages WHERE tenant_id = $1 AND external_message_id = 'wamid.history.1'`,
      [tenantKapso],
    );
    expect(messages.rowCount).toBe(0);
    const jobs = await pool.query(`SELECT 1 FROM conversation_jobs WHERE tenant_id = $1`, [
      tenantKapso,
    ]);
    expect(jobs.rowCount).toBe(0);
  });

  it('stores a Business app echo as a human outbound message without creating a job', async () => {
    const body = echoPayload(metaPhone);
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': metaSignature(body),
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    const conversations = await pool.query<{ last_app_echo_at: Date | null }>(
      `SELECT conversations.last_app_echo_at FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
         AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = '5513990000099'`,
      [tenantMeta],
    );
    expect(conversations.rowCount).toBe(1);
    expect(conversations.rows[0]!.last_app_echo_at).not.toBeNull();
    const messages = await pool.query<{ direction: string }>(
      `SELECT direction FROM messages WHERE external_message_id = 'wamid.echo.1'`,
    );
    expect(messages.rows).toEqual([{ direction: 'OUTBOUND' }]);
    // O eco não abre atendimento. Outros testes desta suíte já podem ter
    // enfileirado um turno noutra conversa do mesmo tenant.
    const jobs = await pool.query(
      `SELECT 1 FROM conversation_jobs j
       JOIN conversations c ON c.tenant_id = j.tenant_id AND c.id = j.conversation_id
       JOIN contacts ON contacts.tenant_id = c.tenant_id AND contacts.id = c.contact_id
       WHERE j.tenant_id = $1 AND contacts.whatsapp_user_id = '5513990000099'`,
      [tenantMeta],
    );
    expect(jobs.rowCount).toBe(0);
  });

  it('never routes a number to another tenant', async () => {
    const body = messagePayload(kapsoPhone, 'wamid.kapso.cross-tenant', '5513990000014');
    await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': kapsoSignature(body),
      },
      payload: body,
    });
    const stored = await pool.query<{ tenant_id: string }>(
      `SELECT tenant_id FROM messages WHERE external_message_id = 'wamid.kapso.cross-tenant'`,
    );
    expect(stored.rows).toEqual([{ tenant_id: tenantKapso }]);
    const other = await pool.query(
      `SELECT 1 FROM messages WHERE external_message_id = 'wamid.kapso.cross-tenant'
       AND tenant_id = $1`,
      [tenantMeta],
    );
    expect(other.rowCount).toBe(0);
  });
});
