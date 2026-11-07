import { Pool, type PoolClient } from 'pg';
import { closeActionablePendencies } from './notifications.js';
import { setTenantPrincipal, type ActorScope } from './principal.js';

export type PrivacyRequestType = 'ACCESS' | 'CORRECTION' | 'DELETION';
export type PrivacyRequestStatus = 'PENDING' | 'RESOLVED';

export type PrivacyResolutionInput = {
  resolutionSummary: string;
  correction: { displayName: string } | null;
};

type PrivacyRequestRow = {
  id: string;
  contact_id: string;
  request_type: PrivacyRequestType;
  status: PrivacyRequestStatus;
  requested_at: Date;
  resolved_at: Date | null;
  resolved_by_auth_subject: string | null;
  resolution_summary: string | null;
};

async function transaction<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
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

async function setPrincipal(
  client: PoolClient,
  authSubject: string,
  tenantId: string,
  scope: ActorScope,
) {
  await setTenantPrincipal(client, authSubject, tenantId, scope);
}

async function isOwner(
  client: PoolClient,
  authSubject: string,
  tenantId: string,
  scope: ActorScope,
) {
  if (scope === 'PLATFORM_SUPPORT') {
    const platform = await client.query<{ allowed: boolean }>(
      `SELECT app_is_platform_admin() AS allowed`,
    );
    return platform.rows[0]?.allowed === true;
  }
  const result = await client.query(
    `SELECT 1 FROM memberships
     WHERE tenant_id = $1 AND auth_subject = $2 AND role = 'OWNER' AND is_active`,
    [tenantId, authSubject],
  );
  return result.rowCount === 1;
}

function mapRequest(row: PrivacyRequestRow) {
  return {
    id: row.id,
    contactId: row.contact_id,
    type: row.request_type,
    status: row.status,
    requestedAt: row.requested_at,
    resolvedAt: row.resolved_at,
    resolvedByAuthSubject: row.resolved_by_auth_subject,
    resolutionSummary: row.resolution_summary,
  };
}

async function readRequest(
  client: PoolClient,
  tenantId: string,
  requestId: string,
  lock = false,
): Promise<PrivacyRequestRow | null> {
  const result = await client.query<PrivacyRequestRow>(
    `SELECT id, contact_id, request_type, status, requested_at, resolved_at,
            resolved_by_auth_subject, resolution_summary
     FROM privacy_requests
     WHERE tenant_id = $1 AND id = $2
     ${lock ? 'FOR UPDATE' : ''}`,
    [tenantId, requestId],
  );
  return result.rows[0] ?? null;
}

