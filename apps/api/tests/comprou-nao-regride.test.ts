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
 * venda. `Comprou` só nasce da confirmação de pagamento. Ele sai por ação humana
 * autorizada ou por um orçamento novo; nenhuma fala da IA desfaz a venda.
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

function quoteDecision(): SalesTurnDecision {
  return {
    ...replyDecision(),
    reply_parts: ['Vou confirmar o valor com a equipe e já te retorno.'],
    intent: 'ORCAMENTO',
    contact_stage: 'Aguardando orçamento',
    classification_reason: 'Cliente que já comprou pediu o preço de outro serviço.',
    next_best_action: 'Dono define o valor.',
    proposed_action: 'REQUEST_QUOTE',
    opportunity_updates: [{ key: 'servico', value: 'Escovação' }],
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

  it('tira de Comprou quem pede um orçamento novo e mantém a venda anterior', async () => {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const wonId = randomUUID();
    const message = `wamid.comprou.${conversationId}.orcamento`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage, relationship)
       VALUES ($1, $2, '5511990001415', 'Cliente que voltou', 'Comprou', 'CUSTOMER')`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary,
         started_at, result, won_at, won_by_auth_subject
       ) VALUES ($1, $2, $3, $4, 'WON', 'QUENTE', '[]', '[]', 'Venda anterior.', 'Nenhuma.',
         'REPLY_ONLY', '{}', now() - interval '5 days', 'WON', now() - interval '5 days', $5)`,
      [wonId, tenantId, conversationId, contactId, owner],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Quanto fica a escovação?', now(), 'INBOUND')`,
      [tenantId, conversationId, message],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, message],
    );

    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable sales job');
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => quoteDecision(),
        sendWhatsAppText: async () => ({ messageId: `wamid.w2b.orcamento.${conversationId}` }),
      },
    });
    expect(outcome.outcome).toBe('delivered');

    const quotes = await pool.query<{ status: string; opportunity_id: string }>(
      `SELECT status, opportunity_id FROM quote_requests WHERE tenant_id = $1 AND contact_id = $2`,
      [tenantId, contactId],
    );
    expect(quotes.rows).toHaveLength(1);
    expect(quotes.rows[0]!.status).toBe('PENDING');
    expect(quotes.rows[0]!.opportunity_id).not.toBe(wonId);
    expect(await stage(contactId)).toBe('Aguardando orçamento');

    const kept = await pool.query<{ result: string; relationship: string }>(
      `SELECT opportunities.result, contacts.relationship
       FROM opportunities JOIN contacts ON contacts.id = opportunities.contact_id
       WHERE opportunities.id = $1`,
      [wonId],
    );
    expect(kept.rows[0]).toEqual({ result: 'WON', relationship: 'CUSTOMER' });
  });

  it('leva para a oportunidade nova o orçamento que ficou da venda anterior', async () => {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const wonId = randomUUID();
    const message = `wamid.comprou.${conversationId}.sobra`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage, relationship)
       VALUES ($1, $2, '5511990001416', 'Cliente com orçamento em aberto', 'Comprou', 'CUSTOMER')`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary,
         started_at, result, won_at, won_by_auth_subject
       ) VALUES ($1, $2, $3, $4, 'WON', 'QUENTE', '[]', '[]', 'Venda anterior.', 'Nenhuma.',
         'REPLY_ONLY', '{}', now() - interval '5 days', 'WON', now() - interval '5 days', $5)`,
      [wonId, tenantId, conversationId, contactId, owner],
    );
    // [status, enviado antes da venda?]: só o último foi o orçamento que virou a venda.
    const quotes = { pending: randomUUID(), sent: randomUUID(), sold: randomUUID() };
    for (const [id, status, presented] of [
      [quotes.pending, 'PENDING', null],
      [quotes.sent, 'SENT', '1 day'],
      [quotes.sold, 'SENT', '6 days'],
    ] as const) {
      await pool.query(
        `INSERT INTO messages (
           tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
         ) VALUES ($1, $2, $3, 'text', 'Quanto fica a ração?', now() - interval '6 days', 'INBOUND')`,
        [tenantId, conversationId, `sobra-${id}`],
      );
      await pool.query(
        `INSERT INTO quote_requests (
           id, tenant_id, contact_id, conversation_id, opportunity_id,
           source_external_message_id, scope_snapshot, scope_fingerprint, status
         ) VALUES ($1, $2, $3, $4, $5, $6, '{"summary":"Ração Maximum"}', $6, $7)`,
        [id, tenantId, contactId, conversationId, wonId, `sobra-${id}`, status],
      );
      if (!presented) continue;
      await pool.query(
        `INSERT INTO quote_versions (
           tenant_id, quote_request_id, version, value_type, amount_cents,
           approved_by_auth_subject, send_state, external_message_id, presented_at, expires_at
         ) VALUES ($1, $2, 1, 'FINAL', 15000, $3, 'SENT', $4,
           now() - $5::interval, now() - $5::interval + interval '7 days')`,
        [tenantId, id, owner, `wamid.${id}`, presented],
      );
    }
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Oi, voltei', now(), 'INBOUND')`,
      [tenantId, conversationId, message],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, message],
    );
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable sales job');
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => replyDecision(),
        sendWhatsAppText: async () => ({ messageId: `wamid.w2b.sobra.${conversationId}` }),
      },
    });
    expect(outcome.outcome).toBe('delivered');
    const rows = await pool.query<{ id: string; opportunity_id: string }>(
      `SELECT id, opportunity_id FROM quote_requests WHERE tenant_id = $1 AND contact_id = $2`,
      [tenantId, contactId],
    );
    const opportunityOf = (id: string) => rows.rows.find((row) => row.id === id)?.opportunity_id;
    expect(opportunityOf(quotes.sold)).toBe(wonId);
    expect(opportunityOf(quotes.pending)).not.toBe(wonId);
    expect(opportunityOf(quotes.sent)).toBe(opportunityOf(quotes.pending));
    expect(await stage(contactId)).toBe('Comprou');
  });
});
