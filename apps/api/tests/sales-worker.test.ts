import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import {
  createDatabase,
  configureWhatsAppIntegration,
  migrate,
  publishPlaybookVersion,
  readyCrmConfiguration,
  type PlaybookEntryFlow,
} from '@pulso/database';
import { buildApp as buildProductionApp } from '../src/app.js';
import { buildContextPack } from '../src/sales/context.js';
import {
  acceptSalesDecision,
  contactStageForDecision,
  customerRecentlyRequestedPix,
  HANDOFF_CUSTOMER_MESSAGES,
  validateSalesDecision,
} from '../src/sales/decision.js';
import type { ContextPack, QuoteContextState, SalesTurnDecision } from '../src/sales/contracts.js';
import { AiProviderUnavailableError } from '../src/sales/ai-provider-error.js';
import { SalesTurnCapReachedError } from '../src/sales/eve.js';
import { createMetaWhatsAppSender, WHATSAPP_WINDOW_CLOSED_REASON } from '../src/sales/meta.js';
import { rejectedDecisionFallback } from '../src/sales/worker.js';
import { SALES_FALLBACK_REPLY } from '../src/sales/fallback.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '11111111-1111-4111-8111-111111111111';
const appSecret = 'meta-app-secret-ticket-49';
const verifyToken = 'verify-token-ticket-49';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const phoneNumberId = 'phone-robinson-sales';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const catalogPath = 'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';

const buildApp: typeof buildProductionApp = async (options) => {
  const app = await buildProductionApp(options);
  onTestFinished(() => app.close());
  return app;
};

async function clearPendingSalesJobs() {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    // Every worker claims persisted jobs, including retries left by an earlier case.
    await pool.query('DELETE FROM conversation_jobs WHERE tenant_id = $1', [tenantId]);
  } finally {
    await pool.end();
  }
}

const validDecision: SalesTurnDecision = {
  reply_parts: [
    'Oi! Claro. Para a gente entender direitinho a reforma do sofá, pode me mandar uma foto dele?',
  ],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente declarou interesse em reforma de sofá'],
  classification_reason: 'Existe necessidade concreta, mas ainda faltam dados para avançar.',
  owner_summary:
    'Cliente quer reformar o sofá.\nAinda faltam fotos para avaliar.\nPróximo passo: pedir as fotos.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['fotos'],
  next_best_action: 'Pedir foto do sofá.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [{ key: 'item', value: 'sofá' }],
  opportunity_updates: [{ key: 'stage', value: 'DISCOVERY' }],
};

const guardrailContext = buildContextPack({
  tenant: { id: 'tenant-test', name: 'Empresa Teste' },
  contact: { name: 'Cliente' },
  playbookVersion: '1.0',
  playbookMarkdown:
    '# Playbook\n\n## Identidade\nAssistente virtual.\n\n## Limites absolutos\nNunca inventar condição comercial.',
  approvedSources: ['PLAYBOOK.md'],
  opportunitySummary: null,
  recentMessages: [{ direction: 'INBOUND', body: 'Oi', sentAt: new Date(0) }],
});

