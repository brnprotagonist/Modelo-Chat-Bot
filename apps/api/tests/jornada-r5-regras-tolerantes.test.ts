import { randomUUID } from 'node:crypto';
import type { ClaimedSalesJob } from '@pulso/database';
import { describe, expect, it } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  ACKNOWLEDGEMENT_REPLY,
  HANDOFF_CUSTOMER_MESSAGES,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { approvedQuoteReply } from '../src/sales/approved-quote-reply.js';

/**
 * Jornada real r5 de 11/12/2026, Blessing Consultoria (issues em
 * .orchestrator/20261211-regras-tolerantes): as travas do backend não comparam
 * com igualdade exata o que o modelo escreveu. Elas olham o que o cliente
 * escreveu e caem para o lado seguro só nas regras invioláveis.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const fullPgr = 'PGR (Programa de Gerenciamento de Riscos)';

const job = {
  id: randomUUID(),
  tenantId: 'a6300000-0000-4000-8000-000000005a1a',
  conversationId: randomUUID(),
  phoneNumberId: 'w-regras-tolerantes',
  latestExternalMessageId: 'wamid.regras-tolerantes.1',
  generation: 1,
} as unknown as ClaimedSalesJob;

function inbound(body: string, sentAt = new Date().toISOString()) {
  return { direction: 'INBOUND' as const, body, sent_at: sentAt, interaction: null, media: null };
}

function outbound(body: string) {
  return {
    direction: 'OUTBOUND' as const,
    body,
    sent_at: new Date().toISOString(),
    interaction: null,
    media: null,
  };
}

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: job.tenantId, name: 'Blessing Consultoria' },
    contact: { name: null, relationship: 'CLIENT', stage: 'Orçamento enviado' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento e PGR para empresas.' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [inbound('Só confirmando, quanto ficou o PGR mesmo?')],
    missing_required_fields: [],
    quote_state: { status: 'SENT' },
    approved_quote: {
      amountCents: 180_000,
      conditions: null,
      expiresAt: inSevenDays(),
      item: fullPgr.toLowerCase(),
      quantity: null,
    },
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  } as ContextPack;
}

/** O modelo propõe pedir um orçamento para o item, com a quantidade que ele completou. */
function quoteRequestDecision(item: string, quantity: string | null = '1'): SalesTurnDecision {
  return {
    reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
    intent: 'PEDIDO_ORCAMENTO',
    commercial_stage: 'Aguardando orçamento',
    contact_stage: 'Aguardando orçamento',
    temperature: 'QUENTE',
    signals: ['cliente pediu o valor do PGR'],
    classification_reason: 'O cliente repetiu a pergunta do valor do PGR.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar a aprovação do orçamento.',
    proposed_action: 'REQUEST_QUOTE',
    handoff: {
      requested: true,
      reason: 'Orçamento de algo fora do catálogo',
      reason_code: 'UNCATALOGUED_QUOTE',
    },
    quote_request: {
      item,
      quantity,
      measurements: null,
      photo_received: false,
      desired_date: null,
    },
    memory_updates: [],
    opportunity_updates: [],
  };
}

const repeatedQuote =
  /^O orçamento que te enviamos ficou em R\$\s1\.800,00\. Posso fechar pra você\?$/;

describe('orçamento enviado sem quantidade: o modelo não inventa a quantidade (evidência 1)', () => {
  it('repete o valor do PGR quando o cliente só confirma a pergunta e o modelo escreveu "1"', () => {
    const decision = validateSalesDecision(quoteRequestDecision(fullPgr, '1'), context());

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedQuote);
    expect(decision.handoff).toEqual({ requested: false, reason: null, reason_code: null });
    expect(decision.quote_request ?? null).toBeNull();
    expect(decision.contact_stage).toBe('Orçamento enviado');
    expect(handoffPendencyForDecision(decision, job)).toBeNull();
  });

  it('abre pedido novo quando o cliente escreve uma quantidade e o orçamento não tem nenhuma', () => {
    // O orçamento sem quantidade não cobre uma quantidade escrita pelo cliente.
    const decision = validateSalesDecision(
      quoteRequestDecision(fullPgr, '2'),
      context({
        recent_messages: [inbound('Preciso de 2 PGRs. Quanto fica?')],
      }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts.join(' ')).not.toContain('1.800,00');
  });

  it('ignora a quantidade que só o modelo escreveu, mesmo quando ela difere do orçamento', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision(fullPgr, '2'),
      context({
        approved_quote: {
          amountCents: 180_000,
          conditions: null,
          expiresAt: inSevenDays(),
          item: 'pgr',
          quantity: '1',
        },
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedQuote);
  });

  it('repete quando a quantidade que o cliente escreveu é a do orçamento', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision(fullPgr, '50'),
      context({
        recent_messages: [inbound('Só confirmando, o PGR para 50 funcionários ficou quanto?')],
        approved_quote: {
          amountCents: 180_000,
          conditions: null,
          expiresAt: inSevenDays(),
          item: 'pgr',
          quantity: '50',
        },
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedQuote);
  });

  it('abre pedido novo quando o cliente escreve outra quantidade ("2 PGRs")', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision(fullPgr, '2'),
      context({
        recent_messages: [inbound('Na verdade, preciso de 2 PGRs. Quanto fica?')],
        approved_quote: {
          amountCents: 180_000,
          conditions: null,
          expiresAt: inSevenDays(),
          item: 'pgr',
          quantity: '1',
        },
      }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts.join(' ')).not.toContain('1.800,00');
  });

  it('mantém o escopo mais amplo "PGR e PCMSO" como pedido novo (regra F3)', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision('PGR e PCMSO', '1'),
      context({ recent_messages: [inbound('Preciso de PGR e PCMSO. Quanto fica?')] }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts.join(' ')).not.toContain('1.800,00');
  });

  it('trata qualificadores diferentes como itens diferentes', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision('PGR (NR-35)'),
      context({
        recent_messages: [inbound('Quero o PGR NR-35, quanto fica?')],
        approved_quote: {
          amountCents: 180_000,
          conditions: null,
          expiresAt: inSevenDays(),
          item: 'PGR (NR-10)',
          quantity: null,
        },
      }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
  });
});