async function gatherContactData(client: PoolClient, tenantId: string, contactId: string) {
  const contact = await client.query<{
    id: string;
    display_name: string | null;
    tags: string[];
    whatsapp_user_id: string;
    relationship: 'LEAD' | 'CUSTOMER';
    anonymized_at: Date | null;
  }>(
    `SELECT id, display_name, tags, whatsapp_user_id, relationship, anonymized_at
     FROM contacts WHERE tenant_id = $1 AND id = $2`,
    [tenantId, contactId],
  );
  const row = contact.rows[0];
  if (!row) return null;

  const crmProfile = await client.query(
    'SELECT tags,field_values AS fields FROM crm_contact_profiles WHERE tenant_id=$1 AND contact_id=$2',
    [tenantId, contactId],
  );

  const conversations = await client.query<{
    id: string;
    control_state: string;
    created_at: Date;
  }>(
    `SELECT id, control_state, created_at
     FROM conversations WHERE tenant_id = $1 AND contact_id = $2 ORDER BY created_at`,
    [tenantId, contactId],
  );
  const messages = await client.query<{
    id: string;
    conversation_id: string;
    direction: string;
    message_type: string;
    text_body: string | null;
    sent_at: Date;
    media_kind: string | null;
    media_filename: string | null;
    media_caption: string | null;
    media_transcript: string | null;
    media_observation: unknown;
    media_storage_status: string | null;
  }>(
    `SELECT messages.id, messages.conversation_id, messages.direction, messages.message_type,
            messages.text_body, messages.sent_at,
            media.kind AS media_kind, media.filename AS media_filename, media.caption AS media_caption,
            media.transcript AS media_transcript, media.observation AS media_observation,
            media.storage_status AS media_storage_status
     FROM messages
     JOIN conversations
       ON conversations.tenant_id = messages.tenant_id
      AND conversations.id = messages.conversation_id
     LEFT JOIN message_media AS media
       ON media.tenant_id = messages.tenant_id AND media.message_id = messages.id
     WHERE messages.tenant_id = $1 AND conversations.contact_id = $2
     ORDER BY messages.sent_at, messages.received_at`,
    [tenantId, contactId],
  );
  const opportunities = await client.query<{
    id: string;
    commercial_stage: string;
    temperature: string;
    result: 'WON' | 'LOST' | null;
    signals: unknown;
    classification_reason: string;
    next_best_action: string;
    summary: unknown;
    lost_reason: string | null;
    lost_note: string | null;
    started_at: Date;
    won_at: Date | null;
    lost_at: Date | null;
  }>(
    `SELECT id, commercial_stage, temperature, result, signals, classification_reason,
            next_best_action, summary, lost_reason, lost_note, started_at, won_at, lost_at
     FROM opportunities
     WHERE tenant_id = $1 AND contact_id = $2
     ORDER BY started_at`,
    [tenantId, contactId],
  );
  const quotes = await client.query<{
    request_id: string;
    opportunity_id: string;
    status: string;
    scope_snapshot: unknown;
    version: number | null;
    value_type: string | null;
    amount_cents: string | null;
    conditions: string | null;
    approved_at: Date | null;
    presented_at: Date | null;
  }>(
    `SELECT requests.id AS request_id, requests.opportunity_id, requests.status, requests.scope_snapshot,
            versions.version, versions.value_type, versions.amount_cents::text, versions.conditions,
            versions.approved_at, versions.presented_at
     FROM quote_requests AS requests
     LEFT JOIN quote_versions AS versions
       ON versions.tenant_id = requests.tenant_id AND versions.quote_request_id = requests.id
     WHERE requests.tenant_id = $1 AND requests.contact_id = $2
     ORDER BY requests.created_at, versions.version`,
    [tenantId, contactId],
  );
  const payments = await client.query<{
    id: string;
    status: string;
    expected_amount_cents: string | null;
    confirmed_amount_cents: string | null;
    decision_note: string | null;
    receipt_received_at: Date;
    verified_at: Date | null;
  }>(
    `SELECT id, status, expected_amount_cents::text, confirmed_amount_cents::text,
            decision_note, receipt_received_at, verified_at
     FROM payment_verifications
     WHERE tenant_id = $1 AND contact_id = $2
     ORDER BY receipt_received_at`,
    [tenantId, contactId],
  );

  return {
    contact: {
      id: row.id,
      displayName: row.display_name,
      tags: row.tags,
      crmProfile: crmProfile.rows[0] ?? { tags: [], fields: {} },
      whatsappUserId: row.whatsapp_user_id,
      relationship: row.relationship,
      anonymizedAt: row.anonymized_at,
    },
    conversations: conversations.rows.map((item) => ({
      id: item.id,
      controlState: item.control_state,
      createdAt: item.created_at,
    })),
    messages: messages.rows.map((item) => ({
      id: item.id,
      conversationId: item.conversation_id,
      direction: item.direction,
      type: item.message_type,
      body: item.text_body,
      sentAt: item.sent_at,
      media: item.media_kind
        ? {
            kind: item.media_kind,
            filename: item.media_filename,
            caption: item.media_caption,
            transcript: item.media_transcript,
            observation: item.media_observation,
            storageStatus: item.media_storage_status,
          }
        : null,
    })),
    opportunities: opportunities.rows.map((item) => ({
      id: item.id,
      commercialStage: item.commercial_stage,
      temperature: item.temperature,
      result: item.result,
      signals: item.signals,
      classificationReason: item.classification_reason,
      nextBestAction: item.next_best_action,
      summary: item.summary,
      lostReason: item.lost_reason,
      lostNote: item.lost_note,
      startedAt: item.started_at,
      wonAt: item.won_at,
      lostAt: item.lost_at,
    })),
    quotes: quotes.rows.map((item) => ({
      requestId: item.request_id,
      opportunityId: item.opportunity_id,
      status: item.status,
      scope: item.scope_snapshot,
      version: item.version,
      valueType: item.value_type,
      amountCents: item.amount_cents === null ? null : Number(item.amount_cents),
      conditions: item.conditions,
      approvedAt: item.approved_at,
      presentedAt: item.presented_at,
    })),
    payments: payments.rows.map((item) => ({
      id: item.id,
      status: item.status,
      expectedAmountCents:
        item.expected_amount_cents === null ? null : Number(item.expected_amount_cents),
      confirmedAmountCents:
        item.confirmed_amount_cents === null ? null : Number(item.confirmed_amount_cents),
      decisionNote: item.decision_note,
      receiptReceivedAt: item.receipt_received_at,
      verifiedAt: item.verified_at,
    })),
  };
}

