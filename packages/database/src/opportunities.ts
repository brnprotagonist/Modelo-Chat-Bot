import { Pool, type PoolClient } from 'pg';
import { closeActionablePendencies } from './notifications.js';
import { setTenantPrincipal, type ActorScope } from './principal.js';

export type OpportunityResultFilter = 'ALL' | 'OPEN' | 'WON' | 'LOST';
export type LostReason =
  | 'PRICE'
  | 'TIMING_POSTPONED'
  | 'COMPETITOR'
  | 'TRUST'
  | 'FINANCIAL_CONSTRAINT'
  | 'NO_FIT'
  | 'NO_RESPONSE'
  | 'OTHER';

export type OpportunityBoardItem = {
  id: string;
  conversationId: string;
  contactId: string;
  contact: { name: string | null; whatsappUserId: string; relationship: 'LEAD' | 'CUSTOMER' };
  commercialStage: string;
  temperature: 'FRIO' | 'MORNO' | 'QUENTE';
  result: 'WON' | 'LOST' | null;
  interest: string | null;
  lastApprovedValueCents: number | null;
  currentPending: { kind: string; reasonCode: string | null } | null;
  lostReason: LostReason | null;
  lostNote: string | null;
  createdAt: Date;
  closedAt: Date | null;
  lastActivityAt: Date;
};

export type ClientHistoryItem = {
  id: string;
  name: string | null;
  whatsappUserId: string;
  relationship: 'LEAD' | 'CUSTOMER';
  tags: string[];
  conversationId: string | null;
  opportunities: Array<{
    id: string;
    conversationId: string;
    commercialStage: string;
    temperature: 'FRIO' | 'MORNO' | 'QUENTE';
    result: 'WON' | 'LOST' | null;
    interest: string | null;
    nextBestAction: string | null;
    lastApprovedValueCents: number | null;
    lostReason: LostReason | null;
    lostNote: string | null;
    createdAt: Date;
    closedAt: Date | null;
  }>;
};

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

