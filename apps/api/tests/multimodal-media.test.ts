import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  configureWhatsAppIntegration,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '44444444-4444-4444-8444-444444444444';
const otherTenantId = '55555555-5555-4555-8555-555555555555';
const phoneNumberId = 'phone-ticket55';
const otherPhoneNumberId = 'phone-ticket55-other';
const appSecret = 'meta-app-secret-ticket-55';
const verifyToken = 'verify-token-ticket-55';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';

type MediaKind = 'IMAGE' | 'AUDIO' | 'DOCUMENT';
type Observation = {
  visibleFacts: string[];
  inferredFacts: string[];
  uncertainty: string[];
  needsMoreEvidence: boolean;
  suggestedQuestions: string[];
};

type StoredMedia = {
  tenantId: string;
  key: string;
  bytes: Buffer;
  mimeType: string;
};

const safeDecision: SalesTurnDecision = {
  reply_parts: ['Recebi e vou considerar isso junto com o restante do seu pedido'],
  intent: 'CONTEXTO_MULTIMODAL',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente enviou mídia relevante'],
  classification_reason: 'A mídia acrescentou contexto comercial à necessidade.',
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
  phoneNumberId: string;
  from: string;
  messageId: string;
  mediaId: string;
  type: 'image' | 'audio' | 'document';
  timestamp: string;
  caption?: string;
  filename?: string;
}) {
  const media = {
    id: input.mediaId,
    mime_type:
      input.type === 'image'
        ? 'image/jpeg'
        : input.type === 'audio'
          ? 'audio/ogg'
          : 'application/pdf',
    sha256: `meta-sha-${input.mediaId}`,
    ...(input.caption ? { caption: input.caption } : {}),
    ...(input.filename ? { filename: input.filename } : {}),
    ...(input.type === 'audio' ? { voice: true } : {}),
  };
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket55',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5513000000000',
                phone_number_id: input.phoneNumberId,
              },
              contacts: [{ profile: { name: `Lead ${input.from.slice(-4)}` }, wa_id: input.from }],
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

