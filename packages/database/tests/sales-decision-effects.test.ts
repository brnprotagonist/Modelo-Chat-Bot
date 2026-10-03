import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type ClaimedSalesJob } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

describeWithDatabase('sales decision effects transaction', () => {
  let admin: Pool;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
  });

  afterAll(async () => {
    await admin?.end();
  });

  async function fixture() {
    const tenantId = randomUUID();
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const jobId = randomUUID();
    const claimToken = randomUUID();
    const phoneNumberId = `phone-${tenantId}`;
    const externalMessageId = `wamid.${randomUUID()}`;

    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES ($1, $2, 'Sales effects test')`,
      [tenantId, `sales-effects-${tenantId}`],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES ($1, $2)`,
      [tenantId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id) VALUES ($1, $2, $3)`,
      [contactId, tenantId, `contact-${tenantId}`],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
       VALUES ($1, $2, $3, $4, 'AI_ACTIVE')`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction,
         message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Quero um orçamento', now())`,
      [tenantId, conversationId, externalMessageId],
    );
    await admin.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id,
         generation, processed_generation, processing_generation, claim_token, lease_until
       ) VALUES ($1, $2, $3, $4, $5, 1, 0, 1, $6, now() + interval '2 minutes')`,
      [jobId, tenantId, conversationId, phoneNumberId, externalMessageId, claimToken],
    );

    const job: ClaimedSalesJob = {
      id: jobId,
      tenantId,
      conversationId,
      phoneNumberId,
      latestExternalMessageId: externalMessageId,
      generation: 1,
      claimToken,
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
    return { tenantId, contactId, conversationId, jobId, job };
  }

  const effects = (conversationId: string) => ({
    qualification: {
      commercialStage: 'DISCOVERY',
      temperature: 'MORNO' as const,
      signals: ['cliente pediu orçamento'],
      classificationReason: 'Pedido de orçamento identificado',
      nextBestAction: 'Preparar orçamento',
      proposedAction: 'REQUEST_QUOTE' as const,
      objection: null,
      factsLearned: [{ key: 'item', value: 'sofá' }],
      memoryUpdates: [],
      opportunityUpdates: [],
    },
    pendency: {
      kind: 'CRITICAL_BLOCK' as const,
      dedupeKey: `knowledge:${conversationId}`,
      reasonCode: 'KNOWLEDGE_GAP',
    },
    createQuoteRequest: true,
  });

  it('leaves no effects when a newer generation commits after the decision is saved', async () => {
    const f = await fixture();
    const database = createDatabase(databaseUrl!);
    expect(await database.saveSalesDecision(f.job, { reply_parts: ['decisão persistida'] })).toBe(
      true,
    );

    await admin.query(`UPDATE conversation_jobs SET generation = 2 WHERE id = $1`, [f.jobId]);

    expect(await database.applySalesDecisionEffects(f.job, effects(f.conversationId))).toBe(false);
    const counts = await admin.query<{
      opportunities: string;
      pendencies: string;
      quotes: string;
    }>(
      `SELECT
         (SELECT count(*) FROM opportunities WHERE tenant_id = $1) AS opportunities,
         (SELECT count(*) FROM actionable_pendencies WHERE tenant_id = $1) AS pendencies,
         (SELECT count(*) FROM quote_requests WHERE tenant_id = $1) AS quotes`,
      [f.tenantId],
    );
    expect(counts.rows[0]).toEqual({ opportunities: '0', pendencies: '0', quotes: '0' });
    await database.close();
  });

  it('reapplies a persisted decision idempotently on retry without duplicating effects', async () => {
    const f = await fixture();
    const database = createDatabase(databaseUrl!);
    const persistedDecision = { reply_parts: ['decisão persistida'] };
    expect(await database.saveSalesDecision(f.job, persistedDecision)).toBe(true);
    expect(await database.applySalesDecisionEffects(f.job, effects(f.conversationId))).toBe(true);

    const retryClaimToken = randomUUID();
    await admin.query(
      `UPDATE conversation_jobs
       SET processing_generation = 1, claim_token = $2, lease_until = now() + interval '2 minutes'
       WHERE id = $1`,
      [f.jobId, retryClaimToken],
    );
    const retryJob: ClaimedSalesJob = {
      ...f.job,
      claimToken: retryClaimToken,
      decision: persistedDecision,
      decisionGeneration: 1,
    };
    expect(await database.applySalesDecisionEffects(retryJob, effects(f.conversationId))).toBe(
      true,
    );

    const counts = await admin.query<{
      opportunities: string;
      pendencies: string;
      quotes: string;
    }>(
      `SELECT
         (SELECT count(*) FROM opportunities WHERE tenant_id = $1) AS opportunities,
         (SELECT count(*) FROM actionable_pendencies WHERE tenant_id = $1 AND status = 'OPEN') AS pendencies,
         (SELECT count(*) FROM quote_requests WHERE tenant_id = $1) AS quotes`,
      [f.tenantId],
    );
    expect(counts.rows[0]).toEqual({ opportunities: '1', pendencies: '2', quotes: '1' });
    await database.close();
  });

  it('preserves committed qualification but rejects the superseded send after a newer inbound', async () => {
    const f = await fixture();
    const database = createDatabase(databaseUrl!);
    try {
      expect(
        await database.saveSalesDecision(f.job, { reply_parts: ['Vou solicitar o orçamento'] }),
      ).toBe(true);
      expect(await database.applySalesDecisionEffects(f.job, effects(f.conversationId))).toBe(true);
      await admin.query(`UPDATE conversation_jobs SET generation = 2 WHERE id = $1`, [f.jobId]);
      expect(await database.beginSalesSend(f.job)).toBe(false);
      const state = await admin.query(
        `SELECT requests.status,
        (SELECT count(*)::int FROM quote_versions WHERE tenant_id = $1 AND presented_at IS NOT NULL) AS presented,
        (SELECT count(*)::int FROM messages WHERE tenant_id = $1 AND direction = 'OUTBOUND') AS outbound
        FROM quote_requests AS requests WHERE requests.tenant_id = $1`,
        [f.tenantId],
      );
      expect(state.rows).toEqual([{ status: 'PENDING', presented: 0, outbound: 0 }]);
    } finally {
      await database.close();
    }
  });

  it('does not lock the opportunity while manual LOST waits for the conversation', async () => {
    const f = await fixture();
    const subject = `owner-${randomUUID()}`;
    await admin.query(`INSERT INTO admin_identities (auth_subject, email) VALUES ($1, $2)`, [
      subject,
      `${subject}@example.test`,
    ]);
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, $2, 'OWNER')`,
      [f.tenantId, subject],
    );
    const url = new URL(databaseUrl!);
    const applicationName = `lost-lock-${randomUUID()}`;
    url.searchParams.set('application_name', applicationName);
    const database = createDatabase(url.toString());
    const opportunityId = await database.upsertOpportunityQualification(
      f.job,
      effects(f.conversationId).qualification,
    );
    const blocker = await admin.connect();
    let closing: ReturnType<typeof database.markOpportunityLost> | undefined;
    let opportunityLockError: unknown;
    try {
      await blocker.query('BEGIN');
      await blocker.query(`SELECT id FROM conversations WHERE id = $1 FOR UPDATE`, [
        f.conversationId,
      ]);
      closing = database.markOpportunityLost(subject, f.tenantId, opportunityId!, {
        reason: 'NO_RESPONSE',
        note: null,
      });
      const deadline = Date.now() + 3_000;
      let waiting = false;
      while (Date.now() < deadline) {
        const result = await admin.query(
          `SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'`,
          [applicationName],
        );
        if (result.rowCount) {
          waiting = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      try {
        await admin.query(`SELECT id FROM opportunities WHERE id = $1 FOR UPDATE NOWAIT`, [
          opportunityId,
        ]);
      } catch (error) {
        opportunityLockError = error;
      }
    } finally {
      await blocker.query('ROLLBACK');
      blocker.release();
      if (closing) expect((await closing).status).toBe('ok');
      await database.close();
    }
    expect(opportunityLockError).toBeUndefined();
  });
});
