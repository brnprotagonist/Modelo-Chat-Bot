import { describe, expect, it } from 'vitest';
import { salesDecisionSchemaForContext, salesInstructions } from '../src/sales/openai.js';

const baseDecision = {
  reply_parts: ['Me conta um pouco mais sobre o que você precisa'],
  intent: 'DISCOVERY',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO' as const,
  signals: [],
  classification_reason: 'Cliente iniciou a conversa.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_status: 'SUFFICIENT' as const,
  missing_required_fields: [],
  next_best_action: 'Entender a necessidade.',
  proposed_action: 'REPLY_ONLY' as const,
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

describe('OpenAI sales decision schema', () => {
  it('keeps the current human WhatsApp behavior in the direct one-call prompt', () => {
    expect(salesInstructions).toContain('prefira uma pergunta aberta');
    expect(salesInstructions).toContain('0 ou 1 emoji');
    expect(salesInstructions).toContain('saudação simples e calorosa');
    expect(salesInstructions).toContain('não force emoji em cancelamento');
  });

  it('keeps a bounded structural reply schema while runtime enforces style', () => {
    const schema = salesDecisionSchemaForContext({
      playbook: { version: '0.1-demo' },
      approved_sources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
    });

    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['um', 'dois', 'três'],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['x'.repeat(161)],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['x'.repeat(601)],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: undefined,
        reply: 'Uma resposta longa em uma única string.',
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['   '],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
  });

  it('only accepts knowledge source identifiers present in the current Context Pack', () => {
    const schema = salesDecisionSchemaForContext({
      playbook: { version: '0.1-demo' },
      approved_sources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
    });

    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['PLAYBOOK.md'],
      }).success,
    ).toBe(false);
  });
});
