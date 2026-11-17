import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { createResendAccessEmailSender } from '../src/access-emails/sender.js';
import { createNeonAuthWebhookVerifier } from '../src/access-emails/signature.js';
import { teamInviteEmail } from '../src/access-emails/templates.js';
import { createResendInvitationEmailAdapter } from '../src/invitations/resend.js';

type ResendBody = {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html: string;
};

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const kid = 'test-neon-auth-signing-key';
const keyPair = generateKeyPairSync('ed25519');
const jwk = { ...keyPair.publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA', use: 'sig' };

const resendBodies: ResendBody[] = [];
const logs: string[] = [];

const resendFetch: typeof fetch = async (url, init) => {
  if (String(url) !== 'https://api.resend.com/emails') {
    throw new Error(`unexpected fetch: ${String(url)}`);
  }
  resendBodies.push(JSON.parse(String(init?.body)) as ResendBody);
  return new Response(JSON.stringify({ id: `email_${resendBodies.length}` }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
};

const jwksFetch: typeof fetch = async () =>
  new Response(JSON.stringify({ keys: [jwk] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const verifier = createNeonAuthWebhookVerifier({
  jwksUrl: 'https://auth.example.test/.well-known/jwks.json',
  fetch: jwksFetch,
});

function otpEvent(input: {
  eventId?: string;
  type: 'email-verification' | 'forget-password' | 'sign-in';
  code: string;
}) {
  return {
    event_id: input.eventId ?? randomUUID(),
    event_type: 'send.otp',
    timestamp: new Date().toISOString(),
    context: { endpoint_id: 'ep-test', project_name: 'Pulso' },
    user: {
      id: 'auth-user-1',
      email: 'cliente@example.test',
      name: 'Cliente Teste',
      email_verified: false,
    },
    event_data: {
      otp_code: input.code,
      otp_type: input.type,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    },
  };
}

function signedWebhook(
  payload: Record<string, unknown>,
  options: { timestamp?: number; tamperBody?: string } = {},
) {
  const body = options.tamperBody ?? JSON.stringify(payload);
  const timestamp = String(options.timestamp ?? Date.now());
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWS', kid })).toString(
    'base64url',
  );
  const payloadB64 = Buffer.from(body, 'utf8').toString('base64url');
  const signaturePayload = Buffer.from(`${timestamp}.${payloadB64}`, 'utf8').toString('base64url');
  const signature = sign(
    null,
    Buffer.from(`${header}.${signaturePayload}`),
    keyPair.privateKey,
  ).toString('base64url');
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'x-neon-signature': `${header}..${signature}`,
      'x-neon-signature-kid': kid,
      'x-neon-timestamp': timestamp,
      'x-neon-event-id': String(payload.event_id ?? ''),
      'x-neon-event-type': String(payload.event_type ?? ''),
    },
  };
}

describeWithDatabase('Neon Auth access e-mails', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: 'https://auth.example.test',
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'https://painel.example.test',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      accessEmailSender: createResendAccessEmailSender({
        apiKey: 'test-resend-key',
        from: 'Pulso <nao-responda@example.test>',
        fetch: resendFetch,
      }),
      neonAuthWebhookVerifier: verifier,
      logger: { write: (line: string) => logs.push(line) },
    });
  });

  beforeEach(() => {
    resendBodies.length = 0;
    logs.length = 0;
  });

  afterAll(async () => {
    await app?.close();
  });

  async function post(webhook: ReturnType<typeof signedWebhook>) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: webhook.headers,
      payload: webhook.body,
    });
  }

  it('rejects a missing signature with 401 and sends nothing', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/neon-auth',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(otpEvent({ type: 'email-verification', code: '123456' })),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_signature' });
    expect(resendBodies).toHaveLength(0);
  });

  it('rejects an invalid signature over the body with 401 and sends nothing', async () => {
    const payload = otpEvent({ type: 'email-verification', code: '123456' });
    const signed = signedWebhook(payload);
    const response = await post({
      ...signed,
      body: signed.body.replace('"otp_code":"123456"', '"otp_code":"654321"'),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_signature' });
    expect(resendBodies).toHaveLength(0);
  });

  it('rejects a timestamp older than five minutes with 401', async () => {
    const event = otpEvent({ type: 'email-verification', code: '123456' });
    const response = await post(signedWebhook(event, { timestamp: Date.now() - 6 * 60 * 1000 }));

    expect(response.statusCode).toBe(401);
    expect(resendBodies).toHaveLength(0);
  });

  it('sends the verification code once for a duplicated event and keeps the code out of logs', async () => {
    const event = otpEvent({ type: 'email-verification', code: '123456' });
    const first = await post(signedWebhook(event));
    const duplicate = await post(signedWebhook(event));

    expect(first.statusCode).toBe(200);
    expect(duplicate.statusCode).toBe(200);
    expect(resendBodies).toHaveLength(1);
    const email = resendBodies[0]!;
    expect(email.from).toBe('Pulso <nao-responda@example.test>');
    expect(email.to).toEqual(['cliente@example.test']);
    expect(email.subject).toBe('Seu código de acesso à Pulso');
    expect(email.text).toContain('Seu código de acesso à Pulso: 123456');
    expect(email.text).toContain('Ele vale por 15 minutos.');
    expect(email.text).toContain('Se você não pediu, ignore este e-mail.');
    expect(email.html).toContain('123456');
    expect(logs.join('\n')).not.toContain('123456');
    expect(logs.join('\n')).not.toContain('otp_code');
  });

  it('sends only one e-mail when the same event arrives concurrently', async () => {
    const event = otpEvent({ type: 'email-verification', code: '111222' });
    const [first, second] = await Promise.all([
      post(signedWebhook(event)),
      post(signedWebhook(event)),
    ]);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(resendBodies).toHaveLength(1);
  });

  it('sends the password reset code in Portuguese without logging it', async () => {
    const event = otpEvent({ type: 'forget-password', code: '654321' });
    const response = await post(signedWebhook(event));

    expect(response.statusCode).toBe(200);
    expect(resendBodies).toHaveLength(1);
    expect(resendBodies[0]!.subject).toBe('Código para redefinir sua senha da Pulso');
    expect(resendBodies[0]!.text).toContain('Seu código para redefinir a senha da Pulso: 654321');
    expect(resendBodies[0]!.text).toContain('Ele vale por 15 minutos.');
    expect(logs.join('\n')).not.toContain('654321');
  });

  it('uses the access code e-mail for a sign-in code', async () => {
    const response = await post(signedWebhook(otpEvent({ type: 'sign-in', code: '222333' })));

    expect(response.statusCode).toBe(200);
    expect(resendBodies[0]!.subject).toBe('Seu código de acesso à Pulso');
    expect(resendBodies[0]!.text).toContain('Seu código de acesso à Pulso: 222333');
  });

  it('ignores other Neon Auth events with 200', async () => {
    const event = {
      event_id: randomUUID(),
      event_type: 'user.created',
      user: { id: 'auth-user-2', email: 'novo@example.test', name: 'Novo' },
      event_data: { auth_provider: 'credential' },
    };
    const response = await post(signedWebhook(event));

    expect(response.statusCode).toBe(200);
    expect(resendBodies).toHaveLength(0);
  });
});