async function scrubSavedDecisions(
  client: PoolClient,
  tenantId: string,
  contactId: string,
  reason: 'privacy_deletion' | 'retention_expired',
): Promise<boolean> {
  await client.query(
    "SELECT set_config('app.worker','lifecycle',true),set_config('app.tenant_id',$1,true)",
    [tenantId],
  );
  const jobs = await client.query<{ send_state: string }>(
    `SELECT jobs.send_state FROM conversation_jobs jobs
     JOIN conversations c ON c.tenant_id=jobs.tenant_id AND c.id=jobs.conversation_id
     WHERE jobs.tenant_id=$1 AND c.contact_id=$2 FOR UPDATE OF jobs`,
    [tenantId, contactId],
  );
  if (jobs.rows.some((job) => job.send_state === 'SENDING')) return false;
  await client.query(
    `UPDATE conversation_jobs jobs
     SET decision=NULL,decision_generation=NULL,
         processed_generation=GREATEST(processed_generation,generation),
         processing_generation=NULL,claim_token=NULL,lease_until=NULL,
         last_error=$3,updated_at=now()
     FROM conversations c
     WHERE jobs.tenant_id=$1 AND c.tenant_id=jobs.tenant_id
       AND c.id=jobs.conversation_id AND c.contact_id=$2`,
    [
      tenantId,
      contactId,
      reason === 'privacy_deletion'
        ? 'Conversation stopped by approved privacy deletion'
        : 'Commercial memory expired',
    ],
  );
  await client.query(
    `UPDATE crm_automation_events
     SET decision=NULL,payload=jsonb_build_object('reason',$3::text),
         status=CASE WHEN status='PENDING' THEN 'SKIPPED' ELSE status END
     WHERE tenant_id=$1 AND contact_id=$2`,
    [tenantId, contactId, reason],
  );
  return true;
}

