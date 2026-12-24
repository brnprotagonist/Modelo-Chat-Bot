import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import type { MediaExternalAdapters } from '../src/media.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { processSalesJob } from '../src/sales/worker.js';
import { seedCompleteAssistant, testAssistantConfiguration } from './test-helpers.js';

/**
 * Comprovante sem orçamento enviado nem reserva aguardando Pix: a conferência
 * é do dono, mesmo quando o modelo propõe outra resposta.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = '7c300000-0000-4000-8000-0000000000f3';
const phoneNumberId = 'phone-comprovante-sem-alvo';
const owner = 'auth-comprovante-sem-alvo-owner';
const now = new Date('2026-12-02T12:00:00.000Z');

function modelDecision(reply: string): SalesTurnDecision {
  return {
    reply_parts: [reply],
    intent: 'PAGAMENTO',
    commercial_stage: 'CLOSING',
    temperature: 'MORNO',
    signals: ['cliente enviou comprovante'],
    classification_reason: 'O modelo acredita que o comprovante é suficiente.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar a conferência.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

function fakeMediaAdapters(): MediaExternalAdapters {
  return {
    downloadWhatsAppMedia: async () => ({
      bytes: Buffer.from('receipt-image'),
      mimeType: 'image/jpeg',
      sha256: 'sha-comprovante-sem-alvo',
    }),
    storeRawMedia: async () => undefined,
    deleteRawMedia: async () => undefined,
    transcribeAudio: async () => '',
    interpretMedia: async () => ({
      visibleFacts: ['Comprovante Pix visível na imagem.'],
      inferredFacts: [],
      uncertainty: [],
      needsMoreEvidence: false,
      suggestedQuestions: [],
    }),
  };
}

describeWithDatabase('comprovante sem orçamento nem reserva', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ($1, 'comprovante-sem-alvo-owner@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'comprovante-sem-alvo', 'Comprovante Sem Alvo', true)
       ON CONFLICT (id) DO UPDATE SET ai_enabled = true, operational_status = 'ACTIVE'`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, $2, 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [tenantId, owner],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: '# Playbook\n\nAtenda com clareza e sem inventar condições comerciais.',
      sourceRefs: [],
      publishedBy: 'test-operator',
    });
    await seedCompleteAssistant(pool, tenantId, testAssistantConfiguration);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(`DELETE FROM conversation_jobs WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM actionable_pendencies WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM payment_verifications WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM messages WHERE tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database.close();
    await pool.end();
  });

  async function ingest(
    from: string,
    externalMessageId: string,
    input: { textBody: string | null; media: boolean },
  ) {
    const ingested = await database.ingestWhatsAppMessages(phoneNumberId, [
      {
        externalMessageId,
        from,
        contactName: 'Cliente Comprovante',
        messageType: input.media ? 'image' : 'text',
        textBody: input.textBody,
        interaction: null,
        media: input.media
          ? {
              externalMediaId: `media-${externalMessageId}`,
              kind: 'IMAGE',
              mimeType: 'image/jpeg',
              filename: null,
              caption: input.textBody,
              sourceSha256: null,
            }
          : null,
        sentAt: now,
      },
    ]);
    expect(ingested).toBe(true);
  }

  async function conversationIdFor(from: string) {
    const result = await pool.query<{ id: string }>(
      `SELECT conversations.id
       FROM conversations
       JOIN contacts
         ON contacts.tenant_id = conversations.tenant_id
        AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, from],
    );
    return result.rows[0]!.id;
  }

  async function claimJobFor(conversationId: string) {
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const job = await database.claimSalesJob();
      if (!job) break;
      if (job.conversationId === conversationId) return job;
      await database.settleSalesJob(job, {
        outcome: 'without_send',
        reason: 'comprovante-sem-alvo test cleanup',
      });
    }
    throw new Error('expected a claimable sales job for this conversation');
  }

  it.each([
    ['texto', { textBody: 'Paguei, segue o comprovante', media: false }],
    ['imagem', { textBody: null, media: true }],
  ])('abre a conferência do comprovante em %s', async (label, input) => {
    const from = label === 'texto' ? '5513997800001' : '5513997800002';
    const externalMessageId = `wamid.comprovante-sem-alvo.${label}`;
    await ingest(from, externalMessageId, input);
    const conversationId = await conversationIdFor(from);
    const job = await claimJobFor(conversationId);

    const sends: string[] = [];
    let decideCalls = 0;
    const outcome = await processSalesJob({
      database,
      job,
      mediaAdapters: input.media ? fakeMediaAdapters() : undefined,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return modelDecision('Recebi. A equipe confere e já te retorna.');
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.comprovante-sem-alvo.out.${sends.length}` };
        },
      },
    });

    expect(outcome.outcome).toBe('delivered');
    // Uma única chamada de IA por turno; o texto fixo é do backend.
    expect(decideCalls).toBe(1);
    expect(sends).toEqual([HANDOFF_CUSTOMER_MESSAGES.RECEIPT]);

    const pendency = await pool.query<{
      kind: string;
      reason_code: string | null;
      required_permission: string;
      status: string;
      target_type: string;
      target_id: string;
    }>(
      `SELECT kind, reason_code, required_permission, status, target_type, target_id
       FROM actionable_pendencies WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    expect(pendency.rows).toEqual([
      {
        kind: 'PAYMENT_VERIFICATION',
        reason_code: 'Cliente enviou comprovante para conferir',
        required_permission: 'APROVAR_PAGAMENTOS',
        status: 'OPEN',
        target_type: 'PAYMENT_VERIFICATION',
        target_id: expect.any(String),
      },
    ]);

    // Comprovante sozinho nunca confirma pagamento: a verificação só espera o dono.
    const verifications = await pool.query(
      `SELECT id, status, quote_request_id, calendar_reservation_id, confirmed_amount_cents
       FROM payment_verifications WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    expect(verifications.rows).toEqual([
      {
        id: pendency.rows[0]!.target_id,
        status: 'PENDING_VERIFICATION',
        quote_request_id: null,
        calendar_reservation_id: null,
        confirmed_amount_cents: null,
      },
    ]);

    // O dono abre o arquivo no próprio item; só o texto não inventa arquivo.
    const list = await database.listWaitingCustomers(owner, tenantId);
    const item = (list as { items: Array<{ payment: unknown }> }).items[0]!;
    expect(item.payment).toMatchObject({
      verificationId: verifications.rows[0]!.id,
      amountCents: 0,
      receipt: input.media ? { id: expect.any(String), kind: 'IMAGE' } : null,
    });
    const contact = await pool.query<{ stage: string; relationship: string }>(
      `SELECT contacts.stage, contacts.relationship
       FROM contacts
       JOIN conversations
         ON conversations.tenant_id = contacts.tenant_id
        AND conversations.contact_id = contacts.id
       WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
      [tenantId, conversationId],
    );
    expect(contact.rows[0]).toEqual({ stage: 'Comprovante enviado', relationship: 'LEAD' });
  });
});
