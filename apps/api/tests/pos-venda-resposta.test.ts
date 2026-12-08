import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import type { ContextPack } from '../src/sales/contracts.js';
import { AiProviderUnavailableError } from '../src/sales/ai-provider-error.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { postSaleFallbackDecision } from '../src/sales/fallback.js';
import { processSalesJob } from '../src/sales/worker.js';

/**
 * Achado #13 da jornada real de 01/12/2026: depois da venda, "Obrigado! Preciso
 * levar alguma coisa no dia?" ficou em silêncio porque o turno do modelo falhou
 * e o worker só tentou de novo. Nenhuma Etapa silencia a IA: o turno pós-venda
 * sem resposta automática entrega o aviso de Handoff e abre a Pendência.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = 'a6300000-0000-4000-8000-000000000002';
const phoneNumberId = 'w2a-pos-venda';

/** Texto exato do cliente depois da venda (achado #13). */
const POST_SALE_QUESTION = 'Obrigado! Preciso levar alguma coisa no dia?';

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'tenant-w2a-pos-venda', name: 'Empresa Teste' },
    contact: { name: 'Cliente', relationship: 'CLIENT', stage: 'Comprou' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: '' },
    contact_memory: [],
    approved_sources: [],
    approved_catalog: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: POST_SALE_QUESTION,
        sent_at: new Date(0).toISOString(),
        interaction: null,
        media: null,
      },
    ],
    missing_required_fields: [],
    quote_state: null,
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

function confirmedAgenda(): NonNullable<ContextPack['agenda']> {
  return {
    services: [],
    pixHoldMinutes: 30,
    pixKey: 'pix@empresa.test',
    openReservation: {
      id: 'reserva-paga',
      catalogItemId: 'svc-treinamento',
      start: '2026-12-02T12:00:00.000Z',
      label: 'quarta, 02/12 às 09:00',
      status: 'CONFIRMADA',
      holdExpiresAt: '2026-12-02T12:30:00.000Z',
    },
  };
}