async function stopPendingCommercialWork(
  client: PoolClient,
  tenantId: string,
  contactId: string,
): Promise<boolean> {
  const conversations = await client.query<{ id: string }>(
    `SELECT id FROM conversations
     WHERE tenant_id = $1 AND contact_id = $2
     FOR UPDATE`,
    [tenantId, contactId],
  );
  const conversationIds = conversations.rows.map((row) => row.id);
  if (conversationIds.length === 0) return true;

  await client.query(`SELECT set_config('app.worker', 'sales', true)`);
  const sending = await client.query(
    `SELECT 1 FROM conversation_jobs
     WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[]) AND send_state = 'SENDING'
     UNION ALL
     SELECT 1
     FROM quote_requests
     JOIN quote_versions
       ON quote_versions.tenant_id = quote_requests.tenant_id
      AND quote_versions.quote_request_id = quote_requests.id
     WHERE quote_requests.tenant_id = $1
       AND quote_requests.contact_id = $3
       AND quote_versions.send_state = 'SENDING'
     LIMIT 1`,
    [tenantId, conversationIds, contactId],
  );
  if (sending.rowCount) return false;

  await client.query(
    `UPDATE conversation_jobs
     SET processed_generation = GREATEST(processed_generation, generation),
         processing_generation = NULL, claim_token = NULL, lease_until = NULL,
         last_error = 'Conversation stopped by approved privacy deletion', updated_at = now()
     WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[]) AND send_state <> 'SENDING'`,
    [tenantId, conversationIds],
  );
  await client.query(`SELECT set_config('app.worker', 'lifecycle', true)`);
  await client.query(
    `UPDATE conversations
     SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = NULL,
         control_updated_at = now(), updated_at = now()
     WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
    [tenantId, conversationIds],
  );
  await client.query(
    `UPDATE quote_requests
     SET status = 'CANCELLED', updated_at = now()
     WHERE tenant_id = $1 AND contact_id = $2
       AND status IN ('PENDING', 'APPROVED', 'REVALIDATION_REQUIRED')`,
    [tenantId, contactId],
  );
  await client.query(
    `UPDATE payment_verifications
     SET status = 'CANCELLED', decision_note = NULL, updated_at = now()
     WHERE tenant_id = $1 AND contact_id = $2 AND status = 'PENDING_VERIFICATION'`,
    [tenantId, contactId],
  );

  await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
  for (const conversationId of conversationIds) {
    await closeActionablePendencies(client, {
      tenantId,
      status: 'RESOLVED',
      conversationId,
    });
  }
  await client.query(`SELECT set_config('app.worker', 'lifecycle', true)`);
  return true;
}

async function scrubCommercialMemory(client: PoolClient, tenantId: string, contactId: string) {
  await client.query(
    `UPDATE opportunities
     SET signals = '[]'::jsonb,
         signal_history = '[]'::jsonb,
         classification_reason = 'Memória comercial expirada ou anonimizada.',
         next_best_action = 'Sem memória comercial retida.',
         summary = '{"facts":[],"updates":[],"objection":null,"memory":[]}'::jsonb,
         lost_note = NULL,
         memory_expired_at = COALESCE(memory_expired_at, now())
     WHERE tenant_id = $1 AND contact_id = $2`,
    [tenantId, contactId],
  );
  await client.query(
    `UPDATE quote_requests
     SET scope_snapshot = '{"facts":[],"updates":[]}'::jsonb,
         scope_fingerprint = 'retention-expired'
     WHERE tenant_id = $1 AND contact_id = $2`,
    [tenantId, contactId],
  );
  await client.query(
    `UPDATE quote_versions AS versions
     SET conditions = NULL
     FROM quote_requests AS requests
     WHERE versions.tenant_id = $1
       AND requests.tenant_id = versions.tenant_id
       AND requests.id = versions.quote_request_id
       AND requests.contact_id = $2`,
    [tenantId, contactId],
  );
  await client.query(
    `UPDATE payment_verifications
     SET decision_note = NULL
     WHERE tenant_id = $1 AND contact_id = $2`,
    [tenantId, contactId],
  );
}

async function anonymizeContactIdentity(client: PoolClient, tenantId: string, contactId: string) {
  await client.query(
    `UPDATE crm_contact_profiles SET tags='{}',field_values='{}',manual_tags='{}',manual_fields='{}',
       revision=revision+1,updated_at=now() WHERE tenant_id=$1 AND contact_id=$2`,
    [tenantId, contactId],
  );

  await client.query(
    `UPDATE contacts
     SET whatsapp_user_id = 'anonymized:' || id::text,
         display_name = NULL,
         tags = '{}',
         anonymized_at = COALESCE(anonymized_at, now())
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, contactId],
  );
}