async function isOwner(
  client: PoolClient,
  authSubject: string,
  tenantId: string,
  scope: ActorScope,
): Promise<boolean> {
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

type OpportunityRow = {
  id: string;
  conversation_id: string;
  contact_id: string;
  display_name: string | null;
  whatsapp_user_id: string;
  relationship: 'LEAD' | 'CUSTOMER';
  commercial_stage: string;
  next_best_action: string;
  temperature: 'FRIO' | 'MORNO' | 'QUENTE';
  result: 'WON' | 'LOST' | null;
  interest: string | null;
  last_value_cents: string | null;
  pending_kind: string | null;
  pending_reason_code: string | null;
  lost_reason: LostReason | null;
  lost_note: string | null;
  created_at: Date;
  closed_at: Date | null;
  last_activity_at: Date;
};

const opportunityProjection = `
  opportunities.id,
  opportunities.conversation_id,
  opportunities.contact_id,
  contacts.display_name,
  contacts.whatsapp_user_id,
  contacts.relationship,
  opportunities.commercial_stage,
  opportunities.next_best_action,
  opportunities.temperature,
  opportunities.result,
  interest.value AS interest,
  last_value.amount_cents::text AS last_value_cents,
  pending.kind AS pending_kind,
  pending.reason_code AS pending_reason_code,
  opportunities.lost_reason,
  opportunities.lost_note,
  opportunities.created_at,
  COALESCE(opportunities.won_at, opportunities.lost_at) AS closed_at,
  COALESCE(latest_message.sent_at, opportunities.updated_at) AS last_activity_at`;

const opportunityJoins = `
  JOIN contacts
    ON contacts.tenant_id = opportunities.tenant_id
   AND contacts.id = opportunities.contact_id
  LEFT JOIN LATERAL (
    SELECT fact->>'value' AS value
    FROM jsonb_array_elements(opportunities.summary->'facts') AS fact
    WHERE fact->>'key' IN ('interest', 'interesse', 'item', 'serviço', 'servico')
    LIMIT 1
  ) AS interest ON true
  LEFT JOIN LATERAL (
    SELECT versions.amount_cents
    FROM quote_requests AS requests
    JOIN quote_versions AS versions
      ON versions.tenant_id = requests.tenant_id
     AND versions.quote_request_id = requests.id
    WHERE requests.tenant_id = opportunities.tenant_id
      AND requests.opportunity_id = opportunities.id
      AND versions.send_state = 'SENT'
    ORDER BY versions.presented_at DESC NULLS LAST, versions.version DESC
    LIMIT 1
  ) AS last_value ON true
  LEFT JOIN LATERAL (
    SELECT actionable_pendencies.kind, actionable_pendencies.reason_code
    FROM actionable_pendencies
    WHERE actionable_pendencies.tenant_id = opportunities.tenant_id
      AND actionable_pendencies.conversation_id = opportunities.conversation_id
      AND actionable_pendencies.status = 'OPEN'
      AND opportunities.result IS NULL
    ORDER BY actionable_pendencies.opened_at
    LIMIT 1
  ) AS pending ON true
  LEFT JOIN LATERAL (
    SELECT messages.sent_at
    FROM messages
    WHERE messages.tenant_id = opportunities.tenant_id
      AND messages.conversation_id = opportunities.conversation_id
      AND messages.received_at >= opportunities.started_at
      AND (
        opportunities.result IS NULL
        OR messages.received_at <= COALESCE(opportunities.won_at, opportunities.lost_at)
      )
    ORDER BY messages.sent_at DESC, messages.received_at DESC
    LIMIT 1
  ) AS latest_message ON true`;

function mapOpportunity(row: OpportunityRow): OpportunityBoardItem {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    contactId: row.contact_id,
    contact: {
      name: row.display_name,
      whatsappUserId: row.whatsapp_user_id,
      relationship: row.relationship,
    },
    commercialStage: row.commercial_stage,
    temperature: row.temperature,
    result: row.result,
    interest: row.interest,
    lastApprovedValueCents: row.last_value_cents === null ? null : Number(row.last_value_cents),
    currentPending: row.pending_kind
      ? { kind: row.pending_kind, reasonCode: row.pending_reason_code }
      : null,
    lostReason: row.lost_reason,
    lostNote: row.lost_note,
    createdAt: row.created_at,
    closedAt: row.closed_at,
    lastActivityAt: row.last_activity_at,
  };
}

