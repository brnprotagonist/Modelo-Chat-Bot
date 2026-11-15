import { handleAuthProxyRequest } from '@neondatabase/auth/server';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

export type NeonAuthConfig = {
  baseUrl: string;
  cookieSecret: string;
  sameSite?: 'strict' | 'lax' | 'none';
};

const sessionSchema = z.object({
  user: z.object({
    id: z.string().min(1),
    name: z.string().nullable().optional(),
    email: z.string().email(),
    emailVerified: z.boolean().optional(),
  }),
  session: z.object({ id: z.string().min(1) }).passthrough(),
});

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
): Request {
  const proto = request.headers['x-forwarded-proto'] ?? 'http';
  const host = request.headers.host ?? 'localhost';
  const url = new URL(
    request.raw.url ?? '/',
    `${Array.isArray(proto) ? proto[0] : proto}://${host}`,
  );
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

export async function proxyNeonAuth(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
  path: string,
  body?: Buffer,
): Promise<FastifyReply> {
  const response = await handleAuthProxyRequest({
    request: toFetchRequest(request, body),
    path,
    baseUrl: config.baseUrl,
    cookieSecret: config.cookieSecret,
    sameSite: config.sameSite ?? 'strict',
  });
  copyProxyHeaders(reply, response);
  reply.code(response.status);
  return reply.send(Buffer.from(await response.arrayBuffer()));
}

export async function getAuthenticatedUser(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
): Promise<{ id: string; name: string | null; email: string } | null> {
  const identity = await getAuthenticatedIdentity(request, reply, config);
  if (!identity) return null;
  return { id: identity.id, name: identity.name, email: identity.email };
}

/** Identidade com a confirmação do e-mail, exigida de quem vira OWNER pelo cadastro público. */
export async function getAuthenticatedIdentity(
  request: FastifyRequest,
  reply: FastifyReply,
  config: NeonAuthConfig,
): Promise<{ id: string; name: string | null; email: string; emailVerified: boolean } | null> {
  const response = await handleAuthProxyRequest({
    request: toFetchRequest(request, undefined, 'GET'),
    path: 'get-session',
    baseUrl: config.baseUrl,
    cookieSecret: config.cookieSecret,
    sameSite: config.sameSite ?? 'strict',
  });
  copyProxyHeaders(reply, response);
  if (!response.ok) return null;
  const body = await response.json().catch(() => null);
  const parsed = sessionSchema.safeParse(body);
  if (!parsed.success) return null;
  return {
    id: parsed.data.user.id,
    name: parsed.data.user.name ?? null,
    email: parsed.data.user.email,
    emailVerified: parsed.data.user.emailVerified === true,
  };
}