async function scrubRawConversationContent(
  client: PoolClient,
  tenantId: string,
  contactId: string,
) {
  await client.query(
    `UPDATE messages
     SET text_body = NULL,
         content_expired_at = COALESCE(content_expired_at, now())
     WHERE tenant_id = $1
       AND conversation_id IN (
         SELECT id FROM conversations WHERE tenant_id = $1 AND contact_id = $2
       )`,
    [tenantId, contactId],
  );
  await client.query(
    `UPDATE message_media AS media
     SET filename = NULL,
         caption = NULL,
         source_sha256 = NULL,
         transcript = NULL,
         observation = NULL,
         content_expired_at = COALESCE(media.content_expired_at, now()),
         raw_delete_requested_at = CASE
           WHEN media.storage_status = 'STORED' THEN COALESCE(media.raw_delete_requested_at, now())
           ELSE media.raw_delete_requested_at
         END
     FROM messages
     JOIN conversations
       ON conversations.tenant_id = messages.tenant_id
      AND conversations.id = messages.conversation_id
     WHERE media.tenant_id = $1
       AND media.message_id = messages.id
       AND messages.tenant_id = $1
       AND conversations.contact_id = $2`,
    [tenantId, contactId],
  );
}

async function withLifecycle<T>(pool: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  return transaction(pool, async (client) => {
    await client.query(`SELECT set_config('app.worker', 'lifecycle', true)`);
    return fn(client);
  });
}

async function expireMessageContent(client: PoolClient, limit: number) {
  const expired = await client.query<{ id: string; tenant_id: string }>(
    `WITH candidates AS (
       SELECT messages.id, messages.tenant_id
       FROM messages
       JOIN LATERAL (
         SELECT candidate.result,
                CASE WHEN candidate.result = 'WON' THEN candidate.won_at ELSE candidate.lost_at END AS closed_at
         FROM opportunities AS candidate
         WHERE candidate.tenant_id = messages.tenant_id
           AND candidate.conversation_id = messages.conversation_id
         ORDER BY
           CASE WHEN candidate.started_at <= messages.received_at THEN 0 ELSE 1 END,
           CASE WHEN candidate.started_at <= messages.received_at THEN candidate.started_at END DESC,
           CASE WHEN candidate.started_at > messages.received_at THEN candidate.started_at END ASC
         LIMIT 1
       ) AS opportunity ON true
       WHERE messages.content_expired_at IS NULL
         AND opportunity.result IS NOT NULL
         AND opportunity.closed_at <= now() - interval '90 days'
       ORDER BY messages.received_at
       LIMIT $1
       FOR UPDATE OF messages SKIP LOCKED
     )
     UPDATE messages
     SET text_body = NULL, content_expired_at = now()
     FROM candidates
     WHERE messages.id = candidates.id AND messages.tenant_id = candidates.tenant_id
     RETURNING messages.id, messages.tenant_id`,
    [limit],
  );
  for (const row of expired.rows) {
    await client.query(
      `UPDATE message_media
       SET filename = NULL, caption = NULL, source_sha256 = NULL, transcript = NULL,
           observation = NULL, content_expired_at = COALESCE(content_expired_at, now())
       WHERE tenant_id = $1 AND message_id = $2`,
      [row.tenant_id, row.id],
    );
  }
  return expired.rowCount ?? 0;
}

