import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
  readyCrmConfiguration,
} from '@pulso/database';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * Revisão de 09/12/2026: o pedido de orçamento trava a oportunidade e depois a
 * conversa (FK de `quote_requests`); a automação de CRM trava a conversa e
 * depois a oportunidade (FK de `crm_opportunity_state`). As duas transações no
 * mesmo turno terminavam em 40P01 e o job voltava com 30 s de atraso. A
 * automação de CRM só começa depois que a resposta saiu, quando o pedido de
 * orçamento já foi gravado.
 */

type Database = ReturnType<typeof createDatabase>;

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'b2b00000-0000-4000-8000-0000000004f1';
const phoneNumberId = 'w-crm-orcamento';
const owner = 'auth-w-crm-orcamento-owner';

const quoteReadyDecision: SalesTurnDecision = {
  reply_parts: ['Com esses dados eu vou confirmar o valor certinho pra você'],
  intent: 'PEDIDO_ORCAMENTO',
  commercial_stage: 'Orçamento prévio, aguardando valor humano',
  temperature: 'QUENTE',
  signals: ['pediu orçamento', 'informou quantidade, medidas e localização'],
  classification_reason: 'O pedido tem contexto suficiente para decisão humana de preço.',
  objection: null,
  facts_learned: [
    { key: 'item', value: 'sofá' },
    { key: 'quantidade', value: '1' },
    { key: 'medidas', value: '2,10 m' },
  ],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Aguardar aprovação humana do orçamento.',
  proposed_action: 'REQUEST_QUOTE',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [{ key: 'interesse', value: 'reforma de sofá' }],
};

const handoffDecision: SalesTurnDecision = {
  reply_parts: ['Vou chamar uma pessoa da equipe pra continuar com você por aqui'],
  intent: 'PEDIDO_HUMANO',
  commercial_stage: 'HANDOFF',
  temperature: 'MORNO',
  signals: ['cliente pediu uma pessoa'],
  classification_reason: 'O cliente precisa de uma pessoa.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Responsável humano deve continuar a conversa.',
  proposed_action: 'HANDOFF',
  handoff: {
    requested: true,
    reason_code: 'CUSTOMER_ASKED_PERSON',
    reason: 'Cliente pediu uma pessoa da equipe',
  },
  memory_updates: [],
  opportunity_updates: [],
};

/**
 * Registra início e fim do pedido de orçamento e da automação de CRM. O fim do
 * pedido espera a automação começar (ou 250 ms): uma automação que corresse
 * junto do pedido começaria antes do fim registrado, sem depender de sorte.
 */
function recordingDatabase(database: Database, events: string[]): Database {
  let crmStarted!: () => void;
  const crmStart = new Promise<void>((resolve) => {
    crmStarted = resolve;
  });
  return new Proxy(database, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      const method = value as (...args: unknown[]) => Promise<unknown>;
      if (property === 'ensureQuoteRequest') {
        return async (...args: unknown[]) => {
          events.push('quote:start');
          const result = await method.apply(target, args);
          await Promise.race([crmStart, sleep(250)]);
          events.push('quote:end');
          return result;
        };
      }
      if (property === 'applyCrmAutomation') {
        return async (...args: unknown[]) => {
          events.push('crm:start');
          crmStarted();
          const result = await method.apply(target, args);
          events.push('crm:end');
          return result;
        };
      }
      return method.bind(target);
    },
  });
}