describe('sales decision guardrails', () => {
  it('drops sensitive or stale commercial values from persistent memory', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        memory_updates: [
          { key: 'preferred_material', value: 'courino cinza' },
          { key: 'cpf', value: '123.456.789-00' },
          { key: 'last_quote', value: 'R$ 850' },
        ],
      },
      guardrailContext,
    );

    expect(decision.memory_updates).toEqual([
      { key: 'preferred_material', value: 'courino cinza' },
    ]);
  });

  it('bounds persistent memory so it stays concise', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        memory_updates: Array.from({ length: 15 }, (_, index) => ({
          key: ` preference_${index} `,
          value: ` ${'x'.repeat(700)} `,
        })),
      },
      guardrailContext,
    );

    expect(decision.memory_updates).toHaveLength(12);
    expect(decision.memory_updates[0]?.key).toBe('preference_0');
    // O texto livre é cortado no limite do schema, com "…" marcando o corte.
    expect(decision.memory_updates[0]?.value.length).toBeLessThanOrEqual(300);
    expect(decision.memory_updates[0]?.value.endsWith('…')).toBe(true);
  });

  it('accepts and trims an owner summary up to 280 characters', () => {
    const summary = 'a'.repeat(280);
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        owner_summary: `  ${summary}  `,
      },
      guardrailContext,
    );

    expect(decision.owner_summary).toBe(summary);
  });

  it('drops an over-long owner summary without rejecting the decision', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        owner_summary: 'a'.repeat(281),
      },
      guardrailContext,
    );

    expect(decision.owner_summary).toBeUndefined();
    expect(decision.reply_parts).toEqual(validDecision.reply_parts);
  });

  it.each([
    'Cliente quer falar com alguém, abrir HANDOFF agora.',
    'O cliente está na etapa de orçamento.',
    'O próximo passo está no playbook.',
    'Ver o catálogo antes de responder.',
    'Usar o Context Pack desta conversa.',
    'O CATÁLOGO tem o valor.',
  ])('drops an owner summary with an internal term: %s', (ownerSummary) => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        owner_summary: ownerSummary,
      },
      guardrailContext,
    );

    expect(decision.owner_summary).toBeUndefined();
  });

  it('keeps deterministic fallback decisions without an owner summary', () => {
    expect(rejectedDecisionFallback(guardrailContext).owner_summary).toBeUndefined();
  });

  it('repairs the real overlong WhatsApp complaint instead of blocking it', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'A Pulso pode assumir o primeiro atendimento enquanto você está ocupado, entender o que cada pessoa precisa e manter o contexto pra você entrar quando fizer sentido.',
          'Como você já atende pelo WhatsApp, esse é um caso bem direto. Se quiser avançar, a equipe pode montar a proposta a partir dessa necessidade.',
        ],
      },
      guardrailContext,
    );

    expect(decision.reply_parts.length).toBeLessThanOrEqual(2);
    expect(decision.reply_parts.join(' ').length).toBeGreaterThan(0);
  });

  it('rebalances one safe overlong bubble instead of dropping the customer turn', () => {
    const reply =
      'Na sua oficina, a Pulso pode responder clientes, organizar pedidos e separar o que precisa de atenção enquanto você trabalha. Assim você entra só quando realmente precisa.';

    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [reply],
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toHaveLength(2);
    expect(decision.reply_parts.every((part) => part.length <= 160)).toBe(true);
    expect(decision.reply_parts.join(' ')).toBe(reply);
  });

  it('repairs internal jargon while rebalancing without another model call', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Posso organizar o atendimento e deixar tudo registrado para você acompanhar sem se perder no dia a dia da oficina. Depois o context pack segue com o restante do atendimento de forma organizada.',
        ],
      },
      guardrailContext,
    );

    expect(decision.reply_parts.join(' ')).not.toMatch(/context pack/i);
    expect(decision.reply_parts.every((part) => part.length <= 140)).toBe(true);
  });

  it('softens cold technical wording from the real WhatsApp complaint before send', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Não, fica tranquilo',
          'Mesmo sem sinal de risco, a Pulso orienta o próximo passo e encaminha o atendimento com o contexto do cliente, sem inventar diagnóstico',
        ],
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toEqual([
      'Não, fica tranquilo',
      'Mesmo sem sinal de risco, a Pulso continua a conversa e leva o cliente adiante com o que ele já contou, sem chutar o que é',
    ]);
  });

  it('repairs dash punctuation and dense full stops instead of blocking the reply', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Poxa — entendo a chateação. A gente olha isso com calma. Me manda uma foto do assento. Aí eu já vejo pra você.',
        ],
      },
      guardrailContext,
    );
    const text = decision.reply_parts.join(' ');
    expect(text).not.toMatch(/[—–]/);
    expect(decision.reply_parts.length).toBeLessThanOrEqual(2);
  });

  it('compacts three short bubbles into two without another model call', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Primeira mensagem curta.',
          'Segunda mensagem curta.',
          'Terceira mensagem curta.',
        ],
      },
      guardrailContext,
    );

    expect(decision.reply_parts).toEqual([
      'Primeira mensagem curta',
      'Segunda mensagem curta. Terceira mensagem curta',
    ]);
  });

  it('replaces a handoff product pitch with one safe short handoff message', () => {
    const decision = validateSalesDecision(
      {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Fechado. A Pulso pode assumir o primeiro atendimento enquanto você estiver ocupado.',
        ],
        proposed_action: 'HANDOFF',
        handoff: {
          requested: true,
          reason_code: 'CUSTOMER_ASKED_PERSON',
          reason: 'Cliente aceitou avançar.',
        },
      },
      {
        ...guardrailContext,
        recent_messages: guardrailContext.recent_messages.map((message) => ({
          ...message,
          body: 'Quero falar com uma pessoa',
        })),
      },
    );

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
  });

  it.each(['GAP', 'CONFLICT'] as const)(
    'sends the unanswered-question message for a blocking knowledge %s handoff',
    (knowledgeStatus) => {
      const decision = validateSalesDecision(
        {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          reply_parts: ['Preciso confirmar essa informação com o responsável.'],
          knowledge_status: knowledgeStatus,
          proposed_action: 'HANDOFF',
          handoff: { requested: true, reason: 'Conhecimento bloqueante.' },
        },
        guardrailContext,
      );

      expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    },
  );

  it('repairs common style jargon deterministically without a second model call', async () => {
    let calls = 0;
    const result = await acceptSalesDecision(async () => {
      calls += 1;
      return {
        ...validDecision,
        knowledge_sources_used: ['playbook:1.0'],
        reply_parts: [
          'Esse context pack mantém o atendimento organizado e ajuda a equipe comercial a avançar no atendimento.',
        ],
      };
    }, guardrailContext);

    expect(calls).toBe(1);
    expect(result.styleWarnings).toBeNull();
    expect(result.decision.reply_parts).toEqual([
      'Isso mantém o atendimento organizado e ajuda a equipe a continuar por aqui.',
    ]);
  });

  it('does not spend a second model call repairing an invalid schema', async () => {
    let calls = 0;
    await expect(
      acceptSalesDecision(async () => {
        calls += 1;
        return {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          // Chave extra é descartada na normalização; o enum fechado de ação
          // continua recusando a decisão.
          proposed_action: 'COMPRAR' as never,
        };
      }, guardrailContext),
    ).rejects.toThrow(/schema validation/i);

    expect(calls).toBe(1);
  });

  it.each([
    'onde está o pix?',
    'cadê o pix?',
    'qual o pix?',
    'não tem nenhum pix pra me passar?',
    'manda a chave pra eu pagar',
  ])('recognizes natural Pix request: %s', (body) => {
    const context = {
      ...guardrailContext,
      recent_messages: [
        {
          direction: 'INBOUND' as const,
          body,
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    };
    expect(customerRecentlyRequestedPix(context)).toBe(true);
  });

  it('keeps Pix intent across a short follow-up', () => {
    const context = {
      ...guardrailContext,
      recent_messages: [
        {
          direction: 'INBOUND' as const,
          body: 'onde está o pix?',
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
        {
          direction: 'OUTBOUND' as const,
          body: 'Já vejo pra você.',
          sent_at: new Date(1).toISOString(),
          interaction: null,
          media: null,
        },
        {
          direction: 'INBOUND' as const,
          body: 'em',
          sent_at: new Date(2).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    };
    expect(customerRecentlyRequestedPix(context)).toBe(true);
    const fallback = rejectedDecisionFallback({
      ...context,
      payment: {
        pix: {
          label: 'Pix principal',
          key_type: 'EMAIL',
          key: 'financeiro@example.com',
          recipient_name: 'Empresa Teste',
        },
      },
    });
    expect(fallback.reply_parts).toEqual([
      'Claro! A chave Pix é financeiro@example.com, em nome de Empresa Teste. Quando fizer o Pix, me manda o comprovante por aqui',
    ]);
  });

  describe('price fallback without another model call', () => {
    type CatalogItem = NonNullable<ContextPack['approved_catalog']>[number];
    const treinamento: CatalogItem = {
      kind: 'SERVICE',
      name: 'Treinamento',
      priceCents: 15000,
      chargedBy: 'por curso completo',
    };
    const withCatalog = (
      body: string | string[],
      catalog: CatalogItem[] = [treinamento],
      extra: { stage?: string; quoteState?: QuoteContextState } = {},
    ) =>
      buildContextPack({
        tenant: { id: 'tenant-test', name: 'Empresa Teste' },
        contact: { name: 'Cliente', relationship: 'KNOWN_CONTACT', stage: extra.stage ?? 'Novo' },
        playbookVersion: 'no-approved-knowledge',
        playbookMarkdown: '# Conhecimento\nNão há conhecimento aprovado.',
        approvedSources: [],
        approvedCatalog: catalog,
        opportunitySummary: null,
        quoteState: extra.quoteState ?? null,
        recentMessages: (Array.isArray(body) ? body : [body]).map((text, index) => ({
          direction: 'INBOUND' as const,
          body: text,
          sentAt: new Date(index * 1000),
        })),
      });
    const handoff = (context: ContextPack) => rejectedDecisionFallback(context).reply_parts;

    const publishedPrice =
      /^Treinamento custa R\$\s150,00 por curso completo\. Posso fechar pra você\?$/;

    it('repeats the published price when the customer asked for a price', () => {
      const fallback = rejectedDecisionFallback(
        withCatalog(
          'quero um treinamento para a NR17, quanto custa? quero só ter uma ideia de orçamento',
        ),
      );
      expect(fallback.reply_parts).toHaveLength(1);
      expect(fallback.reply_parts[0]).toMatch(publishedPrice);
      expect(fallback.proposed_action).toBe('REPLY_ONLY');
      expect(fallback.handoff.requested).toBe(false);
      expect(contactStageForDecision(fallback)).toBe('Em atendimento');
    });

    it('picks the item the customer named when several have prices', () => {
      const fallback = rejectedDecisionFallback(
        withCatalog('qual o valor da consultoria?', [
          treinamento,
          { kind: 'SERVICE', name: 'Consultoria', priceCents: 50000, chargedBy: 'por sessão' },
        ]),
      );
      expect(fallback.reply_parts[0]).toMatch(/^Consultoria custa R\$\s500,00 por sessão\./);
    });

    it('keeps the handoff without a price request or a single matching item', () => {
      expect(rejectedDecisionFallback(withCatalog('me fala mais da empresa')).reply_parts).toEqual([
        SALES_FALLBACK_REPLY,
      ]);
      const fixed = [...Object.values(HANDOFF_CUSTOMER_MESSAGES), SALES_FALLBACK_REPLY];
      expect(
        rejectedDecisionFallback(
          withCatalog('quanto custa?', [
            treinamento,
            { kind: 'SERVICE', name: 'Consultoria', priceCents: 50000, chargedBy: 'por sessão' },
          ]),
        ).reply_parts[0],
      ).toSatisfy((reply) => fixed.includes(reply));
      expect(
        rejectedDecisionFallback(
          withCatalog('quanto custa?', [{ ...treinamento, priceCents: null }]),
        ).reply_parts[0],
      ).toSatisfy((reply) => fixed.includes(reply));
    });

    it('uses the item the customer named in a recent message', () => {
      const fallback = rejectedDecisionFallback(
        withCatalog(['quero um treinamento pra equipe', 'quanto custa?']),
      );
      expect(fallback.reply_parts[0]).toMatch(publishedPrice);
      expect(fallback.proposed_action).toBe('REPLY_ONLY');
    });

    it('keeps the handoff when the named item is not in the catalog', () => {
      expect(
        handoff(withCatalog(['quero um treinamento', 'e a consultoria, quanto custa?'])),
      ).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    });

    it('never quotes another item when the named one has no price or is not published', () => {
      expect(
        handoff(
          withCatalog('quanto custa a auditoria?', [
            treinamento,
            { kind: 'SERVICE', name: 'Auditoria', priceCents: null, chargedBy: '' },
          ]),
        ),
      ).toEqual([SALES_FALLBACK_REPLY]);
      expect(
        handoff(
          withCatalog('quanto custa o curso de NR35?', [
            { ...treinamento, name: 'Treinamento NR17' },
          ]),
        ),
      ).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    });

    it('keeps the handoff for conditions, payment, deadline, date, modality and quantity', () => {
      for (const body of [
        'quanto custa o treinamento no pix?',
        'no cartão, quanto custa o treinamento?',
        'quanto custa o treinamento em três vezes?',
        'dá no sábado? quanto custa o treinamento?',
        'tem online? quanto custa o treinamento?',
        'treinamento para dez funcionários, quanto custa?',
        'quanto custa o treinamento pra amanhã?',
      ]) {
        expect(handoff(withCatalog(body))[0], body).toSatisfy(
          (reply) =>
            [...Object.values(HANDOFF_CUSTOMER_MESSAGES), SALES_FALLBACK_REPLY].includes(reply) ||
            reply.includes('chave Pix'),
        );
      }
      expect(handoff(withCatalog(['tem desconto?', 'e quanto custa o treinamento?']))).toEqual([
        SALES_FALLBACK_REPLY,
      ]);
    });

    it('keeps the handoff for payment, promotion and recurring-charge conditions', () => {
      for (const body of [
        'quanto custa o treinamento e como é o pagamento?',
        'quais as condições? quanto custa o treinamento?',
        ['tem promoção?', 'quanto custa o treinamento?'],
        'quanto custa o treinamento com cupom?',
        'quanto custa o treinamento com juros?',
        'quanto custa o treinamento pagando na entrada?',
        'quanto fica por mês o treinamento?',
        ['tem mensalidade?', 'quanto custa o treinamento?'],
      ]) {
        expect(handoff(withCatalog(body))[0], JSON.stringify(body)).toSatisfy(
          (reply) =>
            [...Object.values(HANDOFF_CUSTOMER_MESSAGES), SALES_FALLBACK_REPLY].includes(reply) ||
            reply.includes('chave Pix'),
        );
      }
    });

    it('never contradicts a quote sent from the panel', () => {
      expect(
        handoff(
          withCatalog('qual o valor mesmo do treinamento?', [treinamento], {
            quoteState: { status: 'SENT' },
          }),
        ),
      ).toEqual([SALES_FALLBACK_REPLY]);
    });

    it('keeps the contact stage instead of moving it back', () => {
      const fallback = rejectedDecisionFallback(
        withCatalog('quanto custa o treinamento?', [treinamento], {
          stage: 'Aguardando pagamento',
        }),
      );
      expect(contactStageForDecision(fallback)).toBe('Aguardando pagamento');
    });
  });

  it('builds Pix fallback from approved tenant data without another model call', () => {
    const fallback = rejectedDecisionFallback({
      ...guardrailContext,
      payment: {
        pix: {
          label: 'Pix principal',
          key_type: 'EMAIL',
          key: 'financeiro@example.com',
          recipient_name: 'Empresa Teste',
        },
      },
      recent_messages: [
        {
          direction: 'INBOUND',
          body: 'me passa o pix por favor',
          sent_at: new Date(0).toISOString(),
          interaction: null,
          media: null,
        },
      ],
    });

    expect(fallback.reply_parts).toEqual([
      'Claro! A chave Pix é financeiro@example.com, em nome de Empresa Teste. Quando fizer o Pix, me manda o comprovante por aqui',
    ]);
    expect(fallback.proposed_action).toBe('REPLY_ONLY');
  });

  it('rejects inconsistent handoff state', () => {
    expect(() =>
      validateSalesDecision(
        {
          ...validDecision,
          knowledge_sources_used: ['playbook:1.0'],
          proposed_action: 'REPLY_ONLY',
          handoff: {
            requested: true,
            reason_code: 'CUSTOMER_ASKED_PERSON',
            reason: 'Cliente pediu humano.',
          },
        },
        guardrailContext,
      ),
    ).toThrow(/handoff/i);
  });
});

function payload(from: string, messages: Array<{ id: string; body: string; timestamp?: string }>) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket49',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Teste' }, wa_id: from }],
              messages: messages.map((message, index) => ({
                from,
                id: message.id,
                timestamp: message.timestamp ?? String(1_725_000_300 + index),
                type: 'text',
                text: { body: message.body },
              })),
            },
          },
        ],
      },
    ],
  });
}

