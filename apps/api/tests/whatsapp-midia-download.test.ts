import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, migrate, publishPlaybookVersion } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createProductionMediaAdapters } from '../src/media-providers.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

const tenantId = '66666666-6666-4666-8666-666666666666';
const phoneNumberId = 'phone-midia-download';
const appSecret = 'meta-app-secret-midia-download';
const verifyToken = 'verify-token-midia-download';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const kapsoMediaBaseUrl = 'https://api.kapso.ai/meta/whatsapp/v24.0';

const { postWebhook } = webhookHelpers(appSecret);
const waitFor = createWaitFor(10_000);

const safeDecision: SalesTurnDecision = {
  reply_parts: ['Recebi a foto e já estou olhando'],
  intent: 'CONTEXTO_MULTIMODAL',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente enviou mídia'],
  classification_reason: 'A mídia acrescentou contexto comercial.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Continuar a descoberta usando apenas fatos seguros.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

function mediaPayload(input: {
  from: string;
  messageId: string;
  mediaId: string;
  type: 'image' | 'sticker';
  timestamp: string;
  caption?: string;
}) {
  const media: Record<string, string> = {
    id: input.mediaId,
    mime_type: input.type === 'image' ? 'image/jpeg' : 'image/webp',
  };
  if (input.caption) media.caption = input.caption;
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-midia-download',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5511555555555', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Comprovante' }, wa_id: input.from }],
              messages: [
                {
                  from: input.from,
                  id: input.messageId,
                  timestamp: input.timestamp,
                  type: input.type,
                  [input.type]: media,
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function testMediaAdapters(input: {
  stored: Array<{ key: string; bytes: Buffer }>;
  failWith?: Error;
}) {
  return {
    downloadWhatsAppMedia: async ({ mediaId }: { mediaId: string; phoneNumberId: string }) => {
      if (input.failWith) throw input.failWith;
      return { bytes: Buffer.from(`raw:${mediaId}`), mimeType: 'image/jpeg', sha256: 'sha-1' };
    },
    storeRawMedia: async (stored: { key: string; bytes: Buffer }) => {
      input.stored.push({ key: stored.key, bytes: stored.bytes });
    },
    deleteRawMedia: async () => {},
    transcribeAudio: async () => '',
    interpretMedia: async () => ({
      visibleFacts: ['Há um comprovante de teste na foto.'],
      inferredFacts: [],
      uncertainty: ['Não é possível verificar o pagamento pela foto.'],
      needsMoreEvidence: true,
      suggestedQuestions: [],
    }),
  };
}

/**
 * A Kapso devolve dois endereços na consulta de mídia. O `url` é o link da Meta,
 * que não aceita a chave do tenant; o `download_url` é o endereço autenticado da
 * própria Kapso. Baixar o `url` com a chave da Kapso deixa toda foto de cliente
 * em PENDING — é o que aconteceu com o comprovante do teste real de 01/12.
 */
describe('download da mídia do provedor', () => {
  it('baixa a foto de um número da Kapso pelo download_url autenticado', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const attachmentsUrl = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1';
    const kapsoDownloadUrl = 'https://media.kapso.ai/files/comprovante.png?token=abc';
    const adapters = createProductionMediaAdapters({
      metaAccessToken: 'meta-token',
      metaGraphApiVersion: 'v26.0',
      aiGatewayApiKey: 'gateway-key',
      aiGatewayBaseUrl: 'https://gateway.example.test',
      aiGatewayModel: 'model',
      transcriptionModel: 'transcription',
      objectStorageEndpoint: 'https://storage.example.test',
      objectStorageRegion: 'auto',
      objectStorageAccessKeyId: 'access-key',
      objectStorageSecretAccessKey: 'secret-key',
      objectStorageBucket: 'bucket',
      resolveTransport: async () => ({
        provider: 'kapso',
        baseUrl: kapsoMediaBaseUrl,
        headers: { 'X-API-Key': 'kapso-tenant-key' },
      }),
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>,
        });
        if (calls.length === 1)
          return new Response(
            JSON.stringify({
              messaging_product: 'whatsapp',
              id: 'media-comprovante',
              url: attachmentsUrl,
              download_url: kapsoDownloadUrl,
              mime_type: 'image/png',
              sha256: 'sha-provider',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        return new Response(Buffer.from('foto'), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': '4' },
        });
      },
    });

    const downloaded = await adapters.downloadWhatsAppMedia({
      mediaId: 'media-comprovante',
      phoneNumberId: 'phone-kapso',
    });

    expect(downloaded.mimeType).toBe('image/png');
    expect(downloaded.bytes.toString('utf8')).toBe('foto');
    expect(calls[0]!.url).toBe(
      `${kapsoMediaBaseUrl}/media-comprovante?phone_number_id=phone-kapso`,
    );
    expect(calls[1]!.url).toBe(kapsoDownloadUrl);
    expect(JSON.stringify(calls[1]!.headers)).not.toContain('kapso-tenant-key');
  });

  it('mantém o download da Meta pelo url da Graph API com o token do transporte', async () => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const adapters = createProductionMediaAdapters({
      metaAccessToken: 'meta-token',
      metaGraphApiVersion: 'v26.0',
      aiGatewayApiKey: 'gateway-key',
      aiGatewayBaseUrl: 'https://gateway.example.test',
      aiGatewayModel: 'model',
      transcriptionModel: 'transcription',
      objectStorageEndpoint: 'https://storage.example.test',
      objectStorageRegion: 'auto',
      objectStorageAccessKeyId: 'access-key',
      objectStorageSecretAccessKey: 'secret-key',
      objectStorageBucket: 'bucket',
      fetch: async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(input),
          headers: (init?.headers ?? {}) as Record<string, string>,
        });
        if (calls.length === 1)
          return new Response(
            JSON.stringify({
              url: 'https://lookaside.fbsbx.com/file.jpg',
              mime_type: 'image/jpeg',
              sha256: 'sha-meta',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        return new Response(Buffer.from('foto'), {
          status: 200,
          headers: { 'content-type': 'image/jpeg', 'content-length': '4' },
        });
      },
    });

    await adapters.downloadWhatsAppMedia({ mediaId: 'media-meta', phoneNumberId: 'phone-meta' });

    expect(calls[1]!.url).toBe('https://lookaside.fbsbx.com/file.jpg');
    expect(calls[1]!.headers).toMatchObject({ authorization: 'Bearer meta-token' });
  });
});

describeWithDatabase('mídia do cliente no caminho real do worker', () => {
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-midia-download', 'midia-download@example.test', 'Owner Mídia Download')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'midia-download', 'Tenant Mídia Download', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, 'auth-midia-download', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(new URL(`../../../${playbookPath}`, import.meta.url), 'utf8'),
      sourceRefs: [playbookPath],
      publishedBy: 'test-operator',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
  });

  async function startApp(mediaAdapters: ReturnType<typeof testMediaAdapters>) {
    return buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => safeDecision,
        sendWhatsAppText: async () => ({ messageId: `wamid.out.${Date.now()}` }),
      },
      mediaAdapters,
    });
  }

  async function mediaRow(externalMediaId: string) {
    const result = await pool.query<{
      storage_status: string;
      processing_status: string;
      storage_key: string;
      download_error: string | null;
      download_attempts: number;
    }>(
      `SELECT storage_status, processing_status, storage_key, download_error, download_attempts
       FROM message_media WHERE tenant_id = $1 AND external_media_id = $2`,
      [tenantId, externalMediaId],
    );
    return result.rows[0] ?? null;
  }

  it('deixa a foto do comprovante disponível no painel com o objeto gravado', async () => {
    const stored: Array<{ key: string; bytes: Buffer }> = [];
    const app = await startApp(testMediaAdapters({ stored }));

    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            from: '5513999900201',
            messageId: 'wamid.midia.disponivel',
            mediaId: 'media-disponivel-1',
            type: 'image',
            timestamp: '1733000001',
            caption: 'Segue o comprovante',
          }),
        )
      ).statusCode,
    ).toBe(200);

    await waitFor(
      async () => (await mediaRow('media-disponivel-1'))?.processing_status === 'PROCESSED',
    );
    const row = await mediaRow('media-disponivel-1');
    expect(row).toMatchObject({ storage_status: 'STORED', processing_status: 'PROCESSED' });
    expect(row!.storage_key).toContain('wamid.midia.disponivel');
    expect(stored.map((item) => item.key)).toContain(row!.storage_key);
    expect(stored[0]!.bytes.toString('utf8')).toBe('raw:media-disponivel-1');
    await app.close();
  });

  it('trata figurinha e foto na mesma conversa sem quebrar o download', async () => {
    const stored: Array<{ key: string; bytes: Buffer }> = [];
    const app = await startApp(testMediaAdapters({ stored }));
    const from = '5513999900202';

    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            from,
            messageId: 'wamid.midia.figurinha',
            mediaId: 'media-figurinha-1',
            type: 'sticker',
            timestamp: '1733000010',
          }),
        )
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            from,
            messageId: 'wamid.midia.foto',
            mediaId: 'media-foto-depois-da-figurinha',
            type: 'image',
            timestamp: '1733000011',
          }),
        )
      ).statusCode,
    ).toBe(200);

    const sticker = await pool.query<{ message_type: string; media_count: string }>(
      `SELECT messages.message_type,
              (SELECT count(*)::text FROM message_media WHERE message_media.message_id = messages.id)
                AS media_count
       FROM messages WHERE tenant_id = $1 AND external_message_id = 'wamid.midia.figurinha'`,
      [tenantId],
    );
    expect(sticker.rows).toEqual([{ message_type: 'sticker', media_count: '0' }]);

    await waitFor(
      async () => (await mediaRow('media-foto-depois-da-figurinha'))?.storage_status === 'STORED',
    );
    expect(await mediaRow('media-foto-depois-da-figurinha')).toMatchObject({
      storage_status: 'STORED',
    });
    await app.close();
  });

  it('marca a mídia como falha com motivo quando o provedor não entrega o arquivo', async () => {
    const app = await startApp(
      testMediaAdapters({
        stored: [],
        failWith: new Error('Meta media download failed with HTTP 401'),
      }),
    );

    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            from: '5513999900203',
            messageId: 'wamid.midia.falha',
            mediaId: 'media-falha-1',
            type: 'image',
            timestamp: '1733000020',
          }),
        )
      ).statusCode,
    ).toBe(200);

    await waitFor(async () => (await mediaRow('media-falha-1'))?.storage_status === 'FAILED');
    expect(await mediaRow('media-falha-1')).toMatchObject({
      storage_status: 'FAILED',
      processing_status: 'PENDING',
      download_attempts: 1,
    });
    expect((await mediaRow('media-falha-1'))!.download_error).toContain('HTTP 401');
    await app.close();
  });
});
