import { createAiUsageStore } from './ai-usage.js';
export type { AiCallSource, AiUsageMeasurement } from './ai-usage.js';
import { assertRuntimeDatabaseRole } from './runtime-role.js';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
export {
  crmConfigurationSchema,
  emptyCrmConfiguration,
  readyCrmConfiguration,
  parseCrmValue,
  planCrmAutomation,
} from './crm-policy.js';
export type { CrmConfiguration, CrmValue, CrmAutomationPlan } from './crm-policy.js';
import { createOpportunityStore } from './opportunities.js';
import { createInvitationStore } from './invitations.js';
import { createPrivacyStore } from './privacy.js';
import { createPlatformStore } from './platform.js';
import { setTenantPrincipal, type ActorScope } from './principal.js';
import { createMediaStore, type MediaContextItem } from './media.js';
import { createMetricsStore } from './metrics.js';
import { createSettingsStore } from './settings.js';
import { createAssistantStore } from './assistant.js';
import { createCrmStore } from './crm.js';
export { CrmConflictError, CrmPermissionError, CrmValidationError } from './crm.js';
export type {
  CompanyCatalogEntry,
  CompanyConfiguration,
  AssistantDraftInput,
  AssistantDraft,
  PublishedAssistantProfile,
} from './assistant.js';
import { createConfiguratorStore } from './assistant-configurator.js';
import {
  closeActionablePendencies,
  createNotificationStore,
  ensureActionablePendency,
} from './notifications.js';
import {
  createSalesStore,
  enqueueConversationJob,
  quoteScopeFingerprint,
  type OpportunitySummary,
} from './sales.js';

export type TenantMembership = {
  id: string;
  slug: string;
  name: string;
  role: 'OWNER' | 'MEMBER';
  operationalStatus: 'ACTIVE' | 'SUSPENDED';
};

export type WhatsAppIntegrationInput = {
  tenantId: string;
  phoneNumberId: string;
};

export type WhatsAppDeliveryStatusInput = {
  phoneNumberId: string;
  externalMessageId: string;
  status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  occurredAt: Date;
  errorCodes: number[];
};

export type IncomingWhatsAppMedia = {
  externalMediaId: string;
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  mimeType: string | null;
  filename: string | null;
  caption: string | null;
  sourceSha256: string | null;
};

export type IncomingWhatsAppMessage = {
  externalMessageId: string;
  from: string;
  contactName: string | null;
  messageType: string;
  textBody: string | null;
  interaction: { id: string; title: string } | null;
  media: IncomingWhatsAppMedia | null;
  sentAt: Date;
};

export type ConversationControlState = 'AI_ACTIVE' | 'HUMAN_ACTIVE';

export type ConversationListItem = {
  id: string;
  controlState: ConversationControlState;
  humanOwnerAuthSubject: string | null;
  contact: { name: string | null; whatsappUserId: string; relationship: 'LEAD' | 'CUSTOMER' };
  lastMessage: {
    id: string;
    type: string;
    body: string | null;
    sentAt: Date;
  } | null;
  opportunity: OpportunityView | null;
};

export type OpportunityView = {
  id: string;
  result: 'WON' | 'LOST' | null;
  commercialStage: string;
  temperature: 'FRIO' | 'MORNO' | 'QUENTE';
  signals: string[];
  classificationReason: string;
  nextBestAction: string;
  summary: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
    objection: string | null;
  };
};

export type HotLeadActionItem = {
  opportunityId: string;
  conversationId: string;
  contact: { name: string | null; whatsappUserId: string };
  temperature: 'QUENTE';
  classificationReason: string;
  nextBestAction: string;
  updatedAt: Date;
};

export type QuoteRequestView = {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'SENT' | 'REVALIDATION_REQUIRED' | 'CANCELLED';
  conversationId: string;
  opportunityId: string;
  contact: { name: string | null; whatsappUserId: string };
  scope: {
    facts: Array<{ key: string; value: string }>;
    updates: Array<{ key: string; value: string }>;
  };
  createdAt: Date;
};

export type QuoteApprovalInput = {
  valueType: 'ESTIMATE' | 'FINAL';
  amountCents: number;
  conditions: string | null;
};

export type PaymentVerificationView = {
  id: string;
  status: 'PENDING_VERIFICATION' | 'CONFIRMED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND' | 'CANCELLED';
  conversationId: string;
  opportunityId: string;
  quoteRequestId: string;
  quoteVersion: number;
  contact: { name: string | null; whatsappUserId: string };
  quoteAmountCents: number;
  quoteConditions: string | null;
  expectedAmountCents: number | null;
  confirmedAmountCents: number | null;
  paymentPurpose: string;
  sourceExternalMessageId: string;
  receiptReceivedAt: Date;
  verifiedByAuthSubject: string | null;
  verifiedAt: Date | null;
  decisionNote: string | null;
};

export type PaymentDecisionInput = {
  result: 'CONFIRMED' | 'AMOUNT_MISMATCH' | 'NOT_FOUND';
  amountCents: number | null;
  note: string | null;
};

export type HumanAttentionItem = {
  id: string;
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  conversationId: string | null;
  targetId: string;
  reasonCode: string | null;
  openedAt: Date;
};

async function withPrincipal<T>(
  pool: Pool,
  authSubject: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [authSubject]);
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

