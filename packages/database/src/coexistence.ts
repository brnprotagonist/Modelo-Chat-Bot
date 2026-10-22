import type { Pool, PoolClient } from 'pg';
import { setTenantPrincipal } from './principal.js';

export type CoexistenceProtocolEvent =
  | {
      kind: 'HISTORY';
      wabaId: string;
      phoneNumberId: string;
      digest: string;
      progress: number | null;
      phase: number | null;
      chunkOrder: number | null;
      errorCode: number | null;
    }
  | { kind: 'CONTACTS'; wabaId: string; phoneNumberId: string; digest: string; count: number }
  | { kind: 'DISCONNECTED'; wabaId: string; displayPhoneNumber: string; digest: string };

async function transaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function finishIfReady(client: PoolClient, tenantId: string) {
  await client.query(
    `UPDATE company_onboarding SET sync_completed_at = COALESCE(sync_completed_at, now())
    WHERE tenant_id = $1 AND contacts_sync_state = 'ACCEPTED' AND history_sync_state = 'ACCEPTED'
      AND history_result IN ('COMPLETE', 'DECLINED') AND sync_failure IS NULL
      AND sync_deadline_at > now()`,
    [tenantId],
  );
}

export function createCoexistenceStore(pool: Pool) {
  return {
    async claimCompanyDataSync(
      authSubject: string,
      tenantId: string,
      kind: 'CONTACTS' | 'HISTORY',
    ) {
      const column = kind === 'CONTACTS' ? 'contacts' : 'history';
      return transaction(pool, async (client) => {
        await setTenantPrincipal(client, authSubject, tenantId);
        const owner = await client.query(
          `SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
          WHERE tenant_id = $1 AND auth_subject = $2 AND role = 'OWNER' AND is_active AND operational_status = 'ACTIVE'`,
          [tenantId, authSubject],
        );
        if (!owner.rowCount) return null;
        const claimed = await client.query<{
          sync_generation: string;
          phone_number_id: string;
          credential_ciphertext: string;
        }>(
          `UPDATE company_onboarding SET ${column}_sync_state = 'REQUESTING', ${column}_sync_requested_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND connection_state = 'CONNECTED' AND NOT ai_enabled
             AND ${column}_sync_state = 'NOT_REQUESTED' AND credential_ciphertext IS NOT NULL
             AND sync_deadline_at > now() AND sync_failure IS DISTINCT FROM 'DISCONNECTED'
           RETURNING sync_generation, phone_number_id, credential_ciphertext`,
          [tenantId],
        );
        const row = claimed.rows[0];
        return row
          ? {
              generation: row.sync_generation,
              phoneNumberId: row.phone_number_id,
              ciphertext: row.credential_ciphertext,
            }
          : null;
      });
    },

    async completeCompanyDataSync(
      authSubject: string,
      tenantId: string,
      input: {
        kind: 'CONTACTS' | 'HISTORY';
        generation: string;
        outcome: 'ACCEPTED' | 'UNCERTAIN' | 'FAILED';
        requestId: string | null;
      },
    ) {
      const column = input.kind === 'CONTACTS' ? 'contacts' : 'history';
      await transaction(pool, async (client) => {
        await setTenantPrincipal(client, authSubject, tenantId);
        await client.query(
          `UPDATE company_onboarding SET ${column}_sync_state = $3,
          ${column}_sync_request_id = $4,
          sync_failure = CASE WHEN $3 = 'ACCEPTED' THEN sync_failure ELSE $5 END, updated_at = now()
          WHERE tenant_id = $1 AND sync_generation = $2 AND ${column}_sync_state = 'REQUESTING'`,
          [
            tenantId,
            input.generation,
            input.outcome,
            input.requestId,
            `${input.kind}_${input.outcome}`,
          ],
        );
        await finishIfReady(client, tenantId);
      });
    },

    async recordCoexistenceEvent(event: CoexistenceProtocolEvent) {
      return transaction(pool, async (client) => {
        let tenantId: string | undefined;
        if (event.kind === 'DISCONNECTED') {
          await client.query(`SELECT set_config('app.worker', 'coexistence', true)`);
          await client.query(`SELECT set_config('app.meta_waba_id', $1, true)`, [event.wabaId]);
          await client.query(`SELECT set_config('app.meta_display_phone', $1, true)`, [
            event.displayPhoneNumber,
          ]);
          const connection = await client.query<{ tenant_id: string }>(
            `SELECT tenant_id FROM company_onboarding
            WHERE waba_id = $1 AND regexp_replace(display_phone_number, '[^0-9]', '', 'g') = $2`,
            [event.wabaId, event.displayPhoneNumber],
          );
          tenantId = connection.rows[0]?.tenant_id;
        } else {
          await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [
            event.phoneNumberId,
          ]);
          const integration = await client.query<{ tenant_id: string }>(
            `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
            [event.phoneNumberId],
          );
          tenantId = integration.rows[0]?.tenant_id;
        }
        if (!tenantId) return false;
        await client.query(`SELECT set_config('app.worker', 'coexistence', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const connection = await client.query(
          `SELECT 1 FROM company_onboarding WHERE tenant_id = $1 AND waba_id = $2 FOR UPDATE`,
          [tenantId, event.wabaId],
        );
        if (!connection.rowCount) return false;
        const inserted = await client.query(
          `INSERT INTO coexistence_sync_events (tenant_id, digest, kind, progress, error_code)
          VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING digest`,
          [
            tenantId,
            event.digest,
            event.kind,
            event.kind === 'HISTORY' ? event.progress : null,
            event.kind === 'HISTORY' ? event.errorCode : null,
          ],
        );
        if (!inserted.rowCount) return true;
        if (event.kind === 'DISCONNECTED') {
          await client.query(
            `UPDATE company_onboarding SET ai_enabled = false, connection_state = 'NEEDS_ATTENTION',
            sync_failure = 'DISCONNECTED', sync_completed_at = NULL, credential_ciphertext = NULL,
            nonce_sha256 = NULL, nonce_expires_at = NULL, updated_at = now() WHERE tenant_id = $1`,
            [tenantId],
          );
          await client.query(`UPDATE tenants SET onboarding_ai_enabled = false WHERE id = $1`, [
            tenantId,
          ]);
        } else if (event.kind === 'HISTORY') {
          const result =
            event.errorCode === 2593109
              ? 'DECLINED'
              : event.errorCode !== null
                ? 'ERROR'
                : event.progress === 100
                  ? 'COMPLETE'
                  : 'PENDING';
          await client.query(
            `UPDATE company_onboarding SET sync_progress = GREATEST(sync_progress, $3),
            history_result = CASE WHEN $2 IN ('COMPLETE', 'DECLINED') THEN $2 ELSE history_result END,
            sync_failure = CASE WHEN $2 = 'ERROR' THEN 'HISTORY_ERROR' ELSE sync_failure END, updated_at = now()
            WHERE tenant_id = $1 AND history_sync_state IN ('REQUESTING', 'ACCEPTED', 'UNCERTAIN')
              AND sync_completed_at IS NULL
              AND sync_deadline_at > now() AND sync_failure IS DISTINCT FROM 'DISCONNECTED'`,
            [tenantId, result, event.progress ?? 0],
          );
          await finishIfReady(client, tenantId);
        }
        return true;
      });
    },
  };
}