const { postWebhook } = webhookHelpers(appSecret);

const waitFor = createWaitFor(5_000);

async function contactStageFor(whatsappUserId: string) {
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    const result = await pool.query<{ stage: string; control_state: string }>(
      `SELECT contacts.stage, conversations.control_state
       FROM contacts
       JOIN conversations
         ON conversations.tenant_id = contacts.tenant_id
        AND conversations.contact_id = contacts.id
       WHERE contacts.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, whatsappUserId],
    );
    return result.rows[0] ?? null;
  } finally {
    await pool.end();
  }
}

async function expectSafeGuardrailHandoff(
  sends: string[],
  externalMessageId: string,
  expectation: { reply: string; humanPending: boolean } = {
    reply: SALES_FALLBACK_REPLY,
    humanPending: false,
  },
) {
  await waitFor(() => sends.length === 1);
  expect(sends).toEqual([expectation.reply]);
  const pool = new Pool({ connectionString: databaseUrl! });
  try {
    await waitFor(async () => {
      const result = await pool.query(
        `SELECT 1 FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = $2
           AND processed_generation = generation AND send_state = 'SENT'`,
        [tenantId, externalMessageId],
      );
      return result.rowCount === 1;
    });
    const result = await pool.query(
      `SELECT conversations.control_state, opportunities.result,
         EXISTS (
           SELECT 1 FROM actionable_pendencies
           WHERE actionable_pendencies.tenant_id = conversation_jobs.tenant_id
             AND actionable_pendencies.conversation_id = conversation_jobs.conversation_id
             AND actionable_pendencies.kind = 'HUMAN_REQUEST'
             AND actionable_pendencies.status = 'OPEN'
         ) AS human_pending
       FROM conversation_jobs
       JOIN conversations ON conversations.id = conversation_jobs.conversation_id
                         AND conversations.tenant_id = conversation_jobs.tenant_id
       LEFT JOIN opportunities ON opportunities.conversation_id = conversations.id
                         AND opportunities.tenant_id = conversations.tenant_id
       WHERE conversation_jobs.tenant_id = $1
         AND conversation_jobs.latest_external_message_id = $2`,
      [tenantId, externalMessageId],
    );
    // Sem motivo fechado, a IA continua a venda: nenhuma Pendência silencia a conversa.
    expect(result.rows).toEqual([
      {
        control_state: expectation.humanPending ? 'HUMAN_ACTIVE' : 'AI_ACTIVE',
        result: null,
        human_pending: expectation.humanPending,
      },
    ]);
  } finally {
    await pool.end();
  }
}

describeWithDatabase('sales worker tracer', () => {
  let playbookMarkdown = '';
  let playbookId = '';

  beforeEach(clearPendingSalesJobs);

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    playbookMarkdown = await readFile(
      new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
      'utf8',
    );
    playbookId = await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: playbookMarkdown,
      sourceRefs: [playbookPath, catalogPath],
      publishedBy: 'test-operator',
    });
  });

  it('keeps the published Playbook version immutable', async () => {
    await expect(
      publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: '0.4',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [playbookPath, catalogPath],
        publishedBy: 'test-operator',
      }),
    ).resolves.toBe(playbookId);

    await expect(
      publishPlaybookVersion(databaseUrl!, {
        tenantId,
        version: '0.4',
        contentMarkdown: `${playbookMarkdown}\nALTERAÇÃO SILENCIOSA`,
        sourceRefs: [playbookPath, catalogPath],
        publishedBy: 'test-operator',
      }),
    ).rejects.toThrow('already published and immutable');
  });

  it('updates CRM on the first real worker turn with one inference and one reply', async () => {
    const database = createDatabase(databaseUrl!);
    const tag = 'c4000000-0000-4000-8000-000000000001';
    const field = 'c4000000-0000-4000-8000-000000000002';
    const config = readyCrmConfiguration();
    config.tags = [{ id: tag, name: 'Em descoberta', color: '#229977', archived: false }];
    config.fields = [
      { id: field, key: 'item', name: 'Item', type: 'TEXT', archived: false, aiEnabled: true },
    ];
    config.automation.tags = true;
    config.automation.fields = true;
    config.automation.tagRules = [{ tagId: tag, temperature: 'MORNO', commercialStage: null }];
    await database.saveCrmConfiguration('auth-daniel', tenantId, config);
    let calls = 0,
      sends = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      crmEnabled: true,
      salesAdapters: {
        decide: async (context) => {
          calls++;
          expect(context.crm_fields).toEqual([{ key: 'item', name: 'Item', type: 'TEXT' }]);
          return { ...validDecision, commercial_stage: 'entendendo a necessidade' };
        },
        sendWhatsAppText: async () => {
          sends++;
          return { messageId: 'wamid.crm.first.reply' };
        },
      },
    });
    try {
      const response = await postWebhook(
        app,
        payload('5513991110031', [{ id: 'wamid.crm.first', body: 'Quero reformar meu sofá' }]),
      );
      expect(response.statusCode).toBe(200);
      await waitFor(() => sends === 1);
      // O CRM é aplicado depois que a resposta sai.
      await waitFor(
        async () => (await database.getCrm('auth-daniel', tenantId)).pendingAutomation === 0,
      );
      const contacts = await database.listCrmContacts(
        'auth-daniel',
        tenantId,
        '5513991110031',
        null,
      );
      expect(contacts.items[0].tags).toContain(tag);
      expect(contacts.items[0].fields[field]).toBe('sofá');
      const board = await database.getCrmBoard('auth-daniel', tenantId);
      const card = board.columns
        .flatMap((column) => column.items)
        .find((c) => c.contactId === contacts.items[0].id)!;
      expect(card.tags).toContain(tag);
      expect((await database.getCrm('auth-daniel', tenantId)).pendingAutomation).toBe(0);
      expect(calls).toBe(1);
      expect(sends).toBe(1);
    } finally {
      await app.close();
      const pool = new Pool({ connectionString: databaseUrl! });
      await pool.query('DELETE FROM crm_settings WHERE tenant_id=$1', [tenantId]);
      await pool.end();
      await database.close();
    }
  });

  it('coalesces a text burst and sends short reply parts as separate WhatsApp messages', async () => {
    const contexts: ContextPack[] = [];
    const splitDecision: SalesTurnDecision = {
      ...validDecision,
      reply_parts: [
        'Pode mandar a foto sim',
        'Se tiver uma de frente e outra da lateral já ajuda bastante',
      ],
    };
    const sends: Array<{ phoneNumberId: string; to: string; body: string }> = [];
    const salesAdapters = {
      decide: async (context: ContextPack) => {
        contexts.push(context);
        return splitDecision;
      },
      sendWhatsAppText: async (input: { phoneNumberId: string; to: string; body: string }) => {
        sends.push(input);
        return { messageId: `wamid.outbound.ticket49.${sends.length}` };
      },
    };
    const app1 = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters,
    });
    const app2 = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters,
    });

    const body = payload('5513991111111', [
      { id: 'wamid.ticket49.1', body: 'Oi, quero reformar meu sofá' },
      { id: 'wamid.ticket49.2', body: 'Posso mandar uma foto?' },
    ]);
    expect((await postWebhook(app1, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toEqual(
      expect.objectContaining({
        tenant: expect.objectContaining({ id: tenantId, name: 'Robinson & Robinson Tapeçaria' }),
        playbook: expect.objectContaining({ version: '0.4' }),
        recent_messages: [
          expect.objectContaining({ direction: 'INBOUND', body: 'Oi, quero reformar meu sofá' }),
          expect.objectContaining({ direction: 'INBOUND', body: 'Posso mandar uma foto?' }),
        ],
      }),
    );
    expect(contexts[0]!.playbook.runtime_content).toContain('O bot não calcula preços');
    expect(contexts[0]!.approved_sources).toEqual([playbookPath]);
    expect(sends).toEqual(
      splitDecision.reply_parts.map((body) => ({
        phoneNumberId,
        to: '5513991111111',
        body,
      })),
    );

    const pool = new Pool({ connectionString: databaseUrl! });
    let outbound: Array<{ direction: string; text_body: string }> = [];
    await waitFor(async () => {
      const result = await pool.query<{ direction: string; text_body: string }>(
        `SELECT direction, text_body
         FROM messages
         WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
         ORDER BY sent_at, external_message_id`,
        [tenantId, ['wamid.outbound.ticket49.1', 'wamid.outbound.ticket49.2']],
      );
      outbound = result.rows;
      return outbound.length === 2;
    });
    await pool.end();
    expect(outbound).toEqual(
      splitDecision.reply_parts.map((text_body) => ({ direction: 'OUTBOUND', text_body })),
    );

    expect((await postWebhook(app1, body)).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(sends).toHaveLength(2);
    await Promise.all([app1.close(), app2.close()]);
  });

  it('stops automatically retrying a failing generation after three retry records', async () => {
    const from = '5513993434343';
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          throw new Error('temporary model outage');
        },
        sendWhatsAppText: async () => ({ messageId: 'should-not-send' }),
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.ticket134.retry-limit', body: 'Quero reformar meu sofá' }]),
        )
      ).statusCode,
    ).toBe(200);

    const pool = new Pool({ connectionString: databaseUrl! });
    for (let expected = 1; expected <= 3; expected += 1) {
      await waitFor(() => decideCalls === expected);
      await waitFor(async () => {
        const result = await pool.query<{ retry_count: number }>(
          `SELECT retry_count FROM conversation_jobs
           WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
          [tenantId],
        );
        return result.rows[0]?.retry_count === expected;
      });
      if (expected < 3) {
        await pool.query(
          `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
           WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
          [tenantId],
        );
      }
    }

    const stopped = await pool.query<{
      generation: string;
      processed_generation: string;
      retry_count: number;
      last_error: string | null;
    }>(
      `SELECT generation, processed_generation, retry_count, last_error
       FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
      [tenantId],
    );
    expect(stopped.rows[0]).toMatchObject({
      retry_count: 3,
      last_error: expect.stringMatching(/^Retry limit reached:/),
    });
    expect(stopped.rows[0]!.processed_generation).toBe(stopped.rows[0]!.generation);

    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket134.retry-limit'`,
      [tenantId],
    );
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(decideCalls).toBe(3);
    await pool.end();
    await app.close();
  });

  it('resumes from the next reply part after a retryable Meta failure', async () => {
    const from = '5513991212121';
    const decision: SalesTurnDecision = {
      ...validDecision,
      reply_parts: ['Primeira bolha', 'Segunda bolha'],
    };
    const attempts: string[] = [];
    let failedSecondPart = false;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => decision,
        sendWhatsAppText: async ({ body }) => {
          attempts.push(body);
          if (body === 'Segunda bolha' && !failedSecondPart) {
            failedSecondPart = true;
            return { failure: 'retryable', reason: 'temporary Meta failure' };
          }
          return {
            messageId: `wamid.outbound.ticket49.resume.${body === 'Primeira bolha' ? '1' : '2'}`,
          };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.ticket49.resume', body: 'Quero saber como funciona' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => attempts.length === 2);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ sent_reply_parts: number; last_error: string | null }>(
        `SELECT sent_reply_parts, last_error
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.resume'`,
        [tenantId],
      );
      return result.rows[0]?.sent_reply_parts === 1 && Boolean(result.rows[0]?.last_error);
    });
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.resume'`,
      [tenantId],
    );

    await waitFor(() => attempts.length === 3);
    await waitFor(async () => {
      const result = await pool.query<{
        sent_reply_parts: number;
        generation: string;
        processed_generation: string;
        send_state: string;
      }>(
        `SELECT sent_reply_parts, generation, processed_generation, send_state
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.resume'`,
        [tenantId],
      );
      const row = result.rows[0];
      return (
        row?.sent_reply_parts === 2 &&
        row.generation === row.processed_generation &&
        row.send_state === 'SENT'
      );
    });
    expect(attempts).toEqual(['Primeira bolha', 'Segunda bolha', 'Segunda bolha']);

    const outbound = await pool.query<{ text_body: string }>(
      `SELECT text_body
       FROM messages
       WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
       ORDER BY external_message_id`,
      [tenantId, ['wamid.outbound.ticket49.resume.1', 'wamid.outbound.ticket49.resume.2']],
    );
    expect(outbound.rows.map((row) => row.text_body)).toEqual(['Primeira bolha', 'Segunda bolha']);
    await pool.end();
    await app.close();
  });

  it('discards the AI reply after a permanent Meta failure without resending it', async () => {
    const from = '5513991414141';
    let sendCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => validDecision,
        sendWhatsAppText: async () => {
          sendCalls += 1;
          return { failure: 'permanent', reason: 'Meta rejected message with HTTP 422' };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.ticket49.permanent', body: 'Quero saber como funciona' }]),
        )
      ).statusCode,
    ).toBe(200);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ settled: boolean }>(
        `SELECT processed_generation = generation AND processing_generation IS NULL AS settled
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.permanent'`,
        [tenantId],
      );
      return result.rows[0]?.settled === true;
    });
    const job = await pool.query<{
      send_state: string;
      last_error: string | null;
      conversation_id: string;
    }>(
      `SELECT send_state, last_error, conversation_id
       FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.permanent'`,
      [tenantId],
    );
    expect(job.rows[0]).toMatchObject({
      send_state: 'NONE',
      last_error: 'Meta rejected message with HTTP 422',
    });
    expect(sendCalls).toBe(1);

    const outbound = await pool.query(
      `SELECT 1 FROM messages
       WHERE tenant_id = $1 AND conversation_id = $2 AND direction = 'OUTBOUND'`,
      [tenantId, job.rows[0]!.conversation_id],
    );
    expect(outbound.rowCount).toBe(0);
    const pendency = await pool.query<{ reason_code: string }>(
      `SELECT reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, job.rows[0]!.conversation_id],
    );
    expect(pendency.rows.map((row) => row.reason_code)).toContain('SALES_DECISION_REJECTED');
    await pool.end();
    await app.close();
  });

  it('finishes without a block when Meta rejects the reply outside the 24 hour window', async () => {
    const from = '5513991414142';
    // O corpo é o da Meta (código 131047) e o proxy da Kapso o repassa em 422.
    const sender = createMetaWhatsAppSender({
      accessToken: 'unused-global-token',
      graphApiVersion: 'v26.0',
      fetch: async () =>
        new Response(
          JSON.stringify({
            error: {
              message: '(#131047) Re-engagement message',
              type: 'OAuthException',
              code: 131047,
              error_data: {
                messaging_product: 'whatsapp',
                details:
                  'Message failed to send because more than 24 hours have passed since the customer last replied to this number.',
              },
            },
          }),
          { status: 422, headers: { 'content-type': 'application/json' } },
        ),
    });
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => validDecision,
        sendWhatsAppText: sender,
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.ticket49.window', body: 'Quero saber como funciona' }]),
        )
      ).statusCode,
    ).toBe(200);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ settled: boolean }>(
        `SELECT processed_generation = generation AND processing_generation IS NULL AS settled
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.window'`,
        [tenantId],
      );
      return result.rows[0]?.settled === true;
    });
    const job = await pool.query<{
      send_state: string;
      last_error: string | null;
      conversation_id: string;
    }>(
      `SELECT send_state, last_error, conversation_id
       FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.window'`,
      [tenantId],
    );
    // Fora da janela não há decisão a tomar: o turno termina com o motivo
    // legível e sem bloqueio para o dono (achado de produção de 08/12/2026).
    expect(job.rows[0]).toMatchObject({
      send_state: 'NONE',
      last_error: WHATSAPP_WINDOW_CLOSED_REASON,
    });

    const pendency = await pool.query<{ reason_code: string }>(
      `SELECT reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, job.rows[0]!.conversation_id],
    );
    expect(pendency.rows).toEqual([]);
    await pool.end();
    await app.close();
  });

  it('stops after an uncertain second reply part instead of risking a duplicate resend', async () => {
    const from = '5513991313131';
    const decision: SalesTurnDecision = {
      ...validDecision,
      reply_parts: ['Primeira parte confirmada', 'Segunda parte com resultado incerto'],
    };
    const attempts: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => decision,
        sendWhatsAppText: async ({ body }) => {
          attempts.push(body);
          if (body === 'Segunda parte com resultado incerto') {
            return { failure: 'uncertain', reason: 'Meta send outcome is uncertain' };
          }
          return { messageId: 'wamid.outbound.ticket49.uncertain.1' };
        },
      },
    });

    const inbound = payload(from, [
      { id: 'wamid.ticket49.uncertain', body: 'Quero entender melhor' },
    ]);
    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    await waitFor(() => attempts.length === 2);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{
        send_state: string;
        sent_reply_parts: number;
        generation: string;
        processed_generation: string;
      }>(
        `SELECT send_state, sent_reply_parts, generation, processed_generation
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.uncertain'`,
        [tenantId],
      );
      const row = result.rows[0];
      return (
        row?.send_state === 'UNCERTAIN' &&
        row.sent_reply_parts === 1 &&
        row.generation === row.processed_generation
      );
    });

    expect((await postWebhook(app, inbound)).statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(attempts).toEqual(['Primeira parte confirmada', 'Segunda parte com resultado incerto']);

    const outbound = await pool.query<{ text_body: string }>(
      `SELECT text_body FROM messages
       WHERE tenant_id = $1 AND external_message_id = 'wamid.outbound.ticket49.uncertain.1'`,
      [tenantId],
    );
    expect(outbound.rows).toEqual([{ text_body: 'Primeira parte confirmada' }]);
    await pool.end();
    await app.close();
  });

  it('recovers a persisted pending job after the process restarts', async () => {
    const body = payload('5513992222222', [
      { id: 'wamid.ticket49.restart', body: 'Vocês reformam poltrona?' },
    ]);
    const ingestOnly = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    expect((await postWebhook(ingestOnly, body)).statusCode).toBe(200);
    await ingestOnly.close();

    const recoveredSends: string[] = [];
    const recovered = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          reply_parts: ['Sim, a gente reforma poltrona existente'],
        }),
        sendWhatsAppText: async ({ body: reply }) => {
          recoveredSends.push(reply);
          return { messageId: 'wamid.outbound.ticket49.restart' };
        },
      },
    });
    await waitFor(() => recoveredSends.length === 1);
    expect(recoveredSends).toEqual(['Sim, a gente reforma poltrona existente']);
    await recovered.close();
  });

  it('persists inbound messages but does not enqueue or claim sales work while suspended', async () => {
    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(`UPDATE tenants SET operational_status = 'SUSPENDED' WHERE id = $1`, [
      tenantId,
    ]);

    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const suspendedBody = payload('5513997777777', [
      { id: 'wamid.ticket49.suspended', body: 'Oi, queria um orçamento.' },
    ]);
    expect((await postWebhook(app, suspendedBody)).statusCode).toBe(200);

    const persisted = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM messages
       WHERE tenant_id = $1 AND external_message_id = 'wamid.ticket49.suspended'`,
      [tenantId],
    );
    expect(Number(persisted.rows[0]!.count)).toBe(1);
    const suspendedJob = await pool.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM conversation_jobs
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.suspended'`,
      [tenantId],
    );
    expect(Number(suspendedJob.rows[0]!.count)).toBe(0);
    await app.close();

    await pool.query(`UPDATE tenants SET operational_status = 'ACTIVE' WHERE id = $1`, [tenantId]);
    const activeBody = payload('5513998888888', [
      { id: 'wamid.ticket49.suspend-before-claim', body: 'Quero reformar uma cadeira.' },
    ]);
    const activeIngest = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    expect((await postWebhook(activeIngest, activeBody)).statusCode).toBe(200);
    await activeIngest.close();
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.ticket49.suspend-before-claim'`,
      [tenantId],
    );
    await pool.query(`UPDATE tenants SET operational_status = 'SUSPENDED' WHERE id = $1`, [
      tenantId,
    ]);

    const database = createDatabase(databaseUrl!);
    expect(await database.claimSalesJob()).toBeNull();
    await database.close();
    await pool.query(`UPDATE tenants SET operational_status = 'ACTIVE' WHERE id = $1`, [tenantId]);
    await pool.end();
  });

  it('uses one model call then sends a deterministic sales reply when commercial validation rejects the reply', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return { ...validDecision, reply_parts: ['Fica R$ 500,00.'] };
        },
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'wamid.outbound.guardrail-fallback' };
        },
      },
    });
    const body = payload('5513993333333', [{ id: 'wamid.ticket49.invalid', body: 'Quanto fica?' }]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(decideCalls).toBe(1);
    // Pergunta de preço sem item identificável não vira pedido de orçamento: a
    // conversa continua com a IA, sem valor novo e sem chamar o dono.
    expect(sends).toEqual([SALES_FALLBACK_REPLY]);
    await app.close();
  });

  it('sends deterministic style cleanup without regenerating it', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return {
            ...validDecision,
            reply_parts: [
              'Esse context pack mantém o atendimento organizado e ajuda a equipe comercial a avançar no atendimento.',
            ],
          };
        },
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'wamid.outbound.style-cleanup' };
        },
      },
    });
    const body = payload('5513996262001', [
      { id: 'wamid.ticket62.style-cleanup', body: 'sim por favor' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(decideCalls).toBe(1);
    expect(sends).toEqual([
      'Isso mantém o atendimento organizado e ajuda a equipe a continuar por aqui.',
    ]);
    await app.close();
  });

  it('rebalances one long model reply without regenerating it', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const reply =
      'Na sua oficina, a Pulso pode responder clientes, organizar pedidos e separar o que precisa de atenção enquanto você trabalha. Assim você entra só quando realmente precisa.';
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return { ...validDecision, reply_parts: [reply] };
        },
        sendWhatsAppText: async ({ body: replyPart }) => {
          sends.push(replyPart);
          return { messageId: `wamid.outbound.style-rebalance.${sends.length}` };
        },
      },
    });

    const body = payload('5513996262002', [
      {
        id: 'wamid.ticket62.style-rebalance',
        body: 'gostaria de entender como a pulso funciona para otimizar meu atendimento na minha oficina mecanica',
      },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(decideCalls).toBe(1);
    expect(sends.every((part) => part.length <= 140)).toBe(true);
    expect(sends.join(' ')).toBe(reply);
    await app.close();
  });

  it('turns a knowledge gap into one critical human pendency', async () => {
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          reply_parts: [
            'Essa informação eu preciso confirmar com o responsável antes de te orientar.',
          ],
          knowledge_status: 'GAP',
          next_best_action: 'Responsável humano deve confirmar a informação ausente.',
          proposed_action: 'HANDOFF',
          handoff: {
            requested: true,
            reason_code: null,
            reason: 'Lacuna de conhecimento específica da empresa.',
          },
        }),
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'wamid.outbound.ticket61.knowledge-gap' };
        },
      },
    });
    const from = '5513996161001';
    const body = payload(from, [
      {
        id: 'wamid.ticket61.knowledge-gap',
        body: 'Vocês fazem uma proteção específica que não aparece no material aprovado?',
      },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await waitFor(() => sends.length === 1);

    const pool = new Pool({ connectionString: databaseUrl! });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SELECT set_config('app.worker', 'sales', true)`);
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
      const result = await client.query<{
        kind: string;
        reason_code: string;
        required_permission: string;
      }>(
        `SELECT actionable_pendencies.kind, actionable_pendencies.reason_code,
                actionable_pendencies.required_permission
         FROM actionable_pendencies
         JOIN conversations
           ON conversations.tenant_id = actionable_pendencies.tenant_id
          AND conversations.id = actionable_pendencies.conversation_id
         JOIN contacts
           ON contacts.tenant_id = conversations.tenant_id
          AND contacts.id = conversations.contact_id
         WHERE actionable_pendencies.tenant_id = $1
           AND actionable_pendencies.status = 'OPEN'
           AND contacts.whatsapp_user_id = $2
           AND actionable_pendencies.reason_code = 'KNOWLEDGE_GAP'`,
        [tenantId, from],
      );
      expect(result.rows).toEqual([
        {
          kind: 'CRITICAL_BLOCK',
          reason_code: 'KNOWLEDGE_GAP',
          required_permission: 'ASSUMIR_CHAT',
        },
      ]);
      await client.query('ROLLBACK');
    } finally {
      client.release();
      await pool.end();
      await app.close();
    }
  });

  it('does not let the model confirm a payment', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return { ...validDecision, reply_parts: ['Pagamento confirmado. Pode ficar tranquilo.'] };
        },
        sendWhatsAppText: async ({ body: reply }) => {
          sends.push(reply);
          return { messageId: 'should-not-confirm-payment' };
        },
      },
    });
    const body = payload('5513995555555', [
      { id: 'wamid.ticket53.invalid-confirmation', body: 'O pagamento já caiu?' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await expectSafeGuardrailHandoff(sends, 'wamid.ticket53.invalid-confirmation', {
      reply: HANDOFF_CUSTOMER_MESSAGES.QUESTION,
      humanPending: false,
    });
    expect(decideCalls).toBe(1);
    expect(sends.join(' ')).not.toMatch(/pagamento\s+confirmado/i);
    await app.close();
  });

  it('treats 30 minutes as a technical session boundary and lets the Sales Brain answer the return', async () => {
    const from = '5513996060606';
    const contexts: ContextPack[] = [];
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return {
            ...validDecision,
            reply_parts:
              contexts.length === 1
                ? ['Me fala o que você quer resolver no seu atendimento.']
                : ['Me conta o que você quer fazer nas cadeiras que a gente segue por aí?'],
          };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.reentry.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.reentry.first', body: 'Quero entender a Pulso' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);
    expect(contexts).toHaveLength(1);

    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(
      `UPDATE messages
       SET received_at = CASE
             WHEN external_message_id = 'wamid.reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END,
           sent_at = CASE
             WHEN external_message_id = 'wamid.reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END
       WHERE tenant_id = $1
         AND external_message_id = ANY($2::text[])`,
      [tenantId, ['wamid.reentry.first', 'wamid.outbound.reentry.1']],
    );

    await pool.query(
      `UPDATE opportunities
       SET started_at = now() - interval '40 minutes'
       WHERE tenant_id = $1
         AND conversation_id = (
           SELECT conversation_id
           FROM messages
           WHERE tenant_id = $1 AND external_message_id = 'wamid.reentry.first'
         )
         AND result IS NULL`,
      [tenantId],
    );
    await pool.query(
      `UPDATE active_playbooks
       SET activated_at = now() - interval '5 minutes'
       WHERE tenant_id = $1`,
      [tenantId],
    );

    expect(
      (
        await postWebhook(
          app,
          payload(from, [
            { id: 'wamid.reentry.after-idle', body: 'Quero reformar agora as cadeiras da sala' },
          ]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.session.reentry_after_idle).toBe(true);
    expect(contexts[1]?.session.playbook_changed_since_opportunity_started).toBe(true);
    expect(contexts[1]?.contact.relationship).toBe('KNOWN_CONTACT');
    expect(sends[1]).toBe('Me conta o que você quer fazer nas cadeiras que a gente segue por aí?');
    expect(sends[1]).not.toContain('continuar de onde');
    await pool.end();
    await app.close();
  });

  it('marks a returning contact with a prior WON opportunity as a client', async () => {
    const from = '5513996060607';
    const contexts: ContextPack[] = [];
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          contexts.push(context);
          return {
            ...validDecision,
            reply_parts:
              contexts.length === 1
                ? ['Vou organizar isso com você por aqui']
                : ['Oi! Tudo bem? É sobre o último serviço ou tem algo novo que você quer ver?'],
          };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.client-reentry.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.client-reentry.first', body: 'Quero reformar meu sofá' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);

    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(
      `UPDATE opportunities
       SET result = 'WON', commercial_stage = 'WON', updated_at = now() - interval '31 minutes'
       WHERE tenant_id = $1
         AND conversation_id = (
           SELECT conversation_id
           FROM messages
           WHERE tenant_id = $1 AND external_message_id = 'wamid.client-reentry.first'
         )
         AND result IS NULL`,
      [tenantId],
    );
    await pool.query(
      `UPDATE messages
       SET received_at = CASE
             WHEN external_message_id = 'wamid.client-reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END,
           sent_at = CASE
             WHEN external_message_id = 'wamid.client-reentry.first' THEN now() - interval '32 minutes'
             ELSE now() - interval '31 minutes'
           END
       WHERE tenant_id = $1
         AND external_message_id = ANY($2::text[])`,
      [tenantId, ['wamid.client-reentry.first', 'wamid.outbound.client-reentry.1']],
    );

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.client-reentry.after-idle', body: 'Oi' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);

    expect(contexts).toHaveLength(2);
    expect(contexts[1]?.session.reentry_after_idle).toBe(true);
    expect(contexts[1]?.contact.relationship).toBe('CLIENT');
    expect(sends[1]).toBe(
      'Oi! Tudo bem? É sobre o último serviço ou tem algo novo que você quer ver?',
    );
    await pool.end();
    await app.close();
  });

  it('blocks internal SalesTurnDecision field names from leaking to the customer', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return { ...validDecision, reply_parts: ['intent: nope'] };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: 'should-not-leak-internal-fields' };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload('5513996161616', [
            { id: 'wamid.internal-field-leak', body: 'A Pulso consegue responder isso?' },
          ]),
        )
      ).statusCode,
    ).toBe(200);
    await expectSafeGuardrailHandoff(sends, 'wamid.internal-field-leak', {
      // A pergunta direta recebe a fala fixa de pergunta sem resposta; o texto
      // com termo interno nunca chega ao cliente.
      reply: HANDOFF_CUSTOMER_MESSAGES.QUESTION,
      humanPending: false,
    });
    expect(decideCalls).toBe(1);
    expect(sends.join(' ')).not.toMatch(/intent|nope/);
    await app.close();
  });
  it('pauses a generation at the monthly ceiling without inference, send, notification or retry loop', async () => {
    const pool = new Pool({ connectionString: databaseUrl! });
    const database = createDatabase(databaseUrl!);
    await pool.query('UPDATE active_playbooks SET playbook_version_id=$1 WHERE tenant_id=$2', [
      playbookId,
      tenantId,
    ]);
    await pool.query(
      "UPDATE actionable_pendencies SET status='RESOLVED',closed_at=now() WHERE status='OPEN'",
    );
    const current = await database.getAiUsage('auth-daniel', tenantId);
    await pool.query(
      'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,0) ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd=0',
      [tenantId],
    );
    let calls = 0,
      sends = 0;
    const schema = (await pool.query('SELECT current_schema() AS name')).rows[0].name as string;
    expect(schema).toMatch(/^[a-z0-9_]+$/);
    await pool.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pulso_usage_runtime_test') THEN
      CREATE ROLE pulso_usage_runtime_test LOGIN PASSWORD 'disposable-usage-runtime' NOBYPASSRLS;
    END IF; END $$`);
    await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO pulso_usage_runtime_test`);
    await pool.query(
      `GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_usage_runtime_test`,
    );
    await pool.query('REVOKE INSERT,UPDATE ON schema_migrations FROM pulso_usage_runtime_test');
    const restrictedUrl = new URL(databaseUrl!);
    restrictedUrl.username = 'pulso_usage_runtime_test';
    restrictedUrl.password = 'disposable-usage-runtime';
    const app = await buildApp({
      databaseUrl: restrictedUrl.toString(),
      requireRestrictedDatabaseRole: true,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        model: 'fake:quota-sales',
        decide: async () => {
          calls++;
          return validDecision;
        },
        sendWhatsAppText: async () => {
          sends++;
          return { messageId: 'must-not-send-quota' };
        },
      },
    });
    try {
      expect(
        (
          await postWebhook(
            app,
            payload('5513991110099', [
              { id: 'wamid.usage.quota-sales', body: 'Quero reformar meu sofá' },
            ]),
          )
        ).statusCode,
      ).toBe(200);
      await waitFor(async () =>
        Boolean(
          (
            await pool.query(
              "SELECT 1 FROM conversation_jobs WHERE latest_external_message_id='wamid.usage.quota-sales' AND processed_generation=generation AND processing_generation IS NULL",
            )
          ).rowCount,
        ),
      );
      expect(calls).toBe(0);
      expect(sends).toBe(0);
      const job = (
        await pool.query(
          "SELECT conversation_id,retry_count,send_state FROM conversation_jobs WHERE latest_external_message_id='wamid.usage.quota-sales'",
        )
      ).rows[0];
      expect(job).toMatchObject({ retry_count: 0, send_state: 'NONE' });
      expect(
        (
          await pool.query(
            "SELECT reason_code FROM actionable_pendencies WHERE conversation_id=$1 AND status='OPEN'",
            [job.conversation_id],
          )
        ).rows,
      ).toEqual([{ reason_code: 'AI_USAGE_LIMIT' }]);
      expect(await database.nextNotificationWakeAt()).toBeNull();
      expect(await database.claimNotificationDispatches()).toEqual([]);
      expect((await database.getAiUsage('auth-daniel', tenantId))?.usedCalls).toBe(
        current!.usedCalls,
      );
      await database.ensureActionablePendency({
        tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: 'non-budget-test',
        targetType: 'CONVERSATION',
        targetId: job.conversation_id,
        conversationId: job.conversation_id,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: 'KNOWLEDGE_GAP',
      });
      expect(await database.claimNotificationDispatches()).toEqual(
        expect.arrayContaining([expect.objectContaining({ reasonCode: 'KNOWLEDGE_GAP' })]),
      );
      expect(
        (
          await pool.query('SELECT control_state FROM conversations WHERE id=$1', [
            job.conversation_id,
          ])
        ).rows[0].control_state,
      ).toBe('AI_ACTIVE');
      expect(
        await database.takeoverConversation('auth-daniel', tenantId, job.conversation_id),
      ).toMatchObject({ status: 'ok', controlState: 'HUMAN_ACTIVE' });
      expect(
        (
          await pool.query(
            "SELECT status FROM actionable_pendencies WHERE conversation_id=$1 AND reason_code='AI_USAGE_LIMIT'",
            [job.conversation_id],
          )
        ).rows,
      ).toEqual([{ status: 'ASSUMED' }]);
    } finally {
      await app.close();
      await pool.query(
        'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,NULL) ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd=NULL',
        [tenantId],
      );
      await database.close();
      await pool.end();
    }
  });

  it('não repete a inferência de um turno encerrado no teto de saída ou de custo da Eve', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          throw new SalesTurnCapReachedError('Eve turn stopped by the session token or cost cap');
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.cap.reply.${sends.length}` };
        },
      },
    });
    const body = payload('5513991110097', [
      { id: 'wamid.cap.output-limit', body: 'Quero reformar meu sofá' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await expectSafeGuardrailHandoff(sends, 'wamid.cap.output-limit');
    expect(decideCalls).toBe(1);
    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      const job = (
        await pool.query<{ retry_count: number; processed: boolean }>(
          `SELECT retry_count, processed_generation = generation AS processed
           FROM conversation_jobs WHERE latest_external_message_id='wamid.cap.output-limit'`,
        )
      ).rows[0]!;
      expect(job).toMatchObject({ retry_count: 0, processed: true });
    } finally {
      await pool.end();
    }
  });

  it('não repete um 429 do provedor: responde pelo fallback determinístico com uma inferência', async () => {
    const sends: string[] = [];
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        model: 'fake:provider-rate-limit',
        decide: async () => {
          decideCalls += 1;
          throw new AiProviderUnavailableError('RATE_LIMIT');
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.rate-limit.reply.${sends.length}` };
        },
      },
    });
    const body = payload('5513991110098', [
      { id: 'wamid.rate-limit.sales', body: 'Quero reformar meu sofá' },
    ]);
    expect((await postWebhook(app, body)).statusCode).toBe(200);
    await expectSafeGuardrailHandoff(sends, 'wamid.rate-limit.sales');
    expect(decideCalls).toBe(1);
    const pool = new Pool({ connectionString: databaseUrl! });
    try {
      const job = (
        await pool.query<{ retry_count: number; processed: boolean }>(
          `SELECT retry_count, processed_generation = generation AS processed
           FROM conversation_jobs WHERE latest_external_message_id='wamid.rate-limit.sales'`,
        )
      ).rows[0]!;
      expect(job).toMatchObject({ retry_count: 0, processed: true });
    } finally {
      await pool.end();
    }
  });

  it('stops a budget failure without retry, opens AI_PROVIDER_BUDGET and resolves it on the next reply', async () => {
    const pool = new Pool({ connectionString: databaseUrl! });
    const database = createDatabase(databaseUrl!);
    await pool.query(
      "UPDATE actionable_pendencies SET status='RESOLVED',closed_at=now() WHERE status='OPEN'",
    );
    const sends: string[] = [];
    const platformEmails: string[] = [];
    const platformAlertOpen = async () =>
      (
        await pool.query<{ open: boolean }>(
          "SELECT resolved_at IS NULL AS open FROM operational_alerts WHERE kind='ai_budget_limit' AND tenant_id IS NULL",
        )
      ).rows.map((row) => row.open);
    let calls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      operationalAlerts: {
        panelPublicUrl: 'http://127.0.0.1:5173',
        platformAlertEmail: 'platform@example.test',
        monthlyMessageLimit: 2000,
        emailSender: async (email) => void platformEmails.push(`${email.to}: ${email.subject}`),
        autoStart: false,
      },
      salesAdapters: {
        model: 'fake:provider-budget',
        decide: async () => {
          calls++;
          if (calls === 1) throw new AiProviderUnavailableError('BUDGET');
          return validDecision;
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.budget.reply.${sends.length}` };
        },
      },
    });
    try {
      expect(
        (
          await postWebhook(
            app,
            payload('5513991110096', [
              { id: 'wamid.budget.fail', body: 'Quero reformar meu sofá' },
            ]),
          )
        ).statusCode,
      ).toBe(200);
      await waitFor(async () =>
        Boolean(
          (
            await pool.query(
              "SELECT 1 FROM conversation_jobs WHERE latest_external_message_id='wamid.budget.fail' AND processed_generation=generation AND processing_generation IS NULL",
            )
          ).rowCount,
        ),
      );
      const job = (
        await pool.query<{
          conversation_id: string;
          retry_count: number;
          send_state: string;
          not_scheduled: boolean;
        }>(
          `SELECT conversation_id,retry_count,send_state,available_at <= now() AS not_scheduled
           FROM conversation_jobs WHERE latest_external_message_id='wamid.budget.fail'`,
        )
      ).rows[0]!;
      expect(job).toMatchObject({ retry_count: 0, send_state: 'NONE', not_scheduled: true });
      expect(calls).toBe(1);
      expect(sends).toEqual([]);
      expect(
        (
          await pool.query(
            "SELECT status, reason_code FROM actionable_pendencies WHERE conversation_id=$1 AND kind='CRITICAL_BLOCK'",
            [job.conversation_id],
          )
        ).rows,
      ).toEqual([{ status: 'OPEN', reason_code: 'AI_PROVIDER_BUDGET' }]);
      await waitFor(() => platformEmails.length === 1);
      expect(platformEmails).toEqual([
        'platform@example.test: A IA parou: a Vercel recusou por orçamento',
      ]);
      expect(await platformAlertOpen()).toEqual([true]);
      // Diferente de AI_USAGE_LIMIT, o aviso ao dono não é suprimido.
      expect(await database.claimNotificationDispatches()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            reasonCode: 'AI_PROVIDER_BUDGET',
            conversationId: job.conversation_id,
          }),
        ]),
      );
      expect(
        (
          await pool.query(
            'SELECT status FROM ai_usage_calls WHERE tenant_id=$1 ORDER BY reserved_at DESC LIMIT 1',
            [tenantId],
          )
        ).rows[0]?.status,
      ).toBe('FAILED');
      expect(
        (
          await pool.query('SELECT control_state FROM conversations WHERE id=$1', [
            job.conversation_id,
          ])
        ).rows[0].control_state,
      ).toBe('AI_ACTIVE');

      expect(
        (
          await postWebhook(
            app,
            payload('5513991110096', [{ id: 'wamid.budget.next', body: 'E os horários?' }]),
          )
        ).statusCode,
      ).toBe(200);
      await waitFor(() => sends.length === 1);
      await waitFor(
        async () =>
          (
            await pool.query(
              "SELECT status FROM actionable_pendencies WHERE conversation_id=$1 AND reason_code='AI_PROVIDER_BUDGET'",
              [job.conversation_id],
            )
          ).rows[0]?.status === 'RESOLVED',
      );
      await waitFor(async () => (await platformAlertOpen())[0] === false);
    } finally {
      await app.close();
      await database.close();
      await pool.end();
    }
  });

  it('keeps an approved deterministic entry flow available at the monthly ceiling without spending an AI consultation', async () => {
    const pool = new Pool({ connectionString: databaseUrl! });
    const database = createDatabase(databaseUrl!);
    await publishPlaybookVersion(databaseUrl!, {
      tenantId,
      version: 'usage-static-entry',
      contentMarkdown: playbookMarkdown,
      sourceRefs: [playbookPath],
      publishedBy: 'test-operator',
      entryFlow: { messages: [{ type: 'text', body: 'Oi! Me conta o que você precisa.' }] },
    });
    const current = await database.getAiUsage('auth-daniel', tenantId);
    await pool.query(
      'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,0) ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd=0',
      [tenantId],
    );
    let calls = 0;
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          calls++;
          return validDecision;
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: 'wamid.usage.static.reply' };
        },
      },
    });
    try {
      expect(
        (
          await postWebhook(
            app,
            payload('5513991110098', [{ id: 'wamid.usage.static', body: 'Oi' }]),
          )
        ).statusCode,
      ).toBe(200);
      await waitFor(() => sends.length === 1);
      expect(sends).toEqual(['Oi! Me conta o que você precisa.']);
      expect(calls).toBe(0);
      expect((await database.getAiUsage('auth-daniel', tenantId))?.usedCalls).toBe(
        current!.usedCalls,
      );
    } finally {
      await app.close();
      await pool.query(
        'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,NULL) ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd=NULL',
        [tenantId],
      );
      await pool.query('UPDATE active_playbooks SET playbook_version_id=$1 WHERE tenant_id=$2', [
        playbookId,
        tenantId,
      ]);
      await database.close();
      await pool.end();
    }
  });
});

