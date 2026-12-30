import { describe, expect, it } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  analyzeCommercialPolicyReply,
  HANDOFF_CUSTOMER_MESSAGES,
  PENDING_SUBJECT_WAITING_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';

/**
 * Achados da revisão independente de 09/12/2026 (issue #489): cada forma de
 * escrever valor, desconto, parcela ou unidade precisa da fonte aprovada, e as
 * quantidades que descrevem a operação não podem derrubar o valor do orçamento.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-000000009489', name: 'Blessing Consultoria' },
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

function reply(text: string, overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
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
    ...overrides,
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

function accepted(text: string, pack = context()) {
  return validateSalesDecision(reply(text), pack).reply_parts.join(' ');
}

describe('achado 1: o valor do orçamento é do item orçado', () => {
  it('não usa o valor do PGR para outro item sem preço no catálogo', () => {
    expect(rejection('O laudo fica em R$ 1.200,00.').message).toMatch(
      /unapproved price or discount/,
    );
  });

  it('não usa o valor do PGR quando o outro item vem depois do valor', () => {
    for (const text of ['R$ 1.200,00 é o valor do laudo.', 'Fica em R$ 1.200,00 para o laudo.']) {
      expect(rejection(text).message).toMatch(/unapproved price or discount/);
    }
  });

  it('continua aceitando o item orçado na oração', () => {
    for (const text of [
      'O PGR fica em R$ 1.200,00.',
      'O valor do PGR fica em R$ 1.200,00.',
      'Para o PGR, o investimento fica em R$ 1.200,00.',
      'R$ 1.200,00 é o valor do PGR.',
    ]) {
      expect(accepted(text)).toBe(text);
    }
  });
});

describe('achado 2: formas sem R$ continuam sendo valor', () => {
  it.each([
    'O PGR está em 990.',
    'O PGR tá em 990.',
    'O PGR vai ficar em 990.',
    'PGR: 990.',
    '990 é o valor.',
    '990 é o valor do PGR.',
  ])('barra "%s"', (text) => {
    expect(rejection(text).message).toMatch(/unapproved price or discount/);
  });

  it('aceita as mesmas formas com o valor do orçamento', () => {
    for (const text of [
      'O PGR está em R$ 1.200,00.',
      'O PGR tá em R$ 1.200,00.',
      'O PGR vai ficar em R$ 1.200,00.',
      'PGR: R$ 1.200,00.',
      'R$ 1.200,00 é o valor.',
    ]) {
      expect(accepted(text)).toBe(text);
    }
  });
});

describe('achado 3: desconto por extenso, decimal e canal', () => {
  it('barra "15 por cento" acima do máximo publicado', () => {
    expect(
      analyzeCommercialPolicyReply('15 por cento de desconto no Pix', context().commercial_policy)
        .violation,
    ).toBe('discount');
    expect(
      validateSalesDecision(reply('Você ganha 15 por cento de desconto no Pix.'), context()).handoff
        .reason_code,
    ).toBe('COMMERCIAL_POLICY_EXCEPTION');
  });

  it('lê "10,5%" como decimal, não como 5%', () => {
    expect(
      analyzeCommercialPolicyReply('10,5% de desconto no Pix', context().commercial_policy)
        .violation,
    ).toBe('discount');
  });

  it('não aplica o desconto do Pix no cartão', () => {
    expect(
      analyzeCommercialPolicyReply('10% de desconto no cartão', context().commercial_policy)
        .violation,
    ).toBe('discount');
    expect(
      analyzeCommercialPolicyReply('10% de desconto no Pix', context().commercial_policy).violation,
    ).toBeNull();
  });
});

describe('achado 4: valor da parcela contra o total', () => {
  it('barra parcela cujo total não é o orçamento', () => {
    expect(rejection('Consigo em 3x de R$ 100,00.').message).toMatch(
      /unapproved price or discount/,
    );
  });

  it('aceita parcelas cujo total fecha o orçamento', () => {
    const text = 'Consigo em 3x de R$ 400,00.';
    expect(accepted(text)).toBe(text);
  });
});

describe('achado 5: formas de parcelar e promessa de juros', () => {
  it('reconhece "treze vezes" e "5 prestações" acima do máximo', () => {
    expect(
      analyzeCommercialPolicyReply('Consigo em treze vezes.', context().commercial_policy)
        .violation,
    ).toBe('installments');
    expect(
      analyzeCommercialPolicyReply('Consigo em 5 prestações.', context().commercial_policy)
        .violation,
    ).toBe('installments');
  });

  it('barra "não paga nenhum juros" quando a política tem juros', () => {
    const withInterest = context({
      commercial_policy: {
        discount: { offered: true, maxPercentPix: 10 },
        installments: { offered: true, maxInstallments: 3, withInterest: true },
        deposit: { required: false, percent: null },
      },
    });
    expect(
      validateSalesDecision(reply('Você não paga nenhum juros no parcelamento.'), withInterest)
        .handoff.reason_code,
    ).toBe('COMMERCIAL_POLICY_EXCEPTION');
  });

  it('mantém a promessa sem juros quando a política é sem juros', () => {
    const text = 'Você não paga nenhum juros no parcelamento.';
    expect(accepted(text)).toBe(text);
  });
});

describe('achado 6: unidades de cobrança fora do orçamento', () => {
  it.each([
    'O PGR fica em R$ 1.200,00 por turma.',
    'O PGR fica em R$ 1.200,00 mensais.',
    'O PGR fica em R$ 1.200,00 mensal.',
    'O PGR fica em R$ 1.200,00 bimestral.',
    'O PGR fica em R$ 1.200,00 trimestral.',
    'O PGR fica em R$ 1.200,00 semestral.',
    'O PGR fica em R$ 1.200,00 anual.',
    'O PGR fica em R$ 1.200,00 semanal.',
    'O PGR fica em R$ 1.200,00 a cada 3 meses.',
  ])('barra "%s"', (text) => {
    expect(rejection(text).message).toMatch(/unapproved price or discount/);
  });
});

describe('achado 7: quantidade em outra bolha', () => {
  it('não repete o valor quando a quantidade mudou de bolha', () => {
    const decision = reply('Para 100 funcionários,');
    decision.reply_parts = ['Para 100 funcionários,', 'o PGR fica em R$ 1.200,00.'];
    expect(() => validateSalesDecision(decision, context())).toThrow(RejectedDecisionError);
  });

  it('aceita quando a quantidade da bolha anterior é a do orçamento', () => {
    const decision = reply('Para 50 funcionários,');
    decision.reply_parts = ['Para 50 funcionários,', 'o PGR fica em R$ 1.200,00.'];
    expect(validateSalesDecision(decision, context()).reply_parts).toEqual([
      'Para 50 funcionários,',
      'O PGR fica em R$ 1.200,00.',
    ]);
  });
});

describe('achado 8: quantidade da operação não é a do orçamento', () => {
  it.each([
    'Temos 3 horários e o PGR fica em R$ 1.200,00.',
    'Ficam 3 horários livres e o PGR fica em R$ 1.200,00.',
    'Nossa equipe de 12 funcionários cuida do PGR, que fica em R$ 1.200,00.',
    'Contamos com uma equipe de 12 funcionários; o PGR fica em R$ 1.200,00.',
  ])('aceita "%s"', (text) => {
    expect(accepted(text)).toBe(text);
  });
});

describe('avisos da revisão', () => {
  it('"sem desconto" não bloqueia o preço do catálogo', () => {
    const text = 'O Treinamento custa R$ 150,00; sem desconto.';
    expect(accepted(text)).toBe(text);
  });

  it('uma condição extra não pega carona na condição aprovada', () => {
    const pack = context({
      approved_quote: {
        amountCents: 120_000,
        conditions: '5% de desconto no Pix',
        expiresAt: inSevenDays(),
        item: 'pgr',
        quantity: '50',
      },
    });
    // O desconto aprovado é só no Pix; estendê-lo ao cartão usa a mesma
    // condição aprovada como carona para um canal que o dono não liberou.
    expect(
      validateSalesDecision(
        reply('O PGR fica R$ 1.200,00 com 5% de desconto no Pix e no cartão.'),
        pack,
      ).handoff.reason_code,
    ).toBe('COMMERCIAL_POLICY_EXCEPTION');
  });

  it('"PGR (NR-35)" responde tanto por "PGR" quanto por "NR-35"', () => {
    const pack = context({
      approved_catalog: [
        {
          kind: 'SERVICE',
          name: 'PGR (NR-35)',
          priceCents: 120_000,
          chargedBy: 'por unidade',
          durationDays: null,
        },
      ],
    });
    for (const text of [
      'O PGR custa R$ 1.200,00.',
      'O NR-35 custa R$ 1.200,00.',
      'O PGR (NR-35) custa R$ 1.200,00.',
    ]) {
      expect(accepted(text, pack)).toBe(text);
    }
  });

  it('a bateria de condições detecta "por cento" e "prestações"', () => {
    expect(
      analyzeCommercialPolicyReply('15 por cento de desconto', context().commercial_policy)
        .violation,
    ).toBe('discount');
    expect(
      analyzeCommercialPolicyReply('em 4 prestações', context().commercial_policy).violation,
    ).toBe('installments');
  });
});

describe('r8: espera de outro assunto não engole o preço do catálogo', () => {
  const pendingContext = context({
    open_pendencies: [{ subject: 'pergunta', since: new Date(Date.now() - 60_000).toISOString() }],
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Quanto custa o Treinamento?',
        sent_at: new Date().toISOString(),
        interaction: null,
        media: null,
      },
    ],
  });

  it('troca a espera pela resposta determinística do catálogo', () => {
    const decision = reply(PENDING_SUBJECT_WAITING_MESSAGES.pergunta, {
      chasing_pending_subject: true,
    });
    const result = validateSalesDecision(decision, pendingContext);
    expect(result.reply_parts).toHaveLength(1);
    expect(result.reply_parts[0]).toMatch(
      /^Treinamento custa R\$\s*150,00 por curso completo\. Posso fechar pra você\?$/u,
    );
    expect(result.proposed_action).toBe('REPLY_ONLY');
  });

  it('continua usando a espera quando o cliente cobra o assunto em espera', () => {
    const pack = context({
      open_pendencies: pendingContext.open_pendencies!,
      recent_messages: [
        {
          direction: 'INBOUND',
          body: 'E o meu pedido, como está?',
          sent_at: new Date().toISOString(),
          interaction: null,
          media: null,
        },
      ],
    });
    const result = validateSalesDecision(
      reply(PENDING_SUBJECT_WAITING_MESSAGES.pergunta, { chasing_pending_subject: true }),
      pack,
    );
    expect(result.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES.pergunta]);
  });
});

describe('condição aprovada na resposta não vira valor novo', () => {
  it('mantém o handoff para condição fora da política', () => {
    const pack = context({
      commercial_policy: {
        discount: { offered: true, maxPercentPix: 10 },
        installments: { offered: true, maxInstallments: 3, withInterest: false },
        deposit: { required: false, percent: null },
      },
    });
    const result = validateSalesDecision(reply('Faço em 12x sem juros.'), pack);
    expect(result.proposed_action).toBe('HANDOFF');
    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
  });
});
