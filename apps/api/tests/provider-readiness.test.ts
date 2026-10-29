import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  parseInviteEmailEnv,
  parseNotificationEnv,
  parseSalesProviderEnv,
  useAgenticSalesRuntime,
} from '../src/config/env.js';
import { createProductionMediaAdapters } from '../src/media-providers.js';
import { createMetaNotificationAdapter } from '../src/notifications/meta.js';
import { createResendInvitationEmailAdapter } from '../src/invitations/resend.js';
import {
  createMetaWhatsAppReplyButtonsSender,
  createMetaWhatsAppSender,
} from '../src/sales/meta.js';

const baseProviderEnv = {
  AI_GATEWAY_API_KEY: 'test-gateway-key',
  META_WHATSAPP_ACCESS_TOKEN: 'test-meta-token',
  META_GRAPH_API_VERSION: 'v26.0',
  META_WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  META_NOTIFICATION_TEMPLATE_NAME: 'pulso_internal_action_required',
  META_NOTIFICATION_TENANT_ID: '00000000-0000-0000-0000-000000000001',
  META_NOTIFICATION_RECIPIENTS_JSON: JSON.stringify({ 'auth-owner': '+5511999999999' }),
  OBJECT_STORAGE_ACCESS_KEY_ID: 'b2-access',
  OBJECT_STORAGE_SECRET_ACCESS_KEY: 'b2-secret',
  OBJECT_STORAGE_BUCKET: 'pulso-controlled-media',
  OBJECT_STORAGE_REGION: 'us-west-004',
  OBJECT_STORAGE_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
};