describeWithDatabase('guided first contact entry flow', () => {
  beforeEach(clearPendingSalesJobs);
  const entryFlow: PlaybookEntryFlow = {
    messages: [
      {
        type: 'text',
        body: 'Oi, tudo bem? Bem-vindo à Pulso 👋\n\nA Pulso prepara um vendedor inteligente para o WhatsApp da sua empresa, treinado com as informações, regras e forma de atendimento do seu negócio de ponta a ponta.',
      },
      {
        type: 'text',
        body: 'A ideia é ajudar sua empresa a atender melhor, organizar cada conversa e não deixar oportunidades importantes se perderem.',
      },
      {
        type: 'reply_buttons',
        body: 'Quer ver como isso funcionaria no seu negócio? Escolha uma opção abaixo.\n\nSe preferir, pode mandar um áudio por aqui também. A Pulso entende e responde normalmente.\n\nVenha conhecer melhor a Pulso:\nhttps://pulsozap.online/',
        buttons: [
          { id: 'HIRE', title: 'Quero contratar' },
          { id: 'HOW_IT_WORKS', title: 'Ver como funciona' },
          { id: 'QUESTIONS', title: 'Tirar dúvidas' },
        ],
      },
    ],
  };

  beforeAll(async () => {
    if (!databaseUrl) return;
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: 'entry-test-1',
      contentMarkdown: '# Playbook entry test\n\n## Identidade\nAtendimento de teste.',
      sourceRefs: ['PLAYBOOK.md', 'ENTRY-FLOW.json'],
      publishedBy: 'test-operator',
      entryFlow,
    });
  });

  it('sends the configured three-part entry flow without calling the model', async () => {
    let decideCalls = 0;
    const sends: Array<{
      type: 'text' | 'reply_buttons';
      body: string;
      buttons?: Array<{ id: string; title: string }>;
    }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return {
            ...validDecision,
            reply_parts: ['Me conta o que você quer entender primeiro?'],
            knowledge_sources_used: ['playbook:entry-test-1'],
          };
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push({ type: 'text', body });
          return { messageId: `wamid.entry.out.${sends.length}` };
        },
        sendWhatsAppReplyButtons: async ({ body, buttons }) => {
          sends.push({ type: 'reply_buttons', body, buttons });
          return { messageId: `wamid.entry.out.${sends.length}` };
        },
      },
    });

    expect(
      (await postWebhook(app, payload('5513997070701', [{ id: 'wamid.entry.in.1', body: 'Oi' }])))
        .statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 3);

    expect(decideCalls).toBe(0);
    expect(sends).toEqual([
      { type: 'text', body: entryFlow.messages[0]!.body },
      { type: 'text', body: entryFlow.messages[1]!.body },
      {
        type: 'reply_buttons',
        body: entryFlow.messages[2]!.body,
        buttons:
          entryFlow.messages[2]!.type === 'reply_buttons' ? entryFlow.messages[2]!.buttons : [],
      },
    ]);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ sent: boolean }>(
        `SELECT entry_flow_sent_at IS NOT NULL AS sent FROM conversations
         JOIN contacts ON contacts.tenant_id = conversations.tenant_id
                      AND contacts.id = conversations.contact_id
         WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
        [tenantId, '5513997070701'],
      );
      return result.rows[0]?.sent === true;
    });
    const outbound = await pool.query<{ message_type: string; text_body: string }>(
      `SELECT message_type, text_body
       FROM messages
       WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
       ORDER BY external_message_id`,
      [tenantId, ['wamid.entry.out.1', 'wamid.entry.out.2', 'wamid.entry.out.3']],
    );
    expect(outbound.rows).toEqual([
      { message_type: 'text', text_body: entryFlow.messages[0]!.body },
      { message_type: 'text', text_body: entryFlow.messages[1]!.body },
      { message_type: 'interactive', text_body: entryFlow.messages[2]!.body },
    ]);
    const delivery = await pool.query<{ sent: boolean }>(
      `SELECT entry_flow_sent_at IS NOT NULL AS sent
       FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
                    AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, '5513997070701'],
    );
    expect(delivery.rows[0]?.sent).toBe(true);

    expect(
      (
        await postWebhook(
          app,
          payload('5513997070701', [
            { id: 'wamid.entry.in.2', body: 'Quero entender melhor como funciona' },
          ]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => decideCalls === 1 && sends.length === 4);
    expect(sends[3]).toEqual({
      type: 'text',
      body: 'Me conta o que você quer entender primeiro?',
    });
    expect(sends.filter((send) => send.type === 'reply_buttons')).toHaveLength(1);

    await pool.end();
    await app.close();
  });

  it('resumes an entry flow without duplicating a confirmed first part', async () => {
    const attempts: string[] = [];
    let failSecondOnce = true;
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => {
          decideCalls += 1;
          return validDecision;
        },
        sendWhatsAppText: async ({ body }) => {
          attempts.push(body);
          if (body === entryFlow.messages[1]!.body && failSecondOnce) {
            failSecondOnce = false;
            return { failure: 'retryable', reason: 'temporary entry failure' };
          }
          const suffix = body === entryFlow.messages[0]!.body ? '1' : '2';
          return { messageId: `wamid.entry.retry.out.${suffix}` };
        },
        sendWhatsAppReplyButtons: async ({ body }) => {
          attempts.push(body);
          return { messageId: 'wamid.entry.retry.out.3' };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload('5513997070702', [{ id: 'wamid.entry.retry.in', body: 'Olá' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => attempts.length === 2);

    const pool = new Pool({ connectionString: databaseUrl! });
    await waitFor(async () => {
      const result = await pool.query<{ sent_reply_parts: number; last_error: string | null }>(
        `SELECT sent_reply_parts, last_error
         FROM conversation_jobs
         WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.entry.retry.in'`,
        [tenantId],
      );
      return result.rows[0]?.sent_reply_parts === 1 && Boolean(result.rows[0]?.last_error);
    });
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND latest_external_message_id = 'wamid.entry.retry.in'`,
      [tenantId],
    );

    await waitFor(() => attempts.length === 4);
    expect(decideCalls).toBe(0);
    expect(attempts).toEqual([
      entryFlow.messages[0]!.body,
      entryFlow.messages[1]!.body,
      entryFlow.messages[1]!.body,
      entryFlow.messages[2]!.body,
    ]);

    // Sending completes before the worker commits the final outbound message.
    await waitFor(async () => {
      const result = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM messages
         WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])`,
        [
          tenantId,
          ['wamid.entry.retry.out.1', 'wamid.entry.retry.out.2', 'wamid.entry.retry.out.3'],
        ],
      );
      return result.rows[0]?.count === 3;
    });
    const outbound = await pool.query<{ text_body: string }>(
      `SELECT text_body
       FROM messages
       WHERE tenant_id = $1 AND external_message_id = ANY($2::text[])
       ORDER BY external_message_id`,
      [tenantId, ['wamid.entry.retry.out.1', 'wamid.entry.retry.out.2', 'wamid.entry.retry.out.3']],
    );
    expect(outbound.rows.map((row) => row.text_body)).toEqual([
      entryFlow.messages[0]!.body,
      entryFlow.messages[1]!.body,
      entryFlow.messages[2]!.body,
    ]);
    await pool.end();
    await app.close();
  });
});