async function expireCommercialMemory(client: PoolClient, limit: number) {
  const eligible = `contacts.anonymized_at IS NULL
       AND GREATEST(
         contacts.updated_at,
         COALESCE((
           SELECT max(messages.received_at)
           FROM conversations
           JOIN messages
             ON messages.tenant_id = conversations.tenant_id
            AND messages.conversation_id = conversations.id
           WHERE conversations.tenant_id = contacts.tenant_id
             AND conversations.contact_id = contacts.id
         ), contacts.updated_at),
         COALESCE((
           SELECT max(opportunities.updated_at)
           FROM opportunities
           WHERE opportunities.tenant_id = contacts.tenant_id
             AND opportunities.contact_id = contacts.id
         ), contacts.updated_at),
         COALESCE((
           SELECT max(quote_requests.updated_at)
           FROM quote_requests
           WHERE quote_requests.tenant_id = contacts.tenant_id
             AND quote_requests.contact_id = contacts.id
         ), contacts.updated_at),
         COALESCE((
           SELECT max(payment_verifications.updated_at)
           FROM payment_verifications
           WHERE payment_verifications.tenant_id = contacts.tenant_id
             AND payment_verifications.contact_id = contacts.id
         ), contacts.updated_at)
       ) <= now() - interval '12 months'`;
  const candidates = await client.query<{ id: string; tenant_id: string }>(
    `SELECT contacts.id,contacts.tenant_id FROM contacts
     WHERE ${eligible}
       AND NOT EXISTS (
         SELECT 1 FROM conversations
         JOIN conversation_jobs ON conversation_jobs.tenant_id=conversations.tenant_id
           AND conversation_jobs.conversation_id=conversations.id
         WHERE conversations.tenant_id=contacts.tenant_id
           AND conversations.contact_id=contacts.id AND conversation_jobs.send_state='SENDING'
       )
       ORDER BY contacts.updated_at LIMIT $1`,
    [limit],
  );
  let expired = 0;
  const lockedTenants = new Set<string>();
  const ordered = candidates.rows.sort(
    (a, b) => a.tenant_id.localeCompare(b.tenant_id) || a.id.localeCompare(b.id),
  );
  for (const row of ordered) {
    // CRM mutations acquire this lock before touching events or contact profiles.
    if (!lockedTenants.has(row.tenant_id)) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['crm:' + row.tenant_id]);
      lockedTenants.add(row.tenant_id);
    }
    // Recheck activity after waiting for the tenant lock; do not expire fresh data.
    const contact = await client.query(
      `SELECT contacts.id FROM contacts WHERE contacts.id=$1 AND contacts.tenant_id=$2
       AND ${eligible} FOR UPDATE OF contacts SKIP LOCKED`,
      [row.id, row.tenant_id],
    );
    if (!contact.rowCount) continue;
    if (!(await scrubSavedDecisions(client, row.tenant_id, row.id, 'retention_expired'))) continue;
    await scrubCommercialMemory(client, row.tenant_id, row.id);
    await anonymizeContactIdentity(client, row.tenant_id, row.id);
    expired += 1;
  }
  return expired;
}

async function expireCriticalAudit(client: PoolClient, limit: number) {
  const expired = await client.query(
    `WITH candidates AS (
       SELECT id
       FROM audit_events
       WHERE expired_at IS NULL AND created_at <= now() - interval '12 months'
       ORDER BY created_at
       LIMIT $1
       FOR UPDATE SKIP LOCKED
     )
     UPDATE audit_events
     SET actor_auth_subject = NULL, action = 'AUDIT_EXPIRED', target_type = 'EXPIRED',
         target_id = audit_events.id, correlation_id = NULL, expired_at = now()
     FROM candidates
     WHERE audit_events.id = candidates.id`,
    [limit],
  );
  return expired.rowCount ?? 0;
}

