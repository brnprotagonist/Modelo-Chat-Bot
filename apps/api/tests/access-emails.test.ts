import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  createAccessEmailService,
  createNeonAuthWebhookVerifier,
  createResendAccessEmailSender,
  teamInvitationText,
} from '../src/access-emails/index.js';
import type { AccessEmailMessage, AccessEmailSender } from '../src/access-emails/index.js';
import { parseInviteEmailEnv } from '../src/config/env.js';

const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const keyId = 'neon-test-key';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');

function signed(rawBody: string, timestamp: number) {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWS', kid: keyId })).toString(
    'base64url',
  );
  const payloadB64 = Buffer.from(rawBody, 'utf8').toString('base64url');
  const signaturePayload = `${timestamp}.${payloadB64}`;
  const signingInput = `${header}.${Buffer.from(signaturePayload, 'utf8').toString('base64url')}`;
  const signature = sign(null, Buffer.from(signingInput, 'utf8'), privateKey).toString('base64url');
  return {
    'content-type': 'application/json',
    'x-neon-signature': `${header}..${signature}`,
    'x-neon-signature-kid': keyId,
    'x-neon-timestamp': String(timestamp),
  };
}

function otpEvent(
  input: { eventId?: string; otpType?: string; code?: string; deliveryPreference?: string } = {},
) {
  return {
    event_id: input.eventId ?? 'event-verification-1',
    event_type: 'send.otp',
    timestamp: new Date().toISOString(),
    context: { endpoint_id: 'ep-test', project_name: 'Pulso' },
    user: { id: 'auth-user-1', email: 'cliente@example.test', name: 'Cliente' },
    event_data: {
      otp_code: input.code ?? '123456',
      otp_type: input.otpType ?? 'email-verification',
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      ...(input.deliveryPreference ? { delivery_preference: input.deliveryPreference } : {}),
    },
  };
}

function fakeSender() {
  const sent: AccessEmailMessage[] = [];
  const sender: AccessEmailSender = {
    async send(message) {
      sent.push(message);
    },
  };
  return { sender, sent };
}

async function buildTestApp(options: {
  sender: AccessEmailSender;
  now?: () => number;
  failVerification?: boolean;
}) {
  const logs: string[] = [];
  const app = await buildApp({
    databaseUrl: 'postgresql://invalid:invalid@127.0.0.1:1/unused',
    neonAuthBaseUrl: 'http://127.0.0.1:1',
    authCookieSecret: cookieSecret,
    webOrigin: 'https://panel.example.test',
    metaAppSecret: 'meta-app-secret',
    metaWebhookVerifyToken: 'verify-token',
    logger: { write: (message) => logs.push(message) },
    accessEmails: {
      service: createAccessEmailService({
        sender: options.sender,
        logoUrl: 'https://panel.example.test/pulso-wordmark-dark.svg',
      }),
      verifier: createNeonAuthWebhookVerifier({
        jwksUrl: 'http://127.0.0.1:1/unused-jwks',
        resolvePublicKey: async (kid) => {
          if (options.failVerification) throw new Error('jwks unavailable');
          return kid === keyId ? publicKey : null;
        },
        ...(options.now ? { now: options.now } : {}),
      }),
    },
  });
  return { app, logs };
}

const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];

afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
});