describeWithDatabase('contact stage worker', () => {
  beforeEach(clearPendingSalesJobs);

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: await readFile(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: [playbookPath, catalogPath],
      publishedBy: 'test-operator',
    });
  });

  it('RR-028 move a Etapa entre as permitidas e nunca para Comprou', async () => {
    const from = '5513996060631';
    const sends: string[] = [];
    // Sem orçamento do dono, `Orçamento enviado` seria falso (29/12/2026).
    const stages = ['Aguardando orçamento', 'Orçamento enviado', 'Aguardando pagamento'] as const;
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          commercial_stage: 'CLOSING',
          contact_stage: stages[decideCalls++] ?? 'Comprovante enviado',
        }),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.stage.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.stage.in.1', body: 'Quanto custa reformar meu sofá?' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Aguardando orçamento',
      control_state: 'AI_ACTIVE',
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.stage.in.2', body: 'Pode seguir com o orçamento' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Em atendimento',
      control_state: 'AI_ACTIVE',
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.stage.in.3', body: 'Fechado, vamos seguir' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 3);
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Aguardando pagamento',
      control_state: 'AI_ACTIVE',
    });

    expect(() =>
      validateSalesDecision(
        { ...validDecision, contact_stage: 'Comprou' as never },
        guardrailContext,
      ),
    ).toThrow();
    expect(contactStageForDecision({ ...validDecision, commercial_stage: 'WON' })).toBeNull();
    expect(
      contactStageForDecision({
        ...validDecision,
        commercial_stage: 'LOST',
      }),
    ).toBe('Sem interesse');

    await app.close();
  });

  it('RR-029 marca Sem interesse e volta para Em atendimento quando o cliente retorna', async () => {
    const from = '5513996060632';
    const sends: string[] = [];
    const stages = ['Sem interesse', 'Em atendimento'] as const;
    let decideCalls = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({
          ...validDecision,
          contact_stage: stages[decideCalls++] ?? 'Em atendimento',
        }),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.refusal.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.refusal.in.1', body: 'Achei caro, não quero mais' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Sem interesse',
      control_state: 'AI_ACTIVE',
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.refusal.in.2', body: 'Pensando melhor, quero fechar' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Em atendimento',
      control_state: 'AI_ACTIVE',
    });

    await app.close();
  });

  it('RR-030 atende de novo um contato em Comprou que envia nova mensagem', async () => {
    const from = '5513996060633';
    const sends: string[] = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => ({ ...validDecision, contact_stage: 'Em atendimento' }),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.outbound.purchased.${sends.length}` };
        },
      },
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.purchased.in.1', body: 'Quero reformar meu sofá' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 1);

    const pool = new Pool({ connectionString: databaseUrl! });
    await pool.query(
      `UPDATE contacts SET stage = 'Comprou' WHERE tenant_id = $1 AND whatsapp_user_id = $2`,
      [tenantId, from],
    );
    await pool.query(
      `UPDATE conversations SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL
       WHERE tenant_id = $1
         AND contact_id = (SELECT id FROM contacts WHERE tenant_id = $1 AND whatsapp_user_id = $2)`,
      [tenantId, from],
    );
    await pool.end();
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Comprou',
      control_state: 'AI_ACTIVE',
    });

    expect(
      (
        await postWebhook(
          app,
          payload(from, [{ id: 'wamid.purchased.in.2', body: 'Agora quero reformar as cadeiras' }]),
        )
      ).statusCode,
    ).toBe(200);
    await waitFor(() => sends.length === 2);
    // A IA atende de novo, mas a venda não é desfeita: `Comprou` só sai por ação
    // humana autorizada (jornada real de 01/12/2026, #14).
    await expect(contactStageFor(from)).resolves.toMatchObject({
      stage: 'Comprou',
      control_state: 'AI_ACTIVE',
    });

    await app.close();
  });
});
