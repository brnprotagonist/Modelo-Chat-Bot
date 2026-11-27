import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const GOOGLE_CALENDAR_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
] as const;

/** Sem estes dois escopos a IA não consulta horários nem cria reservas. */
export const GOOGLE_CALENDAR_REQUIRED_SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.freebusy',
] as const;

export const GOOGLE_CALENDAR_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

/**
 * Cookie que prende o `state` assinado ao navegador que iniciou o fluxo. O
 * valor nunca é gravado: o banco guarda só o hash SHA-256 dele.
 */
export const GOOGLE_CALENDAR_OAUTH_COOKIE = 'pulso_gcal_oauth';
export const GOOGLE_CALENDAR_OAUTH_COOKIE_MAX_AGE_SECONDS = 600;

const GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS = 10_000;

export const GOOGLE_CALENDAR_AUTHORIZATION_ENDPOINT =
  'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_CALENDAR_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_CALENDAR_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';
export const GOOGLE_CALENDAR_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';
export const GOOGLE_CALENDAR_FREEBUSY_ENDPOINT = 'https://www.googleapis.com/calendar/v3/freeBusy';
export const GOOGLE_CALENDAR_EVENTS_ENDPOINT =
  'https://www.googleapis.com/calendar/v3/calendars/primary/events';

/**
 * O access token do Google vive cerca de uma hora. A cache por empresa descarta
 * o valor 60 s antes do vencimento para nenhuma chamada sair com token vencido.
 */
export const GOOGLE_CALENDAR_ACCESS_TOKEN_SAFETY_WINDOW_MS = 60_000;

