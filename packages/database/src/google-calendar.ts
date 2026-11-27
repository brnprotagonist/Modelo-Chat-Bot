import type { Pool } from 'pg';
import type { ActorScope } from './principal.js';
import { createTenantTransaction, isOwner } from './tenant-transaction.js';

export type GoogleCalendarConnectionView = {
  accountEmail: string | null;
  scopes: string[];
  connectedAt: Date | null;
  disconnectedAt: Date | null;
  hasRefreshToken: boolean;
};

export type GoogleCalendarConnectionStatus =
  { status: 'ok'; connection: GoogleCalendarConnectionView } | { status: 'forbidden' };

export type GoogleCalendarTokenStatus =
  | { status: 'ok'; refreshTokenCiphertext: string | null; accountEmail: string | null }
  | { status: 'forbidden' };

export type SaveGoogleCalendarConnectionInput = {
  accountEmail: string;
  refreshTokenCiphertext: string;
  scopes: string[];
};

export type SaveGoogleCalendarConnectionResult =
  { status: 'saved'; previousCiphertext: string | null } | { status: 'forbidden' };

export function createGoogleCalendarStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    async getGoogleCalendarConnection(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<GoogleCalendarConnectionStatus> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'forbidden' as const };
        const result = await client.query<{
          account_email: string | null;
          refresh_token_ciphertext: string | null;
          scopes: string[];
          connected_at: Date | null;
          disconnected_at: Date | null;
        }>(
          `SELECT account_email, refresh_token_ciphertext, scopes, connected_at, disconnected_at
           FROM tenant_google_calendar_connections
           WHERE tenant_id = $1`,
          [tenantId],
        );
        const row = result.rows[0];
        return {
          status: 'ok' as const,
          connection: row
            ? {
                accountEmail: row.account_email,
                scopes: row.scopes,
                connectedAt: row.connected_at,
                disconnectedAt: row.disconnected_at,
                hasRefreshToken: row.refresh_token_ciphertext !== null,
              }
            : {
                accountEmail: null,
                scopes: [],
                connectedAt: null,
                disconnectedAt: null,
                hasRefreshToken: false,
              },
        };
      });
    },

    async getGoogleCalendarToken(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<GoogleCalendarTokenStatus> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'forbidden' as const };
        const result = await client.query<{
          refresh_token_ciphertext: string | null;
          account_email: string | null;
        }>(
          `SELECT refresh_token_ciphertext, account_email
           FROM tenant_google_calendar_connections
           WHERE tenant_id = $1`,
          [tenantId],
        );
        const row = result.rows[0];
        return {
          status: 'ok' as const,
          refreshTokenCiphertext: row?.refresh_token_ciphertext ?? null,
          accountEmail: row?.account_email ?? null,
        };
      });
    },

    async saveGoogleCalendarConnection(
      authSubject: string,
      tenantId: string,
      input: SaveGoogleCalendarConnectionInput,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ): Promise<SaveGoogleCalendarConnectionResult> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'forbidden' as const };
        const previous = await client.query<{ refresh_token_ciphertext: string | null }>(
          `SELECT refresh_token_ciphertext
           FROM tenant_google_calendar_connections
           WHERE tenant_id = $1
           FOR UPDATE`,
          [tenantId],
        );
        const previousCiphertext = previous.rows[0]?.refresh_token_ciphertext ?? null;
        const saved = await client.query(
          `INSERT INTO tenant_google_calendar_connections (
             tenant_id, account_email, refresh_token_ciphertext, scopes,
             connected_at, disconnected_at, updated_at
           ) VALUES ($1, $2, $3, $4::text[], now(), NULL, now())
           ON CONFLICT (tenant_id) DO UPDATE
           SET account_email = EXCLUDED.account_email,
               refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
               scopes = EXCLUDED.scopes,
               connected_at = EXCLUDED.connected_at,
               disconnected_at = NULL,
               updated_at = now()`,
          [tenantId, input.accountEmail, input.refreshTokenCiphertext, input.scopes],
        );
        if (saved.rowCount !== 1) return { status: 'forbidden' as const };
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'GOOGLE_CALENDAR_CONNECTED', 'INTEGRATION', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'saved' as const, previousCiphertext };
      });
    },

    async disconnectGoogleCalendar(
      authSubject: string,
      tenantId: string,
      expectedCiphertext: string | null,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ): Promise<'disconnected' | 'already_disconnected' | 'conflict' | 'forbidden'> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return 'forbidden' as const;
        const current = await client.query<{ refresh_token_ciphertext: string | null }>(
          `SELECT refresh_token_ciphertext
           FROM tenant_google_calendar_connections
           WHERE tenant_id = $1
           FOR UPDATE`,
          [tenantId],
        );
        const row = current.rows[0];
        if (!row || row.refresh_token_ciphertext === null) return 'already_disconnected' as const;
        // O token pode ter sido trocado por uma reconexão entre a leitura e a
        // revogação. Só limpa a conexão que o chamador viu.
        if (row.refresh_token_ciphertext !== expectedCiphertext) return 'conflict' as const;
        const cleared = await client.query(
          `UPDATE tenant_google_calendar_connections
           SET refresh_token_ciphertext = NULL,
               account_email = NULL,
               scopes = '{}',
               disconnected_at = now(),
               updated_at = now()
           WHERE tenant_id = $1
             AND refresh_token_ciphertext = $2`,
          [tenantId, expectedCiphertext],
        );
        if (cleared.rowCount !== 1) return 'conflict' as const;
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'GOOGLE_CALENDAR_DISCONNECTED', 'INTEGRATION', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        return 'disconnected' as const;
      });
    },

    async createGoogleCalendarOAuthState(
      authSubject: string,
      tenantId: string,
      input: {
        nonceHash: string;
        browserTokenHash: string;
        codeVerifier: string;
        expiresAt: Date;
      },
      scope: ActorScope = 'TENANT',
    ): Promise<'created' | 'forbidden'> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return 'forbidden' as const;
        // Uma nova tentativa invalida todas as anteriores da mesma empresa: o
        // state é de uso único e não pode ficar acumulando.
        await client.query(`DELETE FROM google_calendar_oauth_states WHERE tenant_id = $1`, [
          tenantId,
        ]);
        const inserted = await client.query(
          `INSERT INTO google_calendar_oauth_states (
             nonce_hash, tenant_id, auth_subject, browser_token_hash, code_verifier, expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            input.nonceHash,
            tenantId,
            authSubject,
            input.browserTokenHash,
            input.codeVerifier,
            input.expiresAt,
          ],
        );
        return inserted.rowCount === 1 ? ('created' as const) : ('forbidden' as const);
      });
    },

    async getGoogleCalendarOAuthStateBinding(
      authSubject: string,
      tenantId: string,
      nonceHash: string,
      now: Date = new Date(),
      scope: ActorScope = 'TENANT',
    ): Promise<{ status: 'ok'; browserTokenHash: string } | { status: 'invalid' }> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'invalid' as const };
        const result = await client.query<{ browser_token_hash: string }>(
          `SELECT browser_token_hash
           FROM google_calendar_oauth_states
           WHERE nonce_hash = $1
             AND tenant_id = $2
             AND auth_subject = $3
             AND consumed_at IS NULL
             AND expires_at > $4`,
          [nonceHash, tenantId, authSubject, now],
        );
        const row = result.rows[0];
        return row
          ? { status: 'ok' as const, browserTokenHash: row.browser_token_hash }
          : { status: 'invalid' as const };
      });
    },

    async consumeGoogleCalendarOAuthState(
      authSubject: string,
      tenantId: string,
      nonceHash: string,
      now: Date = new Date(),
      scope: ActorScope = 'TENANT',
    ): Promise<{ status: 'ok'; codeVerifier: string } | { status: 'invalid' }> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return { status: 'invalid' as const };
        const consumed = await client.query<{ code_verifier: string }>(
          `UPDATE google_calendar_oauth_states
           SET consumed_at = $4
           WHERE nonce_hash = $1
             AND tenant_id = $2
             AND auth_subject = $3
             AND consumed_at IS NULL
             AND expires_at > $4
           RETURNING code_verifier`,
          [nonceHash, tenantId, authSubject, now],
        );
        const row = consumed.rows[0];
        return row
          ? { status: 'ok' as const, codeVerifier: row.code_verifier }
          : { status: 'invalid' as const };
      });
    },
  };
}
