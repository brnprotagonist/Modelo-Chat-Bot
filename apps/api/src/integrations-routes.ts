import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';
import { decryptSecret, encryptSecret } from './kapso/crypto.js';
import {
  createGoogleCalendarBrowserToken,
  createGoogleCalendarFetch,
  createGoogleCalendarOAuth,
  createGoogleCalendarOAuthNonce,
  createGoogleCalendarPkce,
  googleCalendarBrowserTokenHash,
  googleCalendarBrowserTokenMatches,
  googleCalendarNonceHash,
  GOOGLE_CALENDAR_OAUTH_COOKIE,
  GOOGLE_CALENDAR_OAUTH_COOKIE_MAX_AGE_SECONDS,
  GOOGLE_CALENDAR_OAUTH_STATE_TTL_MS,
  GoogleCalendarError,
  revokeGoogleCalendarToken,
  signGoogleCalendarOAuthState,
  verifyGoogleCalendarOAuthState,
  type GoogleCalendarFetch,
} from './integrations/google-calendar.js';
import { resolvePanelPath } from './panel-url.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

export type GoogleCalendarIntegrationOptions = {
  clientId: string;
  clientSecret: string;
  fetch?: GoogleCalendarFetch;
};

const callbackQuerySchema = z
  .object({
    code: z.string().min(1).optional(),
    state: z.string().min(1).optional(),
    error: z.string().optional(),
  })
  .passthrough();

const browserTokenSchema = /^[A-Za-z0-9_-]{43}$/;

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return rest.join('=') || null;
  }
  return null;
}

function ownerOnly(actor: TenantActor): { status: number; body: { error: string } } | null {
  return actor.scope !== 'TENANT' || actor.tenant.role !== 'OWNER'
    ? { status: 403, body: { error: 'owner_required' } }
    : null;
}

