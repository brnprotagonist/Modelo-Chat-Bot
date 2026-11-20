import { handleAuthProxyRequest, handleAuthRequest } from '@neondatabase/auth/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export type NeonAuthConfig = {
  baseUrl: string;
  cookieSecret: string;
  sameSite?: 'strict' | 'lax' | 'none';
};

/**
 * `unknown` existe porque o cache de sessão do Neon Auth pode devolver um
 * usuário sem `emailVerified`. Ausente nunca significa verificado.
 */
export type EmailVerification = 'verified' | 'unverified' | 'unknown';

export type AuthenticatedIdentity = {
  id: string;
  name: string | null;
  email: string;
  emailVerification: EmailVerification;
};

const sessionSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    name: z.string().nullable().optional(),
    email: z.string().email(),
    emailVerified: z.boolean().nullable().optional(),
  }),
  session: z.object({ id: z.string().min(1) }).passthrough(),
});

/**
 * Google só entra no login quando a conta do Neon já está configurada (#376).
 * Desligado é o padrão: a tela fica exatamente como hoje, só com e-mail e senha.
 */
export function googleAuthEnabled(input: NodeJS.ProcessEnv = process.env): boolean {
  return input.GOOGLE_AUTH_ENABLED?.trim().toLowerCase() === 'true';
}

/**
 * Capacidade pública do acesso social. O painel só mostra "Continuar com Google"
 * quando a API responde `google: true`; esconder o botão nunca substitui a
 * autorização do backend, que continua conferindo e-mail confirmado e vínculo.
 */
export function registerSocialAuthRoutes(app: FastifyInstance, enabled: boolean): void {
  app.get('/api/auth/capabilities', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { google: enabled };
  });
}

function requestHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(name, item);
    } else {
      headers.set(name, String(value));
    }
  }
  return headers;
}

function toFetchRequest(
  request: FastifyRequest,
  body?: Buffer,
  method: string = request.method,
  disableSessionCache = false,
): Request {
  const proto = request.headers['x-forwarded-proto'] ?? 'http';
  const host = request.headers.host ?? 'localhost';
  const url = new URL(
    request.raw.url ?? '/',
    `${Array.isArray(proto) ? proto[0] : proto}://${host}`,
  );
  // O proxy do Neon responde `get-session` do cookie assinado `session_data` por até
  // 5 minutos. Uma sessão revogada (reset de senha) não pode sobreviver a esse cache.
  if (disableSessionCache) url.searchParams.set('disableCookieCache', 'true');
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers: requestHeaders(request),
  };
  if (body && body.length > 0) {
    const bytes = new Uint8Array(body.length);
    bytes.set(body);
    init.body = bytes.buffer;
    init.duplex = 'half';
  }
  return new Request(url, init);
}

function copyProxyHeaders(reply: FastifyReply, response: Response): void {
  for (const [name, value] of response.headers) {
    if (name.toLowerCase() === 'set-cookie') continue;
    reply.header(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) reply.header('set-cookie', cookies);
}

export async function requestNeonAuth(
  request: FastifyRequest,
  config: NeonAuthConfig,
  path: string,
  body?: Buffer,
): Promise<Response> {
  return handleAuthProxyRequest({
    request: toFetchRequest(request, body),
    path,
    baseUrl: config.baseUrl,
    cookieSecret: config.cookieSecret,
    sameSite: config.sameSite ?? 'strict',
  });
}

export async function sendNeonAuthResponse(
  reply: FastifyReply,
  response: Response,
  rawBody?: Buffer,
): Promise<FastifyReply> {
  copyProxyHeaders(reply, response);
  reply.code(response.status);
  return reply.send(rawBody ?? Buffer.from(await response.arrayBuffer()));
}

export async function proxyNeonAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
  path: string,
  body?: Buffer,
): Promise<FastifyReply> {
  return sendNeonAuthResponse(reply, await requestNeonAuth(request, config, path, body));
}

export async function getAuthenticatedUser(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
): Promise<{ id: string; name: string | null; email: string } | null> {
  const identity = await readSession(request, reply, config);
  if (!identity) return null;
  return { id: identity.id, name: identity.name, email: identity.email };
}

function parseIdentity(body: unknown): AuthenticatedIdentity | null {
  const parsed = sessionSchema.safeParse(body);
  if (!parsed.success) return null;
  const { user } = parsed.data;
  return {
    id: user.id,
    name: user.name ?? null,
    email: user.email,
    emailVerification:
      user.emailVerified === true
        ? 'verified'
        : user.emailVerified === false
          ? 'unverified'
          : 'unknown',
  };
}

const SESSION_DATA_COOKIE = '__Secure-neon-auth.local.session_data';

/**
 * Lê a sessão direto do Neon Auth, sem o cookie de cache do proxy.
 * É a fonte autoritativa de `emailVerified`; usada só quando o cache omite o campo.
 */
async function readAuthoritativeIdentity(
  request: FastifyRequest,
  config: NeonAuthConfig,
): Promise<AuthenticatedIdentity | null> {
  try {
    const response = await handleAuthRequest(
      config.baseUrl,
      toFetchRequest(request, undefined, 'GET'),
      'get-session',
    );
    if (!response.ok) return null;
    return parseIdentity(await response.json().catch(() => null));
  } catch {
    return null;
  }
}

async function readSession(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
): Promise<AuthenticatedIdentity | null> {
  const hasCachedSession = String(request.headers.cookie ?? '').includes(`${SESSION_DATA_COOKIE}=`);
  const response = await handleAuthProxyRequest({
    request: toFetchRequest(request, undefined, 'GET', hasCachedSession),
    path: 'get-session',
    baseUrl: config.baseUrl,
    cookieSecret: config.cookieSecret,
    sameSite: config.sameSite ?? 'strict',
  });
  copyProxyHeaders(reply, response);
  if (!response.ok) return null;
  return parseIdentity(await response.json().catch(() => null));
}

/**
 * Identidade com a confirmação do e-mail. O cache de sessão do proxy pode estar
 * desatualizado (por exemplo, logo após confirmar o código), então qualquer
 * resposta que não seja `verified` é conferida direto no Neon Auth.
 */
export async function getAuthenticatedIdentity(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
): Promise<AuthenticatedIdentity | null> {
  const identity = await readSession(request, reply, config);
  if (!identity || identity.emailVerification === 'verified') return identity;

  const authoritative = await readAuthoritativeIdentity(request, config);
  if (authoritative && authoritative.id === identity.id) return authoritative;
  return identity;
}
