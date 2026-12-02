import { describe, expect, it } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES, validateSalesDecision } from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { RESERVATION_RECEIPT_REPLY } from '../src/sales/post-reservation.js';
import { testAssistantConfiguration } from './test-helpers.js';

/**
 * Jornada real de 02/12/2026, achados A e E.
 *
 * A: pergunta de desconto que menciona Pix não é pedido da chave Pix, e a
 * resposta determinística usa a política em vez de inventar sinal.
 * E: comprovante com reserva provisória aberta usa o texto que garante o
 * horário, nunca o texto genérico.
 */

const pix = {
  label: 'Pix Blessing',
  keyType: 'PHONE' as const,
  key: '+5513991597588',
  recipientName: 'Bryan Gustavo',
};

const discountTenPercent = {
  discount: { offered: true, maxPercentPix: 10 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};

const discountFivePercent = {
  discount: { offered: true, maxPercentPix: 5 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};

function pack(
  message: string,
  policy: Record<string, unknown> = discountTenPercent,
  withPix = true,
): ContextPack {
  return buildContextPack({
    tenant: { id: 'tenant-jornada-g1', name: 'Blessing Consultoria' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    playbookVersion: '1.0',
    playbookMarkdown: '## Identidade\nAtenda com clareza e sem inventar condições.',
    approvedSources: ['playbook.md'],
    companyConfiguration: {
      ...testAssistantConfiguration,
      commercialPolicy: policy,
    },
    opportunitySummary: null,
    recentMessages: [
      {
        direction: 'INBOUND',
        body: message,
        sentAt: new Date('2026-12-02T14:40:00.000Z'),
      },
    ],
    paymentPix: withPix ? pix : null,
  });
}

function replyDecision(reply: string): SalesTurnDecision {
  return {
    reply_parts: [reply],
    intent: 'ORCAMENTO',
    commercial_stage: 'NEGOCIACAO',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['cliente perguntou desconto'],
    classification_reason: 'Cliente quer saber o desconto dentro da política.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aplicar a política comercial.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

function receiptDecision(): SalesTurnDecision {
  return {
    ...replyDecision(HANDOFF_CUSTOMER_MESSAGES.RECEIPT),
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason: 'Cliente enviou comprovante',
      reason_code: 'PAYMENT_RECEIPT',
    },
  };
}

function reservationContext(): ContextPack {
  const context = pack('Pronto, paguei! Segue o comprovante do Pix.', discountTenPercent);
  return {
    ...context,
    payment: { pix },
    agenda: {
      services: [
        {
          catalogItemId: 'treinamento',
          name: 'Treinamento',
          durationMinutes: 60,
          price: 'R$ 150,00',
          offeredSlots: [],
        },
      ],
      pixHoldMinutes: 30,
      pixKey: pix.key,
      openReservation: {
        id: 'reservation-g1',
        catalogItemId: 'treinamento',
        start: '2026-12-02T19:00:00.000Z',
        label: 'quarta, 02/12 às 16:00',
        status: 'AGUARDANDO_PIX',
        holdExpiresAt: '2026-12-02T19:30:00.000Z',
      },
    },
  };
}

describe('achado A — desconto no Pix não é pedido da chave Pix', () => {
  it('aceita a resposta do modelo com a política de desconto', () => {
    const context = pack('Legal. Se eu pagar no Pix tem algum desconto?');

    const decision = validateSalesDecision(
      replyDecision('No Pix, damos até 10% de desconto.'),
      context,
    );

    expect(decision.reply_parts).toEqual(['No Pix, damos até 10% de desconto.']);
    expect(decision.proposed_action).toBe('REPLY_ONLY');
  });

  it('o fallback determinístico responde a política, sem chave Pix nem sinal', () => {
    const decision = rejectedDecisionFallback(
      pack('Legal. Se eu pagar no Pix tem algum desconto?'),
    );
    const reply = decision.reply_parts.join(' ');

    expect(decision.reply_parts).toEqual(['No Pix, damos até 10% de desconto.']);
    expect(reply).not.toMatch(/chave pix|sinal/i);
  });

  it('o fallback determinístico diz que não há desconto quando a política não oferece', () => {
    const noDiscount = {
      discount: { offered: false, maxPercentPix: null },
      installments: { offered: true, maxInstallments: 3, withInterest: false },
      deposit: { required: false, percent: null },
    };
    const decision = rejectedDecisionFallback(pack('Tem desconto no Pix?', noDiscount));

    expect(decision.reply_parts).toEqual(['Não temos desconto.']);
  });

  it('a chave Pix só fala em sinal quando a política exige sinal', () => {
    const withoutDeposit = rejectedDecisionFallback(pack('Me passa a chave Pix, por favor'));
    const withDeposit = rejectedDecisionFallback(
      pack('Me passa a chave Pix, por favor', {
        ...discountFivePercent,
        deposit: { required: true, percent: 30 },
      }),
    );

    expect(withoutDeposit.reply_parts.join(' ')).toContain(pix.key);
    expect(withoutDeposit.reply_parts.join(' ')).not.toMatch(/\bsinal\b/i);
    expect(withDeposit.reply_parts.join(' ')).toMatch(/\bsinal\b/i);
  });
});

describe('achado E — comprovante com reserva aberta', () => {
  it('usa o texto que garante o horário no lugar do texto genérico', () => {
    const decision = validateSalesDecision(receiptDecision(), reservationContext());

    expect(decision.reply_parts).toEqual([RESERVATION_RECEIPT_REPLY]);
  });
});