export type GoogleCalendarFetch = (
  url: string,
  init: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type GoogleCalendarOAuthStatePayload = {
  tenantId: string;
  authSubject: string;
  nonce: string;
  expiresAt: number;
};

export type GoogleCalendarAuthorizationCodeResult = {
  refreshToken: string;
  email: string;
  scopes: string[];
};

export type GoogleCalendarBusyInterval = { start: Date; end: Date };

export type GoogleCalendarAccessToken = { accessToken: string; expiresAt: Date };

export class GoogleCalendarError extends Error {
  readonly kind:
    | 'http'
    | 'invalid_response'
    | 'invalid_grant'
    | 'missing_refresh_token'
    | 'missing_email'
    | 'missing_scopes';
  readonly status: number | null;

  constructor(kind: GoogleCalendarError['kind'], status: number | null = null) {
    super(
      kind === 'http' ? `google_calendar_http_${status ?? 'error'}` : `google_calendar_${kind}`,
    );
    this.name = 'GoogleCalendarError';
    this.kind = kind;
    this.status = status;
  }
}

const tokenResponseSchema = z
  .object({
    access_token: z.string().min(1),
    refresh_token: z.string().min(1).optional(),
    id_token: z.string().min(1).optional(),
    scope: z.string().optional(),
    expires_in: z.number().positive().optional(),
  })
  .passthrough();

const freeBusyResponseSchema = z
  .object({
    calendars: z
      .object({
        primary: z
          .object({
            busy: z.array(z.object({ start: z.string(), end: z.string() })).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const userInfoSchema = z.object({ email: z.string().trim().email() }).passthrough();

const stateSchema = z.object({
  tenantId: z.string().uuid(),
  authSubject: z.string().trim().min(1),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  expiresAt: z.number().int().positive(),
});

/** Estado assinado com HMAC-SHA256; o nonce é de uso único e fica só no servidor. */
export function signGoogleCalendarOAuthState(
  payload: GoogleCalendarOAuthStatePayload,
  secret: string,
): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = createHmac('sha256', stateSigningKey(secret))
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${signature}`;
}

export function verifyGoogleCalendarOAuthState(
  state: string,
  secret: string,
  now = Date.now(),
): GoogleCalendarOAuthStatePayload | null {
  const [encoded, signature, extra] = state.split('.');
  if (!encoded || !signature || extra !== undefined) return null;
  const expected = createHmac('sha256', stateSigningKey(secret))
    .update(encoded)
    .digest('base64url');
  const received = Buffer.from(signature, 'base64url');
  const wanted = Buffer.from(expected, 'base64url');
  if (received.length !== wanted.length || !timingSafeEqual(received, wanted)) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const payload = stateSchema.safeParse(parsed);
  if (!payload.success || payload.data.expiresAt <= now) return null;
  return payload.data;
}

export function googleCalendarNonceHash(nonce: string): string {
  return createHash('sha256').update(nonce).digest('hex');
}

/** Valor aleatório que só existe no cookie do navegador que abriu o fluxo. */
export function createGoogleCalendarBrowserToken(): string {
  return randomBytes(32).toString('base64url');
}

export function googleCalendarBrowserTokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Compara os hashes em tempo constante; formato inválido nunca casa. */
export function googleCalendarBrowserTokenMatches(knownHash: string, token: string): boolean {
  const expected = Buffer.from(knownHash, 'utf8');
  const received = Buffer.from(googleCalendarBrowserTokenHash(token), 'utf8');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

/** Par aleatório do PKCE: verifier de 43 caracteres e challenge S256 em base64url. */
export function createGoogleCalendarPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function createGoogleCalendarOAuthNonce(): string {
  return randomBytes(32).toString('base64url');
}

export function buildGoogleCalendarAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_CALENDAR_AUTHORIZATION_ENDPOINT);
  url.searchParams.set('client_id', input.clientId);
  url.searchParams.set('redirect_uri', input.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', GOOGLE_CALENDAR_SCOPES.join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('code_challenge', input.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', input.state);
  return url.toString();
}

function stateSigningKey(secret: string): Buffer {
  return createHash('sha256').update(`google-calendar-oauth-state:${secret}`).digest();
}

function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split('.')[1];
  if (!payload) return null;
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: unknown;
      email_verified?: unknown;
    };
    if (decoded.email_verified === false) return null;
    return typeof decoded.email === 'string' && decoded.email.includes('@')
      ? decoded.email.trim()
      : null;
  } catch {
    return null;
  }
}

/** Chama o Google só pelo `fetch` injetado; nenhum teste vai à internet. */
export function createGoogleCalendarFetch(): GoogleCalendarFetch {
  return async (url, init) => {
    const response = await fetch(url, init);
    return {
      ok: response.ok,
      status: response.status,
      json: () => response.json(),
    };
  };
}

export async function revokeGoogleCalendarToken(
  token: string,
  request: GoogleCalendarFetch,
): Promise<void> {
  let response: Awaited<ReturnType<GoogleCalendarFetch>>;
  try {
    response = await request(GOOGLE_CALENDAR_REVOKE_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GoogleCalendarError('http', null);
  }
  // O Google devolve 400 para um token já inválido; revogar de novo é sucesso.
  if (!response.ok && response.status !== 400) {
    throw new GoogleCalendarError('http', response.status);
  }
}

export function createGoogleCalendarOAuth(options: {
  clientId: string;
  clientSecret: string;
  fetch?: GoogleCalendarFetch;
  /** Relógio injetável; só o teste troca para conferir o vencimento do token. */
  now?: () => number;
}) {
  const request: GoogleCalendarFetch = options.fetch ?? createGoogleCalendarFetch();
  const now = options.now ?? Date.now;

  async function fetchAccountEmail(accessToken: string): Promise<string | null> {
    const response = await request(GOOGLE_CALENDAR_USERINFO_ENDPOINT, {
      method: 'GET',
      headers: { authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const parsed = userInfoSchema.safeParse(await response.json().catch(() => null));
    return parsed.success ? parsed.data.email.trim() : null;
  }

  return {
    authorizationUrl(input: { redirectUri: string; state: string; codeChallenge: string }) {
      return buildGoogleCalendarAuthorizationUrl({
        clientId: options.clientId,
        redirectUri: input.redirectUri,
        state: input.state,
        codeChallenge: input.codeChallenge,
      });
    },

    async exchangeCode(input: {
      code: string;
      codeVerifier: string;
      redirectUri: string;
    }): Promise<GoogleCalendarAuthorizationCodeResult> {
      let response: Awaited<ReturnType<GoogleCalendarFetch>>;
      try {
        response = await request(GOOGLE_CALENDAR_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code: input.code,
            client_id: options.clientId,
            client_secret: options.clientSecret,
            redirect_uri: input.redirectUri,
            grant_type: 'authorization_code',
            code_verifier: input.codeVerifier,
          }).toString(),
          signal: AbortSignal.timeout(GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new GoogleCalendarError('http', null);
      }
      if (!response.ok) throw new GoogleCalendarError('http', response.status);
      const parsed = tokenResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new GoogleCalendarError('invalid_response');
      const refreshToken = parsed.data.refresh_token;
      if (!refreshToken) throw new GoogleCalendarError('missing_refresh_token');
      const scopes = (parsed.data.scope ?? '')
        .split(/\s+/)
        .map((scope) => scope.trim())
        .filter(Boolean);
      if (!GOOGLE_CALENDAR_REQUIRED_SCOPES.every((required) => scopes.includes(required))) {
        // O consentimento não cobriu a agenda: revoga o token recém-emitido
        // antes de recusar a conexão. Falha da revogação não muda a resposta.
        await revokeGoogleCalendarToken(refreshToken, request).catch(() => undefined);
        throw new GoogleCalendarError('missing_scopes');
      }
      const email =
        emailFromIdToken(parsed.data.id_token) ??
        (await fetchAccountEmail(parsed.data.access_token));
      if (!email) throw new GoogleCalendarError('missing_email');
      return { refreshToken, email, scopes };
    },

    async revoke(token: string): Promise<void> {
      return revokeGoogleCalendarToken(token, request);
    },

    /** Troca o refresh token por um access token; `invalid_grant` pede reconexão. */
    async refreshAccessToken(refreshToken: string): Promise<GoogleCalendarAccessToken> {
      let response: Awaited<ReturnType<GoogleCalendarFetch>>;
      try {
        response = await request(GOOGLE_CALENDAR_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            refresh_token: refreshToken,
            client_id: options.clientId,
            client_secret: options.clientSecret,
            grant_type: 'refresh_token',
          }).toString(),
          signal: AbortSignal.timeout(GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new GoogleCalendarError('http', null);
      }
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        const failure = z.object({ error: z.string() }).passthrough().safeParse(body);
        if (response.status === 400 && failure.success && failure.data.error === 'invalid_grant') {
          throw new GoogleCalendarError('invalid_grant', response.status);
        }
        throw new GoogleCalendarError('http', response.status);
      }
      const parsed = tokenResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new GoogleCalendarError('invalid_response');
      const expiresInSeconds = parsed.data.expires_in ?? 3600;
      return {
        accessToken: parsed.data.access_token,
        expiresAt: new Date(now() + expiresInSeconds * 1000),
      };
    },

    /** Intervalos ocupados da agenda principal. Evento transparente não aparece. */
    async queryFreeBusy(input: {
      accessToken: string;
      timeMin: Date;
      timeMax: Date;
    }): Promise<GoogleCalendarBusyInterval[]> {
      let response: Awaited<ReturnType<GoogleCalendarFetch>>;
      try {
        response = await request(GOOGLE_CALENDAR_FREEBUSY_ENDPOINT, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${input.accessToken}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            timeMin: input.timeMin.toISOString(),
            timeMax: input.timeMax.toISOString(),
            items: [{ id: 'primary' }],
          }),
          signal: AbortSignal.timeout(GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS),
        });
      } catch {
        throw new GoogleCalendarError('http', null);
      }
      if (!response.ok) throw new GoogleCalendarError('http', response.status);
      const parsed = freeBusyResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new GoogleCalendarError('invalid_response');
      const busy = parsed.data.calendars?.primary?.busy ?? [];
      return busy.map((item) => {
        const start = new Date(item.start);
        const end = new Date(item.end);
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
          throw new GoogleCalendarError('invalid_response');
        }
        return { start, end };
      });
    },
  };
}

export type GoogleCalendarOAuth = ReturnType<typeof createGoogleCalendarOAuth>;

/**
 * Cache do access token por empresa até 60 s antes do vencimento. O refresh
 * token continua vindo do banco a cada rodada; só o access token fica aqui.
 */
export function createGoogleCalendarAccessTokenCache(
  oauth: Pick<GoogleCalendarOAuth, 'refreshAccessToken'>,
  options: { now?: () => number } = {},
) {
  const now = options.now ?? Date.now;
  const cached = new Map<string, { accessToken: string; expiresAt: number }>();
  return {
    async get(tenantId: string, refreshToken: string): Promise<string> {
      const current = cached.get(tenantId);
      if (current && current.expiresAt - GOOGLE_CALENDAR_ACCESS_TOKEN_SAFETY_WINDOW_MS > now()) {
        return current.accessToken;
      }
      const refreshed = await oauth.refreshAccessToken(refreshToken);
      cached.set(tenantId, {
        accessToken: refreshed.accessToken,
        expiresAt: refreshed.expiresAt.getTime(),
      });
      return refreshed.accessToken;
    },
    invalidate(tenantId: string): void {
      cached.delete(tenantId);
    },
  };
}

export type GoogleCalendarAccessTokenCache = ReturnType<
  typeof createGoogleCalendarAccessTokenCache
>;

function calendarEventUrl(eventId: string): string {
  return `${GOOGLE_CALENDAR_EVENTS_ENDPOINT}/${encodeURIComponent(eventId)}`;
}

async function runEventRequest(
  request: GoogleCalendarFetch,
  url: string,
  init: {
    method: 'POST' | 'PATCH' | 'DELETE';
    headers?: Record<string, string>;
    body?: string;
  },
  acceptedStatuses: readonly number[] = [],
): Promise<void> {
  let response: Awaited<ReturnType<GoogleCalendarFetch>>;
  try {
    response = await request(url, {
      ...init,
      signal: AbortSignal.timeout(GOOGLE_CALENDAR_REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new GoogleCalendarError('http', null);
  }
  if (!response.ok && !acceptedStatuses.includes(response.status)) {
    throw new GoogleCalendarError('http', response.status);
  }
}

export type InsertCalendarEventInput = {
  accessToken: string;
  eventId: string;
  summary: string;
  start: Date;
  end: Date;
  timeZone: string;
};

/**
 * Cria o evento da reserva com id derivado da reserva. O Google devolve 409
 * quando o id já existe: repetir a criação não duplica o evento.
 */
export async function insertCalendarEvent(
  input: InsertCalendarEventInput,
  request: GoogleCalendarFetch = createGoogleCalendarFetch(),
): Promise<void> {
  await runEventRequest(
    request,
    `${GOOGLE_CALENDAR_EVENTS_ENDPOINT}?sendUpdates=none`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.accessToken}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        id: input.eventId,
        summary: input.summary,
        start: { dateTime: input.start.toISOString(), timeZone: input.timeZone },
        end: { dateTime: input.end.toISOString(), timeZone: input.timeZone },
        transparency: 'transparent',
        reminders: { useDefault: true },
      }),
    },
    [409],
  );
}

/** Marca o evento da reserva confirmada; quem chama decide o texto. */
export async function patchCalendarEvent(
  input: { accessToken: string; eventId: string; summary: string },
  request: GoogleCalendarFetch = createGoogleCalendarFetch(),
): Promise<void> {
  await runEventRequest(request, calendarEventUrl(input.eventId), {
    method: 'PATCH',
    headers: {
      authorization: `Bearer ${input.accessToken}`,
      'content-type': 'application/json',
    },
    // `confirmed` também desfaz um evento que o cancelamento marcou como
    // removido, desde que o Google ainda guarde o id.
    body: JSON.stringify({ summary: input.summary, status: 'confirmed' }),
  });
}

/** Remover um evento que já não existe é sucesso (404 e 410). */
export async function deleteCalendarEvent(
  input: { accessToken: string; eventId: string },
  request: GoogleCalendarFetch = createGoogleCalendarFetch(),
): Promise<void> {
  await runEventRequest(
    request,
    calendarEventUrl(input.eventId),
    {
      method: 'DELETE',
      headers: { authorization: `Bearer ${input.accessToken}` },
    },
    [404, 410],
  );
}
