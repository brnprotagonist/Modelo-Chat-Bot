import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * Achado #14 da jornada real de 01/12/2026: depois de `Comprou`, o pedido de
 * remarcação rebaixou a Etapa para "Em atendimento" enquanto "Hoje" contava a
 * venda. `Comprou` só nasce da confirmação de pagamento e só sai por ação
 * humana autorizada; nenhum caminho automático da IA desfaz a venda.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'b2b00000-0000-4000-8000-000000000014';
const phoneNumberId = 'w2b-comprou-nao-regride';
const owner = 'auth-w2b-comprou-owner';

function replyDecision(): SalesTurnDecision {
  return {
    reply_parts: ['Claro, já te respondo.'],
    intent: 'POS_VENDA',
    commercial_stage: 'DISCOVERY',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['cliente voltou depois da compra'],
    classification_reason: 'Cliente em pós-venda com uma dúvida simples.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Responder a dúvida do pós-venda.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

function handoffDecision(): SalesTurnDecision {
  return {
    reply_parts: ['Vou chamar uma pessoa da equipe para resolver a remarcação com você.'],
    intent: 'PEDIDO_HUMANO',
    commercial_stage: 'HUMAN_REQUESTED',
    contact_stage: 'Em atendimento',
    temperature: 'QUENTE',
    signals: ['cliente pediu remarcação depois da venda'],
    classification_reason: 'Remarcação depois da venda depende de uma pessoa.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Equipe resolve a remarcação.',
    proposed_action: 'HANDOFF',
    handoff: { requested: true, reason: 'Cliente pediu remarcação depois da venda.' },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describeWithDatabase('Comprou não regride por caminho automático', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'w2b-comprou-owner@example.test', 'Dono Comprou')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'w2b-comprou', 'W2B Comprou', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, $2, 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId, owner],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: 'Pós-venda: responder o que o Playbook autoriza ou chamar a equipe.',
      sourceRefs: [],
      publishedBy: 'w2b-comprou-owner',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  async function stage(contactId: string) {
    const result = await pool.query<{ stage: string }>(
      `SELECT stage FROM contacts WHERE tenant_id = $1 AND id = $2`,
      [tenantId, contactId],
    );
    return result.rows[0]?.stage;
  }

  it('mantém Comprou depois de decisão da IA, Handoff e retry bloqueado; só o dono move', async () => {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const firstMessage = `wamid.comprou.${conversationId}.1`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, '5511990001414', 'Cliente que comprou', 'Comprou')`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Obrigado! Preciso levar alguma coisa no dia?', now(), 'INBOUND')`,
      [tenantId, conversationId, firstMessage],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, firstMessage],
    );

    // 1. Decisão explícita da IA com "Em atendimento" depois da venda.
    const firstJob = await database.claimSalesJob();
    if (!firstJob) throw new Error('expected a claimable sales job');
    const firstSends: string[] = [];
    const first = await processSalesJob({
      database,
      job: firstJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => replyDecision(),
        sendWhatsAppText: async ({ body }: { body: string }) => {
          firstSends.push(body);
          return { messageId: `wamid.w2b.comprou.a.${firstSends.length}` };
        },
      },
    });
    expect(first.outcome).toBe('delivered');
    expect(await stage(contactId)).toBe('Comprou');

    // 2. Pedido de remarcação depois da venda vira Handoff.
    const secondMessage = `wamid.comprou.${conversationId}.2`;
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Preciso remarcar, surgiu um imprevisto', now(), 'INBOUND')`,
      [tenantId, conversationId, secondMessage],
    );
    await pool.query(
      `UPDATE conversation_jobs
       SET generation = generation + 1,
           latest_external_message_id = $3,
           available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId, secondMessage],
    );
    const secondJob = await database.claimSalesJob();
    if (!secondJob) throw new Error('expected the second sales job');
    const second = await processSalesJob({
      database,
      job: secondJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => handoffDecision(),
        sendWhatsAppText: async () => ({ messageId: 'wamid.w2b.comprou.b.1' }),
      },
    });
    expect(second.outcome).toBe('delivered');
    expect(await stage(contactId)).toBe('Comprou');
    const handoff = await pool.query<{ kind: string }>(
      `SELECT kind FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'
       ORDER BY kind`,
      [tenantId, conversationId],
    );
    expect(handoff.rows.length).toBeGreaterThan(0);

    // 3. Bloqueio de retry da própria IA não desfaz a venda.
    await database.retrySalesGeneration(secondJob, 'falha simulada depois da venda');
    expect(await stage(contactId)).toBe('Comprou');
    const retryBlock = await pool.query(
      `SELECT 1 FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2
         AND reason_code = 'SALES_RETRY_BLOCKED' AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(retryBlock.rowCount).toBe(1);

    // 4. O atalho direto da IA também respeita a venda; o dono autorizado não.
    await expect(
      database.moveContactStageForAI(tenantId, contactId, 'Em atendimento'),
    ).resolves.toBe('Comprou');
    expect(await stage(contactId)).toBe('Comprou');
    await expect(
      database.moveContactStage(owner, tenantId, contactId, 'Em atendimento'),
    ).resolves.toBe('Em atendimento');
  });
});