describe('access e-mail templates', () => {
  it('sends the "você já tem conta" notice in Portuguese through Resend', async () => {
    const bodies: ResendBody[] = [];
    const sender = createResendAccessEmailSender({
      apiKey: 'test-resend-key',
      from: 'Pulso <nao-responda@example.test>',
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as ResendBody);
        return new Response('{}', { status: 200 });
      },
    });

    await sender.send({
      kind: 'existing-account',
      to: 'cliente@example.test',
      panelUrl: 'https://painel.example.test/entrar',
    });

    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.subject).toBe('Você já tem conta na Pulso');
    expect(bodies[0]!.text).toContain(
      'Você já tem conta: entre em https://painel.example.test/entrar ou redefina a senha.',
    );
    expect(bodies[0]!.text).toContain('Se não foi você, ignore este e-mail.');
    expect(bodies[0]!.html).toContain('https://painel.example.test/entrar');
  });

  it('sends the team invite in Portuguese with the Pulso brand through Resend', async () => {
    const bodies: ResendBody[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as ResendBody);
      return new Response('{}', { status: 200 });
    });
    try {
      await createResendInvitationEmailAdapter({
        apiKey: 'test-resend-key',
        from: 'Pulso <nao-responda@example.test>',
      }).sendInvitation({
        to: 'convidado@example.test',
        url: 'https://painel.example.test/#invite=token-de-teste',
        tenantName: 'Tapeçaria Robinson',
        role: 'MEMBER',
        expiresAt: new Date('2026-11-24T12:00:00.000Z'),
        text: teamInviteEmail({
          tenantName: 'Tapeçaria Robinson',
          role: 'MEMBER',
          expiresAt: new Date('2026-11-24T12:00:00.000Z'),
          url: 'https://painel.example.test/#invite=token-de-teste',
        }).text,
      });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.subject).toBe('Convite para acessar Tapeçaria Robinson na Pulso');
    expect(bodies[0]!.text).toContain(
      'Você foi convidado como integrante para acessar Tapeçaria Robinson na Pulso.',
    );
    expect(bodies[0]!.text).toContain('Crie sua conta, confirme o e-mail com o código');
    expect(bodies[0]!.text).toContain('https://painel.example.test/#invite=token-de-teste');
    expect(bodies[0]!.html).toContain('Pulso');
    expect(
      teamInviteEmail({
        tenantName: 'Tapeçaria Robinson',
        role: 'MEMBER',
        expiresAt: new Date('2026-11-24T12:00:00.000Z'),
        url: 'https://painel.example.test/#invite=token-de-teste',
      }).text,
    ).toBe(bodies[0]!.text);
  });
});
