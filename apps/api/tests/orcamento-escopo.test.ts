import { describe, expect, it } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';

/**
 * Revisão da rodada 7c: o orçamento enviado responde um item e uma quantidade.
 * Repetir o valor de outro item do catálogo, ou o valor antigo depois de o
 * cliente mudar a quantidade, é responder outro escopo — e o fallback não pode
 * repetir o valor velho sozinho.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-000000009008', name: 'Blessing Consultoria' },
    contact: { name: null, relationship: 'CLIENT', stage: 'Orçamento enviado' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento e PGR para empresas.' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: [
      {
        kind: 'SERVICE',
        name: 'Treinamento',
        priceCents: 15_000,
        chargedBy: 'por curso completo',
        durationDays: 1,
      },
    ],
    commercial_policy: {
      discount: { offered: true, maxPercentPix: 10 },
      installments: { offered: true, maxInstallments: 3, withInterest: false },
      deposit: { required: false, percent: null },
    },
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Qual foi mesmo o valor do PGR?',
        sent_at: new Date().toISOString(),
        interaction: null,
        media: null,
      },
    ],
    missing_required_fields: [],
    quote_state: { status: 'SENT' },
    approved_quote: {
      amountCents: 120_000,
      conditions: null,
      expiresAt: inSevenDays(),
      item: 'pgr',
      quantity: '50',
    },
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  } as ContextPack;
}

function reply(text: string): SalesTurnDecision {
  return {
    reply_parts: [text],
    intent: 'PRECO',
    commercial_stage: 'Orçamento enviado',
    contact_stage: 'Orçamento enviado',
    temperature: 'QUENTE',
    signals: [],
    classification_reason: 'Cliente perguntou o valor do orçamento enviado.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir para o pagamento.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

function rejection(text: string, pack = context()): RejectedDecisionError {
  try {
    validateSalesDecision(reply(text), pack);
  } catch (error) {
    if (error instanceof RejectedDecisionError) return error;
    throw error;
  }
  throw new Error(`a resposta passou: ${text}`);
}

describe('escopo do orçamento: item e quantidade (revisão 7c)', () => {
  it('não usa o valor do PGR para um item de catálogo com preço próprio', () => {
    // O Treinamento custa R$ 150,00 no catálogo; R$ 1.200,00 é o PGR orçado.
    expect(rejection('O Treinamento custa R$ 1.200,00.').message).toMatch(
      /unapproved price or discount/,
    );
  });

  it('continua repetindo o valor do item orçado', () => {
    const text = 'O PGR ficou em R$ 1.200,00.';
    expect(validateSalesDecision(reply(text), context()).reply_parts.join(' ')).toBe(text);
  });

  it('não repete o valor quando a quantidade muda', () => {
    expect(rejection('Para 100 funcionários, o PGR fica R$ 1.200,00.').message).toMatch(
      /unapproved price or discount/,
    );
    const same = 'Para 50 funcionários, o PGR fica R$ 1.200,00.';
    expect(validateSalesDecision(reply(same), context()).reply_parts.join(' ')).toBe(same);
  });

  it('continua repetindo o valor para perguntas comuns de preço', () => {
    for (const body of [
      'Quanto está o PGR?',
      'Pode me informar o valor do PGR?',
      'Quanto sai o PGR?',
    ]) {
      const fallback = rejectedDecisionFallback(
        context({
          recent_messages: [
            {
              direction: 'INBOUND',
              body,
              sent_at: new Date().toISOString(),
              interaction: null,
              media: null,
            },
          ],
        }),
      );
      expect(fallback.reply_parts.join(' ')).toContain('1.200,00');
    }
  });

  it('o fallback não repete o valor depois da mudança de quantidade', () => {
    const changed = rejectedDecisionFallback(
      context({
        recent_messages: [
          {
            direction: 'INBOUND',
            body: 'E para 100 funcionários, o PGR fica quanto?',
            sent_at: new Date().toISOString(),
            interaction: null,
            media: null,
          },
        ],
      }),
    );
    expect(changed.reply_parts.join(' ')).not.toContain('1.200,00');
    expect(changed.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');

    const same = rejectedDecisionFallback(
      context({
        recent_messages: [
          {
            direction: 'INBOUND',
            body: 'E para 50 funcionários, o PGR fica quanto?',
            sent_at: new Date().toISOString(),
            interaction: null,
            media: null,
          },
        ],
      }),
    );
    expect(same.reply_parts.join(' ')).toContain('1.200,00');
  });

  it('não responde só o PGR quando a pergunta cita outro assunto', () => {
    const fallback = rejectedDecisionFallback(
      context({
        recent_messages: [
          {
            direction: 'INBOUND',
            body: 'E o PGR e o laudo, quanto?',
            sent_at: new Date().toISOString(),
            interaction: null,
            media: null,
          },
        ],
      }),
    );
    expect(fallback.reply_parts.join(' ')).not.toContain('1.200,00');
    expect(fallback.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    expect(fallback.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
  });
});