describe('Neon Auth access email webhook', () => {
  it('rejects an invalid signature and sends nothing', async () => {
    const { sender, sent } = fakeSender();
    const { app } = await buildTestApp({ sender });
    apps.push(app);

    const body = JSON.stringify(otpEvent());
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, Date.now()),
      payload: JSON.stringify({ ...otpEvent(), event_id: 'tampered-event' }),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_signature' });
    expect(sent).toHaveLength(0);
  });

  it('sends the verification code once, in Portuguese, and silently ignores the retry', async () => {
    const { sender, sent } = fakeSender();
    const { app, logs } = await buildTestApp({ sender });
    apps.push(app);

    const body = JSON.stringify(otpEvent());
    const headers = signed(body, Date.now());
    const first = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers,
      payload: body,
    });
    const retry = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers,
      payload: body,
    });

    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ status: 'sent' });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual({ status: 'duplicate' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'cliente@example.test',
      subject: 'Seu código de acesso à Pulso',
    });
    expect(sent[0]!.text).toBe(
      'Seu código de acesso à Pulso: 123456. Ele vale por 15 minutos. Se você não pediu, ignore este e-mail.',
    );
    expect(sent[0]!.html).toContain('lang="pt-BR"');
    expect(sent[0]!.html).toContain('alt="Pulso"');
    expect(sent[0]!.html).toContain('123456');

    const logText = logs.join('\n');
    expect(logText).not.toContain('123456');
    expect(logText).not.toContain('cliente@example.test');
    expect(logText).toContain('access email sent');
  });

  it('sends the password reset code with its own subject and copy', async () => {
    const { sender, sent } = fakeSender();
    const { app, logs } = await buildTestApp({ sender });
    apps.push(app);

    const body = JSON.stringify(otpEvent({ eventId: 'event-reset-1', otpType: 'forget-password' }));
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, Date.now()),
      payload: body,
    });

    expect(response.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Seu código para redefinir a senha na Pulso');
    expect(sent[0]!.text).toBe(
      'Seu código para redefinir sua senha na Pulso: 123456. Ele vale por 15 minutos. Se você não pediu, ignore este e-mail.',
    );
    expect(sent[0]!.html).toContain('Redefina sua senha');
    expect(logs.join('\n')).not.toContain('123456');
  });

  it('treats a sign-in code as an access code', async () => {
    const { sender, sent } = fakeSender();
    const { app } = await buildTestApp({ sender });
    apps.push(app);

    const body = JSON.stringify(otpEvent({ eventId: 'event-sign-in-1', otpType: 'sign-in' }));
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, Date.now()),
      payload: body,
    });

    expect(response.statusCode).toBe(200);
    expect(sent[0]!.subject).toBe('Seu código de acesso à Pulso');
  });

  it('never turns an SMS code request into an email', async () => {
    const { sender, sent } = fakeSender();
    const { app } = await buildTestApp({ sender });
    apps.push(app);

    const body = JSON.stringify(otpEvent({ eventId: 'event-sms-1', deliveryPreference: 'sms' }));
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, Date.now()),
      payload: body,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(sent).toHaveLength(0);
  });

  it('rejects a stale timestamp before sending', async () => {
    const { sender, sent } = fakeSender();
    const { app } = await buildTestApp({ sender });
    apps.push(app);

    const staleTimestamp = Date.now() - 10 * 60 * 1000;
    const body = JSON.stringify(otpEvent({ eventId: 'event-stale-1' }));
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, staleTimestamp),
      payload: body,
    });

    expect(response.statusCode).toBe(401);
    expect(sent).toHaveLength(0);
  });

  it('answers 503 without sending when the signing key is unavailable', async () => {
    const { sender, sent } = fakeSender();
    const { app } = await buildTestApp({ sender, failVerification: true });
    apps.push(app);

    const body = JSON.stringify(otpEvent({ eventId: 'event-jwks-down-1' }));
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, Date.now()),
      payload: body,
    });

    expect(response.statusCode).toBe(503);
    expect(sent).toHaveLength(0);
  });

  it('releases the event id when Resend fails so the Neon retry can deliver', async () => {
    const sent: AccessEmailMessage[] = [];
    let attempts = 0;
    const sender: AccessEmailSender = {
      async send(message) {
        attempts += 1;
        if (attempts === 1) throw new Error('resend_http_503');
        sent.push(message);
      },
    };
    const { app } = await buildTestApp({ sender });
    apps.push(app);

    const body = JSON.stringify(otpEvent({ eventId: 'event-retry-1' }));
    const headers = signed(body, Date.now());
    const first = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers,
      payload: body,
    });
    const retry = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers,
      payload: body,
    });

    expect(first.statusCode).toBe(503);
    expect(retry.statusCode).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('sends the event id as the Resend Idempotency-Key so a restart cannot repeat the e-mail', async () => {
    const calls: RequestInit[] = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(init ?? {});
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;
    const { app } = await buildTestApp({
      sender: createResendAccessEmailSender({
        apiKey: 're_test_key',
        from: 'Pulso <nao-responda@dashblock.fun>',
        fetchImpl,
      }),
    });
    apps.push(app);

    const body = JSON.stringify(otpEvent({ eventId: 'event-idempotency-9' }));
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: signed(body, Date.now()),
      payload: body,
    });

    expect(response.statusCode).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers).toMatchObject({ 'Idempotency-Key': 'event-idempotency-9' });
  });

  it('stays offline exactly as before when Resend is not configured', async () => {
    expect(parseInviteEmailEnv({})).toBeNull();
    expect(() => parseInviteEmailEnv({ RESEND_API_KEY: 'key-only' })).toThrow();

    const logs: string[] = [];
    const app = await buildApp({
      databaseUrl: 'postgresql://invalid:invalid@127.0.0.1:1/unused',
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'https://panel.example.test',
      metaAppSecret: 'meta-app-secret',
      metaWebhookVerifyToken: 'verify-token',
      logger: { write: (message) => logs.push(message) },
    });
    apps.push(app);

    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(otpEvent()),
    });

    expect(response.statusCode).toBe(404);
  });
});

