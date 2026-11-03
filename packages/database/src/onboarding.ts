import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { setTenantPrincipal } from './principal.js';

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

type OnboardingRow = {
  connection_state: 'NOT_CONNECTED' | 'CONNECTING' | 'CONNECTED' | 'NEEDS_ATTENTION';
  phone_number_id: string | null;
  display_phone_number: string | null;
  ai_enabled: boolean;
  sync_state: 'NOT_STARTED' | 'PENDING' | 'COMPLETE' | 'DECLINED' | 'NEEDS_ATTENTION';
  sync_progress: number;
  contacts_sync_state: string;
  history_sync_state: string;
};

export function createOnboardingStore(pool: Pool) {
  async function owner(client: PoolClient, authSubject: string, tenantId: string) {
    await setTenantPrincipal(client, authSubject, tenantId);
    const result = await client.query(
      `SELECT 1 FROM memberships JOIN tenants ON tenants.id = memberships.tenant_id
       WHERE tenant_id = $1 AND auth_subject = $2 AND role = 'OWNER' AND is_active
         AND operational_status = 'ACTIVE'`,
      [tenantId, authSubject],
    );
    return result.rowCount === 1;
  }
  return {
    async provisionCompany(user: { id: string; email: string }, name: string) {
      return transaction(pool, async (client) => {
        await setTenantPrincipal(client, user.id, '00000000-0000-0000-0000-000000000000');
        await client.query(`SELECT set_config('app.self_provision', 'true', true)`);
        await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`company:${user.id}`]);
        if (
          (
            await client.query(
              `SELECT 1 FROM platform_admins WHERE auth_subject = $1 AND is_active`,
              [user.id],
            )
          ).rowCount
        ) {
          return { status: 'platform_account' as const };
        }
        const membership = await client.query<{ tenant_id: string; is_active: boolean }>(
          `SELECT tenant_id, is_active FROM memberships WHERE auth_subject = $1 ORDER BY is_active DESC LIMIT 1`,
          [user.id],
        );
        if (membership.rows[0])
          return membership.rows[0].is_active
            ? { status: 'existing' as const, tenantId: membership.rows[0].tenant_id }
            : { status: 'membership_revoked' as const };
        await client.query(`SELECT set_config('app.auth_email', $1, true)`, [user.email]);
        if (
          (
            await client.query(
              `SELECT 1 FROM tenant_invitations WHERE lower(email) = lower($1)
          AND status = 'PENDING' AND expires_at > now() LIMIT 1`,
              [user.email],
            )
          ).rowCount
        ) {
          return { status: 'invitation_pending' as const };
        }
        const tenantId = randomUUID();
        const base =
          name
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 70) || 'empresa';
        await client.query(`SELECT set_config('app.provision_tenant_id', $1, true)`, [tenantId]);
        await client.query(
          `INSERT INTO tenants (id, slug, name, onboarding_ai_enabled) VALUES ($1, $2, $3, false)`,
          [tenantId, `${base}-${tenantId}`, name],
        );
        await client.query(
          `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, $2, 'OWNER')`,
          [tenantId, user.id],
        );
        await client.query(`INSERT INTO company_onboarding (tenant_id) VALUES ($1)`, [tenantId]);
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
          VALUES ($1, $2, 'COMPANY_SELF_PROVISIONED', 'TENANT', $1)`,
          [tenantId, user.id],
        );
        return { status: 'created' as const, tenantId };
      });
    },

    async getCompanyOnboarding(authSubject: string, tenantId: string) {
      return transaction(pool, async (client) => {
        await setTenantPrincipal(client, authSubject, tenantId);
        const result = await client.query<OnboardingRow & { assistant_ready: boolean }>(
          `SELECT connection_state, phone_number_id, display_phone_number, ai_enabled,
             sync_progress, contacts_sync_state, history_sync_state,
             CASE WHEN sync_failure IS NOT NULL
               OR (sync_completed_at IS NULL AND sync_deadline_at <= now())
               OR (contacts_sync_state = 'REQUESTING' AND contacts_sync_requested_at < now() - interval '1 minute')
               OR (history_sync_state = 'REQUESTING' AND history_sync_requested_at < now() - interval '1 minute')
               THEN 'NEEDS_ATTENTION' WHEN sync_completed_at IS NOT NULL THEN history_result
               WHEN sync_started_at IS NULL THEN 'NOT_STARTED' ELSE 'PENDING' END AS sync_state,
             (EXISTS (SELECT 1 FROM assistant_profile_active WHERE tenant_id = $1)
              AND EXISTS (SELECT 1 FROM active_playbooks WHERE tenant_id = $1)) AS assistant_ready
           FROM company_onboarding WHERE tenant_id = $1`,
          [tenantId],
        );
        const row = result.rows[0];
        return row
          ? {
              connectionState: row.connection_state,
              phoneNumberId: row.phone_number_id,
              displayPhoneNumber: row.display_phone_number,
              aiEnabled: row.ai_enabled,
              assistantReady: row.assistant_ready,
              syncState: row.sync_state,
              syncProgress: row.sync_progress,
              syncCanStart:
                row.sync_state === 'PENDING' &&
                (row.contacts_sync_state === 'NOT_REQUESTED' ||
                  row.history_sync_state === 'NOT_REQUESTED'),
            }
          : null;
      });
    },

    async beginCompanyConnection(authSubject: string, tenantId: string, nonce: string) {
      return transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return false;
        const result = await client.query(
          `UPDATE company_onboarding SET nonce_sha256 = $3,
          nonce_auth_subject = $2, nonce_expires_at = now() + interval '10 minutes',
          connection_state = 'CONNECTING', updated_at = now()
          WHERE tenant_id = $1 AND NOT ai_enabled
            AND (connection_state <> 'CONNECTING' OR nonce_expires_at <= now()
              OR updated_at < now() - interval '15 minutes') RETURNING tenant_id`,
          [tenantId, authSubject, createHash('sha256').update(nonce).digest('hex')],
        );
        return result.rowCount === 1;
      });
    },

    async cancelCompanyConnection(authSubject: string, tenantId: string, nonce: string) {
      return transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return false;
        const result = await client.query(
          `UPDATE company_onboarding SET nonce_sha256 = NULL, nonce_expires_at = NULL,
          nonce_auth_subject = NULL,
          connection_state = CASE WHEN phone_number_id IS NULL THEN 'NOT_CONNECTED' ELSE 'NEEDS_ATTENTION' END,
          updated_at = now()
          WHERE tenant_id = $1 AND nonce_auth_subject = $2 AND nonce_sha256 = $3
            AND connection_state = 'CONNECTING' AND NOT ai_enabled RETURNING tenant_id`,
          [tenantId, authSubject, createHash('sha256').update(nonce).digest('hex')],
        );
        return result.rowCount === 1;
      });
    },

    async consumeCompanyConnectionNonce(authSubject: string, tenantId: string, nonce: string) {
      return transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return false;
        const result = await client.query(
          `UPDATE company_onboarding SET nonce_sha256 = NULL,
          nonce_expires_at = NULL, connection_state = 'CONNECTING', updated_at = now()
          WHERE tenant_id = $1 AND nonce_auth_subject = $2 AND nonce_sha256 = $3
            AND nonce_expires_at > now() AND NOT ai_enabled RETURNING tenant_id`,
          [tenantId, authSubject, createHash('sha256').update(nonce).digest('hex')],
        );
        return result.rowCount === 1;
      });
    },

    async saveCompanyConnection(
      authSubject: string,
      tenantId: string,
      input: {
        phoneNumberId: string;
        wabaId: string;
        displayPhoneNumber: string;
        credentialCiphertext: string;
      },
    ) {
      return transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return false;
        const current = await client.query<{ phone_number_id: string | null }>(
          `SELECT phone_number_id FROM company_onboarding WHERE tenant_id = $1 AND NOT ai_enabled FOR UPDATE`,
          [tenantId],
        );
        if (
          !current.rows[0] ||
          (current.rows[0].phone_number_id &&
            current.rows[0].phone_number_id !== input.phoneNumberId)
        )
          return false;
        // Never reassign a number owned by another company, including hidden RLS rows.
        const integration = await client.query(
          `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id)
          VALUES ($1, $2) ON CONFLICT (phone_number_id) DO UPDATE SET phone_number_id = EXCLUDED.phone_number_id
          WHERE whatsapp_integrations.tenant_id = EXCLUDED.tenant_id RETURNING tenant_id`,
          [input.phoneNumberId, tenantId],
        );
        if (integration.rowCount !== 1) return false;
        // History webhooks have no request ID. After partner removal, an unseen old
        // receipt cannot safely prove completion of a new cycle for the same phone.
        await client.query(
          `UPDATE company_onboarding SET connection_state = 'CONNECTED', phone_number_id = $2,
          display_phone_number = $3, waba_id = $4, credential_ciphertext = $5,
          sync_generation = CASE WHEN sync_failure = 'DISCONNECTED' THEN gen_random_uuid() ELSE sync_generation END,
          contacts_sync_state = CASE WHEN sync_failure = 'DISCONNECTED' THEN 'NOT_REQUESTED' ELSE contacts_sync_state END,
          history_sync_state = CASE WHEN sync_failure = 'DISCONNECTED' THEN 'NOT_REQUESTED' ELSE history_sync_state END,
          history_result = CASE WHEN sync_failure = 'DISCONNECTED' THEN 'PENDING' ELSE history_result END,
          contacts_sync_request_id = CASE WHEN sync_failure = 'DISCONNECTED' THEN NULL ELSE contacts_sync_request_id END,
          history_sync_request_id = CASE WHEN sync_failure = 'DISCONNECTED' THEN NULL ELSE history_sync_request_id END,
          contacts_sync_requested_at = CASE WHEN sync_failure = 'DISCONNECTED' THEN NULL ELSE contacts_sync_requested_at END,
          history_sync_requested_at = CASE WHEN sync_failure = 'DISCONNECTED' THEN NULL ELSE history_sync_requested_at END,
          sync_progress = CASE WHEN sync_failure = 'DISCONNECTED' THEN 0 ELSE sync_progress END,
          sync_started_at = CASE WHEN sync_failure = 'DISCONNECTED' THEN now() ELSE COALESCE(sync_started_at, now()) END,
          sync_deadline_at = CASE WHEN sync_failure = 'DISCONNECTED' THEN now() + interval '23 hours' ELSE COALESCE(sync_deadline_at, now() + interval '23 hours') END,
          sync_failure = CASE WHEN sync_failure = 'DISCONNECTED' THEN 'RECONNECTION_REVIEW_REQUIRED' ELSE sync_failure END,
          updated_at = now() WHERE tenant_id = $1`,
          [
            tenantId,
            input.phoneNumberId,
            input.displayPhoneNumber,
            input.wabaId,
            input.credentialCiphertext,
          ],
        );
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
          VALUES ($1, $2, 'WHATSAPP_COEXISTENCE_CONNECTED', 'TENANT', $1)`,
          [tenantId, authSubject],
        );
        return true;
      });
    },

    async failCompanyConnection(authSubject: string, tenantId: string) {
      await transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return;
        await client.query(
          `UPDATE company_onboarding SET connection_state = 'NEEDS_ATTENTION', updated_at = now()
          WHERE tenant_id = $1 AND connection_state = 'CONNECTING'`,
          [tenantId],
        );
      });
    },

    async pauseCompanyAI(authSubject: string, tenantId: string) {
      return transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return false;
        const result = await client.query(
          `UPDATE company_onboarding SET ai_enabled = false,
          connection_state = 'NEEDS_ATTENTION', nonce_sha256 = NULL, nonce_expires_at = NULL, updated_at = now()
          WHERE tenant_id = $1 RETURNING tenant_id`,
          [tenantId],
        );
        if (!result.rowCount) return false;
        await client.query(`UPDATE tenants SET onboarding_ai_enabled = false WHERE id = $1`, [
          tenantId,
        ]);
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
          VALUES ($1, $2, 'COMPANY_AI_PAUSED_FOR_RECONNECTION', 'TENANT', $1)`,
          [tenantId, authSubject],
        );
        return true;
      });
    },

    async activateCompanyAI(authSubject: string, tenantId: string) {
      return transaction(pool, async (client) => {
        if (!(await owner(client, authSubject, tenantId))) return false;
        const result = await client.query(
          `UPDATE company_onboarding SET ai_enabled = true,
          activated_at = COALESCE(activated_at, now()), updated_at = now()
          WHERE tenant_id = $1 AND connection_state = 'CONNECTED' AND credential_ciphertext IS NOT NULL
            AND sync_completed_at IS NOT NULL AND sync_failure IS NULL
            AND EXISTS (SELECT 1 FROM assistant_profile_active WHERE tenant_id = $1)
            AND EXISTS (SELECT 1 FROM active_playbooks WHERE tenant_id = $1) RETURNING tenant_id`,
          [tenantId],
        );
        if (!result.rowCount) return false;
        await client.query(`UPDATE tenants SET onboarding_ai_enabled = true WHERE id = $1`, [
          tenantId,
        ]);
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
          VALUES ($1, $2, 'COMPANY_AI_ACTIVATED', 'TENANT', $1)`,
          [tenantId, authSubject],
        );
        return true;
      });
    },

    async ingestWhatsAppAppEcho(input: {
      phoneNumberId: string;
      externalMessageId: string;
      to: string;
      messageType: string;
      textBody: string | null;
      sentAt: Date;
    }) {
      return transaction(pool, async (client) => {
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [
          input.phoneNumberId,
        ]);
        const integration = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [input.phoneNumberId],
        );
        const tenantId = integration.rows[0]?.tenant_id;
        if (!tenantId) return false;
        await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const contact = await client.query<{ id: string }>(
          `INSERT INTO contacts (tenant_id, whatsapp_user_id)
          VALUES ($1, $2) ON CONFLICT (tenant_id, whatsapp_user_id) DO UPDATE SET updated_at = now() RETURNING id`,
          [tenantId, input.to],
        );
        // Upsert holds the same conversation lock as beginSalesSend until COMMIT.
        const conversation = await client.query<{ id: string }>(
          `INSERT INTO conversations (tenant_id, contact_id, phone_number_id)
          VALUES ($1, $2, $3) ON CONFLICT (tenant_id, contact_id) DO UPDATE SET updated_at = now() RETURNING id`,
          [tenantId, contact.rows[0]!.id, input.phoneNumberId],
        );
        const id = conversation.rows[0]!.id;
        const inserted = await client.query(
          `INSERT INTO messages (tenant_id, conversation_id, external_message_id,
          direction, message_type, text_body, sent_at, origin) VALUES ($1, $2, $3, 'OUTBOUND', $4, $5, $6, 'WHATSAPP_APP')
          ON CONFLICT (tenant_id, external_message_id) DO NOTHING RETURNING id`,
          [tenantId, id, input.externalMessageId, input.messageType, input.textBody, input.sentAt],
        );
        if (!inserted.rowCount) return true;
        await client.query(
          `UPDATE conversations SET app_takeover_active = CASE WHEN control_state = 'AI_ACTIVE' THEN true ELSE app_takeover_active END,
          control_state = 'HUMAN_ACTIVE', control_updated_at = now(), updated_at = now() WHERE tenant_id = $1 AND id = $2`,
          [tenantId, id],
        );
        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        await client.query(
          `UPDATE conversation_jobs SET generation = generation + 1, updated_at = now()
          WHERE tenant_id = $1 AND conversation_id = $2`,
          [tenantId, id],
        );
        return true;
      });
    },

    async getCompanyCredential(phoneNumberId: string) {
      return transaction(pool, async (client) => {
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [phoneNumberId]);
        const integration = await client.query<{ tenant_id: string }>(
          `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
          [phoneNumberId],
        );
        if (!integration.rows[0]) return null;
        const tenantId = integration.rows[0].tenant_id;
        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const result = await client.query<{
          credential_ciphertext: string | null;
          phone_number_id: string | null;
          ai_enabled: boolean;
          connection_state: string;
          sync_completed_at: Date | null;
          sync_failure: string | null;
        }>(
          `SELECT credential_ciphertext, phone_number_id, ai_enabled, connection_state, sync_completed_at, sync_failure FROM company_onboarding WHERE tenant_id = $1`,
          [tenantId],
        );
        const row = result.rows[0];
        if (!row) return null; // Legacy pilot uses its existing credential.
        if (
          !row.credential_ciphertext ||
          !row.sync_completed_at ||
          row.sync_failure !== null ||
          row.phone_number_id !== phoneNumberId ||
          !row.ai_enabled ||
          row.connection_state !== 'CONNECTED'
        )
          throw new Error('company_not_ready');
        return { tenantId, ciphertext: row.credential_ciphertext };
      });
    },
  };
}