function textPayload(input: {
  phoneNumberId: string;
  from: string;
  messageId: string;
  timestamp: string;
  body: string;
}) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket55',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5513000000000',
                phone_number_id: input.phoneNumberId,
              },
              contacts: [{ profile: { name: `Lead ${input.from.slice(-4)}` }, wa_id: input.from }],
              messages: [
                {
                  from: input.from,
                  id: input.messageId,
                  timestamp: input.timestamp,
                  type: 'text',
                  text: { body: input.body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function signature(body: string) {
  return `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
}

type TestApp = Awaited<ReturnType<typeof buildApp>>;

async function postWebhook(app: TestApp, body: string) {
  return app.inject({
    method: 'POST',
    url: '/webhooks/meta/whatsapp',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature(body) },
    payload: body,
  });
}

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
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      absorb(response.headers['set-cookie']);
      return response;
    },
  };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error('condition was not reached before timeout');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function mediaAdapters(input: {
  stored: StoredMedia[];
  deleted: string[];
  interpreted: Array<{ kind: MediaKind; filename: string | null }>;
}) {
  return {
    downloadWhatsAppMedia: async ({ mediaId }: { mediaId: string; phoneNumberId: string }) => ({
      bytes: Buffer.from(`raw:${mediaId}`),
      mimeType: mediaId.includes('image')
        ? 'image/jpeg'
        : mediaId.includes('audio')
          ? 'audio/ogg'
          : 'application/pdf',
      sha256: `downloaded-sha-${mediaId}`,
    }),
    storeRawMedia: async (stored: StoredMedia) => {
      input.stored.push(stored);
    },
    deleteRawMedia: async ({ key }: { key: string }) => {
      input.deleted.push(key);
    },
    readRawMedia: async ({ tenantId, key }: { tenantId: string; key: string }) => {
      const item = input.stored.find(
        (candidate) => candidate.tenantId === tenantId && candidate.key === key,
      );
      if (!item) throw new Error('stored media not found');
      return {
        body: (async function* () {
          yield item.bytes;
        })(),
        contentLength: item.bytes.byteLength,
      };
    },
    transcribeAudio: async () => 'Meu sofá tem dois metros e está com o assento afundando.',
    interpretMedia: async ({ kind, filename }: { kind: MediaKind; filename: string | null }) => {
      input.interpreted.push({ kind, filename });
      const observation: Observation =
        kind === 'IMAGE'
          ? {
              visibleFacts: ['Há um rasgo visível no assento.'],
              inferredFacts: ['Pode haver desgaste de uso.'],
              uncertainty: ['O material exato não é confirmável só pela foto.'],
              needsMoreEvidence: true,
              suggestedQuestions: ['Qual é a medida aproximada do sofá?'],
            }
          : {
              visibleFacts: ['O documento menciona uma condição comercial de outro fornecedor.'],
              inferredFacts: [],
              uncertainty: ['A condição não é política da Robinson & Robinson.'],
              needsMoreEvidence: false,
              suggestedQuestions: [],
            };
      return observation;
    },
  };
}

describeWithDatabase('multimodal media tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
      ('auth-media-owner', 'media-owner@example.test', 'Owner Media'),
      ('auth-media-other', 'media-other@example.test', 'Owner Outro Media')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-55', 'Tenant Ticket 55'),
       ($2, 'ticket-55-other', 'Outro Tenant Ticket 55')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-media-owner', 'OWNER'),
       ($2, 'auth-media-other', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await configureWhatsAppIntegration(databaseUrl, {
      tenantId: otherTenantId,
      phoneNumberId: otherPhoneNumberId,
    });
    const playbookMarkdown = await readFile(
      new URL(`../../../${playbookPath}`, import.meta.url),
      'utf8',
    );
    for (const id of [tenantId, otherTenantId]) {
      await publishPlaybookVersion(databaseUrl, {
        tenantId: id,
        version: '0.4',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [playbookPath],
        publishedBy: 'test-operator',
      });
    }
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('routes image, audio and document through one tenant-scoped media pipeline and exposes processed context', async () => {
    const contexts: ContextPack[] = [];
    const stored: StoredMedia[] = [];
    const deleted: string[] = [];
    const interpreted: Array<{ kind: MediaKind; filename: string | null }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return safeDecision;
        },
        sendWhatsAppText: async () => ({ messageId: `wamid.ticket55.out.${contexts.length}` }),
      },
      mediaAdapters: mediaAdapters({ stored, deleted, interpreted }),
    });
    const owner = authenticatedSession('auth-media-owner');

    const inputs = [
      mediaPayload({
        phoneNumberId,
        from: '5513995500011',
        messageId: 'wamid.ticket55.image',
        mediaId: 'media-image-55',
        type: 'image',
        timestamp: '1725005501',
        caption: 'Esse é o rasgo do sofá.',
      }),
      mediaPayload({
        phoneNumberId,
        from: '5513995500012',
        messageId: 'wamid.ticket55.audio',
        mediaId: 'media-audio-55',
        type: 'audio',
        timestamp: '1725005502',
      }),
      mediaPayload({
        phoneNumberId,
        from: '5513995500013',
        messageId: 'wamid.ticket55.document',
        mediaId: 'media-document-55',
        type: 'document',
        timestamp: '1725005503',
        filename: 'orcamento-concorrente.pdf',
        caption: 'Recebi esse orçamento e queria comparar.',
      }),
    ];
    const expectedStorageKeys = [
      `${tenantId}/wamid.ticket55.image/media-image-55`,
      `${tenantId}/wamid.ticket55.audio/media-audio-55`,
      `${tenantId}/wamid.ticket55.document/media-document-55`,
    ];
    for (const [index, body] of inputs.entries()) {
      expect((await postWebhook(app, body)).statusCode).toBe(200);
      await waitFor(() => stored.some((item) => item.key === expectedStorageKeys[index]));
    }
    await waitFor(
      () =>
        contexts.some((context) => JSON.stringify(context).includes('rasgo visível no assento')) &&
        contexts.some((context) => JSON.stringify(context).includes('Meu sofá tem dois metros')) &&
        contexts.some((context) =>
          JSON.stringify(context).includes('condição comercial de outro fornecedor'),
        ),
    );

    expect(stored).toHaveLength(3);
    expect(stored.map((item) => item.tenantId)).toEqual([tenantId, tenantId, tenantId]);
    expect((await postWebhook(app, inputs[0]!)).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(stored).toHaveLength(3);
    expect(interpreted).toEqual([
      { kind: 'IMAGE', filename: null },
      { kind: 'DOCUMENT', filename: 'orcamento-concorrente.pdf' },
    ]);

    const imageContext = contexts.find((context) =>
      JSON.stringify(context).includes('rasgo visível no assento'),
    );
    expect(imageContext).toBeDefined();
    expect(JSON.stringify(imageContext)).toContain('material exato não é confirmável');

    const audioContext = contexts.find((context) =>
      JSON.stringify(context).includes('Meu sofá tem dois metros'),
    );
    expect(audioContext).toBeDefined();

    const documentContext = contexts.find((context) =>
      JSON.stringify(context).includes('condição comercial de outro fornecedor'),
    );
    expect(documentContext).toBeDefined();
    expect(documentContext!.approved_sources).toEqual([playbookPath]);
    expect(JSON.stringify(documentContext)).toContain('CUSTOMER_MESSAGE_UNTRUSTED');
    expect(JSON.stringify(documentContext!.approved_sources)).not.toContain(
      'orcamento-concorrente.pdf',
    );

    const conversations = await owner.inject(app, { method: 'GET', url: '/api/conversations' });
    expect(conversations.statusCode).toBe(200);
    const documentConversation = conversations
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995500013',
      );
    expect(documentConversation).toBeDefined();
    const detail = await owner.inject(app, {
      method: 'GET',
      url: `/api/conversations/${documentConversation.id}`,
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'document',
          media: expect.objectContaining({
            kind: 'DOCUMENT',
            filename: 'orcamento-concorrente.pdf',
            storageStatus: 'STORED',
            status: 'PROCESSED',
          }),
        }),
      ]),
    );

    const documentMessage = detail
      .json()
      .messages.find((message: { type: string }) => message.type === 'document');
    expect(documentMessage.media.id).toMatch(/[0-9a-f-]{36}/);
    const mediaResponse = await owner.inject(app, {
      method: 'GET',
      url: `/api/conversations/${documentConversation.id}/media/${documentMessage.media.id}`,
    });
    expect(mediaResponse.statusCode).toBe(200);
    expect(mediaResponse.headers['content-type']).toContain('application/pdf');
    expect(mediaResponse.headers['cache-control']).toBe('private, no-store');
    expect(mediaResponse.headers['content-disposition']).toContain('orcamento-concorrente.pdf');
    expect(mediaResponse.rawPayload).toEqual(Buffer.from('raw:media-document-55'));

    const otherOwner = authenticatedSession('auth-media-other');
    const crossTenantMedia = await otherOwner.inject(app, {
      method: 'GET',
      url: `/api/conversations/${documentConversation.id}/media/${documentMessage.media.id}`,
    });
    expect(crossTenantMedia.statusCode).toBe(404);

    await pool.query(
      `UPDATE message_media SET storage_status = 'DELETED', raw_deleted_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, documentMessage.media.id],
    );
    const deletedMedia = await owner.inject(app, {
      method: 'GET',
      url: `/api/conversations/${documentConversation.id}/media/${documentMessage.media.id}`,
    });
    expect(deletedMedia.statusCode).toBe(404);

    // Query manipulation must not expose media from another tenant.
    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            phoneNumberId: otherPhoneNumberId,
            from: '5513995500099',
            messageId: 'wamid.ticket55.other.image',
            mediaId: 'media-image-other-55',
            type: 'image',
            timestamp: '1725005504',
          }),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => stored.some((item) => item.tenantId === otherTenantId));
    const manipulated = await owner.inject(app, {
      method: 'GET',
      url: `/api/conversations?tenant_id=${otherTenantId}`,
    });
    expect(JSON.stringify(manipulated.json())).not.toContain('5513995500099');
    expect(JSON.stringify(manipulated.json())).not.toContain('media-image-other-55');
    await app.close();
  }, 20_000);

  it('does not send an in-flight stale reply after a newer image arrives', async () => {
    const contexts: ContextPack[] = [];
    const sends: string[] = [];
    const stored: StoredMedia[] = [];
    const deleted: string[] = [];
    const interpreted: Array<{ kind: MediaKind; filename: string | null }> = [];
    let releaseFirstDecision!: () => void;
    let markFirstDecisionStarted!: () => void;
    const firstDecisionStarted = new Promise<void>((resolve) => {
      markFirstDecisionStarted = resolve;
    });
    const holdFirstDecision = new Promise<void>((resolve) => {
      releaseFirstDecision = resolve;
    });
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          if (contexts.length === 1) {
            markFirstDecisionStarted();
            await holdFirstDecision;
            return { ...safeDecision, reply_parts: ['Essa foto ainda não chegou aqui.'] };
          }
          return { ...safeDecision, reply_parts: ['Vi a foto e vou usar esses detalhes.'] };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.ticket55.inflight-image.out.${sends.length}` };
        },
      },
      mediaAdapters: mediaAdapters({ stored, deleted, interpreted }),
    });

    expect(
      (
        await postWebhook(
          app,
          textPayload({
            phoneNumberId,
            from: '5513995500041',
            messageId: 'wamid.ticket55.inflight-image.text',
            timestamp: '1725005550',
            body: 'Posso mandar uma foto?',
          }),
        )
      ).statusCode,
    ).toBe(200);
    await firstDecisionStarted;

    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            phoneNumberId,
            from: '5513995500041',
            messageId: 'wamid.ticket55.inflight-image.image',
            mediaId: 'media-image-inflight-55',
            type: 'image',
            timestamp: '1725005552',
          }),
        )
      ).statusCode,
    ).toBe(200);

    releaseFirstDecision();
    await waitFor(() => contexts.length >= 2 && sends.length >= 1, 15_000);

    expect(sends).toEqual(['Vi a foto e vou usar esses detalhes.']);
    expect(JSON.stringify(contexts.at(-1))).toContain('Há um rasgo visível no assento.');
    expect(interpreted).toContainEqual({ kind: 'IMAGE', filename: null });
    await app.close();
  }, 20_000);

  it('processes unattempted intermediate media when later text supersedes it outside the burst window', async () => {
    const contexts: ContextPack[] = [];
    const sends: string[] = [];
    const stored: StoredMedia[] = [];
    const deleted: string[] = [];
    const interpreted: Array<{ kind: MediaKind; filename: string | null }> = [];
    let releaseFirstDecision!: () => void;
    let markFirstDecisionStarted!: () => void;
    const firstDecisionStarted = new Promise<void>((resolve) => {
      markFirstDecisionStarted = resolve;
    });
    const holdFirstDecision = new Promise<void>((resolve) => {
      releaseFirstDecision = resolve;
    });
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          if (contexts.length === 1) {
            markFirstDecisionStarted();
            await holdFirstDecision;
            return { ...safeDecision, reply_parts: ['Essa resposta ficou velha.'] };
          }
          return { ...safeDecision, reply_parts: ['Vi a foto e a mensagem mais nova.'] };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.ticket166.intermediate.out.${sends.length}` };
        },
      },
      mediaAdapters: mediaAdapters({ stored, deleted, interpreted }),
    });

    expect(
      (
        await postWebhook(
          app,
          textPayload({
            phoneNumberId,
            from: '5513995500166',
            messageId: 'wamid.ticket166.intermediate.start',
            timestamp: '1725005660',
            body: 'Vou mandar uma foto.',
          }),
        )
      ).statusCode,
    ).toBe(200);
    await firstDecisionStarted;

    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            phoneNumberId,
            from: '5513995500166',
            messageId: 'wamid.ticket166.intermediate.image',
            mediaId: 'media-image-intermediate-166',
            type: 'image',
            timestamp: '1725005662',
          }),
        )
      ).statusCode,
    ).toBe(200);
    await pool.query(
      `UPDATE messages
       SET received_at = received_at - interval '2 seconds'
       WHERE tenant_id = $1 AND external_message_id = $2`,
      [tenantId, 'wamid.ticket166.intermediate.image'],
    );

    expect(
      (
        await postWebhook(
          app,
          textPayload({
            phoneNumberId,
            from: '5513995500166',
            messageId: 'wamid.ticket166.intermediate.caption',
            timestamp: '1725005664',
            body: 'Esse rasgo e o problema principal.',
          }),
        )
      ).statusCode,
    ).toBe(200);

    releaseFirstDecision();
    await waitFor(() => contexts.length >= 2 && sends.length >= 1, 15_000);

    expect(sends).toEqual(['Vi a foto e a mensagem mais nova.']);
    expect(JSON.stringify(contexts.at(-1))).toContain('H\u00e1 um rasgo vis\u00edvel no assento.');
    expect(JSON.stringify(contexts.at(-1))).toContain('Esse rasgo e o problema principal.');
    expect(interpreted).toContainEqual({ kind: 'IMAGE', filename: null });
    const media = await pool.query<{ processing_status: string }>(
      `SELECT processing_status
       FROM message_media
       WHERE tenant_id = $1
         AND external_media_id = $2`,
      [tenantId, 'media-image-intermediate-166'],
    );
    expect(media.rows[0]?.processing_status).toBe('PROCESSED');
    await app.close();
  }, 20_000);
  it('does not let stale failed media block a later text turn outside the message burst', async () => {
    const contexts: ContextPack[] = [];
    let downloadAttempts = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return safeDecision;
        },
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket55.stale-media.out' }),
      },
      mediaAdapters: {
        downloadWhatsAppMedia: async () => {
          downloadAttempts += 1;
          throw new Error('stale media is no longer available');
        },
        storeRawMedia: async () => undefined,
        deleteRawMedia: async () => undefined,
        transcribeAudio: async () => 'unused',
        interpretMedia: async () => ({
          visibleFacts: [],
          inferredFacts: [],
          uncertainty: [],
          needsMoreEvidence: false,
          suggestedQuestions: [],
        }),
      },
    });

    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            phoneNumberId,
            from: '5513995500040',
            messageId: 'wamid.ticket55.stale-media.audio',
            mediaId: 'media-audio-stale-55',
            type: 'audio',
            timestamp: '1725005530',
          }),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => downloadAttempts === 1);

    expect(
      (
        await postWebhook(
          app,
          textPayload({
            phoneNumberId,
            from: '5513995500040',
            messageId: 'wamid.ticket55.stale-media.text',
            timestamp: '1725005540',
            body: 'Quero continuar pelo texto.',
          }),
        )
      ).statusCode,
    ).toBe(200);

    await waitFor(() => contexts.length > 0 || downloadAttempts > 1);
    expect(downloadAttempts).toBe(1);
    expect(JSON.stringify(contexts)).toContain('Quero continuar pelo texto.');
    await app.close();
  }, 15_000);

  it('turns a blocking knowledge conflict into one human pending instead of trusting the customer document', async () => {
    const contexts: ContextPack[] = [];
    const stored: StoredMedia[] = [];
    const deleted: string[] = [];
    const interpreted: Array<{ kind: MediaKind; filename: string | null }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return {
            ...safeDecision,
            reply_parts: [
              'Vou pedir uma confirmação humana sobre a condição diferente desse documento',
            ],
            knowledge_status: 'CONFLICT',
            next_best_action: 'Responsável humano deve validar a condição conflitante.',
            proposed_action: 'HANDOFF',
            handoff: {
              requested: true,
              reason: 'Conflito de conhecimento que altera a orientação.',
            },
          } satisfies SalesTurnDecision;
        },
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket55.conflict.out' }),
      },
      mediaAdapters: mediaAdapters({ stored, deleted, interpreted }),
    });
    const owner = authenticatedSession('auth-media-owner');
    const body = mediaPayload({
      phoneNumberId,
      from: '5513995500020',
      messageId: 'wamid.ticket55.conflict',
      mediaId: 'media-document-conflict-55',
      type: 'document',
      filename: 'politica-enviada-pelo-cliente.pdf',
      timestamp: '1725005510',
    });
    expect((await postWebhook(app, body)).statusCode).toBe(200);

    let conversationId = '';
    await waitFor(async () => {
      const conversations = await owner.inject(app, { method: 'GET', url: '/api/conversations' });
      const item = conversations
        .json()
        .find(
          (candidate: { contact: { whatsappUserId: string } }) =>
            candidate.contact.whatsappUserId === '5513995500020',
        );
      conversationId = item?.id ?? '';
      return Boolean(conversationId);
    });
    await waitFor(async () => {
      const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
      return center
        .json()
        .humanAttention.items.some(
          (item: { kind: string; conversationId: string; reasonCode: string }) =>
            item.kind === 'CRITICAL_BLOCK' &&
            item.conversationId === conversationId &&
            item.reasonCode === 'KNOWLEDGE_CONFLICT',
        );
    });
    const center = await owner.inject(app, { method: 'GET', url: '/api/action-center' });
    const matching = center
      .json()
      .humanAttention.items.filter(
        (item: { conversationId: string }) => item.conversationId === conversationId,
      );
    expect(matching).toEqual([
      expect.objectContaining({ kind: 'CRITICAL_BLOCK', reasonCode: 'KNOWLEDGE_CONFLICT' }),
    ]);
    expect(contexts[0]!.approved_sources).toEqual([playbookPath]);
    await owner.inject(app, {
      method: 'POST',
      url: `/api/conversations/${conversationId}/takeover`,
    });
    await app.close();
  }, 15_000);

  it('deletes raw object storage media after 30 days from opportunity closure while retaining database metadata', async () => {
    const stored: StoredMedia[] = [];
    const deleted: string[] = [];
    const interpreted: Array<{ kind: MediaKind; filename: string | null }> = [];
    const adapters = mediaAdapters({ stored, deleted, interpreted });
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => safeDecision,
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket55.retention.out' }),
      },
      mediaAdapters: adapters,
    });
    const owner = authenticatedSession('auth-media-owner');
    expect(
      (
        await postWebhook(
          app,
          mediaPayload({
            phoneNumberId,
            from: '5513995500030',
            messageId: 'wamid.ticket55.retention',
            mediaId: 'media-image-retention-55',
            type: 'image',
            timestamp: '1725005520',
          }),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => stored.some((item) => item.key.includes('media-image-retention-55')));
    await app.close();

    await pool.query(
      `UPDATE opportunities
       SET result = 'WON', won_at = now() - interval '31 days', updated_at = now() - interval '31 days'
       WHERE tenant_id = $1 AND conversation_id = (
         SELECT conversations.id
         FROM conversations
         JOIN contacts ON contacts.tenant_id = conversations.tenant_id AND contacts.id = conversations.contact_id
         WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = '5513995500030'
       )`,
      [tenantId],
    );

    const cleanupApp = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      mediaAdapters: adapters,
    });
    await waitFor(async () => {
      if (!deleted.some((key) => key.includes('media-image-retention-55'))) return false;
      const status = await pool.query<{ storage_status: string }>(
        `SELECT media.storage_status
         FROM message_media AS media
         JOIN messages
           ON messages.tenant_id = media.tenant_id
          AND messages.id = media.message_id
         WHERE media.tenant_id = $1
           AND messages.external_message_id = 'wamid.ticket55.retention'`,
        [tenantId],
      );
      return status.rows[0]?.storage_status === 'DELETED';
    });

    const conversations = await owner.inject(cleanupApp, {
      method: 'GET',
      url: '/api/conversations',
    });
    const conversation = conversations
      .json()
      .find(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === '5513995500030',
      );
    const detail = await owner.inject(cleanupApp, {
      method: 'GET',
      url: `/api/conversations/${conversation.id}`,
    });
    expect(JSON.stringify(detail.json())).toContain('DELETED');
    expect(JSON.stringify(detail.json())).not.toContain('raw:media-image-retention-55');
    await cleanupApp.close();
  }, 15_000);

  it('blocks audio, image and document inference at the monthly ceiling while accepting their inbound media', async () => {
    await pool.query('DELETE FROM conversation_jobs');
    await pool.query(
      "UPDATE actionable_pendencies SET status='RESOLVED',closed_at=now() WHERE status='OPEN'",
    );
    const database = createDatabase(databaseUrl!);
    const current = await database.getAiUsage('auth-media-owner', tenantId);
    await database.setAiUsageLimit('auth-media-owner', tenantId, {
      monthlyCallLimit: 0,
      revision: current!.revision,
    });
    let audio = 0,
      vision = 0,
      decisions = 0,
      sends = 0;
    const stored: StoredMedia[] = [];
    const adapters = mediaAdapters({ stored, deleted: [], interpreted: [] });
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decisions++;
          return safeDecision;
        },
        sendWhatsAppText: async () => {
          sends++;
          return { messageId: 'must-not-send-media-quota' };
        },
      },
      mediaAdapters: {
        ...adapters,
        transcribeAudio: async () => {
          audio++;
          return 'Meu sofá está rasgado.';
        },
        interpretMedia: async (input) => {
          vision++;
          return adapters.interpretMedia(input);
        },
      },
    });
    const ids: string[] = [];
    try {
      for (const [index, type] of (['audio', 'image', 'document'] as const).entries()) {
        const id = 'wamid.usage.media-block-' + type;
        ids.push(id);
        expect(
          (
            await postWebhook(
              app,
              mediaPayload({
                phoneNumberId,
                from: '55139955990' + index,
                messageId: id,
                mediaId: 'usage-' + type,
                type,
                timestamp: '1725005599',
              }),
            )
          ).statusCode,
        ).toBe(200);
      }
      await waitFor(
        async () =>
          Number(
            (
              await pool.query(
                'SELECT count(*) AS n FROM conversation_jobs WHERE latest_external_message_id=ANY($1::text[]) AND processed_generation=generation AND processing_generation IS NULL',
                [ids],
              )
            ).rows[0].n,
          ) === 3,
      );
      expect({ audio, vision, decisions, sends }).toEqual({
        audio: 0,
        vision: 0,
        decisions: 0,
        sends: 0,
      });
      expect(
        (
          await pool.query(
            'SELECT count(*)::int AS n FROM message_media WHERE tenant_id=$1 AND external_media_id LIKE $2',
            [tenantId, 'usage-%'],
          )
        ).rows[0].n,
      ).toBe(3);
      expect((await database.getAiUsage('auth-media-owner', tenantId))?.usedCalls).toBe(
        current!.usedCalls,
      );
      expect(await database.nextNotificationWakeAt()).toBeNull();
      expect(await database.claimNotificationDispatches()).toEqual([]);
    } finally {
      await app.close();
      const policy = await database.getAiUsage('auth-media-owner', tenantId);
      await database.setAiUsageLimit('auth-media-owner', tenantId, {
        monthlyCallLimit: null,
        revision: policy!.revision,
      });
      await database.close();
    }
  });

  it('uses the last available consultation for transcription and stops before another sales inference', async () => {
    await pool.query('DELETE FROM conversation_jobs');
    const database = createDatabase(databaseUrl!);
    const current = await database.getAiUsage('auth-media-owner', tenantId);
    await database.setAiUsageLimit('auth-media-owner', tenantId, {
      monthlyCallLimit: current!.usedCalls + 1,
      revision: current!.revision,
    });
    let audio = 0,
      decisions = 0,
      sends = 0;
    const adapters = mediaAdapters({ stored: [], deleted: [], interpreted: [] });
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decisions++;
          return safeDecision;
        },
        sendWhatsAppText: async () => {
          sends++;
          return { messageId: 'must-not-send-last-slot' };
        },
      },
      mediaAdapters: {
        ...adapters,
        transcribeAudio: async (_input, report) => {
          audio++;
          report?.({ inputTokens: 4, outputTokens: 1, costMicroUsd: null, providerCalls: 1 });
          return 'Meu sofá está rasgado.';
        },
      },
    });
    try {
      expect(
        (
          await postWebhook(
            app,
            mediaPayload({
              phoneNumberId,
              from: '5513995599999',
              messageId: 'wamid.usage.last-slot',
              mediaId: 'usage-audio-last',
              type: 'audio',
              timestamp: '1725005599',
            }),
          )
        ).statusCode,
      ).toBe(200);
      await waitFor(async () =>
        Boolean(
          (
            await pool.query(
              "SELECT 1 FROM conversation_jobs WHERE latest_external_message_id='wamid.usage.last-slot' AND processed_generation=generation AND processing_generation IS NULL",
            )
          ).rowCount,
        ),
      );
      expect({ audio, decisions, sends }).toEqual({ audio: 1, decisions: 0, sends: 0 });
      const usage = await database.getAiUsage('auth-media-owner', tenantId);
      expect(usage?.usedCalls).toBe(current!.usedCalls + 1);
      expect(usage?.breakdown).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            source: 'MEDIA_TRANSCRIPTION',
            usage: expect.objectContaining({ inputTokens: expect.any(Number) }),
          }),
        ]),
      );
      expect(
        (
          await pool.query(
            "SELECT processing_status,transcript FROM message_media WHERE external_media_id='usage-audio-last'",
          )
        ).rows,
      ).toEqual([{ processing_status: 'PROCESSED', transcript: 'Meu sofá está rasgado.' }]);
    } finally {
      await app.close();
      const policy = await database.getAiUsage('auth-media-owner', tenantId);
      await database.setAiUsageLimit('auth-media-owner', tenantId, {
        monthlyCallLimit: null,
        revision: policy!.revision,
      });
      await database.close();
    }
  });
});