describeWithDatabase('CRM e pedido de orçamento no mesmo turno', () => {
  let pool: Pool;
  let database: Database;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'w-crm-orcamento-owner@example.test', 'Dono CRM Orçamento')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'w-crm-orcamento', 'W CRM Orçamento', true)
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
      contentMarkdown: 'Orçamento: coletar item, quantidade e medidas e levar o valor ao dono.',
      sourceRefs: [],
      publishedBy: owner,
    });
    await database.saveCrmConfiguration(owner, tenantId, readyCrmConfiguration());
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  async function claimTurn(whatsappUserId: string, text: string) {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const message = `wamid.crm.orcamento.${conversationId}`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente do orçamento', 'Novo')`,
      [contactId, tenantId, whatsappUserId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', $4, now(), 'INBOUND')`,
      [tenantId, conversationId, message, text],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, message],
    );
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable sales job');
    return { job, contactId, conversationId };
  }

  it('grava o pedido de orçamento antes do envio e só depois aplica o CRM', async () => {
    const { job, contactId, conversationId } = await claimTurn(
      '5511990004141',
      'Quanto fica reformar um sofá de 2,10 m?',
    );

    const events: string[] = [];
    const outcome = await processSalesJob({
      database: recordingDatabase(database, events),
      job,
      catalogTenantSlug: '*',
      crmEnabled: true,
      adapters: {
        decide: async () => quoteReadyDecision,
        sendWhatsAppText: async () => {
          events.push('send');
          return { messageId: `wamid.crm.orcamento.reply.${conversationId}` };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    // A ordem é a prova: nenhuma transação de CRM corre junto do pedido.
    expect(events).toEqual(['quote:start', 'quote:end', 'send', 'crm:start', 'crm:end']);

    const quote = await pool.query<{ status: string; pendencies: number }>(
      `SELECT requests.status,
              (SELECT count(*)::int FROM actionable_pendencies
               WHERE actionable_pendencies.tenant_id = requests.tenant_id
                 AND actionable_pendencies.target_id = requests.id
                 AND actionable_pendencies.kind = 'QUOTE_REQUEST'
                 AND actionable_pendencies.status = 'OPEN') AS pendencies
       FROM quote_requests AS requests
       WHERE requests.tenant_id = $1 AND requests.conversation_id = $2`,
      [tenantId, conversationId],
    );
    expect(quote.rows).toEqual([{ status: 'PENDING', pendencies: 1 }]);

    const crm = await pool.query<{ status: string; stage: boolean }>(
      `SELECT events.status,
              EXISTS (
                SELECT 1 FROM crm_opportunity_state AS state
                JOIN opportunities ON opportunities.id = state.opportunity_id
                WHERE state.tenant_id = events.tenant_id
                  AND opportunities.conversation_id = $2
              ) AS stage
       FROM crm_automation_events AS events
       WHERE events.tenant_id = $1 AND events.contact_id = $3`,
      [tenantId, conversationId, contactId],
    );
    expect(crm.rows).toEqual([{ status: 'COMPLETE', stage: true }]);
  });

  it('aplica o CRM do turno de Handoff antes de a Pendência recusada deixar a conversa com a pessoa', async () => {
    const { job, contactId, conversationId } = await claimTurn(
      '5511990004142',
      'Quero falar com uma pessoa da equipe',
    );
    await pool.query(`
      CREATE OR REPLACE FUNCTION w_crm_refuse_handoff_pendency() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'forced pendency failure for the CRM order test';
      END;
      $$ LANGUAGE plpgsql
    `);
    await pool.query(`
      CREATE TRIGGER w_crm_refuse_handoff_pendency
      BEFORE INSERT ON actionable_pendencies
      FOR EACH ROW WHEN (NEW.tenant_id = '${tenantId}'::uuid)
      EXECUTE FUNCTION w_crm_refuse_handoff_pendency()
    `);

    let outcome: Awaited<ReturnType<typeof processSalesJob>> | undefined;
    try {
      outcome = await processSalesJob({
        database,
        job,
        catalogTenantSlug: '*',
        crmEnabled: true,
        logger: { info: () => {}, warn: () => {}, error: () => {} },
        adapters: {
          decide: async () => handoffDecision,
          sendWhatsAppText: async () => ({
            messageId: `wamid.crm.handoff.reply.${conversationId}`,
          }),
        },
      });
    } finally {
      await pool.query(
        `DROP TRIGGER IF EXISTS w_crm_refuse_handoff_pendency ON actionable_pendencies`,
      );
      await pool.query(`DROP FUNCTION IF EXISTS w_crm_refuse_handoff_pendency()`);
    }

    expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    const state = await pool.query<{ control_state: string; crm: string }>(
      `SELECT conversations.control_state,
              (SELECT events.status FROM crm_automation_events AS events
               WHERE events.tenant_id = conversations.tenant_id
                 AND events.contact_id = $3) AS crm
       FROM conversations
       WHERE conversations.tenant_id = $1 AND conversations.id = $2`,
      [tenantId, conversationId, contactId],
    );
    expect(state.rows).toEqual([{ control_state: 'HUMAN_ACTIVE', crm: 'COMPLETE' }]);
  });
});