export function createOpportunityStore(pool: Pool) {
  return {
    async listOpportunities(
      authSubject: string,
      tenantId: string,
      filter: OpportunityResultFilter,
      scope: ActorScope = 'TENANT',
    ): Promise<{ items: OpportunityBoardItem[] }> {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const result = await client.query<OpportunityRow>(
          `SELECT ${opportunityProjection}
           FROM opportunities
           ${opportunityJoins}
           WHERE opportunities.tenant_id = $1
             AND (
               $2 = 'ALL'
               OR ($2 = 'OPEN' AND opportunities.result IS NULL)
               OR opportunities.result = $2
             )
           ORDER BY COALESCE(latest_message.sent_at, opportunities.updated_at) DESC,
                    opportunities.created_at DESC`,
          [tenantId, filter],
        );
        return { items: result.rows.map(mapOpportunity) };
      });
    },

    async listClients(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
      includeLeads = false,
      contactId: string | null = null,
    ): Promise<ClientHistoryItem[]> {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        const contacts = await client.query<{
          id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          relationship: 'LEAD' | 'CUSTOMER';
          tags: string[];
          conversation_id: string | null;
        }>(
          `SELECT id, display_name, whatsapp_user_id, relationship, tags,
                  (SELECT conversations.id FROM conversations
                   WHERE conversations.tenant_id = contacts.tenant_id
                     AND conversations.contact_id = contacts.id
                   ORDER BY conversations.updated_at DESC, conversations.id
                   LIMIT 1) AS conversation_id
           FROM contacts
           WHERE tenant_id = $1 AND ($2 OR relationship = 'CUSTOMER')
             AND ($3::uuid IS NULL OR contacts.id = $3)
           ORDER BY updated_at DESC`,
          [tenantId, includeLeads, contactId],
        );
        if (!contacts.rowCount) return [];
        const opportunities = await client.query<OpportunityRow>(
          `SELECT ${opportunityProjection}
           FROM opportunities
           ${opportunityJoins}
           WHERE opportunities.tenant_id = $1
             AND ($2 OR contacts.relationship = 'CUSTOMER')
             AND ($3::uuid IS NULL OR opportunities.contact_id = $3)
           ORDER BY opportunities.created_at DESC`,
          [tenantId, includeLeads, contactId],
        );
        const byContact = new Map<string, OpportunityRow[]>();
        for (const row of opportunities.rows) {
          const group = byContact.get(row.contact_id) ?? [];
          group.push(row);
          byContact.set(row.contact_id, group);
        }
        return contacts.rows.map((contact) => ({
          id: contact.id,
          name: contact.display_name,
          whatsappUserId: contact.whatsapp_user_id,
          relationship: contact.relationship,
          tags: contact.tags,
          conversationId: contact.conversation_id,
          opportunities: (byContact.get(contact.id) ?? []).map((row) => {
            const item = mapOpportunity(row);
            return {
              id: item.id,
              conversationId: item.conversationId,
              commercialStage: item.commercialStage,
              temperature: item.temperature,
              result: item.result,
              interest: item.interest,
              nextBestAction: row.result === null ? row.next_best_action : null,
              lastApprovedValueCents: item.lastApprovedValueCents,
              lostReason: item.lostReason,
              lostNote: item.lostNote,
              createdAt: item.createdAt,
              closedAt: item.closedAt,
            };
          }),
        }));
      });
    },

    async updateClientProfile(
      authSubject: string,
      tenantId: string,
      contactId: string,
      profile: { name: string | null; tags: string[] },
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await isOwner(client, authSubject, tenantId, scope)))
          return { status: 'forbidden' as const };
        const result = await client.query(
          `UPDATE contacts
           SET display_name = $3, display_name_edited = true, tags = $4, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND anonymized_at IS NULL`,
          [tenantId, contactId, profile.name, profile.tags],
        );
        if (!result.rowCount) return { status: 'not_found' as const };
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
           VALUES ($1, $2, 'CONTACT_PROFILE_UPDATED', 'CONTACT', $3)`,
          [tenantId, authSubject, contactId],
        );
        return { status: 'ok' as const };
      });
    },

    async createOpportunityForClient(
      authSubject: string,
      tenantId: string,
      contactId: string,
      interest: string,
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await isOwner(client, authSubject, tenantId, scope)))
          return { status: 'forbidden' as const };
        const target = await client.query<{ conversation_id: string }>(
          `SELECT conversations.id AS conversation_id
           FROM contacts
           JOIN conversations
             ON conversations.tenant_id = contacts.tenant_id
            AND conversations.contact_id = contacts.id
           WHERE contacts.tenant_id = $1 AND contacts.id = $2
             AND contacts.relationship = 'CUSTOMER'
           FOR UPDATE OF contacts, conversations`,
          [tenantId, contactId],
        );
        const row = target.rows[0];
        if (!row) return { status: 'not_found' as const };
        const active = await client.query(
          `SELECT 1 FROM opportunities
           WHERE tenant_id = $1 AND conversation_id = $2 AND result IS NULL
           LIMIT 1`,
          [tenantId, row.conversation_id],
        );
        if (active.rowCount) return { status: 'conflict' as const };

        const inserted = await client.query<OpportunityRow>(
          `WITH created AS (
             INSERT INTO opportunities (
               tenant_id, conversation_id, contact_id, commercial_stage, temperature,
               signals, signal_history, classification_reason, next_best_action,
               proposed_action, summary
             ) VALUES (
               $1, $2, $3, 'DISCOVERY', 'FRIO',
               '["nova necessidade registrada manualmente"]'::jsonb,
               '["nova necessidade registrada manualmente"]'::jsonb,
               'Nova necessidade iniciada explicitamente pelo proprietário.',
               'Continuar a descoberta da nova necessidade sem reutilizar preço anterior.',
               'NONE',
               jsonb_build_object(
                 'facts', jsonb_build_array(jsonb_build_object('key', 'interest', 'value', $4::text)),
                 'updates', '[]'::jsonb,
                 'objection', NULL
               )
             ) RETURNING *
           )
           SELECT ${opportunityProjection}
           FROM created AS opportunities
           ${opportunityJoins}`,
          [tenantId, row.conversation_id, contactId, interest],
        );
        await client.query(
          `UPDATE conversations
           SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL,
               control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.conversation_id],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await closeActionablePendencies(client, {
          tenantId,
          status: 'REPLACED',
          conversationId: row.conversation_id,
        });
        const item = inserted.rows[0] ? mapOpportunity(inserted.rows[0]) : null;
        if (!item) throw new Error('New opportunity was not returned after insert');
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
           VALUES ($1, $2, 'OPPORTUNITY_CREATED', 'OPPORTUNITY', $3)`,
          [tenantId, authSubject, item.id],
        );
        return { status: 'ok' as const, opportunity: item };
      });
    },

    async markOpportunityLost(
      authSubject: string,
      tenantId: string,
      opportunityId: string,
      input: { reason: LostReason; note: string | null },
      scope: ActorScope = 'TENANT',
    ) {
      return withTenantPrincipal(pool, authSubject, tenantId, scope, async (client) => {
        if (!(await isOwner(client, authSubject, tenantId, scope)))
          return { status: 'forbidden' as const };
        const opportunity = await client.query<{
          result: 'WON' | 'LOST' | null;
          conversation_id: string;
          lost_reason: LostReason | null;
          lost_note: string | null;
        }>(
          `SELECT result, conversation_id, lost_reason, lost_note
           FROM opportunities
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [tenantId, opportunityId],
        );
        const row = opportunity.rows[0];
        if (!row) return { status: 'not_found' as const };
        if (row.result === 'WON') return { status: 'conflict' as const };
        if (row.result === 'LOST') {
          return row.lost_reason === input.reason && (row.lost_note ?? null) === input.note
            ? {
                status: 'ok' as const,
                idempotent: true,
                result: 'LOST' as const,
                lostReason: row.lost_reason,
                lostNote: row.lost_note,
              }
            : { status: 'conflict' as const };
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
          [tenantId, row.conversation_id],
        );
        if (sending.rowCount) return { status: 'busy' as const };

        await client.query(`SELECT set_config('app.worker', '', true)`);
        await client.query(
          `UPDATE opportunities
           SET result = 'LOST', commercial_stage = 'LOST', lost_reason = $3,
               lost_note = $4, lost_at = now(), lost_by_auth_subject = $5, updated_at = now()
           WHERE tenant_id = $1 AND id = $2 AND result IS NULL`,
          [tenantId, opportunityId, input.reason, input.note, authSubject],
        );
        await client.query(
          `UPDATE conversations
           SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = $3,
               control_updated_at = now(), updated_at = now()
           WHERE tenant_id = $1 AND id = $2`,
          [tenantId, row.conversation_id, authSubject],
        );
        await client.query(
          `UPDATE quote_requests
           SET status = 'CANCELLED', updated_at = now()
           WHERE tenant_id = $1 AND opportunity_id = $2
             AND status IN ('PENDING', 'APPROVED', 'REVALIDATION_REQUIRED')`,
          [tenantId, opportunityId],
        );
        await client.query(
          `UPDATE payment_verifications
           SET status = 'CANCELLED', verified_by_auth_subject = $3, verified_at = now(),
               decision_note = 'Opportunity closed as LOST', updated_at = now()
           WHERE tenant_id = $1 AND opportunity_id = $2 AND status = 'PENDING_VERIFICATION'`,
          [tenantId, opportunityId, authSubject],
        );
        await client.query(`SELECT set_config('app.worker', 'notifications', true)`);
        await closeActionablePendencies(client, {
          tenantId,
          status: 'RESOLVED',
          conversationId: row.conversation_id,
        });
        await client.query(`SELECT set_config('app.worker', '', true)`);
        await client.query(
          `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
           VALUES ($1, $2, 'OPPORTUNITY_LOST', 'OPPORTUNITY', $3)`,
          [tenantId, authSubject, opportunityId],
        );
        return {
          status: 'ok' as const,
          idempotent: false,
          result: 'LOST' as const,
          lostReason: input.reason,
          lostNote: input.note,
        };
      });
    },
  };
}