export function createPrivacyStore(pool: Pool) {
  return {
    async runDataLifecycle(limit = 200) {
      return withLifecycle(pool, async (client) => {
        await client.query(
          `UPDATE assistant_configurator_sessions SET session=NULL,revision=revision+1
          WHERE tenant_id IN (SELECT tenant_id FROM assistant_configurator_sessions
            WHERE expires_at<now() AND session IS NOT NULL LIMIT $1)`,
          [limit],
        );
        return {
          messageContentExpired: await expireMessageContent(client, limit),
          commercialMemoryExpired: await expireCommercialMemory(client, limit),
          criticalAuditExpired: await expireCriticalAudit(client, limit),
        };
      });
    },

    async createPrivacyRequest(
      authSubject: string,
      tenantId: string,
      contactId: string,
      type: PrivacyRequestType,
      correlationId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return transaction(pool, async (client) => {
        await setPrincipal(client, authSubject, tenantId, scope);
        if (!(await isOwner(client, authSubject, tenantId, scope)))
          return { status: 'forbidden' as const };
        const contact = await client.query(
          `SELECT 1 FROM contacts WHERE tenant_id = $1 AND id = $2`,
          [tenantId, contactId],
        );
        if (contact.rowCount !== 1) return { status: 'not_found' as const };
        const inserted = await client.query<PrivacyRequestRow>(
          `INSERT INTO privacy_requests (tenant_id, contact_id, request_type)
           VALUES ($1, $2, $3)
           RETURNING id, contact_id, request_type, status, requested_at, resolved_at,
                     resolved_by_auth_subject, resolution_summary`,
          [tenantId, contactId, type],
        );
        const request = inserted.rows[0]!;
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'PRIVACY_REQUEST_CREATED', 'PRIVACY_REQUEST', $3, $4)`,
          [tenantId, authSubject, request.id, correlationId],
        );
        return { status: 'created' as const, request: mapRequest(request) };
      });
    },

    async getPrivacyRequest(
      authSubject: string,
      tenantId: string,
      requestId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return transaction(pool, async (client) => {
        await setPrincipal(client, authSubject, tenantId, scope);
        if (!(await isOwner(client, authSubject, tenantId, scope)))
          return { status: 'forbidden' as const };
        const request = await readRequest(client, tenantId, requestId);
        if (!request) return { status: 'not_found' as const };
        const data = await gatherContactData(client, tenantId, request.contact_id);
        if (!data) return { status: 'not_found' as const };
        return { status: 'ok' as const, request: { ...mapRequest(request), data } };
      });
    },

    async resolvePrivacyRequest(
      authSubject: string,
      tenantId: string,
      requestId: string,
      input: PrivacyResolutionInput,
      correlationId: string,
      scope: ActorScope = 'TENANT',
    ) {
      return transaction(pool, async (client) => {
        await setPrincipal(client, authSubject, tenantId, scope);
        if (!(await isOwner(client, authSubject, tenantId, scope)))
          return { status: 'forbidden' as const };
        const request = await readRequest(client, tenantId, requestId, true);
        if (!request) return { status: 'not_found' as const };
        if (request.status === 'RESOLVED') {
          return { status: 'resolved' as const, request: mapRequest(request), idempotent: true };
        }
        if (request.request_type === 'CORRECTION') {
          if (!input.correction) return { status: 'invalid' as const };
          const corrected = await client.query(
            `UPDATE contacts SET display_name = $3, display_name_edited = true, updated_at = now()
             WHERE tenant_id = $1 AND id = $2 AND anonymized_at IS NULL`,
            [tenantId, request.contact_id, input.correction.displayName],
          );
          if (corrected.rowCount !== 1) return { status: 'conflict' as const };
        }
        if (request.request_type === 'DELETION') {
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['crm:' + tenantId]);
          if (!(await stopPendingCommercialWork(client, tenantId, request.contact_id))) {
            return { status: 'conflict' as const };
          }
          if (
            !(await scrubSavedDecisions(client, tenantId, request.contact_id, 'privacy_deletion'))
          )
            throw new Error('Privacy deletion encountered an active external send');
          await scrubRawConversationContent(client, tenantId, request.contact_id);
          await scrubCommercialMemory(client, tenantId, request.contact_id);
          await anonymizeContactIdentity(client, tenantId, request.contact_id);
          await client.query(`SELECT set_config('app.worker', '', true)`);
        }
        const resolved = await client.query<PrivacyRequestRow>(
          `UPDATE privacy_requests
           SET status = 'RESOLVED', resolved_at = now(), resolved_by_auth_subject = $3,
               resolution_summary = $4
           WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'
           RETURNING id, contact_id, request_type, status, requested_at, resolved_at,
                     resolved_by_auth_subject, resolution_summary`,
          [tenantId, requestId, authSubject, input.resolutionSummary],
        );
        const row = resolved.rows[0]!;
        const action =
          request.request_type === 'ACCESS'
            ? 'PRIVACY_ACCESS_RESOLVED'
            : request.request_type === 'CORRECTION'
              ? 'PRIVACY_CORRECTION_RESOLVED'
              : 'PRIVACY_DELETION_RESOLVED';
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, $3, 'PRIVACY_REQUEST', $4, $5)`,
          [tenantId, authSubject, action, requestId, correlationId],
        );
        return { status: 'resolved' as const, request: mapRequest(row), idempotent: false };
      });
    },
  };
}