describe('access email templates', () => {
  it('sends the "Você já tem conta" notice with the panel and password links', async () => {
    const { sender, sent } = fakeSender();
    const service = createAccessEmailService({
      sender,
      logoUrl: 'https://panel.example.test/pulso-wordmark-dark.svg',
    });

    await service.sendAccessEmail({
      kind: 'existing-account',
      to: 'cliente@example.test',
      panelUrl: 'https://panel.example.test/',
      resetPasswordUrl: 'https://panel.example.test/#redefinir',
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe('Você já tem conta na Pulso');
    expect(sent[0]!.text).toContain('Alguém tentou criar uma conta na Pulso com este e-mail.');
    expect(sent[0]!.text).toContain('Você já tem conta');
    expect(sent[0]!.text).toContain('https://panel.example.test/');
    expect(sent[0]!.text).toContain('https://panel.example.test/#redefinir');
    expect(sent[0]!.html).toContain('alt="Pulso"');
    expect(sent[0]!.html).toContain('Entre no painel');
  });

  it('writes the team invitation in the Pulso voice with the access link', () => {
    const text = teamInvitationText({
      tenantName: 'Robinson & Robinson',
      role: 'OWNER',
      expiresAt: new Date('2026-12-01T12:00:00.000Z'),
      url: 'https://panel.example.test/#invite=token',
    });

    expect(text).toContain('Você recebeu um convite para acessar Robinson & Robinson na Pulso');
    expect(text).toContain('como proprietário');
    expect(text).toContain('01/12/2026');
    expect(text).toContain('https://panel.example.test/#invite=token');
    expect(text).toContain('Se você não esperava este convite, ignore este e-mail.');
  });
});

describe('Resend transport', () => {
  it('posts the branded message to the Resend API', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), ...(init ? { init } : {}) });
      return { ok: true, status: 200 } as Response;
    }) as typeof fetch;
    const sender = createResendAccessEmailSender({
      apiKey: 're_test_key',
      from: 'Pulso <nao-responda@dashblock.fun>',
      fetchImpl,
    });

    await sender.send({
      to: 'cliente@example.test',
      subject: 'Seu código de acesso à Pulso',
      text: 'Seu código de acesso à Pulso: 123456.',
      html: '<p>Seu código de acesso à Pulso: 123456.</p>',
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.resend.com/emails');
    expect(calls[0]!.init?.headers).toMatchObject({
      authorization: 'Bearer re_test_key',
      'content-type': 'application/json',
    });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      from: 'Pulso <nao-responda@dashblock.fun>',
      to: ['cliente@example.test'],
      subject: 'Seu código de acesso à Pulso',
      text: 'Seu código de acesso à Pulso: 123456.',
      html: '<p>Seu código de acesso à Pulso: 123456.</p>',
    });
  });

  it('surfaces the Resend status without logging the message', async () => {
    const fetchImpl = (async () => ({ ok: false, status: 422 }) as Response) as typeof fetch;
    const sender = createResendAccessEmailSender({
      apiKey: 're_test_key',
      from: 'Pulso <nao-responda@dashblock.fun>',
      fetchImpl,
    });

    await expect(
      sender.send({
        to: 'cliente@example.test',
        subject: 'Seu código de acesso à Pulso',
        text: 'Seu código de acesso à Pulso: 123456.',
        html: '<p>Seu código de acesso à Pulso: 123456.</p>',
      }),
    ).rejects.toThrow('resend_http_422');
  });
});
