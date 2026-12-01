import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
} from '@pulso/database';
import { buildContextPack } from '../src/sales/context.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  analyzeCommercialPolicyReply,
  HANDOFF_CUSTOMER_MESSAGES,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { ASSISTANT_INCOMPLETE_SKIP_REASON, processSalesJob } from '../src/sales/worker.js';
import {
  seedCompleteAssistant,
  testAssistantConfiguration,
  testCommercialPolicy,
} from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'c5000000-0000-4000-8000-000000000460';
const phoneNumberId = 'phone-politica-comercial-460';

function pack(overrides: Partial<Parameters<typeof buildContextPack>[0]> = {}): ContextPack {
  return buildContextPack({
    tenant: { id: tenantId, name: 'Empresa Política' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    playbookVersion: '0.1',
    playbookMarkdown: '## Identidade\nVenda com clareza e sem inventar condições.',
    approvedSources: ['playbook.md'],
    companyConfiguration: testAssistantConfiguration,
    opportunitySummary: null,
    recentMessages: [
      {
        direction: 'INBOUND',
        body: 'Quanto custa e qual o desconto?',
        sentAt: new Date('2026-12-01T12:00:00.000Z'),
      },
    ],
    ...overrides,
  });
}

function replyDecision(reply: string): SalesTurnDecision {
  return {
    reply_parts: [reply],
    intent: 'ORCAMENTO',
    commercial_stage: 'DISCOVERY',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['cliente pediu condição'],
    classification_reason: 'Cliente quer saber desconto e parcelamento.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.1'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aplicar a política comercial.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describe('política comercial no Context Pack (#460)', () => {
  it('entrega os valores configurados e a regra que manda aplicar a política', () => {
    const context = pack();
    expect(context.commercial_policy).toEqual(testCommercialPolicy);
    expect(context.motor_rules.join(' ')).toContain('commercial_policy');
  });

  it('não expõe política quando o dono ainda não respondeu', () => {
    const context = pack({
      companyConfiguration: {
        ...testAssistantConfiguration,
        commercialPolicy: { discount: null, installments: null, deposit: null },
      },
    });
    expect(context.commercial_policy).toBeUndefined();
  });
});

describe('resposta acima da política vira condição fora da política (#460)', () => {
  const context = pack();

  it('lê desconto, parcelas e sinal como valores separados', () => {
    expect(analyzeCommercialPolicyReply('Te dou 5% no Pix.', testCommercialPolicy)).toMatchObject({
      violation: null,
      approved: true,
    });
    expect(analyzeCommercialPolicyReply('Te dou 8% no Pix.', testCommercialPolicy).violation).toBe(
      'discount',
    );
    expect(
      analyzeCommercialPolicyReply('Faço em até 6x no cartão.', testCommercialPolicy).violation,
    ).toBe('installments');
    expect(analyzeCommercialPolicyReply('Pede 30% de sinal.', testCommercialPolicy).violation).toBe(
      'deposit',
    );
  });

  it('aplica desconto e parcelamento configurados sem chamar o dono', () => {
    const decision = validateSalesDecision(
      replyDecision('Consigo 5% no Pix e parcelo em até 3x sem juros.'),
      context,
    );
    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts.join(' ')).toContain('5%');
  });

  it('bloqueia acima da política com a mensagem fixa e o motivo fechado', () => {
    const aboveDiscount = validateSalesDecision(
      replyDecision('Consigo 8% de desconto no Pix.'),
      context,
    );
    expect(aboveDiscount.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
    expect(aboveDiscount.proposed_action).toBe('HANDOFF');
    expect(aboveDiscount.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');

    const aboveInstallments = validateSalesDecision(replyDecision('Faço em até 6x.'), context);
    expect(aboveInstallments.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);

    const wrongDeposit = validateSalesDecision(
      replyDecision('A entrada fica 30% do valor.'),
      context,
    );
    expect(wrongDeposit.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
  });

  it('não oferece condição quando a pergunta foi respondida com não', () => {
    const noPolicy = {
      discount: { offered: false as const, maxPercentPix: null },
      installments: { offered: false as const, maxInstallments: null, withInterest: null },
      deposit: { required: false as const, percent: null },
    };
    const noPolicyContext = pack({
      companyConfiguration: { ...testAssistantConfiguration, commercialPolicy: noPolicy },
    });
    const decision = validateSalesDecision(
      replyDecision('Temos 10% de desconto no Pix.'),
      noPolicyContext,
    );
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
    expect(decision.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
  });
});

describeWithDatabase('portão do Meu Assistente no worker (#460)', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'politica-comercial-460', 'Empresa Política', true)`,
      [tenantId],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.1',
      contentMarkdown: '## Identidade\nVenda com clareza e sem inventar condições.',
      sourceRefs: [],
      publishedBy: 'politica-460-owner',
    });
    // Política em aberto: o Meu Assistente ainda não foi completado.
    await seedCompleteAssistant(pool, tenantId, {
      ...testAssistantConfiguration,
      commercialPolicy: { discount: null, installments: null, deposit: null },
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await pool.end();
    await database.close();
  });

  async function enqueueInbound(id: string, body: string, waId: string) {
    const contact = await pool.query<{ id: string }>(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, $3, 'Cliente Política', 'Em atendimento')
       RETURNING id`,
      [randomUUID(), tenantId, waId],
    );
    const contactId = contact.rows[0]!.id;
    const conversation = await pool.query<{ id: string }>(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [randomUUID(), tenantId, contactId, phoneNumberId],
    );
    const conversationId = conversation.rows[0]!.id;
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', $4, now(), 'INBOUND')`,
      [tenantId, conversationId, id, body],
    );
    await pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), tenantId, conversationId, phoneNumberId, id],
    );
  }

  it('não chama a IA nem responde com pergunta obrigatória em aberto, e volta ao completar', async () => {
    const decides: ContextPack[] = [];
    const sends: string[] = [];
    let nextReply = 'Consigo 5% no Pix e parcelo em até 3x sem juros.';
    const adapters = {
      decide: async (context: ContextPack) => {
        decides.push(context);
        return replyDecision(nextReply);
      },
      sendWhatsAppText: async ({ body }: { body: string }) => {
        sends.push(body);
        return { messageId: `wamid.politica.${sends.length}` };
      },
    };

    await enqueueInbound('wamid.politica.1', 'Oi, qual o desconto?', '5511990046046');
    const blocked = await processSalesJob({
      database,
      job: (await database.claimSalesJob())!,
      catalogTenantSlug: '*',
      adapters,
    });
    expect(blocked).toEqual({
      outcome: 'without_send',
      reason: ASSISTANT_INCOMPLETE_SKIP_REASON,
    });
    expect(ASSISTANT_INCOMPLETE_SKIP_REASON).toBe('ASSISTANT_INCOMPLETE');
    expect(decides).toHaveLength(0);
    expect(sends).toEqual([]);

    const paused = await pool.query<{ last_error: string }>(
      `SELECT last_error FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.politica.1'`,
      [tenantId],
    );
    expect(paused.rows[0]?.last_error).toBe(ASSISTANT_INCOMPLETE_SKIP_REASON);

    const stored = await pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM messages WHERE tenant_id = $1 AND direction = 'INBOUND'`,
      [tenantId],
    );
    expect(stored.rows[0]?.count).toBe(1);

    // O dono completa o Meu Assistente: a próxima mensagem é atendida normalmente.
    await seedCompleteAssistant(pool, tenantId, testAssistantConfiguration);
    await enqueueInbound('wamid.politica.2', 'E parcelamento?', '5511990046047');
    const answered = await processSalesJob({
      database,
      job: (await database.claimSalesJob())!,
      catalogTenantSlug: '*',
      adapters,
    });
    expect(answered).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    expect(decides).toHaveLength(1);
    expect(sends).toHaveLength(1);
    expect(sends[0]).toContain('5%');
    const noPendency = await pool.query(
      `SELECT 1 FROM actionable_pendencies WHERE tenant_id = $1 AND status = 'OPEN'`,
      [tenantId],
    );
    expect(noPendency.rowCount).toBe(0);

    // Acima da política: mensagem fixa e Pendência de condição fora da política.
    nextReply = 'Consigo 10% no Pix e 6x sem juros.';
    await enqueueInbound('wamid.politica.3', 'Fecho se for 10% e 6x', '5511990046048');
    const exception = await processSalesJob({
      database,
      job: (await database.claimSalesJob())!,
      catalogTenantSlug: '*',
      adapters,
    });
    expect(exception).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    expect(sends[1]).toBe(HANDOFF_CUSTOMER_MESSAGES.CONDITION);
    const pendency = await pool.query<{ reason_code: string; kind: string }>(
      `SELECT reason_code, kind FROM actionable_pendencies
       WHERE tenant_id = $1 AND status = 'OPEN'`,
      [tenantId],
    );
    expect(pendency.rows).toEqual([
      { reason_code: 'Condição fora da política comercial', kind: 'HUMAN_REQUEST' },
    ]);
  });
});
