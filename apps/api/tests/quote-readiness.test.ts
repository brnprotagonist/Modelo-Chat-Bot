import { describe, expect, it } from 'vitest';
import { shouldCreateQuoteRequest } from '../src/sales/worker.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';

const baseDecision: SalesTurnDecision = {
  reply_parts: ['Vou confirmar o valor com o responsável.'],
  intent: 'PEDIDO_ORCAMENTO',
  commercial_stage: 'Orçamento solicitado, aguardando prévia humana',
  temperature: 'QUENTE',
  signals: ['cliente pediu orçamento'],
  classification_reason: 'O cliente forneceu contexto suficiente para orçamento humano.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'cadeira' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Aguardar valor humano.',
  proposed_action: 'REQUEST_QUOTE',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

describe('quote readiness', () => {
  it('does not require a magic commercial-stage string once the model explicitly requests a quote', () => {
    expect(shouldCreateQuoteRequest(baseDecision)).toBe(true);
  });

  it('does not create a quote while required fields are still missing', () => {
    expect(
      shouldCreateQuoteRequest({ ...baseDecision, missing_required_fields: ['medidas'] }),
    ).toBe(false);
  });

  it('does not create a quote when the structured action is not REQUEST_QUOTE', () => {
    expect(shouldCreateQuoteRequest({ ...baseDecision, proposed_action: 'REPLY_ONLY' })).toBe(
      false,
    );
  });
});