async function withTenantPrincipal<T>(
  pool: Pool,
  authSubject: string,
  tenantId: string,
  scope: ActorScope,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setTenantPrincipal(client, authSubject, tenantId, scope);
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

export function createDatabase(connectionString: string) {
  const pool = new Pool({ connectionString });
  const sales = createSalesStore(pool);
  const media = createMediaStore(pool);
  const notifications = createNotificationStore(pool);
  const opportunities = createOpportunityStore(pool);
  const invitations = createInvitationStore(pool);
  const privacy = createPrivacyStore(pool);
  const platform = createPlatformStore(pool);
  const metrics = createMetricsStore(pool);
  const settings = createSettingsStore(pool);
  const assistant = createAssistantStore(pool);
  const crm = createCrmStore(pool);
  const configurator = createConfiguratorStore(pool);
  const aiUsage = createAiUsageStore(pool);

  async function hasPlatformSupportAuthority(
    client: PoolClient,
    scope: ActorScope,
  ): Promise<boolean> {
    if (scope !== 'PLATFORM_SUPPORT') return false;
    const result = await client.query<{ allowed: boolean }>(
      `SELECT app_is_platform_admin() AS allowed`,
    );
    return result.rows[0]?.allowed === true;
  }

  async function hasTakeoverPermission(
    client: PoolClient,
    authSubject: string,
    tenantId: string,
    scope: ActorScope = 'TENANT',
  ): Promise<boolean> {
    if (await hasPlatformSupportAuthority(client, scope)) return true;
    const allowed = await client.query(
      `SELECT 1
       FROM memberships
       WHERE tenant_id = $1 AND auth_subject = $2 AND is_active
         AND (
           role = 'OWNER'
           OR EXISTS (
             SELECT 1 FROM membership_permissions
             WHERE tenant_id = $1 AND auth_subject = $2 AND permission = 'ASSUMIR_CHAT' AND is_active
           )
         )`,
      [tenantId, authSubject],
    );
    return allowed.rowCount === 1;
  }

  async function hasQuotePermission(
    client: PoolClient,
    authSubject: string,
    tenantId: string,
    mode: 'view' | 'approve',
    scope: ActorScope = 'TENANT',
  ): Promise<boolean> {
    if (await hasPlatformSupportAuthority(client, scope)) return true;
    const permissions =
      mode === 'approve'
        ? ['APROVAR_REJEITAR_ORCAMENTOS']
        : ['VISUALIZAR_ORCAMENTOS', 'APROVAR_REJEITAR_ORCAMENTOS'];
    const allowed = await client.query(
      `SELECT 1
       FROM memberships
       WHERE tenant_id = $1 AND auth_subject = $2 AND is_active
         AND (
           role = 'OWNER'
           OR EXISTS (
             SELECT 1 FROM membership_permissions
             WHERE tenant_id = $1 AND auth_subject = $2 AND permission = ANY($3::text[]) AND is_active
           )
         )`,
      [tenantId, authSubject, permissions],
    );
    return allowed.rowCount === 1;
  }

  async function hasPaymentPermission(
    client: PoolClient,
    authSubject: string,
    tenantId: string,
    scope: ActorScope = 'TENANT',
  ): Promise<boolean> {
    if (await hasPlatformSupportAuthority(client, scope)) return true;
    const allowed = await client.query(
      `SELECT 1
       FROM memberships
       WHERE tenant_id = $1 AND auth_subject = $2 AND is_active
         AND (
           role = 'OWNER'
           OR EXISTS (
             SELECT 1 FROM membership_permissions
             WHERE tenant_id = $1 AND auth_subject = $2 AND permission = 'APROVAR_PAGAMENTOS' AND is_active
           )
         )`,
      [tenantId, authSubject],
    );
    return allowed.rowCount === 1;
  }

  async function listVisibleTenants(authSubject: string): Promise<TenantMembership[]> {
    return withPrincipal(pool, authSubject, async (client) => {
      const result = await client.query<TenantMembership>(
        `SELECT tenants.id, tenants.slug, tenants.name, memberships.role,
                tenants.operational_status AS "operationalStatus"
         FROM memberships
         JOIN tenants ON tenants.id = memberships.tenant_id
         WHERE memberships.auth_subject = $1 AND memberships.is_active
         ORDER BY tenants.name`,
        [authSubject],
      );
      return result.rows;
    });
  }

  return {
    async assertRuntimeRole() {
      await assertRuntimeDatabaseRole(pool);
    },
    async ready() {
      const result = await pool.query('SELECT 1 AS ok');
      return result.rows[0]?.ok === 1;
    },
    listVisibleTenants,
    async resolveTenantForAuthSubject(authSubject: string) {
      const tenants = await listVisibleTenants(authSubject);
      if (tenants.length === 0) return null;
      if (tenants.length > 1)
        throw new Error(
          'Authenticated identity has multiple memberships but tenant selection is not implemented',
        );
      return tenants[0] ?? null;
    },
    async ingestWhatsAppMessages(phoneNumberId: string, messages: IncomingWhatsAppMessage[]) {
      if (messages.length === 0) return true;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [phoneNumberId]);
        const integration = await client.query<{ tenant_id: string }>(
          'SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1',
          [phoneNumberId],
        );
        const tenantId = integration.rows[0]?.tenant_id;
        if (!tenantId) {
          await client.query('ROLLBACK');
          return false;
        }
        await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const tenant = await client.query<{ operational_status: 'ACTIVE' | 'SUSPENDED' }>(
          'SELECT operational_status FROM tenants WHERE id=$1',
          [tenantId],
        );
        const activePlaybook = await client.query(
          'SELECT 1 FROM active_playbooks WHERE tenant_id = $1',
          [tenantId],
        );
        const salesReady =
          tenant.rows[0]?.operational_status === 'ACTIVE' && activePlaybook.rowCount === 1;

        for (const message of messages) {
          const contact = await client.query<{ id: string }>(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, whatsapp_user_id) DO UPDATE
             SET display_name = CASE WHEN contacts.display_name_edited THEN contacts.display_name
               ELSE COALESCE(EXCLUDED.display_name, contacts.display_name) END, updated_at = now()
             RETURNING id`,
            [tenantId, message.from, message.contactName],
          );
          const contactId = contact.rows[0]!.id;
          const conversation = await client.query<{
            id: string;
            control_state: ConversationControlState;
          }>(
            `INSERT INTO conversations (tenant_id, contact_id, phone_number_id)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, contact_id) DO UPDATE
             SET phone_number_id = EXCLUDED.phone_number_id, updated_at = now()
             RETURNING id, control_state`,
            [tenantId, contactId, phoneNumberId],
          );
          const insertedMessage = await client.query<{ id: string }>(
            `INSERT INTO messages (
               tenant_id, conversation_id, external_message_id, message_type,
               text_body, interactive_reply_id, interactive_reply_title, sent_at
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             ON CONFLICT (tenant_id, external_message_id) DO NOTHING
             RETURNING id`,
            [
              tenantId,
              conversation.rows[0]!.id,
              message.externalMessageId,
              message.messageType,
              message.textBody,
              message.interaction?.id ?? null,
              message.interaction?.title ?? null,
              message.sentAt,
            ],
          );
          const insertedMessageId = insertedMessage.rows[0]?.id;
          if (insertedMessageId && message.media) {
            const storageKey = `${tenantId}/${message.externalMessageId}/${message.media.externalMediaId}`;
            await client.query(
              `INSERT INTO message_media (
                 tenant_id, message_id, external_media_id, kind, mime_type,
                 filename, caption, source_sha256, storage_key
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
               ON CONFLICT (tenant_id, message_id) DO NOTHING`,
              [
                tenantId,
                insertedMessageId,
                message.media.externalMediaId,
                message.media.kind,
                message.media.mimeType,
                message.media.filename,
                message.media.caption,
                message.media.sourceSha256,
                storageKey,
              ],
            );
          }
          if (
            salesReady &&
            conversation.rows[0]!.control_state === 'AI_ACTIVE' &&
            insertedMessage.rowCount === 1 &&
            (message.messageType === 'text' ||
              message.media !== null ||
              message.interaction !== null)
          ) {
            await enqueueConversationJob(client, {
              tenantId,
              conversationId: conversation.rows[0]!.id,
              phoneNumberId,
              latestExternalMessageId: message.externalMessageId,
            });
            await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
          }
        }
        // ponytail: per-message inserts fit pilot volume; batch only if measured webhook latency demands it.
        await client.query('COMMIT');
        return true;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async recordWhatsAppDeliveryStatuses(statuses: WhatsAppDeliveryStatusInput[]) {
      if (statuses.length === 0) return true;
      const byPhone = new Map<string, WhatsAppDeliveryStatusInput[]>();
      for (const status of statuses) {
        const items = byPhone.get(status.phoneNumberId) ?? [];
        items.push(status);
        byPhone.set(status.phoneNumberId, items);
      }

      for (const [phoneNumberId, items] of byPhone) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`SELECT set_config('app.phone_number_id', $1, true)`, [phoneNumberId]);
          const integration = await client.query<{ tenant_id: string }>(
            `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
            [phoneNumberId],
          );
          const tenantId = integration.rows[0]?.tenant_id;
          if (!tenantId) {
            await client.query('ROLLBACK');
            return false;
          }
          await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
          await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);

          for (const status of items) {
            const updated = await client.query<{ id: string; conversation_id: string }>(
              `UPDATE messages
               SET delivery_status = $3, delivery_status_at = $4, delivery_error_codes = $5
               WHERE tenant_id = $1
                 AND external_message_id = $2
                 AND direction = 'OUTBOUND'
                 AND (
                   delivery_status_at IS NULL
                   OR delivery_status_at < $4
                   OR (delivery_status_at = $4 AND delivery_status IS DISTINCT FROM $3)
                 )
                 AND (
                   CASE delivery_status
                     WHEN 'SENT' THEN 1
                     WHEN 'DELIVERED' THEN 2
                     WHEN 'READ' THEN 3
                     WHEN 'FAILED' THEN 4
                     ELSE 0
                   END
                   <=
                   CASE $3
                     WHEN 'SENT' THEN 1
                     WHEN 'DELIVERED' THEN 2
                     WHEN 'READ' THEN 3
                     WHEN 'FAILED' THEN 4
                     ELSE 0
                   END
                 )
               RETURNING id, conversation_id`,
              [
                tenantId,
                status.externalMessageId,
                status.status,
                status.occurredAt,
                status.errorCodes,
              ],
            );
            const message = updated.rows[0];
            if (!message || status.status !== 'FAILED') continue;

            const failedQuote = await client.query<{ quote_request_id: string }>(
              `UPDATE quote_versions
               SET send_state = 'UNCERTAIN', presented_at = NULL, expires_at = NULL
               WHERE tenant_id = $1
                 AND external_message_id = $2
                 AND send_state = 'SENT'
               RETURNING quote_request_id`,
              [tenantId, status.externalMessageId],
            );
            const quoteRequestId = failedQuote.rows[0]?.quote_request_id;
            if (quoteRequestId) {
              await client.query(
                `UPDATE quote_requests SET status = 'APPROVED', updated_at = now()
                 WHERE tenant_id = $1 AND id = $2 AND status = 'SENT'`,
                [tenantId, quoteRequestId],
              );
            }

            await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
            await ensureActionablePendency(client, {
              tenantId,
              kind: 'CRITICAL_BLOCK',
              dedupeKey: `whatsapp-delivery:${status.externalMessageId}`,
              targetType: 'MESSAGE',
              targetId: message.id,
              conversationId: message.conversation_id,
              requiredPermission: 'ASSUMIR_CHAT',
              reasonCode: status.errorCodes.includes(131047)
                ? 'WHATSAPP_WINDOW_CLOSED'
                : 'WHATSAPP_DELIVERY_FAILED',
            });
            await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
          }

          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      }
      return true;
    },
    async listConversations(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<ConversationListItem[]> {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const result = await client.query<{
          id: string;
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
          display_name: string | null;
          whatsapp_user_id: string;
          relationship: 'LEAD' | 'CUSTOMER';
          last_message_id: string | null;
          message_type: string | null;
          text_body: string | null;
          sent_at: Date | null;
          opportunity_id: string | null;
          opportunity_result: 'WON' | 'LOST' | null;
          commercial_stage: string | null;
          temperature: OpportunityView['temperature'] | null;
          signals: string[] | null;
          classification_reason: string | null;
          next_best_action: string | null;
          opportunity_summary: OpportunityView['summary'] | null;
        }>(
          `SELECT
             conversations.id,
             conversations.control_state,
             conversations.human_owner_auth_subject,
             contacts.display_name,
             contacts.whatsapp_user_id,
             contacts.relationship,
             latest.id AS last_message_id,
             latest.message_type,
             latest.text_body,
             latest.sent_at,
             opportunities.id AS opportunity_id,
             opportunities.result AS opportunity_result,
             opportunities.commercial_stage,
             opportunities.temperature,
             opportunities.signals,
             opportunities.classification_reason,
             opportunities.next_best_action,
             opportunities.summary AS opportunity_summary
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           LEFT JOIN LATERAL (
             SELECT messages.id, messages.message_type, messages.text_body, messages.sent_at
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
             ORDER BY messages.sent_at DESC, messages.received_at DESC
             LIMIT 1
           ) latest ON true
           LEFT JOIN LATERAL (
             SELECT opportunity.*
             FROM opportunities AS opportunity
             WHERE opportunity.tenant_id = conversations.tenant_id
               AND opportunity.conversation_id = conversations.id
             ORDER BY (opportunity.result IS NULL) DESC, opportunity.updated_at DESC
             LIMIT 1
           ) AS opportunities ON true
           WHERE conversations.tenant_id = $1
           ORDER BY COALESCE(latest.sent_at, conversations.updated_at) DESC`,
          [tenantId],
        );
        return result.rows.map((row) => ({
          id: row.id,
          controlState: row.control_state,
          humanOwnerAuthSubject: row.human_owner_auth_subject,
          contact: {
            name: row.display_name,
            whatsappUserId: row.whatsapp_user_id,
            relationship: row.relationship,
          },
          lastMessage:
            row.last_message_id && row.message_type && row.sent_at
              ? {
                  id: row.last_message_id,
                  type: row.message_type,
                  body: row.text_body,
                  sentAt: row.sent_at,
                }
              : null,
          opportunity:
            row.opportunity_id &&
            row.commercial_stage &&
            row.temperature &&
            row.signals &&
            row.classification_reason &&
            row.next_best_action &&
            row.opportunity_summary
              ? {
                  id: row.opportunity_id,
                  result: row.opportunity_result,
                  commercialStage: row.commercial_stage,
                  temperature: row.temperature,
                  signals: row.signals,
                  classificationReason: row.classification_reason,
                  nextBestAction: row.next_best_action,
                  summary: row.opportunity_summary,
                }
              : null,
        }));
      });
    },
    async listActionCenter(authSubject: string, tenantId: string, scope: ActorScope = 'TENANT') {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        // `NONE` means the engine did not propose another structured action for this hot lead.
        const result = await client.query<{
          opportunity_id: string;
          conversation_id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          classification_reason: string;
          next_best_action: string;
          updated_at: Date;
        }>(
          `SELECT opportunities.id AS opportunity_id,
                  opportunities.conversation_id,
                  contacts.display_name,
                  contacts.whatsapp_user_id,
                  opportunities.classification_reason,
                  opportunities.next_best_action,
                  opportunities.updated_at
           FROM opportunities
           JOIN contacts
             ON contacts.tenant_id = opportunities.tenant_id
            AND contacts.id = opportunities.contact_id
           WHERE opportunities.tenant_id = $1
             AND opportunities.temperature = 'QUENTE'
             AND opportunities.proposed_action = 'NONE'
             AND opportunities.result IS NULL
           ORDER BY opportunities.updated_at DESC`,
          [tenantId],
        );
        const items: HotLeadActionItem[] = result.rows.map((row) => ({
          opportunityId: row.opportunity_id,
          conversationId: row.conversation_id,
          contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
          temperature: 'QUENTE',
          classificationReason: row.classification_reason,
          nextBestAction: row.next_best_action,
          updatedAt: row.updated_at,
        }));

        let quoteItems: QuoteRequestView[] = [];
        if (await hasQuotePermission(client, authSubject, tenantId, 'view', scope)) {
          const quotes = await client.query<{
            id: string;
            status: QuoteRequestView['status'];
            conversation_id: string;
            opportunity_id: string;
            display_name: string | null;
            whatsapp_user_id: string;
            scope_snapshot: QuoteRequestView['scope'];
            created_at: Date;
          }>(
            `SELECT quote_requests.id, quote_requests.status,
                    quote_requests.conversation_id, quote_requests.opportunity_id,
                    contacts.display_name, contacts.whatsapp_user_id,
                    quote_requests.scope_snapshot, quote_requests.created_at
             FROM quote_requests
             JOIN contacts
               ON contacts.tenant_id = quote_requests.tenant_id
              AND contacts.id = quote_requests.contact_id
             WHERE quote_requests.tenant_id = $1 AND quote_requests.status = 'PENDING'
             ORDER BY quote_requests.created_at`,
            [tenantId],
          );
          quoteItems = quotes.rows.map((row) => ({
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            scope: row.scope_snapshot,
            createdAt: row.created_at,
          }));
        }
        let paymentItems: PaymentVerificationView[] = [];
        let confirmedValueCents = 0;
        if (await hasPaymentPermission(client, authSubject, tenantId, scope)) {
          const payments = await client.query<{
            id: string;
            status: PaymentVerificationView['status'];
            conversation_id: string;
            opportunity_id: string;
            quote_request_id: string;
            quote_version: number;
            display_name: string | null;
            whatsapp_user_id: string;
            quote_amount_cents: string;
            quote_conditions: string | null;
            expected_amount_cents: string | null;
            confirmed_amount_cents: string | null;
            payment_purpose: string;
            source_external_message_id: string;
            receipt_received_at: Date;
            verified_by_auth_subject: string | null;
            verified_at: Date | null;
            decision_note: string | null;
          }>(
            `SELECT payment_verifications.id, payment_verifications.status,
                    payment_verifications.conversation_id, payment_verifications.opportunity_id,
                    payment_verifications.quote_request_id, payment_verifications.quote_version,
                    contacts.display_name, contacts.whatsapp_user_id,
                    quote_versions.amount_cents AS quote_amount_cents,
                    quote_versions.conditions AS quote_conditions,
                    payment_verifications.expected_amount_cents,
                    payment_verifications.confirmed_amount_cents,
                    payment_verifications.payment_purpose,
                    payment_verifications.source_external_message_id,
                    payment_verifications.receipt_received_at,
                    payment_verifications.verified_by_auth_subject,
                    payment_verifications.verified_at,
                    payment_verifications.decision_note
             FROM payment_verifications
             JOIN contacts
               ON contacts.tenant_id = payment_verifications.tenant_id
              AND contacts.id = payment_verifications.contact_id
             JOIN quote_versions
               ON quote_versions.tenant_id = payment_verifications.tenant_id
              AND quote_versions.quote_request_id = payment_verifications.quote_request_id
              AND quote_versions.version = payment_verifications.quote_version
             WHERE payment_verifications.tenant_id = $1
               AND payment_verifications.status = 'PENDING_VERIFICATION'
             ORDER BY payment_verifications.receipt_received_at`,
            [tenantId],
          );
          paymentItems = payments.rows.map((row) => ({
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            quoteRequestId: row.quote_request_id,
            quoteVersion: row.quote_version,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            quoteAmountCents: Number(row.quote_amount_cents),
            quoteConditions: row.quote_conditions,
            expectedAmountCents:
              row.expected_amount_cents === null ? null : Number(row.expected_amount_cents),
            confirmedAmountCents:
              row.confirmed_amount_cents === null ? null : Number(row.confirmed_amount_cents),
            paymentPurpose: row.payment_purpose,
            sourceExternalMessageId: row.source_external_message_id,
            receiptReceivedAt: row.receipt_received_at,
            verifiedByAuthSubject: row.verified_by_auth_subject,
            verifiedAt: row.verified_at,
            decisionNote: row.decision_note,
          }));
          const financial = await client.query<{ total: string }>(
            `SELECT COALESCE(sum(confirmed_amount_cents), 0)::text AS total
             FROM payment_verifications
             WHERE tenant_id = $1 AND status = 'CONFIRMED'`,
            [tenantId],
          );
          confirmedValueCents = Number(financial.rows[0]?.total ?? 0);
        }
        const humanAttention = await client.query<{
          id: string;
          kind: HumanAttentionItem['kind'];
          conversation_id: string | null;
          target_id: string;
          reason_code: string | null;
          opened_at: Date;
        }>(
          `SELECT id, kind, conversation_id, target_id, reason_code, opened_at
           FROM actionable_pendencies
           WHERE tenant_id = $1 AND status = 'OPEN'
             AND kind IN ('HUMAN_REQUEST', 'CRITICAL_BLOCK')
           ORDER BY opened_at`,
          [tenantId],
        );
        const humanItems: HumanAttentionItem[] = humanAttention.rows.map((row) => ({
          id: row.id,
          kind: row.kind,
          conversationId: row.conversation_id,
          targetId: row.target_id,
          reasonCode: row.reason_code,
          openedAt: row.opened_at,
        }));
        return {
          quotesAwaitingValue: { count: quoteItems.length, items: quoteItems },
          paymentsAwaitingVerification: { count: paymentItems.length, items: paymentItems },
          humanAttention: { count: humanItems.length, items: humanItems },
          confirmedValueCents,
          hotLeadsWithoutNextStep: { count: items.length, items },
        };
      });
    },
    async getQuoteRequest(
      authSubject: string,
      tenantId: string,
      requestId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasQuotePermission(client, authSubject, tenantId, 'view', scope))) {
          return { status: 'forbidden' as const };
        }
        const request = await client.query<{
          id: string;
          status: QuoteRequestView['status'];
          conversation_id: string;
          opportunity_id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          scope_snapshot: QuoteRequestView['scope'];
          created_at: Date;
        }>(
          `SELECT quote_requests.id, quote_requests.status,
                  quote_requests.conversation_id, quote_requests.opportunity_id,
                  contacts.display_name, contacts.whatsapp_user_id,
                  quote_requests.scope_snapshot, quote_requests.created_at
           FROM quote_requests
           JOIN contacts
             ON contacts.tenant_id = quote_requests.tenant_id
            AND contacts.id = quote_requests.contact_id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2`,
          [tenantId, requestId],
        );
        const row = request.rows[0];
        if (!row) return { status: 'not_found' as const };
        const versions = await client.query<{
          version: number;
          value_type: 'ESTIMATE' | 'FINAL';
          amount_cents: string;
          conditions: string | null;
          approved_by_auth_subject: string;
          approved_at: Date;
          send_state: 'SENDING' | 'SENT' | 'UNCERTAIN';
          external_message_id: string | null;
          presented_at: Date | null;
          expires_at: Date | null;
        }>(
          `SELECT version, value_type, amount_cents, conditions, approved_by_auth_subject,
                  approved_at, send_state, external_message_id, presented_at, expires_at
           FROM quote_versions
           WHERE tenant_id = $1 AND quote_request_id = $2
           ORDER BY version`,
          [tenantId, requestId],
        );
        return {
          status: 'ok' as const,
          quote: {
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            scope: row.scope_snapshot,
            createdAt: row.created_at,
            versions: versions.rows.map((version) => ({
              version: version.version,
              valueType: version.value_type,
              amountCents: Number(version.amount_cents),
              conditions: version.conditions,
              approvedByAuthSubject: version.approved_by_auth_subject,
              approvedAt: version.approved_at,
              sendState: version.send_state,
              externalMessageId: version.external_message_id,
              presentedAt: version.presented_at,
              expiresAt: version.expires_at,
            })),
          },
        };
      });
    },
    async prepareQuoteApproval(
      authSubject: string,
      tenantId: string,
      requestId: string,
      input: QuoteApprovalInput,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasQuotePermission(client, authSubject, tenantId, 'approve', scope))) {
          return { status: 'forbidden' as const };
        }
        const request = await client.query<{
          status: QuoteRequestView['status'];
          scope_fingerprint: string;
          opportunity_summary: OpportunitySummary;
          conversation_id: string;
          control_state: ConversationControlState;
          phone_number_id: string | null;
          whatsapp_user_id: string;
        }>(
          `SELECT quote_requests.status, quote_requests.scope_fingerprint,
                  opportunities.summary AS opportunity_summary,
                  quote_requests.conversation_id, conversations.control_state,
                  conversations.phone_number_id, contacts.whatsapp_user_id
           FROM quote_requests
           JOIN opportunities
             ON opportunities.tenant_id = quote_requests.tenant_id
            AND opportunities.id = quote_requests.opportunity_id
           JOIN conversations
             ON conversations.tenant_id = quote_requests.tenant_id
            AND conversations.id = quote_requests.conversation_id
           JOIN contacts
             ON contacts.tenant_id = quote_requests.tenant_id
            AND contacts.id = quote_requests.contact_id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2
           FOR UPDATE OF quote_requests`,
          [tenantId, requestId],
        );
        const row = request.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.status !== 'PENDING') return { status: 'conflict' as const };
        if (quoteScopeFingerprint(row.opportunity_summary) !== row.scope_fingerprint) {
          await client.query(
            `UPDATE quote_requests
             SET status = 'REVALIDATION_REQUIRED', updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, requestId],
          );
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          await closeActionablePendencies(client, {
            tenantId,
            status: 'REPLACED',
            kind: 'QUOTE_REQUEST',
            targetId: requestId,
          });
          return { status: 'stale' as const };
        }
        if (row.control_state !== 'AI_ACTIVE' || !row.phone_number_id) {
          return { status: 'conflict' as const };
        }
        const versionNumber = await client.query<{ next_version: number }>(
          `SELECT COALESCE(max(version), 0) + 1 AS next_version
           FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2`,
          [tenantId, requestId],
        );
        const version = Number(versionNumber.rows[0]?.next_version ?? 1);
        await client.query(
          `INSERT INTO quote_versions (
             tenant_id, quote_request_id, version, value_type, amount_cents,
             conditions, approved_by_auth_subject
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            tenantId,
            requestId,
            version,
            input.valueType,
            input.amountCents,
            input.conditions,
            authSubject,
          ],
        );
        await client.query(
          `UPDATE quote_requests SET status = 'APPROVED', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, requestId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await closeActionablePendencies(client, {
          tenantId,
          status: 'RESOLVED',
          kind: 'QUOTE_REQUEST',
          targetId: requestId,
        });
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'QUOTE_APPROVED', 'QUOTE_REQUEST', $3, $4)`,
          [tenantId, authSubject, requestId, correlationId],
        );
        return {
          status: 'ok' as const,
          version,
          conversationId: row.conversation_id,
          phoneNumberId: row.phone_number_id,
          to: row.whatsapp_user_id,
          ...input,
        };
      });
    },
    async completeQuoteSend(
      authSubject: string,
      tenantId: string,
      requestId: string,
      version: number,
      externalMessageId: string,
      body: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const prepared = await client.query<{ conversation_id: string }>(
          `SELECT quote_requests.conversation_id
           FROM quote_requests
           JOIN quote_versions
             ON quote_versions.tenant_id = quote_requests.tenant_id
            AND quote_versions.quote_request_id = quote_requests.id
           WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2
             AND quote_requests.status = 'APPROVED'
             AND quote_versions.version = $3
             AND quote_versions.send_state = 'SENDING'
             AND quote_versions.approved_by_auth_subject = $4
           FOR UPDATE OF quote_requests, quote_versions`,
          [tenantId, requestId, version, authSubject],
        );
        const row = prepared.rows[0];
        if (!row) return false;
        await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [tenantId, row.conversation_id, externalMessageId, body],
        );
        await client.query(
          `UPDATE quote_versions
           SET send_state = 'SENT', external_message_id = $4,
               presented_at = now(), expires_at = now() + interval '7 days'
           WHERE tenant_id = $1 AND quote_request_id = $2 AND version = $3`,
          [tenantId, requestId, version, externalMessageId],
        );
        await client.query(
          `UPDATE quote_requests SET status = 'SENT', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, requestId],
        );
        await client.query(
          `UPDATE conversations
           SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL,
               control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.conversation_id],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'QUOTE_SENT', 'QUOTE_REQUEST', $3, $4)`,
          [tenantId, authSubject, requestId, correlationId],
        );
        return true;
      });
    },
    async markQuoteSendUncertain(
      authSubject: string,
      tenantId: string,
      requestId: string,
      version: number,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const updated = await client.query<{ conversation_id: string }>(
          `UPDATE quote_versions AS versions
           SET send_state = 'UNCERTAIN'
           FROM quote_requests AS requests
           WHERE versions.tenant_id = $1
             AND versions.quote_request_id = $2
             AND versions.version = $3
             AND versions.approved_by_auth_subject = $4
             AND versions.send_state = 'SENDING'
             AND requests.tenant_id = versions.tenant_id
             AND requests.id = versions.quote_request_id
           RETURNING requests.conversation_id`,
          [tenantId, requestId, version, authSubject],
        );
        const conversationId = updated.rows[0]?.conversation_id;
        if (!conversationId) return;
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        await ensureActionablePendency(client, {
          tenantId,
          kind: 'CRITICAL_BLOCK',
          dedupeKey: `quote-send:${requestId}`,
          targetType: 'CONVERSATION',
          targetId: conversationId,
          conversationId,
          requiredPermission: 'ASSUMIR_CHAT',
          reasonCode: 'QUOTE_SEND_UNCERTAIN',
        });
      });
    },

    async getPaymentVerification(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasPaymentPermission(client, authSubject, tenantId, scope))) {
          return { status: 'forbidden' as const };
        }
        const result = await client.query<{
          id: string;
          status: PaymentVerificationView['status'];
          conversation_id: string;
          opportunity_id: string;
          quote_request_id: string;
          quote_version: number;
          display_name: string | null;
          whatsapp_user_id: string;
          quote_amount_cents: string;
          quote_conditions: string | null;
          expected_amount_cents: string | null;
          confirmed_amount_cents: string | null;
          payment_purpose: string;
          source_external_message_id: string;
          receipt_received_at: Date;
          verified_by_auth_subject: string | null;
          verified_at: Date | null;
          decision_note: string | null;
        }>(
          `SELECT payment_verifications.id, payment_verifications.status,
                  payment_verifications.conversation_id, payment_verifications.opportunity_id,
                  payment_verifications.quote_request_id, payment_verifications.quote_version,
                  contacts.display_name, contacts.whatsapp_user_id,
                  quote_versions.amount_cents AS quote_amount_cents,
                  quote_versions.conditions AS quote_conditions,
                  payment_verifications.expected_amount_cents,
                  payment_verifications.confirmed_amount_cents,
                  payment_verifications.payment_purpose,
                  payment_verifications.source_external_message_id,
                  payment_verifications.receipt_received_at,
                  payment_verifications.verified_by_auth_subject,
                  payment_verifications.verified_at,
                  payment_verifications.decision_note
           FROM payment_verifications
           JOIN contacts
             ON contacts.tenant_id = payment_verifications.tenant_id
            AND contacts.id = payment_verifications.contact_id
           JOIN quote_versions
             ON quote_versions.tenant_id = payment_verifications.tenant_id
            AND quote_versions.quote_request_id = payment_verifications.quote_request_id
            AND quote_versions.version = payment_verifications.quote_version
           WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2`,
          [tenantId, verificationId],
        );
        const row = result.rows[0];
        if (!row) return { status: 'not_found' as const };
        return {
          status: 'ok' as const,
          verification: {
            id: row.id,
            status: row.status,
            conversationId: row.conversation_id,
            opportunityId: row.opportunity_id,
            quoteRequestId: row.quote_request_id,
            quoteVersion: row.quote_version,
            contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
            quoteAmountCents: Number(row.quote_amount_cents),
            quoteConditions: row.quote_conditions,
            expectedAmountCents:
              row.expected_amount_cents === null ? null : Number(row.expected_amount_cents),
            confirmedAmountCents:
              row.confirmed_amount_cents === null ? null : Number(row.confirmed_amount_cents),
            paymentPurpose: row.payment_purpose,
            sourceExternalMessageId: row.source_external_message_id,
            receiptReceivedAt: row.receipt_received_at,
            verifiedByAuthSubject: row.verified_by_auth_subject,
            verifiedAt: row.verified_at,
            decisionNote: row.decision_note,
          } satisfies PaymentVerificationView,
        };
      });
    },
    async decidePaymentVerification(
      authSubject: string,
      tenantId: string,
      verificationId: string,
      input: PaymentDecisionInput,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasPaymentPermission(client, authSubject, tenantId, scope))) {
          return { status: 'forbidden' as const };
        }
        const verification = await client.query<{
          status: PaymentVerificationView['status'];
          opportunity_id: string;
          opportunity_result: 'WON' | 'LOST' | null;
          contact_id: string;
          conversation_id: string;
        }>(
          `SELECT payment_verifications.status, payment_verifications.opportunity_id,
                  opportunities.result AS opportunity_result,
                  payment_verifications.contact_id, payment_verifications.conversation_id
           FROM payment_verifications
           JOIN opportunities
             ON opportunities.tenant_id = payment_verifications.tenant_id
            AND opportunities.id = payment_verifications.opportunity_id
           JOIN conversations
             ON conversations.tenant_id = payment_verifications.tenant_id
            AND conversations.id = payment_verifications.conversation_id
           WHERE payment_verifications.tenant_id = $1 AND payment_verifications.id = $2
           FOR UPDATE OF payment_verifications, opportunities, conversations`,
          [tenantId, verificationId],
        );
        const row = verification.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.status !== 'PENDING_VERIFICATION') {
          return row.status === input.result
            ? { status: 'ok' as const, result: row.status, idempotent: true }
            : { status: 'conflict' as const };
        }

        if (input.result !== 'CONFIRMED') {
          await client.query(
            `UPDATE payment_verifications
             SET status = $3, confirmed_amount_cents = NULL,
                 verified_by_auth_subject = $4, verified_at = now(),
                 decision_note = $5, updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING_VERIFICATION'`,
            [tenantId, verificationId, input.result, authSubject, input.note],
          );
          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
             ) VALUES ($1, $2, $3, 'PAYMENT_VERIFICATION', $4, $5)`,
            [
              tenantId,
              authSubject,
              input.result === 'AMOUNT_MISMATCH' ? 'PAYMENT_AMOUNT_MISMATCH' : 'PAYMENT_NOT_FOUND',
              verificationId,
              correlationId,
            ],
          );
          await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
          await closeActionablePendencies(client, {
            tenantId,
            status: 'RESOLVED',
            kind: 'PAYMENT_VERIFICATION',
            targetId: verificationId,
          });
          return { status: 'ok' as const, result: input.result, idempotent: false };
        }

        if (row.opportunity_result === 'LOST') return { status: 'conflict' as const };
        if (row.opportunity_result === 'WON') {
          await client.query(
            `UPDATE payment_verifications
             SET status = 'CANCELLED', verified_by_auth_subject = $3, verified_at = now(),
                 decision_note = 'Opportunity already closed as WON', updated_at = now()
             WHERE tenant_id = $1 AND id = $2`,
            [tenantId, verificationId, authSubject],
          );
          return { status: 'conflict' as const };
        }
        if (!input.amountCents) return { status: 'invalid' as const };
        const sending = await client.query(
          `SELECT 1 FROM conversation_jobs
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
           LIMIT 1`,
          [tenantId, row.conversation_id],
        );
        if (sending.rowCount) return { status: 'busy' as const };

        await client.query(
          `UPDATE payment_verifications
           SET status = 'CONFIRMED', confirmed_amount_cents = $3,
               verified_by_auth_subject = $4, verified_at = now(),
               decision_note = $5, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING_VERIFICATION'`,
          [tenantId, verificationId, input.amountCents, authSubject, input.note],
        );
        await client.query(
          `UPDATE opportunities
           SET result = 'WON', commercial_stage = 'WON', won_at = now(),
               won_by_auth_subject = $3, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND result IS NULL`,
          [tenantId, row.opportunity_id, authSubject],
        );
        await client.query(
          `UPDATE contacts SET relationship = 'CUSTOMER', updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.contact_id],
        );
        const canOwnConversation = await hasTakeoverPermission(
          client,
          authSubject,
          tenantId,
          scope,
        );
        await client.query(
          `UPDATE conversations
           SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = $3,
               control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.conversation_id, canOwnConversation ? authSubject : null],
        );
        await client.query(
          `UPDATE conversation_jobs
           SET processed_generation = GREATEST(processed_generation, generation),
               processing_generation = NULL, claim_token = NULL, lease_until = NULL,
               last_error = 'Opportunity closed WON after payment confirmation', updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state <> 'SENDING'`,
          [tenantId, row.conversation_id],
        );
        await client.query(
          `UPDATE payment_verifications
           SET status = 'CANCELLED', updated_at = now(),
               decision_note = 'Superseded by confirmed payment verification'
           WHERE tenant_id = $1 AND opportunity_id = $2 AND id <> $3
             AND status = 'PENDING_VERIFICATION'`,
          [tenantId, row.opportunity_id, verificationId],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PAYMENT_CONFIRMED', 'PAYMENT_VERIFICATION', $3, $4)`,
          [tenantId, authSubject, verificationId, correlationId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await closeActionablePendencies(client, {
          tenantId,
          status: 'RESOLVED',
          kind: 'PAYMENT_VERIFICATION',
          targetId: verificationId,
        });
        await closeActionablePendencies(client, {
          tenantId,
          status: 'ASSUMED',
          conversationId: row.conversation_id,
        });
        return { status: 'ok' as const, result: 'CONFIRMED' as const, idempotent: false };
      });
    },

    async getConversation(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const conversation = await client.query<{
          id: string;
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
          display_name: string | null;
          whatsapp_user_id: string;
        }>(
          `SELECT conversations.id, conversations.control_state,
                  conversations.human_owner_auth_subject,
                  contacts.display_name, contacts.whatsapp_user_id
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return null;
        const messages = await client.query<{
          id: string;
          direction: 'INBOUND' | 'OUTBOUND';
          message_type: string;
          text_body: string | null;
          sent_at: Date;
          delivery_status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null;
          delivery_error_codes: number[];
          media_id: string | null;
          media_kind: MediaContextItem['kind'] | null;
          media_mime_type: string | null;
          media_filename: string | null;
          media_storage_status: 'PENDING' | 'STORED' | 'DELETED' | null;
          media_processing_status: 'PENDING' | 'PROCESSED' | null;
          media_transcript: string | null;
          media_observation: MediaContextItem['observation'];
        }>(
          `SELECT messages.id, messages.direction, messages.message_type, messages.text_body,
                  messages.sent_at, messages.delivery_status, messages.delivery_error_codes,
                  media.id AS media_id, media.kind AS media_kind,
                  media.mime_type AS media_mime_type,
                  media.filename AS media_filename,
                  media.storage_status AS media_storage_status,
                  media.processing_status AS media_processing_status,
                  media.transcript AS media_transcript, media.observation AS media_observation
           FROM messages
           LEFT JOIN message_media AS media
             ON media.tenant_id = messages.tenant_id
            AND media.message_id = messages.id
           WHERE messages.tenant_id = $1 AND messages.conversation_id = $2
           ORDER BY messages.sent_at DESC, messages.received_at DESC
           LIMIT 100`,
          [tenantId, conversationId],
        );
        return {
          id: row.id,
          controlState: row.control_state,
          humanOwnerAuthSubject: row.human_owner_auth_subject,
          contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
          messages: [...messages.rows].reverse().map((message) => ({
            id: message.id,
            direction: message.direction,
            type: message.message_type,
            body: message.text_body,
            deliveryStatus:
              message.direction === 'OUTBOUND' ? (message.delivery_status ?? 'ACCEPTED') : null,
            deliveryErrorCodes:
              message.direction === 'OUTBOUND' ? message.delivery_error_codes : [],
            media:
              message.media_kind && message.media_storage_status
                ? {
                    id: message.media_id!,
                    kind: message.media_kind,
                    mimeType: message.media_mime_type,
                    filename: message.media_filename,
                    storageStatus: message.media_storage_status,
                    status: message.media_processing_status ?? 'PENDING',
                    transcript: message.media_transcript,
                    observation: message.media_observation,
                  }
                : null,
            sentAt: message.sent_at,
          })),
        };
      });
    },
    async getConversationMedia(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      mediaId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const result = await client.query<{
          id: string;
          kind: MediaContextItem['kind'];
          mime_type: string | null;
          filename: string | null;
          storage_key: string;
        }>(
          `SELECT media.id, media.kind, media.mime_type, media.filename, media.storage_key
           FROM message_media AS media
           JOIN messages
             ON messages.tenant_id = media.tenant_id
            AND messages.id = media.message_id
           WHERE media.tenant_id = $1
             AND messages.conversation_id = $2
             AND media.id = $3
             AND media.storage_status = 'STORED'
             AND media.raw_delete_requested_at IS NULL
             AND media.content_expired_at IS NULL
             AND messages.content_expired_at IS NULL`,
          [tenantId, conversationId, mediaId],
        );
        const row = result.rows[0];
        return row
          ? {
              id: row.id,
              kind: row.kind,
              mimeType: row.mime_type,
              filename: row.filename,
              storageKey: row.storage_key,
            }
          : null;
      });
    },
    async takeoverConversation(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasTakeoverPermission(client, authSubject, tenantId, scope))) {
          return { status: 'forbidden' as const };
        }

        const conversation = await client.query<{
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
        }>(
          `SELECT control_state, human_owner_auth_subject
           FROM conversations
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.control_state === 'HUMAN_ACTIVE') {
          if (row.human_owner_auth_subject === authSubject) {
            return { status: 'ok' as const, controlState: 'HUMAN_ACTIVE' as const };
          }
          if (row.human_owner_auth_subject === null) {
            await client.query(
              `UPDATE conversations
               SET human_owner_auth_subject = $3, control_updated_at = now(), updated_at = now()
               WHERE tenant_id = $1 AND id = $2`,
              [tenantId, conversationId, authSubject],
            );
            await client.query(
              `INSERT INTO audit_events (
                 tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
               ) VALUES ($1, $2, 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $4)`,
              [tenantId, authSubject, conversationId, correlationId],
            );
            await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
            await closeActionablePendencies(client, {
              tenantId,
              status: 'ASSUMED',
              conversationId,
            });
            return { status: 'ok' as const, controlState: 'HUMAN_ACTIVE' as const };
          }
          return { status: 'conflict' as const };
        }

        await client.query(`SELECT set_config('app.worker', 'sales', true)`);
        const sending = await client.query(
          `SELECT 1 FROM conversation_jobs
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state = 'SENDING'
           UNION ALL
           SELECT 1
           FROM quote_requests
           JOIN quote_versions
             ON quote_versions.tenant_id = quote_requests.tenant_id
            AND quote_versions.quote_request_id = quote_requests.id
           WHERE quote_requests.tenant_id = $1
             AND quote_requests.conversation_id = $2
             AND quote_versions.send_state = 'SENDING'
           LIMIT 1`,
          [tenantId, conversationId],
        );
        if (sending.rowCount) return { status: 'conflict' as const };

        await client.query(
          `UPDATE conversations
           SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = $3,
               control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, conversationId, authSubject],
        );
        await client.query(
          `UPDATE conversation_jobs
           SET processed_generation = GREATEST(processed_generation, generation),
               processing_generation = NULL, claim_token = NULL, lease_until = NULL,
               last_error = 'Conversation taken over by human', updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND send_state <> 'SENDING'`,
          [tenantId, conversationId],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'CONVERSATION_TAKEOVER', 'CONVERSATION', $3, $4)`,
          [tenantId, authSubject, conversationId, correlationId],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await closeActionablePendencies(client, {
          tenantId,
          status: 'ASSUMED',
          conversationId,
        });
        return { status: 'ok' as const, controlState: 'HUMAN_ACTIVE' as const };
      });
    },
    async returnConversationToAI(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasTakeoverPermission(client, authSubject, tenantId, scope))) {
          return { status: 'forbidden' as const };
        }
        const conversation = await client.query<{
          control_state: ConversationControlState;
          active_opportunity_id: string | null;
          latest_closed_result: 'WON' | 'LOST' | null;
        }>(
          `SELECT conversations.control_state,
                  active.id AS active_opportunity_id,
                  latest_closed.result AS latest_closed_result
           FROM conversations
           LEFT JOIN LATERAL (
             SELECT id FROM opportunities
             WHERE opportunities.tenant_id = conversations.tenant_id
               AND opportunities.conversation_id = conversations.id
               AND opportunities.result IS NULL
             LIMIT 1
           ) AS active ON true
           LEFT JOIN LATERAL (
             SELECT result FROM opportunities
             WHERE opportunities.tenant_id = conversations.tenant_id
               AND opportunities.conversation_id = conversations.id
               AND opportunities.result IS NOT NULL
             ORDER BY opportunities.updated_at DESC
             LIMIT 1
           ) AS latest_closed ON true
           WHERE conversations.tenant_id = $1 AND conversations.id = $2
           FOR UPDATE OF conversations`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (!row.active_opportunity_id && row.latest_closed_result === 'WON') {
          return { status: 'closed_won' as const };
        }
        if (!row.active_opportunity_id && row.latest_closed_result === 'LOST') {
          return { status: 'closed_lost' as const };
        }
        await client.query(
          `UPDATE conversations
           SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL,
               control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, conversationId],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'CONVERSATION_RETURNED_TO_AI', 'CONVERSATION', $3, $4)`,
          [tenantId, authSubject, conversationId, correlationId],
        );
        return { status: 'ok' as const, controlState: 'AI_ACTIVE' as const };
      });
    },
    async autoReturnInactiveHumanConversations(inactivityMs = 15 * 60 * 1_000, limit = 100) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SELECT set_config('app.worker', 'lifecycle', true)`);
        const candidates = await client.query<{
          id: string;
          tenant_id: string;
          phone_number_id: string | null;
          latest_external_message_id: string | null;
        }>(
          `SELECT conversations.id, conversations.tenant_id, conversations.phone_number_id,
                  latest_inbound.external_message_id AS latest_external_message_id
           FROM conversations
           LEFT JOIN LATERAL (
             SELECT messages.external_message_id
             FROM messages
             WHERE messages.tenant_id = conversations.tenant_id
               AND messages.conversation_id = conversations.id
               AND messages.direction = 'INBOUND'
               AND messages.received_at > conversations.control_updated_at
             ORDER BY messages.received_at DESC
             LIMIT 1
           ) AS latest_inbound ON true
           WHERE conversations.control_state = 'HUMAN_ACTIVE'
             AND conversations.human_owner_auth_subject IS NOT NULL
             AND conversations.control_updated_at <= now() - ($1 * interval '1 millisecond')
             AND NOT EXISTS (
               SELECT 1 FROM human_message_attempts
               WHERE human_message_attempts.tenant_id = conversations.tenant_id
                 AND human_message_attempts.conversation_id = conversations.id
                 AND human_message_attempts.status IN ('SENDING', 'UNCERTAIN')
             )
             AND NOT EXISTS (
               SELECT 1
               FROM quote_requests
               JOIN quote_versions
                 ON quote_versions.tenant_id = quote_requests.tenant_id
                AND quote_versions.quote_request_id = quote_requests.id
               WHERE quote_requests.tenant_id = conversations.tenant_id
                 AND quote_requests.conversation_id = conversations.id
                 AND quote_versions.send_state = 'SENDING'
             )
             AND (
               EXISTS (
                 SELECT 1 FROM opportunities
                 WHERE opportunities.tenant_id = conversations.tenant_id
                   AND opportunities.conversation_id = conversations.id
                   AND opportunities.result IS NULL
               )
               OR NOT EXISTS (
                 SELECT 1 FROM opportunities
                 WHERE opportunities.tenant_id = conversations.tenant_id
                   AND opportunities.conversation_id = conversations.id
                   AND opportunities.result IS NOT NULL
               )
             )
           ORDER BY conversations.control_updated_at
           LIMIT $2
           FOR UPDATE OF conversations SKIP LOCKED`,
          [inactivityMs, limit],
        );

        for (const row of candidates.rows) {
          const returned = await client.query(
            `UPDATE conversations
             SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL,
                 control_updated_at = now(), updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND control_state = 'HUMAN_ACTIVE'`,
            [row.tenant_id, row.id],
          );
          if (returned.rowCount !== 1) continue;

          if (row.phone_number_id && row.latest_external_message_id) {
            await enqueueConversationJob(client, {
              tenantId: row.tenant_id,
              conversationId: row.id,
              phoneNumberId: row.phone_number_id,
              latestExternalMessageId: row.latest_external_message_id,
            });
            await client.query(`SELECT set_config('app.worker', 'lifecycle', true)`);
          }

          await client.query(
            `INSERT INTO audit_events (
               tenant_id, actor_auth_subject, action, target_type, target_id
             ) VALUES ($1, NULL, 'CONVERSATION_AUTO_RETURNED_TO_AI', 'CONVERSATION', $2)`,
            [row.tenant_id, row.id],
          );
        }

        await client.query('COMMIT');
        return candidates.rowCount ?? 0;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async prepareHumanMessage(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      body: string,
      scope: ActorScope = 'TENANT',
    ) {
      const bodySha256 = createHash('sha256').update(body).digest('hex');
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await hasTakeoverPermission(client, authSubject, tenantId, scope))) {
          return { status: 'forbidden' as const };
        }
        const conversation = await client.query<{
          control_state: ConversationControlState;
          human_owner_auth_subject: string | null;
          whatsapp_user_id: string;
          phone_number_id: string | null;
        }>(
          `SELECT conversations.control_state, conversations.human_owner_auth_subject,
                  conversations.phone_number_id, contacts.whatsapp_user_id
           FROM conversations
           JOIN contacts
             ON contacts.tenant_id = conversations.tenant_id
            AND contacts.id = conversations.contact_id
           WHERE conversations.tenant_id = $1 AND conversations.id = $2
           FOR UPDATE OF conversations`,
          [tenantId, conversationId],
        );
        const row = conversation.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.control_state !== 'HUMAN_ACTIVE' || row.human_owner_auth_subject !== authSubject) {
          return { status: 'conflict' as const };
        }
        if (!row.phone_number_id) return { status: 'conflict' as const };

        const attempt = await client.query<{
          actor_auth_subject: string;
          body_sha256: string;
          status: 'SENDING' | 'SENT' | 'UNCERTAIN' | 'FAILED';
          external_message_id: string | null;
        }>(
          `SELECT actor_auth_subject, body_sha256, status, external_message_id
           FROM human_message_attempts
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
           FOR UPDATE`,
          [tenantId, conversationId, idempotencyKey],
        );
        const existing = attempt.rows[0];
        if (existing) {
          if (existing.actor_auth_subject !== authSubject || existing.body_sha256 !== bodySha256) {
            return { status: 'idempotency_conflict' as const };
          }
          if (existing.status === 'SENT' && existing.external_message_id) {
            return { status: 'sent' as const, messageId: existing.external_message_id };
          }
        }

        const unresolved = await client.query(
          `SELECT 1
           FROM human_message_attempts
           WHERE tenant_id = $1 AND conversation_id = $2
             AND actor_auth_subject = $3 AND body_sha256 = $4
             AND status IN ('SENDING', 'UNCERTAIN')
           LIMIT 1`,
          [tenantId, conversationId, authSubject, bodySha256],
        );
        if (unresolved.rowCount === 1) return { status: 'uncertain' as const };

        if (existing) {
          await client.query(
            `UPDATE human_message_attempts
             SET status = 'SENDING', error = NULL, updated_at = now()
             WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3`,
            [tenantId, conversationId, idempotencyKey],
          );
        } else {
          await client.query(
            `INSERT INTO human_message_attempts (
               tenant_id, conversation_id, idempotency_key, actor_auth_subject, body_sha256
             ) VALUES ($1, $2, $3, $4, $5)`,
            [tenantId, conversationId, idempotencyKey, authSubject, bodySha256],
          );
        }
        return {
          status: 'ok' as const,
          phoneNumberId: row.phone_number_id,
          to: row.whatsapp_user_id,
        };
      });
    },
    async markHumanMessageAttemptFailed(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      error: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        await client.query(
          `UPDATE human_message_attempts
           SET status = 'FAILED', error = $5, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND actor_auth_subject = $4 AND status = 'SENDING'`,
          [tenantId, conversationId, idempotencyKey, authSubject, error.slice(0, 2_000)],
        );
      });
    },
    async markHumanMessageAttemptUncertain(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      error: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        await client.query(
          `UPDATE human_message_attempts
           SET status = 'UNCERTAIN', error = $5, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND actor_auth_subject = $4 AND status = 'SENDING'`,
          [tenantId, conversationId, idempotencyKey, authSubject, error.slice(0, 2_000)],
        );
      });
    },
    async recordHumanMessage(
      authSubject: string,
      tenantId: string,
      conversationId: string,
      idempotencyKey: string,
      externalMessageId: string,
      body: string,
      scope: ActorScope = 'TENANT',
    ) {
      const bodySha256 = createHash('sha256').update(body).digest('hex');
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const completed = await client.query(
          `UPDATE human_message_attempts
           SET status = 'SENT', external_message_id = $5, error = NULL, updated_at = now()
           WHERE tenant_id = $1 AND conversation_id = $2 AND idempotency_key = $3
             AND actor_auth_subject = $4 AND body_sha256 = $6 AND status = 'SENDING'`,
          [tenantId, conversationId, idempotencyKey, authSubject, externalMessageId, bodySha256],
        );
        if (completed.rowCount !== 1) throw new Error('human message attempt is not sendable');
        const inserted = await client.query(
          `INSERT INTO messages (
             tenant_id, conversation_id, external_message_id, direction,
             message_type, text_body, sent_at
           ) VALUES ($1, $2, $3, 'OUTBOUND', 'text', $4, now())
           ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
          [tenantId, conversationId, externalMessageId, body],
        );
        await client.query(
          `UPDATE conversations
           SET control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, conversationId],
        );
        if (inserted.rowCount === 1) {
          await client.query(
            `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
             VALUES ($1, $2, 'HUMAN_MESSAGE_SENT', 'CONVERSATION', $3)`,
            [tenantId, authSubject, conversationId],
          );
        }
      });
    },
    ...platform,
    ...invitations,
    ...sales,
    ...notifications,
    ...media,
    ...opportunities,
    ...privacy,
    ...metrics,
    ...settings,
    ...assistant,
    ...crm,
    ...configurator,
    ...aiUsage,
    async close() {
      await pool.end();
    },
  };
}

const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('pulso_schema_migrations'))");
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const migrationFiles = (await readdir(migrationsDir))
      .filter((name) => name.endsWith('.sql'))
      .sort();
    for (const filename of migrationFiles) {
      const version = filename.replace(/\.sql$/, '');
      const applied = await client.query('SELECT 1 FROM schema_migrations WHERE version = $1', [
        version,
      ]);
      if (applied.rowCount === 0) {
        await client.query(await readFile(`${migrationsDir}/${filename}`, 'utf8'));
        await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

export async function configureWhatsAppIntegration(
  connectionString: string,
  input: WhatsAppIntegrationInput,
): Promise<void> {
  await migrate(connectionString);
  const pool = new Pool({ connectionString });
  try {
    const result = await pool.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
       VALUES ($1, $2)
       ON CONFLICT (phone_number_id) DO UPDATE
       SET phone_number_id = EXCLUDED.phone_number_id
       WHERE whatsapp_integrations.tenant_id = EXCLUDED.tenant_id
       RETURNING tenant_id`,
      [input.tenantId, input.phoneNumberId],
    );
    if (result.rowCount === 0) {
      throw new Error('Phone Number ID is already assigned to another tenant');
    }
  } finally {
    await pool.end();
  }
}

export { publishPlaybookVersion } from './sales.js';
export type {
  ClaimedSalesJob,
  PlaybookEntryButton,
  PlaybookEntryFlow,
  PlaybookEntryMessage,
  SalesContextData,
} from './sales.js';

export type { NotificationDispatch } from './notifications.js';
export type {
  InvitationDeliveryStatus,
  InvitationManager,
  InspectedInvitation,
  InvitationRole,
  InvitationStatus,
  ManagedInvitation,
} from './invitations.js';
export type { PlatformTenantSummary } from './platform.js';
export type { MetricPeriod, PilotMetrics } from './metrics.js';
export { TEAM_PERMISSIONS } from './settings.js';
export type {
  PaymentMethodInput,
  PaymentMethodView,
  PixKeyType,
  TeamMemberView,
  TeamPermission,
} from './settings.js';

export type { MediaContextItem, MediaObservation, MediaWorkItem } from './media.js';

export type {
  PrivacyRequestStatus,
  PrivacyRequestType,
  PrivacyResolutionInput,
} from './privacy.js';

export type {
  ClientHistoryItem,
  LostReason,
  OpportunityBoardItem,
  OpportunityResultFilter,
} from './opportunities.js';
