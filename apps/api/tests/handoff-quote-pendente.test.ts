import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  type ClaimedSalesJob,
} from '@pulso/database';

/**
 * Um orçamento já em espera (#461) não ganha um segundo pedido nem uma segunda
 * Pendência. O preenchimento da fala fixa do Handoff termina em `HANDOFF` com
 * `reason_code` `UNCATALOGUED_QUOTE`; o worker mantém o mesmo
 * `QUOTE_REQUEST` pelo escopo e a Pendência aberta continua uma só.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('orçamento pendente não abre segundo pedido nem segunda Pendência', () => {
  const tenantId = 'a6300000-0000-4000-8000-000000000782';
  const phoneNumberId = 'w-quote-pendente';
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const opportunityId = randomUUID();
  const externalMessageId = `wamid.${conversationId}`;
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  const job = {
    id: randomUUID(),
    tenantId,
    conversationId,
    phoneNumberId,
    latestExternalMessageId: externalMessageId,
    generation: 1,
  } as unknown as ClaimedSalesJob;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'w-quote-pendente', 'W Quote Pendente', true)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente Orçamento', 'Em atendimento')`,
      [contactId, tenantId, `55119999${contactId.slice(0, 4)}`],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, $3, 'text', 'Quanto fica o PGR?', now(), 'INBOUND')`,
      [tenantId, conversationId, externalMessageId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'DISCOVERY', 'MORNO',
         '[]'::jsonb, '[]'::jsonb, 'Pergunta de orçamento.',
         'Levar ao dono.', 'REQUEST_QUOTE', '{"facts":[],"updates":[]}'::jsonb)`,
      [opportunityId, tenantId, conversationId, contactId],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool?.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
    await pool?.end();
    await database?.close();
  });

  it('reaproveita o mesmo pedido e a mesma Pendência em dois turnos', async () => {
    const first = await database.ensureQuoteRequest(
      job,
      opportunityId,
      'UNCATALOGUED_QUOTE',
      'PGR (NR-35)',
    );
    const second = await database.ensureQuoteRequest(
      job,
      opportunityId,
      'UNCATALOGUED_QUOTE',
      'PGR (NR-35)',
    );

    expect(first).not.toBeNull();
    expect(second).toEqual(first);
    expect(first?.item).toBe('pgr (nr-35)');

    // Um turno que pede outro item não reescreve o pedido em espera nem o item
    // que o worker devolve para a comparação de escopo (revisão 7c).
    const otherItem = await database.ensureQuoteRequest(
      job,
      opportunityId,
      'UNCATALOGUED_QUOTE',
      'Laudo de insalubridade',
    );
    expect(otherItem?.id).toBe(first?.id);
    expect(otherItem?.item).toBe('pgr (nr-35)');
    const storedSummary = await pool.query<{ summary: string | null }>(
      `SELECT scope_snapshot->>'summary' AS summary
       FROM quote_requests WHERE tenant_id = $1 AND id = $2`,
      [tenantId, first?.id],
    );
    expect(storedSummary.rows[0]?.summary).toBe('PGR (NR-35)');

    const requests = await pool.query<{ status: string; count: number }>(
      `SELECT status, count(*)::int AS count
       FROM quote_requests
       WHERE tenant_id = $1 AND opportunity_id = $2
       GROUP BY status`,
      [tenantId, opportunityId],
    );
    // O estado que o worker lê como `quote_state` continua PENDING, com um só
    // pedido para o escopo.
    expect(requests.rows).toEqual([{ status: 'PENDING', count: 1 }]);

    const pendencies = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count
       FROM actionable_pendencies
       WHERE tenant_id = $1
         AND kind = 'QUOTE_REQUEST'
         AND target_id = $2
         AND status = 'OPEN'`,
      [tenantId, first!.id],
    );
    expect(pendencies.rows[0]?.count).toBe(1);
  });
});
