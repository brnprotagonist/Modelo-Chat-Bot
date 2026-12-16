import { describe, expect, it } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  analyzeCommercialPolicyReply,
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';

/**
 * Revisão da rodada 7c: condições aprovadas só saem da resposta ao pé da letra,
 * valores sem moeda continuam visíveis, e o escopo do preço (por ano, por
 * pessoa, em quantas parcelas, com ou sem juros) vem da política ou do
 * orçamento — nunca de uma inferência.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-000000009009', name: 'Blessing Consultoria' },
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
      quantity: null,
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

describe('condição aprovada não apaga parte de um valor maior (revisão 7c)', () => {
  it('não transforma 15% em 1 quando a condição aprovada é 5%', () => {
    const pack = context({
      approved_quote: {
        amountCents: 120_000,
        conditions: '5% de desconto no Pix',
        expiresAt: inSevenDays(),
        item: 'pgr',
      },
    });
    // 15% acima do máximo de 10% da política vira condição fora da política.
    expect(
      analyzeCommercialPolicyReply('15% de desconto no Pix', pack.commercial_policy).violation,
    ).toBe('discount');
    const decision = validateSalesDecision(
      reply('O PGR fica R$ 1.200,00. 15% de desconto no Pix.'),
      pack,
    );
    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
  });

  it('não transforma 1.600 em 1 quando a condição aprovada é 600', () => {
    const pack = context({
      approved_quote: {
        amountCents: 120_000,
        conditions: '600 reais de entrada',
        expiresAt: inSevenDays(),
        item: 'pgr',
      },
    });
    expect(rejection('O PGR fica R$ 1.200,00 com 1.600 reais de entrada.', pack).message).toMatch(
      /unapproved price or discount/,
    );
  });

  it('continua aceitando a condição aprovada repetida ao pé da letra', () => {
    const pack = context({
      approved_quote: {
        amountCents: 120_000,
        conditions: '5% de desconto no Pix',
        expiresAt: inSevenDays(),
        item: 'pgr',
      },
    });
    const text = 'O PGR fica R$ 1.200,00. 5% de desconto no Pix.';
    expect(validateSalesDecision(reply(text), pack).reply_parts.join(' ')).toBe(text);
  });
});

describe('valor sem R$ ou "reais" continua visível (revisão 7c)', () => {
  it.each([
    'O PGR fica 1.100 no total.',
    'Fica em 990.',
    'Sai por 990.',
    'O investimento é de 990.',
    'O PGR é de 990.',
    'O valor do PGR é 990.',
    'O PGR fica em mil e cem.',
    'O investimento é de mil e cem.',
    'O valor do PGR é mil e cem.',
  ])('barra "%s"', (text) => {
    expect(rejection(text).message).toMatch(/unapproved price or discount/);
  });

  it('aceita o valor do orçamento escrito por extenso sem "reais"', () => {
    const text = 'O PGR fica em mil e duzentos.';
    expect(validateSalesDecision(reply(text), context()).reply_parts.join(' ')).toBe(text);
    const invested = 'O investimento é de mil e duzentos.';
    expect(validateSalesDecision(reply(invested), context()).reply_parts.join(' ')).toBe(invested);
  });

  it.each([
    'Atendemos empresas com 12 funcionários.',
    'O curso tem 12 horas de duração.',
    'Temos 3 horários livres.',
    'Ficam 3 horários livres.',
    'A reunião fica em 3 dias.',
    'A altura é de 3 metros.',
    'A reunião é de 30 minutos.',
    'O valor é calculado em 3 etapas.',
  ])('não confunde quantidade, prazo ou horário com preço: "%s"', (text) => {
    expect(validateSalesDecision(reply(text), context()).reply_parts.join(' ')).toBe(text);
  });
});

describe('escopo de tempo, pessoa e parcelamento (revisão 7c)', () => {
  it.each([
    'O PGR ficou em R$ 1.200,00 por ano.',
    'O PGR ficou em R$ 1.200,00 por mês.',
    'O PGR ficou em R$ 1.200,00 por semana.',
    'O PGR ficou em R$ 1.200,00 cada funcionário.',
    'O PGR ficou em R$ 1.200,00. Esse valor é por funcionário.',
  ])('não repete o total com unidade que o orçamento não tem: "%s"', (text) => {
    expect(rejection(text).message).toMatch(/unapproved price or discount/);
  });

  it('não estraga o preço de catálogo com a unidade do próprio item', () => {
    const text = 'O PGR ficou em R$ 1.200,00. O Treinamento custa R$ 150,00 por curso.';
    expect(validateSalesDecision(reply(text), context()).reply_parts.join(' ')).toBe(text);
  });

  it('lê parcelamento por extenso e respeita o máximo da política', () => {
    const pack = context({
      commercial_policy: {
        discount: { offered: true, maxPercentPix: 10 },
        installments: { offered: true, maxInstallments: 2, withInterest: false },
        deposit: { required: false, percent: null },
      },
    });
    const decision = validateSalesDecision(reply('Consigo em até três vezes.'), pack);
    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
  });

  it('só promete "sem juros" quando a política é sem juros', () => {
    const withInterest = context({
      commercial_policy: {
        discount: { offered: true, maxPercentPix: 10 },
        installments: { offered: true, maxInstallments: 3, withInterest: true },
        deposit: { required: false, percent: null },
      },
    });
    const withoutInterest = validateSalesDecision(
      reply('Parcelamos em 3x sem juros.'),
      withInterest,
    );
    expect(withoutInterest.proposed_action).toBe('HANDOFF');
    expect(withoutInterest.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');

    const withInterestReply = validateSalesDecision(
      reply('Parcelamos em 3x com juros.'),
      withInterest,
    );
    expect(withInterestReply.proposed_action).toBe('REPLY_ONLY');
  });

  it('mantém "3x sem juros" quando a política é sem juros', () => {
    const decision = validateSalesDecision(reply('Parcelamos em 3x sem juros.'), context());
    expect(decision.proposed_action).toBe('REPLY_ONLY');
  });
});
