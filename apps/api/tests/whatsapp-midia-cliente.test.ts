import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, migrate, publishPlaybookVersion } from '@pulso/database';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import { buildApp } from '../src/app.js';
import { webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const appSecret = 'meta-app-secret-whatsapp-midia';
const verifyToken = 'verify-token-whatsapp-midia';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';

const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenantId = '22222222-2222-4222-8222-222222222222';
const phoneNumberId = 'phone-midia-cliente';
const otherPhoneNumberId = 'phone-midia-outro-tenant';

/**
 * A API em produção usa um papel sem BYPASSRLS. Os testes com o usuário
 * administrador não enxergam a política de RLS, por isso este arquivo conecta
 * o app com um papel restrito: sem isso a falha de produção passa despercebida.
 */
const runtimeRole = 'pulso_t1_media_runtime';
const runtimePassword = 'pulso_t1_media_password';

const { postWebhook } = webhookHelpers(appSecret);

type MediaMessage = {
  phoneNumberId: string;
  from: string;
  messageId: string;
  type: 'image' | 'document' | 'sticker';
  timestamp: string;
  media: Record<string, string>;
};

function mediaPayload(message: MediaMessage) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-midia',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5511999999999',
                phone_number_id: message.phoneNumberId,
              },
              contacts: [{ profile: { name: 'Cliente Mídia' }, wa_id: message.from }],
              messages: [
                {
                  from: message.from,
                  id: message.messageId,
                  timestamp: message.timestamp,
                  type: message.type,
                  [message.type]: message.media,
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function restrictedUrl(url: string) {
  const scoped = new URL(url);
  scoped.username = runtimeRole;
  scoped.password = runtimePassword;
  return scoped.toString();
}

describeWithDatabase('mídia do cliente no webhook do WhatsApp', () => {
  let pool: Pool;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let appUrl: string;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });

    await pool.query(`DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${runtimeRole}') THEN
          CREATE ROLE ${runtimeRole} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
            NOINHERIT NOREPLICATION NOBYPASSRLS;
        END IF;
        ALTER ROLE ${runtimeRole} PASSWORD '${runtimePassword}';
      END $$`);
    const schema = await pool.query<{ name: string }>('SELECT current_schema() AS name');
    const schemaName = schema.rows[0]!.name;
    await pool.query(`GRANT USAGE ON SCHEMA "${schemaName}" TO ${runtimeRole}`);
    await pool.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schemaName}" TO ${runtimeRole}`,
    );
    await pool.query(
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schemaName}" TO ${runtimeRole}`,
    );
    await pool.query(`REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM ${runtimeRole}`);

    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-midia-owner',
      email: 'midia-owner@example.test',
      displayName: 'Owner Mídia',
    });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-midia-other', 'midia-other@example.test', 'Owner Outro Tenant')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'midia-outro-tenant', 'Outro Tenant Mídia', true)
       ON CONFLICT (id) DO NOTHING`,
      [otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, 'auth-midia-other', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [otherTenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await configureWhatsAppIntegration(databaseUrl, {
      tenantId: otherTenantId,
      phoneNumberId: otherPhoneNumberId,
    });
    // Playbook publicado deixa a conversa pronta para o worker comercial pegar o job.
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(new URL(`../../../${playbookPath}`, import.meta.url), 'utf8'),
      sourceRefs: [playbookPath],
      publishedBy: 'test-operator',
    });

    appUrl = restrictedUrl(databaseUrl);
    app = await buildApp({
      databaseUrl: appUrl,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await pool.query(`DROP OWNED BY ${runtimeRole}`);
    await pool.query(`DROP ROLE IF EXISTS ${runtimeRole}`);
    await pool.end();
  });

  it('registra a foto do cliente com a mídia e acorda o worker comercial', async () => {
    const body = JSON.stringify(
      mediaPayload({
        phoneNumberId,
        from: '5513999990101',
        messageId: 'wamid.midia.foto',
        type: 'image',
        timestamp: '1725000001',
        media: {
          id: 'media-foto-1',
          mime_type: 'image/jpeg',
          sha256: 'sha-foto-1',
          caption: 'Segue o comprovante do Pix',
        },
      }),
    );

    for (let attempt = 0; attempt < 2; attempt += 1)
      expect((await postWebhook(app, body)).statusCode).toBe(200);

    const message = await pool.query<{
      message_type: string;
      text_body: string | null;
      tenant_id: string;
    }>(
      `SELECT message_type, text_body, tenant_id FROM messages
       WHERE external_message_id = 'wamid.midia.foto'`,
    );
    expect(message.rows).toEqual([
      {
        message_type: 'image',
        text_body: 'Segue o comprovante do Pix',
        tenant_id: tenantId,
      },
    ]);

    const media = await pool.query<{
      kind: string;
      mime_type: string;
      caption: string;
      external_media_id: string;
      storage_key: string;
      tenant_id: string;
    }>(
      `SELECT kind, mime_type, caption, external_media_id, storage_key, tenant_id
       FROM message_media WHERE external_media_id = 'media-foto-1'`,
    );
    expect(media.rows).toEqual([
      expect.objectContaining({
        kind: 'IMAGE',
        mime_type: 'image/jpeg',
        caption: 'Segue o comprovante do Pix',
        tenant_id: tenantId,
        storage_key: expect.stringContaining('wamid.midia.foto'),
      }),
    ]);

    const jobs = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.midia.foto'`,
      [tenantId],
    );
    expect(jobs.rows[0]!.count).toBe('1');
  });

  it('registra o PDF do cliente com nome do arquivo e legenda', async () => {
    const body = JSON.stringify(
      mediaPayload({
        phoneNumberId,
        from: '5513999990102',
        messageId: 'wamid.midia.documento',
        type: 'document',
        timestamp: '1725000002',
        media: {
          id: 'media-documento-1',
          mime_type: 'application/pdf',
          sha256: 'sha-documento-1',
          filename: 'comprovante-pix.pdf',
          caption: 'Comprovante em PDF',
        },
      }),
    );

    for (let attempt = 0; attempt < 2; attempt += 1)
      expect((await postWebhook(app, body)).statusCode).toBe(200);

    const media = await pool.query<{
      kind: string;
      mime_type: string;
      filename: string;
      caption: string;
      tenant_id: string;
    }>(
      `SELECT kind, mime_type, filename, caption, tenant_id FROM message_media
       WHERE external_media_id = 'media-documento-1'`,
    );
    expect(media.rows).toEqual([
      {
        kind: 'DOCUMENT',
        mime_type: 'application/pdf',
        filename: 'comprovante-pix.pdf',
        caption: 'Comprovante em PDF',
        tenant_id: tenantId,
      },
    ]);
    const message = await pool.query<{ message_type: string; text_body: string | null }>(
      `SELECT message_type, text_body FROM messages
       WHERE external_message_id = 'wamid.midia.documento'`,
    );
    expect(message.rows).toEqual([{ message_type: 'document', text_body: 'Comprovante em PDF' }]);
  });

  it('mantém a figurinha registrada, como já fazia, mesmo sem mídia baixável', async () => {
    const body = JSON.stringify(
      mediaPayload({
        phoneNumberId,
        from: '5513999990103',
        messageId: 'wamid.midia.figurinha',
        type: 'sticker',
        timestamp: '1725000003',
        media: { id: 'media-figurinha-1', mime_type: 'image/webp', animated: 'false' },
      }),
    );

    expect((await postWebhook(app, body)).statusCode).toBe(200);

    const persisted = await pool.query<{ message_type: string; media_count: string }>(
      `SELECT messages.message_type,
              (SELECT count(*)::text FROM message_media
               WHERE message_media.message_id = messages.id) AS media_count
       FROM messages WHERE external_message_id = 'wamid.midia.figurinha'`,
    );
    expect(persisted.rows).toEqual([{ message_type: 'sticker', media_count: '0' }]);
  });

  it('guarda a mídia no tenant do número que recebeu a mensagem', async () => {
    const otherBody = JSON.stringify(
      mediaPayload({
        phoneNumberId: otherPhoneNumberId,
        from: '5513999990104',
        messageId: 'wamid.midia.outro-tenant',
        type: 'image',
        timestamp: '1725000004',
        media: { id: 'media-outro-tenant-1', mime_type: 'image/png', caption: 'Outra empresa' },
      }),
    );

    expect((await postWebhook(app, otherBody)).statusCode).toBe(200);

    const media = await pool.query<{ tenant_id: string }>(
      'SELECT tenant_id FROM message_media WHERE external_media_id = $1',
      ['media-outro-tenant-1'],
    );
    expect(media.rows).toEqual([{ tenant_id: otherTenantId }]);

    const firstTenant = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM message_media
       WHERE tenant_id = $1 AND external_media_id = 'media-outro-tenant-1'`,
      [tenantId],
    );
    expect(firstTenant.rows[0]!.count).toBe('0');
  });
});