describe('paid-provider readiness', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps Resend optional but rejects a half-configured invitation email provider', () => {
    expect(parseInviteEmailEnv({})).toBeNull();
    expect(() => parseInviteEmailEnv({ RESEND_API_KEY: 'test-key' })).toThrow();
    expect(
      parseInviteEmailEnv({
        RESEND_API_KEY: 'test-key',
        RESEND_FROM: 'Pulso <convites@example.test>',
      }),
    ).toEqual({
      RESEND_API_KEY: 'test-key',
      RESEND_FROM: 'Pulso <convites@example.test>',
    });
  });

  it('sends invitation email through Resend with native fetch only', async () => {
    let body: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (_url: string | URL | Request, request?: RequestInit) => {
      body = JSON.parse(String(request?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: 'email-1' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const adapter = createResendInvitationEmailAdapter({
      apiKey: 'secret-resend-key',
      from: 'Pulso <convites@example.test>',
    });
    await adapter.sendInvitation({
      to: 'owner@example.test',
      url: 'https://panel.example.test/#invite=opaque-token',
      tenantName: 'Cliente Novo',
      role: 'OWNER',
      expiresAt: new Date('2026-09-08T12:00:00Z'),
      text: 'Convite seguro',
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(body).toMatchObject({
      from: 'Pulso <convites@example.test>',
      to: ['owner@example.test'],
      subject: 'Convite para acessar Cliente Novo na Pulso',
      text: 'Convite seguro',
    });
    const html = String((body as Record<string, unknown> | null)?.html ?? '');
    expect(html).toContain('Você foi convidado para a Pulso');
    expect(html).toContain('Cliente Novo');
    expect(html).toContain('https://panel.example.test/#invite=opaque-token');
    expect(html).toContain('Acessar painel');
  });

  it('escapes tenant content before rendering the invitation HTML', async () => {
    let body: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, request?: RequestInit) => {
        body = JSON.parse(String(request?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: 'email-2' }), { status: 200 });
      }),
    );
    const adapter = createResendInvitationEmailAdapter({
      apiKey: 'secret-resend-key',
      from: 'Pulso <convites@example.test>',
    });

    await adapter.sendInvitation({
      to: 'owner@example.test',
      url: 'https://panel.example.test/#invite=opaque-token',
      tenantName: 'Cliente <Novo> & Filhos',
      role: 'OWNER',
      expiresAt: new Date('2026-09-08T12:00:00Z'),
      text: 'Convite seguro',
    });

    const html = String((body as Record<string, unknown> | null)?.html ?? '');
    expect(html).toContain('Cliente &lt;Novo&gt; &amp; Filhos');
    expect(html).not.toContain('Cliente <Novo> & Filhos');
  });

  it('uses the approved Luna default and normalizes internal notification recipients', () => {
    const parsed = parseSalesProviderEnv(baseProviderEnv);

    expect(parsed.AI_GATEWAY_BASE_URL).toBe('https://ai-gateway.vercel.sh/v1');
    expect(parsed.AI_GATEWAY_MODEL).toBe('openai/gpt-5.6-luna');
    expect(parsed.AI_GATEWAY_TRANSCRIPTION_MODEL).toBe('google/gemini-3.5-transcribe');
    expect(
      parseSalesProviderEnv({
        ...baseProviderEnv,
        SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON: JSON.stringify(['+5513991111111']),
      }).SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON,
    ).toEqual(['5513991111111']);

    expect(
      parseNotificationEnv({
        META_NOTIFICATION_TENANT_ID: '00000000-0000-0000-0000-000000000001',
        META_NOTIFICATION_TEMPLATE_NAME: 'pulso_internal_action_required',
        META_NOTIFICATION_RECIPIENTS_JSON: JSON.stringify({ 'auth-owner': '+5511999999999' }),
      }),
    ).toEqual({
      META_NOTIFICATION_TENANT_ID: '00000000-0000-0000-0000-000000000001',
      META_NOTIFICATION_TEMPLATE_NAME: 'pulso_internal_action_required',
      META_NOTIFICATION_TEMPLATE_LANGUAGE: 'pt_BR',
      META_NOTIFICATION_RECIPIENTS_JSON: { 'auth-owner': '5511999999999' },
    });
  });

  it('limits fresh first-contact test mode to the controlled WhatsApp allowlist', () => {
    const since = '2026-09-23T13:00:00.000Z';

    expect(() =>
      parseSalesProviderEnv({
        ...baseProviderEnv,
        SALES_TEST_FIRST_CONTACT_SINCE: since,
      }),
    ).toThrow(/first-contact test mode requires/i);

    expect(
      parseSalesProviderEnv({
        ...baseProviderEnv,
        SALES_TEST_ALLOWED_WHATSAPP_USER_IDS_JSON: JSON.stringify(['+5513991111111']),
        SALES_TEST_FIRST_CONTACT_SINCE: since,
      }).SALES_TEST_FIRST_CONTACT_SINCE,
    ).toEqual(new Date(since));
  });

  it('requires a separate explicit opt-in before the agentic runtime can spend credits', () => {
    expect(useAgenticSalesRuntime('legacy')).toBe(false);
    expect(useAgenticSalesRuntime('eve')).toBe(false);
    expect(useAgenticSalesRuntime('eve', '1')).toBe(true);
  });

  it('keeps direct mode as the default and requires Eve credentials only after explicit agentic opt-in', () => {
    expect(parseSalesProviderEnv(baseProviderEnv)).toMatchObject({
      SALES_AGENT_RUNTIME: 'legacy',
      ALLOW_AGENTIC_SALES_RUNTIME: '0',
    });

    expect(
      parseSalesProviderEnv({
        ...baseProviderEnv,
        SALES_AGENT_RUNTIME: 'eve',
      }),
    ).toMatchObject({
      SALES_AGENT_RUNTIME: 'eve',
      ALLOW_AGENTIC_SALES_RUNTIME: '0',
    });

    expect(() =>
      parseSalesProviderEnv({
        ...baseProviderEnv,
        SALES_AGENT_RUNTIME: 'eve',
        ALLOW_AGENTIC_SALES_RUNTIME: '1',
      }),
    ).toThrow();

    expect(
      parseSalesProviderEnv({
        ...baseProviderEnv,
        SALES_AGENT_RUNTIME: 'eve',
        ALLOW_AGENTIC_SALES_RUNTIME: '1',
        EVE_AGENT_BASIC_PASSWORD: 'controlled-eve-secret',
      }),
    ).toMatchObject({
      SALES_AGENT_RUNTIME: 'eve',
      ALLOW_AGENTIC_SALES_RUNTIME: '1',
      EVE_AGENT_URL: 'http://127.0.0.1:3002',
      EVE_AGENT_BASIC_USERNAME: 'pulso-api',
      EVE_AGENT_BASIC_PASSWORD: 'controlled-eve-secret',
    });
  });

  it('accepts private S3-compatible object storage configuration before smoke', () => {
    const parsed = parseSalesProviderEnv(baseProviderEnv);

    expect(parsed.OBJECT_STORAGE_ENDPOINT).toBe('https://s3.us-west-004.backblazeb2.com');
    expect(parsed.OBJECT_STORAGE_REGION).toBe('us-west-004');
    expect(parsed.OBJECT_STORAGE_BUCKET).toBe('pulso-controlled-media');
  });

  it('rejects object storage endpoints without HTTPS before smoke', () => {
    expect(() =>
      parseSalesProviderEnv({
        ...baseProviderEnv,
        OBJECT_STORAGE_ENDPOINT: 'http://s3.us-west-004.backblazeb2.com',
      }),
    ).toThrow();
  });

  it('initializes the production media adapter with S3-compatible object storage', () => {
    const adapters = createProductionMediaAdapters({
      metaAccessToken: 'test-meta-token',
      metaGraphApiVersion: 'v26.0',
      aiGatewayApiKey: 'test-gateway-key',
      aiGatewayBaseUrl: 'https://ai-gateway.vercel.sh/v1',
      aiGatewayModel: 'openai/gpt-5.6-luna',
      transcriptionModel: 'openai/gpt-4o-mini-transcribe',
      objectStorageAccessKeyId: 'b2-access',
      objectStorageSecretAccessKey: 'b2-secret',
      objectStorageBucket: 'pulso-controlled-media',
      objectStorageRegion: 'us-west-004',
      objectStorageEndpoint: 'https://s3.us-west-004.backblazeb2.com',
    });

    expect(adapters.storeRawMedia).toBeTypeOf('function');
    expect(adapters.readRawMedia).toBeTypeOf('function');
    expect(adapters.deleteRawMedia).toBeTypeOf('function');
  });

  it('keeps external Meta notifications optional for conversation-only smoke but rejects half configuration', () => {
    expect(parseNotificationEnv({})).toBeNull();
    expect(() =>
      parseNotificationEnv({ META_NOTIFICATION_TEMPLATE_NAME: 'pulso_internal_action_required' }),
    ).toThrow();
  });

  it('stops a chunked WhatsApp media download as soon as the MIME limit is exceeded', async () => {
    let fetchCount = 0;
    let chunkReads = 0;
    let cancelled = false;
    const chunk = new Uint8Array(3 * 1024 * 1024);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        fetchCount += 1;
        if (fetchCount === 1) {
          return new Response(
            JSON.stringify({
              url: 'https://media.example.test/oversized',
              mime_type: 'image/jpeg',
              sha256: 'sha-test',
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          new ReadableStream<Uint8Array>({
            pull(controller) {
              chunkReads += 1;
              if (chunkReads <= 3) controller.enqueue(chunk);
              else controller.close();
            },
            cancel() {
              cancelled = true;
            },
          }),
          { status: 200 },
        );
      }),
    );

    const adapters = createProductionMediaAdapters({
      metaAccessToken: 'test-meta-token',
      metaGraphApiVersion: 'v26.0',
      aiGatewayApiKey: 'test-gateway-key',
      aiGatewayBaseUrl: 'https://ai-gateway.vercel.sh/v1',
      aiGatewayModel: 'openai/gpt-5.6-luna',
      transcriptionModel: 'google/gemini-3.5-transcribe',
      objectStorageAccessKeyId: 'b2-access',
      objectStorageSecretAccessKey: 'b2-secret',
      objectStorageBucket: 'pulso-controlled-media',
      objectStorageRegion: 'us-west-004',
      objectStorageEndpoint: 'https://s3.us-west-004.backblazeb2.com',
    });

    await expect(
      adapters.downloadWhatsAppMedia({ mediaId: 'media-oversized', phoneNumberId: 'phone-1' }),
    ).rejects.toThrow('WhatsApp media exceeds the supported size limit');
    expect(chunkReads).toBeLessThan(4);
    expect(cancelled).toBe(true);
  });

  it('transcribes audio through the Vercel AI Gateway endpoint without the OpenAI audio route', async () => {
    let requestedUrl: string | URL | Request | null = null;
    let requestedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (url: string | URL | Request, request?: RequestInit) => {
      requestedUrl = url;
      requestedInit = request;
      return new Response(
        JSON.stringify({ text: 'áudio de teste', segments: [], language: 'pt' }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapters = createProductionMediaAdapters({
      metaAccessToken: 'test-meta-token',
      metaGraphApiVersion: 'v26.0',
      aiGatewayApiKey: 'test-gateway-key',
      aiGatewayBaseUrl: 'https://ai-gateway.vercel.sh/v1',
      aiGatewayModel: 'openai/gpt-5.6-luna',
      transcriptionModel: 'openai/gpt-4o-mini-transcribe',
      objectStorageAccessKeyId: 'b2-access',
      objectStorageSecretAccessKey: 'b2-secret',
      objectStorageBucket: 'pulso-controlled-media',
      objectStorageRegion: 'us-west-004',
      objectStorageEndpoint: 'https://s3.us-west-004.backblazeb2.com',
    });

    await expect(
      adapters.transcribeAudio({
        bytes: Buffer.from('voice-note'),
        mimeType: 'audio/ogg',
        filename: 'voice-note.ogg',
      }),
    ).resolves.toBe('áudio de teste');
    expect(String(requestedUrl)).toBe('https://ai-gateway.vercel.sh/v4/ai/transcription-model');
    expect(requestedInit?.headers).toMatchObject({
      Authorization: 'Bearer test-gateway-key',
      'ai-model-id': 'openai/gpt-4o-mini-transcribe',
      'ai-gateway-protocol-version': '0.0.1',
      'ai-gateway-auth-method': 'api-key',
      'ai-transcription-model-specification-version': '4',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(requestedInit?.body))).toEqual({
      audio: Buffer.from('voice-note').toString('base64'),
      mediaType: 'audio/ogg',
    });
    expect(requestedInit?.signal).toBeInstanceOf(AbortSignal);
    expect(requestedInit?.signal?.aborted).toBe(false);
  });

  it('keeps transcription errors useful without persisting provider payloads or credentials', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: {
                type: 'invalid_request',
                message: 'Speech beta is not enabled for this team',
              },
              audio: 'c2Vuc2l0aXZlLWF1ZGlvLWJhc2U2NA==',
              authorization: 'Bearer secret-provider-token',
            }),
            { status: 400, headers: { 'content-type': 'application/json' } },
          ),
      ),
    );

    const adapters = createProductionMediaAdapters({
      metaAccessToken: 'test-meta-token',
      metaGraphApiVersion: 'v26.0',
      aiGatewayApiKey: 'test-gateway-key',
      aiGatewayBaseUrl: 'https://ai-gateway.vercel.sh/v1',
      aiGatewayModel: 'openai/gpt-5.6-luna',
      transcriptionModel: 'google/gemini-3.5-transcribe',
      objectStorageAccessKeyId: 'b2-access',
      objectStorageSecretAccessKey: 'b2-secret',
      objectStorageBucket: 'pulso-controlled-media',
      objectStorageRegion: 'us-west-004',
      objectStorageEndpoint: 'https://s3.us-west-004.backblazeb2.com',
    });

    const error = await adapters
      .transcribeAudio({
        bytes: Buffer.from('voice-note'),
        mimeType: 'audio/ogg',
        filename: 'voice-note.ogg',
      })
      .catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'AI Gateway transcription failed with HTTP 400: invalid_request: Speech beta is not enabled for this team',
    );
    expect((error as Error).message).not.toContain('c2Vuc2l0aXZl');
    expect((error as Error).message).not.toContain('secret-provider-token');
    expect((error as Error).message.length).toBeLessThan(240);
  });

  it('enables link preview only for WhatsApp text messages that contain a URL', async () => {
    const payloads: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, request?: RequestInit) => {
      payloads.push(JSON.parse(String(request?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ messages: [{ id: `wamid.text.${payloads.length}` }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const sender = createMetaWhatsAppSender({
      accessToken: 'secret-token',
      graphApiVersion: 'v26.0',
    });
    await sender({
      phoneNumberId: '1234567890',
      to: '5511999999999',
      body: 'https://pulso-ewb.pages.dev/',
    });
    await sender({
      phoneNumberId: '1234567890',
      to: '5511999999999',
      body: 'Me fala a principal dor do seu atendimento.',
    });

    expect(payloads[0]).toMatchObject({
      type: 'text',
      text: { body: 'https://pulso-ewb.pages.dev/', preview_url: true },
    });
    expect(payloads[1]).toMatchObject({
      type: 'text',
      text: { body: 'Me fala a principal dor do seu atendimento.', preview_url: false },
    });
    const metaSignal = fetchMock.mock.calls[0]?.[1]?.signal;
    expect(metaSignal).toBeInstanceOf(AbortSignal);
    expect(metaSignal?.aborted).toBe(false);
  });

  it('sends WhatsApp reply buttons with stable ids and visible titles', async () => {
    let requestedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (_url: string | URL | Request, request?: RequestInit) => {
      requestedInit = request;
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.entry.buttons' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const sender = createMetaWhatsAppReplyButtonsSender({
      accessToken: 'secret-token',
      graphApiVersion: 'v26.0',
    });
    await sender({
      phoneNumberId: '1234567890',
      to: '5511999999999',
      body: 'Escolha uma opção',
      buttons: [
        { id: 'HIRE', title: 'Quero contratar' },
        { id: 'HOW_IT_WORKS', title: 'Ver como funciona' },
        { id: 'QUESTIONS', title: 'Tirar dúvidas' },
      ],
    });

    expect(JSON.parse(requestedInit!.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '5511999999999',
      type: 'interactive',
      interactive: {
        type: 'button',
        body: { text: 'Escolha uma opção' },
        action: {
          buttons: [
            { type: 'reply', reply: { id: 'HIRE', title: 'Quero contratar' } },
            { type: 'reply', reply: { id: 'HOW_IT_WORKS', title: 'Ver como funciona' } },
            { type: 'reply', reply: { id: 'QUESTIONS', title: 'Tirar dúvidas' } },
          ],
        },
      },
    });
  });

  it('rejects an empty external notification recipient map before smoke', () => {
    expect(() =>
      parseNotificationEnv({
        META_NOTIFICATION_TEMPLATE_NAME: 'pulso_internal_action_required',
        META_NOTIFICATION_RECIPIENTS_JSON: '{}',
      }),
    ).toThrow();
  });

  it('sends a minimal utility template to the configured authorized recipient', async () => {
    let requestedUrl: string | URL | Request | null = null;
    let requestedInit: RequestInit | undefined;
    const fetchMock = vi.fn(async (url: string | URL | Request, request?: RequestInit) => {
      requestedUrl = url;
      requestedInit = request;
      return new Response(JSON.stringify({ messages: [{ id: 'wamid.notification.1' }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const adapter = createMetaNotificationAdapter({
      tenantId: '00000000-0000-0000-0000-000000000001',
      accessToken: 'secret-token',
      graphApiVersion: 'v26.0',
      phoneNumberId: '1234567890',
      templateName: 'pulso_internal_action_required',
      templateLanguage: 'pt_BR',
      recipients: { 'auth-owner': '5511999999999' },
    });

    await adapter.send({
      recipientAuthSubject: 'auth-owner',
      tenantId: '00000000-0000-0000-0000-000000000001',
      kind: 'PAYMENT_VERIFICATION',
      pendencyId: '00000000-0000-0000-0000-000000000002',
      targetId: '00000000-0000-0000-0000-000000000003',
      conversationId: '00000000-0000-0000-0000-000000000004',
      attemptNumber: 1,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestedUrl).toBe('https://graph.facebook.com/v26.0/1234567890/messages');
    await expect(
      adapter.send({
        recipientAuthSubject: 'auth-owner',
        tenantId: '00000000-0000-0000-0000-000000000099',
        kind: 'PAYMENT_VERIFICATION',
        pendencyId: '00000000-0000-0000-0000-000000000002',
        targetId: '00000000-0000-0000-0000-000000000003',
        conversationId: null,
        attemptNumber: 1,
      }),
    ).rejects.toThrow('External notification channel is not configured for this company');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(requestedInit!.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '5511999999999',
      type: 'template',
      template: {
        name: 'pulso_internal_action_required',
        language: { code: 'pt_BR' },
      },
    });
  });

  it('fails safely when an authorized user has no external recipient configured', async () => {
    const adapter = createMetaNotificationAdapter({
      tenantId: '00000000-0000-0000-0000-000000000001',
      accessToken: 'secret-token',
      graphApiVersion: 'v26.0',
      phoneNumberId: '1234567890',
      templateName: 'pulso_internal_action_required',
      templateLanguage: 'pt_BR',
      recipients: {},
    });

    await expect(
      adapter.send({
        recipientAuthSubject: 'auth-unconfigured',
        tenantId: '00000000-0000-0000-0000-000000000001',
        kind: 'QUOTE_REQUEST',
        pendencyId: '00000000-0000-0000-0000-000000000002',
        targetId: '00000000-0000-0000-0000-000000000003',
        conversationId: null,
        attemptNumber: 1,
      }),
    ).rejects.toThrow('External notification recipient is not configured');
  });
});
