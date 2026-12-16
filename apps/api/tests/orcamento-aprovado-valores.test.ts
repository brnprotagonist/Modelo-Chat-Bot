import { describe, expect, it } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';

/**
 * Jornada real de 09/12/2026 (Blessing, release r7), turno T3: o cliente
 * perguntou "Qual foi mesmo o valor do PGR?" depois do orçamento de R$ 1.200,00
 * enviado pelo painel. A trava recusou a resposta e o cliente ouviu "vou avaliar
 * com a equipe". Cada valor da resposta vale por si quando vem de uma fonte
 * aprovada: o orçamento enviado, o preço publicado ou a política comercial.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-000000009007', name: 'Blessing Consultoria' },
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
    approved_quote: { amountCents: 120_000, conditions: null, expiresAt: inSevenDays() },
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

describe('valor do orçamento aprovado em qualquer forma (T3 de 09/12)', () => {
  it.each([
    'O valor do PGR ficou em R$ 1.200,00.',
    'O PGR ficou em R$ 1200.',
    'O PGR ficou em R$1.200 certinho.',
    'O PGR ficou em 1.200 reais.',
    'O PGR ficou em 1.200,00 reais.',
    'O PGR ficou em 1200 reais.',
    'O PGR ficou em mil e duzentos reais.',
    'O PGR ficou em R$ 1,2 mil.',
    'O valor é 1.200,00 para o PGR.',
    'O PGR ficou em R$ 1.200,00 (mil e duzentos reais).',
  ])('repete "%s"', (text) => {
    expect(validateSalesDecision(reply(text), context()).reply_parts.join(' ')).toBe(text);
  });

  it('aceita o orçamento junto com o preço publicado do catálogo', () => {
    const text = 'O PGR ficou em R$ 1.200,00. E o Treinamento custa R$ 150,00 por curso.';
    expect(validateSalesDecision(reply(text), context()).reply_parts.join(' ')).toBe(text);
  });

  it('aceita o orçamento junto com a política comercial publicada', () => {
    const text =
      'O PGR ficou em R$ 1.200,00. No Pix você tem até 10% de desconto ou paga em até 3x.';
    const accepted = validateSalesDecision(reply(text), context());
    expect(accepted.proposed_action).toBe('REPLY_ONLY');
    expect(accepted.reply_parts.join(' ')).toContain('R$ 1.200,00');
  });

  it('aceita as condições aprovadas repetidas ao pé da letra', () => {
    const pack = context({
      approved_quote: {
        amountCents: 120_000,
        conditions: 'Entrada de 50% no Pix e o restante na entrega.',
        expiresAt: inSevenDays(),
      },
    });
    const text = 'O PGR ficou em R$ 1.200,00. Entrada de 50% no Pix e o restante na entrega.';
    const accepted = validateSalesDecision(reply(text), pack);
    expect(accepted.proposed_action).toBe('REPLY_ONLY');
    expect(accepted.reply_parts.join(' ')).toContain('R$ 1.200,00');
  });

  it.each([
    'O PGR ficou em R$ 1.100,00.',
    'No Pix fica R$ 1.080,00.',
    'O PGR ficou em R$ 1.200,00 ou 3x de R$ 300,00.',
    'O PGR fica R$ 1.200,00 por funcionário.',
    'O PGR ficou em mil e cem reais.',
    'O PGR ficou em R$ 1.200,00 e o Treinamento custa R$ 99,00.',
    'O PGR ficou em R$ 1.200,00 e é grátis no primeiro mês.',
  ])('continua barrando um valor sem fonte: "%s"', (text) => {
    expect(rejection(text).message).toMatch(/unapproved price or discount/);
  });

  it('não repete o valor sem orçamento aprovado nem depois do vencimento', () => {
    const text = 'O PGR ficou em R$ 1.200,00.';
    expect(rejection(text, context({ approved_quote: null })).message).toMatch(/unapproved price/);
    expect(
      rejection(
        text,
        context({
          approved_quote: {
            amountCents: 120_000,
            conditions: null,
            expiresAt: new Date(Date.now() - 60_000).toISOString(),
          },
        }),
      ).message,
    ).toMatch(/unapproved price/);
  });

  it('a recusa leva a decisão para a Pendência e só contagens para o log', () => {
    const error = rejection('O PGR ficou em R$ 1.200,00 ou R$ 1.100,00.');
    expect(error.decision?.reply_parts).toEqual(['O PGR ficou em R$ 1.200,00 ou R$ 1.100,00.']);
    expect(error.logFields).toEqual({
      priceCheck: {
        values: 2,
        fromQuote: 1,
        fromCatalog: 0,
        unauthorized: 1,
        residue: false,
        forms: ['symbol'],
      },
    });
    expect(JSON.stringify(error.logFields)).not.toMatch(/PGR|400|1\.200/);
  });
});

function asking(body: string, overrides: Partial<ContextPack> = {}): ContextPack {
  return context({
    approved_quote: {
      amountCents: 120_000,
      conditions: null,
      expiresAt: inSevenDays(),
      item: 'pgr',
    },
    recent_messages: [
      {
        direction: 'INBOUND',
        body,
        sent_at: new Date().toISOString(),
        interaction: null,
        media: null,
      },
    ],
    ...overrides,
  });
}

describe('fallback com o orçamento enviado pelo painel (T3 de 09/12)', () => {
  it.each(['Qual foi mesmo o valor do PGR?', 'Quanto ficou?', 'Qual foi o valor mesmo?'])(
    'repete o valor aprovado para "%s", sem prometer retorno',
    (body) => {
      const fallback = rejectedDecisionFallback(asking(body));
      expect(fallback.proposed_action).toBe('REPLY_ONLY');
      expect(fallback.handoff.requested).toBe(false);
      expect(fallback.reply_parts.join(' ')).toContain('1.200,00');
      expect(fallback.reply_parts.join(' ')).not.toContain(HANDOFF_CUSTOMER_MESSAGES.QUOTE);
    },
  );

  it('repete as condições aprovadas junto com o valor', () => {
    const conditions = 'Entrada de 50% no Pix e o restante na entrega.';
    const fallback = rejectedDecisionFallback(
      asking('Qual foi mesmo o valor do PGR?', {
        approved_quote: { amountCents: 120_000, conditions, expiresAt: inSevenDays(), item: 'pgr' },
      }),
    );
    expect(fallback.proposed_action).toBe('REPLY_ONLY');
    expect(fallback.reply_parts.join(' ')).toContain(conditions);
  });

  it('pergunta de outro item fora do catálogo continua no orçamento do dono', () => {
    const fallback = rejectedDecisionFallback(asking('E o laudo de insalubridade, quanto fica?'));
    expect(fallback.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    expect(fallback.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
  });

  it('não troca um item por outro de nome parecido', () => {
    const fallback = rejectedDecisionFallback(
      asking('Quanto fica o curso NR 10?', {
        approved_quote: {
          amountCents: 120_000,
          conditions: null,
          expiresAt: inSevenDays(),
          item: 'curso nr 35',
        },
      }),
    );
    expect(fallback.reply_parts.join(' ')).not.toContain('1.200,00');
  });

  it('condição de pagamento e orçamento vencido não repetem o valor', () => {
    const pix = rejectedDecisionFallback(asking('O PGR no Pix fica quanto?'));
    expect(pix.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
    expect(pix.reply_parts.join(' ')).not.toContain('1.200,00');

    const expired = rejectedDecisionFallback(
      asking('Qual foi mesmo o valor do PGR?', {
        approved_quote: {
          amountCents: 120_000,
          conditions: null,
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
          item: 'pgr',
        },
      }),
    );
    expect(expired.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
  });
});