describe('fallback determinístico pós-venda', () => {
  it('responde com o aviso de Handoff e nada inventado com o contato em Comprou', () => {
    const decision = postSaleFallbackDecision(context());
    expect(decision).not.toBeNull();
    expect(decision!.proposed_action).toBe('HANDOFF');
    expect(decision!.handoff.requested).toBe(true);
    expect(decision!.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    // Sem preço, prazo ou condição: só o aviso e a Pendência de conhecimento.
    expect(decision!.reply_parts.join(' ')).not.toMatch(/R\$|\d+\s*(?:dias|horas)|grátis/i);
    expect(decision!.knowledge_status).toBe('GAP');
  });

  it('também vale com uma reserva confirmada, mesmo fora de Comprou', () => {
    const decision = postSaleFallbackDecision(
      context({
        contact: { name: 'Cliente', relationship: 'CLIENT', stage: 'Aguardando pagamento' },
        agenda: confirmedAgenda(),
      }),
    );
    expect(decision?.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
  });

  it('não interfere numa conversa que não é pós-venda', () => {
    expect(
      postSaleFallbackDecision(
        context({
          contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
        }),
      ),
    ).toBeNull();
  });
});

describeWithDatabase('worker responde depois da venda em vez de ficar em silêncio', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled) VALUES ($1, 'w2a-pos-venda', 'W2A Pós-venda', true)
       ON CONFLICT (id) DO UPDATE SET ai_enabled = true`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '1.0',
      contentMarkdown: 'Pós-venda: responder o que o Playbook autoriza ou chamar a equipe.',
      sourceRefs: [],
      publishedBy: 'w2a-pos-venda-owner',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  /** Abre um contato pós-venda e devolve a conversa com o job já reivindicado. */
  async function queuePostSaleTurn(whatsappUserId: string) {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const externalMessageId = `wamid.${conversationId}`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente Pós-venda', 'Comprou')`,
      [contactId, tenantId, whatsappUserId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id) VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction)
       VALUES ($1, $2, $3, 'text', $4, now(), 'INBOUND')`,
      [tenantId, conversationId, externalMessageId, POST_SALE_QUESTION],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation)
       VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, externalMessageId],
    );
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable job');
    return { conversationId, job };
  }

  it('entrega o aviso de Handoff quando o modelo falha no turno pós-venda', async () => {
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const externalMessageId = `wamid.${conversationId}`;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente Pós-venda', 'Comprou')`,
      [contactId, tenantId, '5511988887777'],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id) VALUES ($1, $2, $3, $4)`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages (tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction)
       VALUES ($1, $2, $3, 'text', $4, now(), 'INBOUND')`,
      [tenantId, conversationId, externalMessageId, POST_SALE_QUESTION],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation)
       VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, externalMessageId],
    );
    const job = await database.claimSalesJob();
    if (!job) throw new Error('expected a claimable job');

    const sends: string[] = [];
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        // O turno do modelo falhou sem decisão, como nas gerações 11 e 12 de
        // 01/12/2026 (nenhuma decisão aceita, nenhuma rejeição registrada).
        decide: async () => {
          throw new Error('Eve sales turn failed without a structured decision');
        },
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2a.${sends.length}` };
        },
      },
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    const pendency = await pool.query<{ kind: string; reason_code: string }>(
      `SELECT kind, reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    // A pergunta sem resposta é Pendência leve: o cliente ouve a confirmação e
    // a IA continua a venda na próxima mensagem (#458).
    expect(pendency.rows).toEqual([
      { kind: 'UNANSWERED_QUESTION', reason_code: 'Pergunta sem resposta' },
    ]);

    // Próxima mensagem do cliente com a Pendência leve ainda aberta: a IA
    // responde de novo. Se a Pendência silenciasse, o worker devolveria
    // `without_send` e nada seria enviado.
    const nextExternalMessageId = `wamid.${conversationId}.next`;
    await pool.query(
      `INSERT INTO messages (tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction)
       VALUES ($1, $2, $3, 'text', 'Beleza, vou levar então. Obrigado!', now(), 'INBOUND')`,
      [tenantId, conversationId, nextExternalMessageId],
    );
    await pool.query(
      `UPDATE conversation_jobs
       SET latest_external_message_id = $3, generation = 2, processed_generation = 1,
           processing_generation = NULL, claim_token = NULL, lease_until = NULL,
           send_state = 'NONE', available_at = now(), retry_count = 0, updated_at = now()
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId, nextExternalMessageId],
    );
    const nextJob = await database.claimSalesJob();
    if (!nextJob) throw new Error('expected the follow-up job to be claimable');
    const nextOutcome = await processSalesJob({
      database,
      job: nextJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => ({
          reply_parts: ['Isso, pode levar seu documento sim'],
          intent: 'POST_SALE',
          commercial_stage: 'Em atendimento',
          contact_stage: 'Em atendimento',
          temperature: 'MORNO',
          signals: [],
          classification_reason: 'Cliente confirmou que vai levar o documento.',
          objection: null,
          facts_learned: [],
          media_observations: [],
          knowledge_sources_used: ['playbook:1.0'],
          knowledge_status: 'SUFFICIENT',
          missing_required_fields: [],
          next_best_action: 'Aguardar o dia da reserva.',
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: false, reason: null },
          memory_updates: [],
          opportunity_updates: [],
        }),
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2a.${sends.length}` };
        },
      },
    });

    expect(nextOutcome.outcome).toBe('delivered');
    expect(sends).toHaveLength(2);
    expect(sends[1]).toBe('Isso, pode levar seu documento sim');
  });

  it('não fala com o cliente quando o provedor está sem orçamento no turno pós-venda', async () => {
    const { conversationId, job } = await queuePostSaleTurn('5511988887001');
    const sends: string[] = [];
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        // Orçamento esgotado é bloqueio imediato: sem retry e sem mensagem ao
        // cliente. O aviso de Handoff não pode mascarar a falha da plataforma.
        decide: async () => {
          throw new AiProviderUnavailableError('BUDGET');
        },
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2a.budget.${sends.length}` };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'ai_provider_budget' });
    expect(sends).toEqual([]);
    const pendencies = await pool.query<{ kind: string; reason_code: string }>(
      `SELECT kind, reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(pendencies.rows).toEqual([
      { kind: 'CRITICAL_BLOCK', reason_code: 'AI_PROVIDER_BUDGET' },
    ]);
    // O bloqueio é do provedor, não do cliente: a conversa continua com a IA e
    // nenhum Handoff foi aberto.
    const control = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
  });

  it('entrega o aviso de Handoff quando o provedor só limita a taxa no turno pós-venda', async () => {
    const { job } = await queuePostSaleTurn('5511988887002');
    const sends: string[] = [];
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        // Um 429 não ganha retry nem outra inferência paga; o turno pós-venda
        // não pode terminar em silêncio, então o aviso de Handoff sai no
        // fallback determinístico, como antes (#13).
        decide: async () => {
          throw new AiProviderUnavailableError('RATE_LIMIT');
        },
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sends.push(body);
          return { messageId: `wamid.w2a.rate-limit.${sends.length}` };
        },
      },
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
  });
});
