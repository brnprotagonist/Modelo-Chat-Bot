import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { createSalesStore, enqueueConversationJob } from './sales.js';

export type TenantMembership = {
  id: string;
  slug: string;
  name: string;
  role: 'OWNER' | 'MEMBER';
};

export type WhatsAppIntegrationInput = {
  tenantId: string;
  phoneNumberId: string;
};

export type IncomingWhatsAppMessage = {
  externalMessageId: string;
  from: string;
  contactName: string | null;
  messageType: string;
  textBody: string | null;
  sentAt: Date;
};

export type ConversationListItem = {
  id: string;
  contact: { name: string | null; whatsappUserId: string };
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

export function createDatabase(connectionString: string) {
  const pool = new Pool({ connectionString });
  const sales = createSalesStore(pool);

  async function listVisibleTenants(authSubject: string): Promise<TenantMembership[]> {
    return withPrincipal(pool, authSubject, async (client) => {
      const result = await client.query<TenantMembership>(
        `SELECT tenants.id, tenants.slug, tenants.name, memberships.role
         FROM memberships
         JOIN tenants ON tenants.id = memberships.tenant_id
         WHERE memberships.auth_subject = $1
         ORDER BY tenants.name`,
        [authSubject],
      );
      return result.rows;
    });
  }

  return {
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
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
        const activePlaybook = await client.query(
          'SELECT 1 FROM active_playbooks WHERE tenant_id = $1',
          [tenantId],
        );
        const salesReady = activePlaybook.rowCount === 1;

        for (const message of messages) {
          const contact = await client.query<{ id: string }>(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
             VALUES ($1, $2, $3)
             ON CONFLICT (tenant_id, whatsapp_user_id) DO UPDATE
             SET display_name = COALESCE(EXCLUDED.display_name, contacts.display_name), updated_at = now()
             RETURNING id`,
            [tenantId, message.from, message.contactName],
          );
          const contactId = contact.rows[0]!.id;
          const conversation = await client.query<{ id: string }>(
            `INSERT INTO conversations (tenant_id, contact_id)
             VALUES ($1, $2)
             ON CONFLICT (tenant_id, contact_id) DO UPDATE SET updated_at = now()
             RETURNING id`,
            [tenantId, contactId],
          );
          const insertedMessage = await client.query(
            `INSERT INTO messages (
               tenant_id, conversation_id, external_message_id, message_type,
               text_body, sent_at
             ) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
            [
              tenantId,
              conversation.rows[0]!.id,
              message.externalMessageId,
              message.messageType,
              message.textBody,
              message.sentAt,
            ],
          );
          if (salesReady && insertedMessage.rowCount === 1 && message.messageType === 'text') {
            await enqueueConversationJob(client, {
              tenantId,
              conversationId: conversation.rows[0]!.id,
              phoneNumberId,
              latestExternalMessageId: message.externalMessageId,
            });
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
    async listConversations(
      authSubject: string,
      tenantId: string,
    ): Promise<ConversationListItem[]> {
      return withPrincipal(pool, authSubject, async (client) => {
        const result = await client.query<{
          id: string;
          display_name: string | null;
          whatsapp_user_id: string;
          last_message_id: string | null;
          message_type: string | null;
          text_body: string | null;
          sent_at: Date | null;
          opportunity_id: string | null;
          commercial_stage: string | null;
          temperature: OpportunityView['temperature'] | null;
          signals: string[] | null;
          classification_reason: string | null;
          next_best_action: string | null;
          opportunity_summary: OpportunityView['summary'] | null;
        }>(
          `SELECT
             conversations.id,
             contacts.display_name,
             contacts.whatsapp_user_id,
             latest.id AS last_message_id,
             latest.message_type,
             latest.text_body,
             latest.sent_at,
             opportunities.id AS opportunity_id,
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
           LEFT JOIN opportunities
             ON opportunities.tenant_id = conversations.tenant_id
            AND opportunities.conversation_id = conversations.id
           WHERE conversations.tenant_id = $1
           ORDER BY COALESCE(latest.sent_at, conversations.updated_at) DESC`,
          [tenantId],
        );
        return result.rows.map((row) => ({
          id: row.id,
          contact: { name: row.display_name, whatsappUserId: row.whatsapp_user_id },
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
    async listActionCenter(authSubject: string, tenantId: string) {
      return withPrincipal(pool, authSubject, async (client) => {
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
        return { hotLeadsWithoutNextStep: { count: items.length, items } };
      });
    },
    ...sales,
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
export type { ClaimedSalesJob, SalesContextData } from './sales.js';