describe('qualificador entre parênteses não muda o escopo do orçamento', () => {
  it('repete o valor do orçamento "PGR (…)" para a pergunta que cita só "PGR"', () => {
    const quoteReply = approvedQuoteReply(context(), {
      text: 'Só confirmando, quanto ficou o PGR mesmo?',
      bare: false,
    });

    expect(quoteReply).toMatch(repeatedQuote);
  });

  it('não repete o valor para outro item citado na pergunta', () => {
    expect(
      approvedQuoteReply(context(), { text: 'E o PGR e o laudo, quanto?', bare: false }),
    ).toBeNull();
  });

  it('não repete o valor quando a pergunta muda a quantidade escrita pelo cliente', () => {
    const quoted = context({
      approved_quote: {
        amountCents: 180_000,
        conditions: null,
        expiresAt: inSevenDays(),
        item: fullPgr.toLowerCase(),
        quantity: '1',
      },
    });

    expect(
      approvedQuoteReply(quoted, { text: 'E o PGR para 2 PGRs, quanto fica?', bare: false }),
    ).toBeNull();
  });

  it('o fallback repete o valor enviado quando a decisão do modelo é recusada', () => {
    const fallback = rejectedDecisionFallback(
      context({
        recent_messages: [inbound('Só confirmando, quanto ficou o PGR mesmo?')],
      }),
    );

    expect(fallback.reply_parts.join(' ')).toMatch(repeatedQuote);
    expect(fallback.proposed_action).toBe('REPLY_ONLY');
  });
});

/** O modelo propõe Handoff de remarcação depois da resposta do dono pelo painel. */
function rescheduleHandoff(): SalesTurnDecision {
  return {
    reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON],
    intent: 'HUMAN_REVIEW',
    commercial_stage: 'HANDOFF',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['cliente confirmou a remarcação'],
    classification_reason: 'O cliente respondeu à remarcação combinada.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Responsável humano deve confirmar a remarcação.',
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason: 'Cliente quer remarcar ou cancelar depois do pagamento',
      reason_code: 'PAID_RESCHEDULE_OR_CANCEL',
    },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describe('reconhecimento da resposta do dono não abre outro Handoff (evidência 2)', () => {
  const ownerAnswer = 'Podemos remarcar para segunda, 14/12 às 09:00. Fica bom para você?';

  it('responde só um cumprimento curto a "Fica sim, obrigado!" e não repete a Pendência', () => {
    const decision = validateSalesDecision(
      rescheduleHandoff(),
      context({
        contact: { name: null, relationship: 'CLIENT', stage: 'Aguardando pagamento' },
        recent_messages: [
          inbound('Quero remarcar para outro dia, pode ser?'),
          outbound(ownerAnswer),
          inbound('Fica sim, obrigado!'),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts).toEqual([ACKNOWLEDGEMENT_REPLY]);
    expect(decision.handoff).toEqual({ requested: false, reason: null, reason_code: null });
    expect(decision.reply_parts.join(' ')).not.toMatch(/responsável|responsavel|pedido/i);
    expect(handoffPendencyForDecision(decision, job)).toBeNull();
  });

  it('descarta também a ação de agenda herdada do Handoff', () => {
    const decision = validateSalesDecision(
      {
        ...rescheduleHandoff(),
        agendaAction: {
          type: 'reschedule',
          catalogItemId: 'corte',
          slotStart: '2026-12-14T12:00:00.000Z',
        },
      },
      context({
        recent_messages: [
          inbound('Quero remarcar para outro dia, pode ser?'),
          outbound(ownerAnswer),
          inbound('Fica sim, obrigado!'),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.agendaAction ?? null).toBeNull();
  });

  it('continua levando ao dono quando o cliente pede a remarcação de verdade', () => {
    const decision = validateSalesDecision(
      rescheduleHandoff(),
      context({
        recent_messages: [inbound('Preciso remarcar para outro dia')],
      }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
    expect(handoffPendencyForDecision(decision, job)).toMatchObject({
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Cliente quer remarcar ou cancelar depois do pagamento',
    });
  });
});

describe('pedido em espera cobre o mesmo item escrito de outro jeito', () => {
  it('não abre segunda Pendência quando o item gravado é a abreviação do pedido', () => {
    const pendency = handoffPendencyForDecision(
      quoteRequestDecision(fullPgr, null),
      job,
      undefined,
      {
        quoteRequestOpened: true,
        quoteRequestItem: 'PGR',
      },
    );

    expect(pendency).toBeNull();
  });

  it('abre Pendência quando o pedido em espera é de outro item', () => {
    const pendency = handoffPendencyForDecision(
      quoteRequestDecision(fullPgr, null),
      job,
      undefined,
      {
        quoteRequestOpened: true,
        quoteRequestItem: 'PCMSO',
      },
    );

    expect(pendency).toMatchObject({ kind: 'HUMAN_REQUEST' });
  });
});