export function registerIntegrationRoutes(
  app: FastifyInstance,
  options: {
    database: ReturnType<typeof createDatabase>;
    resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
    googleCalendar: GoogleCalendarIntegrationOptions | null;
    encryptionKey: Buffer | null;
    panelPublicUrl: string;
    stateSecret: string;
  },
) {
  const { database, googleCalendar, encryptionKey, stateSecret } = options;
  const panelOrigin = new URL(options.panelPublicUrl).origin;
  const callbackUrl = new URL('/api/integrations/google-calendar/callback', panelOrigin);
  const redirectUri = callbackUrl.toString();
  const available = googleCalendar !== null && encryptionKey !== null;
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });
  const oauthCookieAttributes = [
    'HttpOnly',
    'SameSite=Lax',
    `Path=${callbackUrl.pathname}`,
    ...(callbackUrl.protocol === 'https:' ? ['Secure'] : []),
  ].join('; ');

  function panelRedirect(result: 'connected' | 'error' | 'missing_scopes'): string {
    const url = resolvePanelPath(options.panelPublicUrl, '/');
    url.searchParams.set('google', result);
    return `${url.toString()}#perfil/integracoes`;
  }

  function clearOAuthCookie(reply: FastifyReply) {
    reply.header(
      'set-cookie',
      `${GOOGLE_CALENDAR_OAUTH_COOKIE}=; Max-Age=0; ${oauthCookieAttributes}`,
    );
  }

  function oauthClient() {
    if (!googleCalendar) return null;
    return createGoogleCalendarOAuth(googleCalendar);
  }

  app.get(
    '/api/integrations',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor }) => {
        const result = await database.getGoogleCalendarConnection(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (result.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        const connection = result.connection;
        const connected = connection.hasRefreshToken && connection.disconnectedAt === null;
        return {
          googleCalendar: {
            available,
            connected,
            accountEmail: connected ? connection.accountEmail : null,
            connectedAt: connected ? connection.connectedAt : null,
          },
        };
      },
    }),
  );

  app.post(
    '/api/integrations/google-calendar/start',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ actor, reply }) => {
        const oauth = oauthClient();
        if (!oauth || !encryptionKey) {
          throw new TenantRouteError(503, { error: 'google_calendar_unavailable' });
        }
        const pkce = createGoogleCalendarPkce();
        const nonce = createGoogleCalendarOAuthNonce();
        const browserToken = createGoogleCalendarBrowserToken();
        const expiresAt = new Date(Date.now() + GOOGLE_CALENDAR_OAUTH_STATE_TTL_MS);
        const state = signGoogleCalendarOAuthState(
          {
            tenantId: actor.tenant.id,
            authSubject: actor.authSubject,
            nonce,
            expiresAt: expiresAt.getTime(),
          },
          stateSecret,
        );
        const saved = await database.createGoogleCalendarOAuthState(
          actor.authSubject,
          actor.tenant.id,
          {
            nonceHash: googleCalendarNonceHash(nonce),
            browserTokenHash: googleCalendarBrowserTokenHash(browserToken),
            codeVerifier: pkce.verifier,
            expiresAt,
          },
          actor.scope,
        );
        if (saved === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        reply.header(
          'set-cookie',
          `${GOOGLE_CALENDAR_OAUTH_COOKIE}=${browserToken}; Max-Age=${GOOGLE_CALENDAR_OAUTH_COOKIE_MAX_AGE_SECONDS}; ${oauthCookieAttributes}`,
        );
        return {
          url: oauth.authorizationUrl({
            redirectUri,
            state,
            codeChallenge: pkce.challenge,
          }),
        };
      },
    }),
  );

  // A volta do Google é uma navegação cross-site e o cookie de sessão
  // SameSite=strict pode não chegar. O state assinado é de uso único e o cookie
  // `pulso_gcal_oauth` o prende ao navegador que iniciou o fluxo: sem os dois,
  // o callback não troca código nem grava conexão.
  app.get('/api/integrations/google-calendar/callback', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    // O cookie do fluxo é descartável: some em toda resposta do callback.
    clearOAuthCookie(reply);
    const query = callbackQuerySchema.safeParse(request.query);
    if (!query.success || query.data.error || !query.data.code || !query.data.state) {
      return reply.redirect(panelRedirect('error'), 302);
    }
    const state = verifyGoogleCalendarOAuthState(query.data.state, stateSecret);
    if (!state) return reply.redirect(panelRedirect('error'), 302);
    const oauth = oauthClient();
    if (!oauth || !encryptionKey) return reply.redirect(panelRedirect('error'), 302);
    const browserToken = readCookie(request.headers.cookie, GOOGLE_CALENDAR_OAUTH_COOKIE);
    if (!browserToken || !browserTokenSchema.test(browserToken)) {
      return reply.redirect(panelRedirect('error'), 302);
    }
    try {
      const binding = await database.getGoogleCalendarOAuthStateBinding(
        state.authSubject,
        state.tenantId,
        googleCalendarNonceHash(state.nonce),
      );
      if (
        binding.status !== 'ok' ||
        !googleCalendarBrowserTokenMatches(binding.browserTokenHash, browserToken)
      ) {
        return reply.redirect(panelRedirect('error'), 302);
      }
      const consumed = await database.consumeGoogleCalendarOAuthState(
        state.authSubject,
        state.tenantId,
        googleCalendarNonceHash(state.nonce),
      );
      if (consumed.status !== 'ok') return reply.redirect(panelRedirect('error'), 302);
      const exchanged = await oauth.exchangeCode({
        code: query.data.code,
        codeVerifier: consumed.codeVerifier,
        redirectUri,
      });
      const refreshTokenCiphertext = encryptSecret(exchanged.refreshToken, encryptionKey);
      const saved = await database.saveGoogleCalendarConnection(
        state.authSubject,
        state.tenantId,
        {
          accountEmail: exchanged.email,
          refreshTokenCiphertext,
          scopes: exchanged.scopes,
        },
        request.id,
      );
      if (saved.status === 'forbidden') return reply.redirect(panelRedirect('error'), 302);
      // Reconectar troca o token: o anterior só é revogado depois do commit.
      if (saved.previousCiphertext && saved.previousCiphertext !== refreshTokenCiphertext) {
        try {
          const previousToken = decryptSecret(saved.previousCiphertext, encryptionKey);
          if (previousToken !== exchanged.refreshToken) await oauth.revoke(previousToken);
        } catch {
          // A conexão nova já está salva; falha da revogação só gera log.
          request.log.warn(
            { googleError: 'previous_token_not_revoked' },
            'google calendar previous token could not be revoked',
          );
        }
      }
      return reply.redirect(panelRedirect('connected'), 302);
    } catch (error) {
      // Nunca registra code, state ou token: só a classe do erro do Google.
      const kind = error instanceof GoogleCalendarError ? error.kind : 'unexpected';
      request.log.warn({ googleError: kind }, 'google calendar callback failed');
      return reply.redirect(
        panelRedirect(kind === 'missing_scopes' ? 'missing_scopes' : 'error'),
        302,
      );
    }
  });

  app.post(
    '/api/integrations/google-calendar/disconnect',
    tenantRoute({
      gate: ownerOnly,
      handle: async ({ request, actor }) => {
        const token = await database.getGoogleCalendarToken(
          actor.authSubject,
          actor.tenant.id,
          actor.scope,
        );
        if (token.status === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        const revoke = async (ciphertext: string) => {
          if (!encryptionKey) {
            throw new TenantRouteError(503, { error: 'google_calendar_unavailable' });
          }
          let refreshToken: string;
          try {
            refreshToken = decryptSecret(ciphertext, encryptionKey);
          } catch {
            // Sem o segredo não há como revogar no Google; o estado local ainda
            // é limpo e o log não carrega token nem ciphertext.
            request.log.warn(
              { googleError: 'token_undecryptable' },
              'google calendar token could not be decrypted; skipping revoke',
            );
            return;
          }
          try {
            await revokeGoogleCalendarToken(
              refreshToken,
              googleCalendar?.fetch ?? createGoogleCalendarFetch(),
            );
          } catch {
            throw new TenantRouteError(502, { error: 'google_error' });
          }
        };
        let expectedCiphertext = token.refreshTokenCiphertext;
        if (expectedCiphertext) await revoke(expectedCiphertext);
        let result = await database.disconnectGoogleCalendar(
          actor.authSubject,
          actor.tenant.id,
          expectedCiphertext,
          request.id,
          actor.scope,
        );
        if (result === 'conflict') {
          // Uma reconexão trocou o token entre a leitura e a limpeza: revoga o
          // token atual e tenta limpar uma única vez mais.
          const current = await database.getGoogleCalendarToken(
            actor.authSubject,
            actor.tenant.id,
            actor.scope,
          );
          if (current.status === 'forbidden') {
            throw new TenantRouteError(403, { error: 'owner_required' });
          }
          expectedCiphertext = current.refreshTokenCiphertext;
          if (expectedCiphertext) await revoke(expectedCiphertext);
          result = await database.disconnectGoogleCalendar(
            actor.authSubject,
            actor.tenant.id,
            expectedCiphertext,
            request.id,
            actor.scope,
          );
        }
        if (result === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        if (result === 'conflict') {
          throw new TenantRouteError(409, { error: 'google_calendar_changed' });
        }
        return {
          status: result === 'disconnected' ? 'disconnected' : 'already_disconnected',
        };
      },
    }),
  );
}
