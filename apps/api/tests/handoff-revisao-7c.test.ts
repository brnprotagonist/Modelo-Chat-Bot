import { describe, expect, it } from 'vitest';
import type { ClaimedSalesJob } from '@pulso/database';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';

/**
 * Revisão da rodada 7c: o Handoff pedido com texto ("true"), o motivo fechado
 * herdado do protótipo (`toString`) e o pedido de orçamento de outro item não
 * podem sumir sem Pendência.
 */

const job = {
  id: 'job-revisao-7c',
  tenantId: 'a6300000-0000-4000-8000-000000000783',
  conversationId: 'conversation-revisao-7c',
  phoneNumberId: 'w-revisao-7c',
  latestExternalMessageId: 'wamid.revisao.7c.1',
  generation: 1,
} as unknown as ClaimedSalesJob;

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: job.tenantId, name: 'Empresa Revisão' },
    contact: { name: null, relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento para equipes.' },
    contact_memory: [],
    approved_sources: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [],
    missing_required_fields: [],
    quote_state: null,
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

function decision(overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts: ['Claro, sigo por aqui.'],
    intent: 'ATENDIMENTO',
    commercial_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Cliente pediu para falar com uma pessoa.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Passar a conversa para uma pessoa.',
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason: 'Cliente pediu para falar com uma pessoa',
      reason_code: 'CUSTOMER_ASKED_PERSON',
    },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

describe('Handoff pedido como texto (revisão 7c)', () => {
  it('não normaliza "true" com motivo para um Handoff falso', () => {
    const accepted = validateSalesDecision(
      {
        ...decision(),
        proposed_action: 'REPLY_ONLY',
        handoff: {
          requested: 'true',
          reason: 'Cliente pediu para falar com uma pessoa',
          reason_code: 'CUSTOMER_ASKED_PERSON',
        },
      },
      context({
        recent_messages: [
          {
            direction: 'INBOUND',
            body: 'Quero falar com uma pessoa',
            sent_at: new Date(0).toISOString(),
            interaction: null,
            media: null,
          },
        ],
      }),
    );
    expect(accepted.proposed_action).toBe('HANDOFF');
    expect(accepted.handoff.requested).toBe(true);
    expect(accepted.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
  });
});

describe('motivo fechado herdado do protótipo (revisão 7c)', () => {
  it('não trata "toString" como motivo conhecido e abre a Pendência humana', () => {
    const pendency = handoffPendencyForDecision(
      decision({
        handoff: {
          requested: true,
          reason: 'Pedido fora da lista',
          reason_code: 'toString' as SalesTurnDecision['handoff']['reason_code'],
        },
      }),
      job,
    );
    expect(pendency).toMatchObject({
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Pedido fora da lista',
    });
  });
});

describe('pedido de orçamento de outro item (revisão 7c)', () => {
  function quoteDecision(item: string): SalesTurnDecision {
    return decision({
      reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
      handoff: {
        requested: true,
        reason: 'Orçamento de algo fora do catálogo',
        reason_code: 'UNCATALOGUED_QUOTE',
      },
      quote_request: {
        item,
        quantity: null,
        measurements: null,
        photo_received: false,
        desired_date: null,
      },
    });
  }

  it('não deixa um pedido pendente de outro item esconder o novo assunto', () => {
    const pendency = handoffPendencyForDecision(
      quoteDecision('laudo de insalubridade'),
      job,
      undefined,
      { quoteRequestOpened: true, quoteRequestItem: 'pgr' },
    );
    expect(pendency).toMatchObject({
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Orçamento de algo fora do catálogo',
    });
  });

  it('o pedido do mesmo item continua suprindo a Pendência redundante', () => {
    expect(
      handoffPendencyForDecision(quoteDecision('PGR (NR-35)'), job, undefined, {
        quoteRequestOpened: true,
        quoteRequestItem: 'pgr (nr-35)',
      }),
    ).toBeNull();
  });
});

describe('recusa de preço sem fonte leva as contagens para o log (revisão 7c)', () => {
  it('a decisão rejeitada expõe apenas contagens', () => {
    let error: unknown;
    try {
      validateSalesDecision(
        {
          ...decision(),
          proposed_action: 'REPLY_ONLY',
          handoff: { requested: false, reason: null, reason_code: null },
          reply_parts: ['O PGR fica 1.100 no total.'],
        },
        context(),
      );
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(RejectedDecisionError);
    const logFields = (error as RejectedDecisionError).logFields;
    expect(logFields).toMatchObject({ priceCheck: { unauthorized: 1, values: 1 } });
    expect(JSON.stringify(logFields)).not.toMatch(/1\.100|PGR/);
  });
});
