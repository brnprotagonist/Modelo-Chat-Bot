import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { createDatabase } from '@pulso/database';
import { z } from 'zod';
import { decryptSecret, encryptSecret } from './kapso/crypto.js';
import {
  createGoogleCalendarFetch,
  createGoogleCalendarOAuth,
  createGoogleCalendarOAuthNonce,
  createGoogleCalendarPkce,
  googleCalendarNonceHash,
  GOOGLE_CALENDAR_OAUTH_STATE_TTL_MS,
  GoogleCalendarError,
  revokeGoogleCalendarToken,
  signGoogleCalendarOAuthState,
  verifyGoogleCalendarOAuthState,
  type GoogleCalendarFetch,
} from './integrations/google-calendar.js';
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
  const redirectUri = new URL('/api/integrations/google-calendar/callback', panelOrigin).toString();
  const available = googleCalendar !== null;
  const tenantRoute = createTenantRoute({ resolveActor: options.resolveActor });

  function panelRedirect(result: 'connected' | 'error'): string {
    const url = new URL('/', panelOrigin);
    url.searchParams.set('google', result);
    return `${url.toString()}#perfil/integracoes`;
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
      handle: async ({ actor }) => {
        const oauth = oauthClient();
        if (!oauth || !encryptionKey) {
          throw new TenantRouteError(503, { error: 'google_calendar_unavailable' });
        }
        const pkce = createGoogleCalendarPkce();
        const nonce = createGoogleCalendarOAuthNonce();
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
            codeVerifier: pkce.verifier,
            expiresAt,
          },
          actor.scope,
        );
        if (saved === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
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

  // A volta do Google é uma navegação cross-site e o cookie SameSite=strict
  // pode não chegar. O state assinado, de uso único e criado por um
  // proprietário autenticado é a autorização desta rota; o token do Google
  // nunca passa pelo navegador.
  app.get('/api/integrations/google-calendar/callback', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const query = callbackQuerySchema.safeParse(request.query);
    if (!query.success || query.data.error || !query.data.code || !query.data.state) {
      return reply.redirect(panelRedirect('error'), 302);
    }
    const state = verifyGoogleCalendarOAuthState(query.data.state, stateSecret);
    if (!state) return reply.redirect(panelRedirect('error'), 302);
    const oauth = oauthClient();
    if (!oauth || !encryptionKey) return reply.redirect(panelRedirect('error'), 302);
    try {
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
      const saved = await database.saveGoogleCalendarConnection(
        state.authSubject,
        state.tenantId,
        {
          accountEmail: exchanged.email,
          refreshTokenCiphertext: encryptSecret(exchanged.refreshToken, encryptionKey),
          scopes: exchanged.scopes,
        },
        request.id,
      );
      if (saved === 'forbidden') return reply.redirect(panelRedirect('error'), 302);
      return reply.redirect(panelRedirect('connected'), 302);
    } catch (error) {
      // Nunca registra code, state ou token: só a classe do erro do Google.
      request.log.warn(
        {
          googleError: error instanceof GoogleCalendarError ? error.kind : 'unexpected',
        },
        'google calendar callback failed',
      );
      return reply.redirect(panelRedirect('error'), 302);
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
        if (token.refreshTokenCiphertext) {
          if (!encryptionKey) {
            throw new TenantRouteError(503, { error: 'google_calendar_unavailable' });
          }
          let refreshToken: string;
          try {
            refreshToken = decryptSecret(token.refreshTokenCiphertext, encryptionKey);
          } catch {
            throw new TenantRouteError(503, { error: 'google_calendar_unavailable' });
          }
          try {
            await revokeGoogleCalendarToken(
              refreshToken,
              googleCalendar?.fetch ?? createGoogleCalendarFetch(),
            );
          } catch {
            throw new TenantRouteError(502, { error: 'google_error' });
          }
        }
        const result = await database.disconnectGoogleCalendar(
          actor.authSubject,
          actor.tenant.id,
          request.id,
          actor.scope,
        );
        if (result === 'forbidden') {
          throw new TenantRouteError(403, { error: 'owner_required' });
        }
        return {
          status: result === 'disconnected' ? 'disconnected' : 'already_disconnected',
        };
      },
    }),
  );
}
