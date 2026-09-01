import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseInviteEmailEnv, parseSalesProviderEnv } from '../src/config/env.js';
import { createMetaNotificationAdapter } from '../src/notifications/meta.js';
import { createResendInvitationEmailAdapter } from '../src/invitations/resend.js';

const baseProviderEnv = {
  OPENAI_API_KEY: 'test-openai-key',
  META_WHATSAPP_ACCESS_TOKEN: 'test-meta-token',
  META_GRAPH_API_VERSION: 'v26.0',
  META_WHATSAPP_PHONE_NUMBER_ID: '1234567890',
  META_NOTIFICATION_TEMPLATE_NAME: 'pulso_internal_action_required',
  META_NOTIFICATION_RECIPIENTS_JSON: JSON.stringify({ 'auth-owner': '+5511999999999' }),
  R2_ACCOUNT_ID: 'abc123',
  R2_ACCESS_KEY_ID: 'r2-access',
  R2_SECRET_ACCESS_KEY: 'r2-secret',
  R2_BUCKET: 'pulso-controlled-media',
  R2_ENDPOINT: 'https://abc123.r2.cloudflarestorage.com',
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
    expect(body).toEqual({
      from: 'Pulso <convites@example.test>',
      to: ['owner@example.test'],
      subject: 'Convite para acessar Cliente Novo na Pulso',
      text: 'Convite seguro',
    });
  });

  it('uses the approved Luna default and normalizes internal notification recipients', () => {
    const parsed = parseSalesProviderEnv(baseProviderEnv);

    expect(parsed.OPENAI_MODEL).toBe('gpt-5.6-luna');
    expect(parsed.META_NOTIFICATION_TEMPLATE_LANGUAGE).toBe('pt_BR');
    expect(parsed.META_NOTIFICATION_RECIPIENTS_JSON).toEqual({ 'auth-owner': '5511999999999' });
  });

  it('rejects an R2 endpoint from a different Cloudflare account before smoke', () => {
    expect(() =>
      parseSalesProviderEnv({
        ...baseProviderEnv,
        R2_ENDPOINT: 'https://different-account.r2.cloudflarestorage.com',
      }),
    ).toThrow();
  });

  it('rejects an empty external notification recipient map before smoke', () => {
    expect(() =>
      parseSalesProviderEnv({
        ...baseProviderEnv,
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
