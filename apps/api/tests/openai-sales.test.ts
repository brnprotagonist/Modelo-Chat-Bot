import { describe, expect, it } from 'vitest';
import { salesDecisionSchemaForContext } from '../src/sales/openai.js';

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
  it('requires one or two short WhatsApp reply parts', () => {
    const schema = salesDecisionSchemaForContext({
      playbook: { version: '0.1-demo' },
      approved_sources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
    });

    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: [
          'A Pulso pode cuidar desse primeiro contato enquanto você tá ocupado',
          'Isso acontece mais durante o dia ou à noite?',
        ],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['um', 'dois', 'três'],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['x'.repeat(161)],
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
