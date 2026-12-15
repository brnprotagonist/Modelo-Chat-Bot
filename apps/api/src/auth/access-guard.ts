import { isIP } from 'node:net';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AccessRateLimitRule, AccessRateLimitStatus } from '@pulso/database';
import type { AccessEmailService } from '../access-emails/service.js';
import { requestNeonAuth, sendNeonAuthResponse, type NeonAuthConfig } from './neon.js';
import { resolvePanelPath } from '../panel-url.js';
import { emailRateLimitKey, type TurnstileVerifier } from './turnstile.js';

export const SIGN_IN_RATE_LIMIT: AccessRateLimitRule = { limit: 5, windowMs: 15 * 60 * 1000 };
export const SIGN_UP_RATE_LIMIT: AccessRateLimitRule = { limit: 5, windowMs: 60 * 60 * 1000 };
export const PASSWORD_RESET_RATE_LIMIT: AccessRateLimitRule = {
  limit: 5,
  windowMs: 60 * 60 * 1000,
};

const NEUTRAL_SIGNUP_MIN_MS = 500;

export type AccessRateLimiter = {
  checkAccessRateLimit(
    keys: readonly string[],
    rule: AccessRateLimitRule,
  ): Promise<AccessRateLimitStatus>;
  consumeAccessRateLimit(
    keys: readonly string[],
    rule: AccessRateLimitRule,
  ): Promise<AccessRateLimitStatus>;
  recordAccessRateLimitFailure(keys: readonly string[], rule: AccessRateLimitRule): Promise<void>;
};

export type AccessGuardOptions = {
  neonAuth: NeonAuthConfig;
  limiter: AccessRateLimiter;
  /** Segredo do HMAC das chaves; o e-mail nunca entra na tabela em texto. */
  emailHmacSecret: string;
  turnstile: TurnstileVerifier | null;
  accessEmails: AccessEmailService | null;
  webOrigin: string;
  logger: { warn: (data: unknown, message: string) => void };
  /**
   * O e2e compartilha um IP entre dezenas de cadastros. Em produção o limite
   * por IP fica sempre ligado; o teste de API cobre os dois eixos.
   */
  ipLimitsEnabled?: boolean;
};

type ParsedBody = Record<string, unknown>;

function parseBody(body: unknown): ParsedBody {
  if (!Buffer.isBuffer(body) || body.length === 0) return {};
  try {
    const parsed = JSON.parse(body.toString('utf8')) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as ParsedBody) : {};
  } catch {
    return {};
  }
}

function bodyString(body: ParsedBody, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/** Token do Turnstile diferencia maiúsculas; só o espaço das pontas sai. */
function bodyToken(body: ParsedBody, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * O Cloudflare Tunnel entrega na API a partir do loopback e preenche
 * `CF-Connecting-IP`; fora do túnel o cabeçalho é ignorado.
 */
export function accessClientIp(request: FastifyRequest): string {
  const remote = request.socket.remoteAddress ?? '';
  const fromLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const forwarded = request.headers['cf-connecting-ip'];
  if (fromLoopback && typeof forwarded === 'string' && isIP(forwarded.trim())) {
    return forwarded.trim();
  }
  return remote || 'unknown';
}

function limitResponse(reply: FastifyReply, retryAfterSeconds: number): FastifyReply {
  const seconds = Math.max(1, Math.ceil(retryAfterSeconds));
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  reply.header('Retry-After', String(seconds));
  // O formulário de login lê a espera por cookie porque a cópia da tela ainda
  // vive no app.tsx; o valor não tem dado pessoal e expira junto com o bloqueio.
  reply.header(
    'set-cookie',
    `pulso_auth_wait=${seconds}; Path=/; Max-Age=${seconds}; SameSite=Strict`,
  );
  return reply.code(429).send({
    code: 'TOO_MANY_ATTEMPTS',
    message: `Muitas tentativas. Tente de novo em ${minutes} ${
      minutes === 1 ? 'minuto' : 'minutos'
    }.`,
    retryAfterSeconds: seconds,
  });
}

function existingAccountResponse(status: number, raw: Buffer): boolean {
  if (status === 409) return true;
  if (status !== 400 && status !== 422) return false;
  const text = raw.toString('utf8').toLowerCase();
  return (
    text.includes('user_already_exists') ||
    text.includes('already exists') ||
    text.includes('already registered')
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * O proxy do Neon Auth aceita variações de barra, caixa e query. O limite e o
 * captcha não podem depender de uma grafia exata, senão `//sign-in/email`
 * escapa das duas proteções.
 */
export function normalizeAccessPath(path: string): string {
  return path
    .split('?')[0]!
    .toLowerCase()
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

export function createAccessGuard(options: AccessGuardOptions) {
  const ipLimitsEnabled = options.ipLimitsEnabled ?? true;

  function keysFor(action: string, email: string, ip: string, includeIp = true): string[] {
    const keys: string[] = [];
    if (email) {
      keys.push(`${action}:email:${emailRateLimitKey(email, options.emailHmacSecret)}`);
    }
    if (includeIp && ipLimitsEnabled) keys.push(`${action}:ip:${ip}`);
    return keys;
  }

  async function safely<T>(operation: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await operation();
    } catch {
      // Banco fora do ar não pode derrubar o Neon Auth, que é o login em si.
      options.logger.warn({}, 'access rate limit unavailable');
      return fallback;
    }
  }

  async function check(keys: string[], rule: AccessRateLimitRule): Promise<AccessRateLimitStatus> {
    return safely(() => options.limiter.checkAccessRateLimit(keys, rule), {
      allowed: true,
      retryAfterSeconds: 0,
    });
  }

  async function consume(
    keys: string[],
    rule: AccessRateLimitRule,
  ): Promise<AccessRateLimitStatus> {
    return safely(() => options.limiter.consumeAccessRateLimit(keys, rule), {
      allowed: true,
      retryAfterSeconds: 0,
    });
  }

  async function recordFailure(keys: string[], rule: AccessRateLimitRule): Promise<void> {
    await safely(() => options.limiter.recordAccessRateLimitFailure(keys, rule), undefined);
  }

  async function signIn(
    request: FastifyRequest,
    reply: FastifyReply,
    body: ParsedBody,
    rawBody: Buffer | undefined,
  ): Promise<FastifyReply> {
    const email = bodyString(body, 'email');
    const keys = keysFor('sign-in', email, accessClientIp(request));
    const status = await check(keys, SIGN_IN_RATE_LIMIT);
    if (!status.allowed) return limitResponse(reply, status.retryAfterSeconds);

    const response = await requestNeonAuth(request, options.neonAuth, 'sign-in/email', rawBody);
    // Só credencial errada conta; conta não confirmada tem o próprio fluxo.
    if (response.status === 401) await recordFailure(keys, SIGN_IN_RATE_LIMIT);
    return sendNeonAuthResponse(reply, response);
  }

  async function turnstileRejection(
    request: FastifyRequest,
    reply: FastifyReply,
    body: ParsedBody,
  ): Promise<FastifyReply | null> {
    if (!options.turnstile) return null;
    const token = bodyToken(body, 'turnstileToken') || bodyToken(body, 'cf-turnstile-response');
    const valid = await options.turnstile
      .verify({ token, remoteIp: accessClientIp(request) })
      .catch(() => false);
    if (valid) return null;
    return reply.code(400).send({
      code: 'TURNSTILE_FAILED',
      message: 'Não foi possível confirmar que você não é um robô. Tente de novo.',
    });
  }

  async function signUp(
    request: FastifyRequest,
    reply: FastifyReply,
    body: ParsedBody,
    rawBody: Buffer | undefined,
  ): Promise<FastifyReply> {
    const rejected = await turnstileRejection(request, reply, body);
    if (rejected) return rejected;

    const email = bodyString(body, 'email');
    const keys = keysFor('sign-up', email, accessClientIp(request));
    const status = await consume(keys, SIGN_UP_RATE_LIMIT);
    if (!status.allowed) return limitResponse(reply, status.retryAfterSeconds);

    const startedAt = Date.now();
    const response = await requestNeonAuth(request, options.neonAuth, 'sign-up/email', rawBody);
    const raw = Buffer.from(await response.arrayBuffer());
    if (!existingAccountResponse(response.status, raw) || !email) {
      return sendNeonAuthResponse(reply, response, raw);
    }

    // Cadastro com e-mail existente responde igual ao cadastro novo e avisa o dono.
    try {
      await options.accessEmails?.sendAccessEmail({
        kind: 'existing-account',
        to: email,
        panelUrl: resolvePanelPath(options.webOrigin, '/').toString(),
        resetPasswordUrl: resolvePanelPath(options.webOrigin, '/').toString(),
      });
    } catch {
      options.logger.warn({}, 'existing account access email failed');
    }
    const remaining = NEUTRAL_SIGNUP_MIN_MS - (Date.now() - startedAt);
    if (remaining > 0) await wait(remaining);
    return reply.code(200).send({ user: { email } });
  }

  async function passwordReset(
    request: FastifyRequest,
    reply: FastifyReply,
    body: ParsedBody,
    rawBody: Buffer | undefined,
    path: string,
  ): Promise<FastifyReply> {
    const rejected = await turnstileRejection(request, reply, body);
    if (rejected) return rejected;
    const email = bodyString(body, 'email');
    const keys = keysFor('password-reset', email, accessClientIp(request));
    const status = await consume(keys, PASSWORD_RESET_RATE_LIMIT);
    if (!status.allowed) return limitResponse(reply, status.retryAfterSeconds);
    const response = await requestNeonAuth(request, options.neonAuth, path, rawBody);
    return sendNeonAuthResponse(reply, response);
  }

  async function verificationOtp(
    request: FastifyRequest,
    reply: FastifyReply,
    body: ParsedBody,
    rawBody: Buffer | undefined,
  ): Promise<FastifyReply> {
    const type = bodyString(body, 'type') || 'email-verification';
    if (type === 'forget-password') {
      return passwordReset(request, reply, body, rawBody, 'email-otp/send-verification-otp');
    }
    if (type !== 'email-verification') {
      const response = await requestNeonAuth(
        request,
        options.neonAuth,
        'email-otp/send-verification-otp',
        rawBody,
      );
      return sendNeonAuthResponse(reply, response);
    }

    const email = bodyString(body, 'email');
    // Reenvio de código: 5 por hora por e-mail, sem eixo de IP (issue #373).
    const keys = keysFor('verification-otp', email, accessClientIp(request), false);
    const status = await consume(keys, PASSWORD_RESET_RATE_LIMIT);
    if (!status.allowed) return limitResponse(reply, status.retryAfterSeconds);
    const response = await requestNeonAuth(
      request,
      options.neonAuth,
      'email-otp/send-verification-otp',
      rawBody,
    );
    return sendNeonAuthResponse(reply, response);
  }

  return {
    /** Trata as rotas com limite/captcha; devolve `false` para repassar direto. */
    async handle(
      request: FastifyRequest,
      reply: FastifyReply,
      path: string,
      rawBody: Buffer | undefined,
    ): Promise<boolean> {
      if (request.method !== 'POST') return false;
      const body = parseBody(rawBody);
      const action = normalizeAccessPath(path);

      if (action === 'sign-in/email') {
        await signIn(request, reply, body, rawBody);
        return true;
      }
      if (action === 'sign-up/email') {
        await signUp(request, reply, body, rawBody);
        return true;
      }
      if (action === 'request-password-reset') {
        await passwordReset(request, reply, body, rawBody, 'request-password-reset');
        return true;
      }
      if (action === 'email-otp/send-verification-otp') {
        await verificationOtp(request, reply, body, rawBody);
        return true;
      }
      return false;
    },
  };
}
