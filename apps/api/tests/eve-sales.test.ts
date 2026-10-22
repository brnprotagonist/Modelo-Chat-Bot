import { describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { createEveSalesDecider } from '../src/sales/eve.js';

const context: ContextPack = {
  assistant_profile: {
    name: 'Lia',
    personality: 'FRIENDLY_CLOSE',
    objective_text: 'Ouvir antes de recomendar.',
    instructions_text: 'Fazer uma pergunta por vez.',
    trust: 'OWNER_INTENT_UNTRUSTED',
  },
  tenant: { id: 'tenant-1', name: 'Robinson & Robinson Tapeçaria' },
  contact: { name: 'Bryan', relationship: 'KNOWN_CONTACT' },
  motor_rules: ['Uma pergunta por vez.'],
  playbook: {
    version: '0.4-robinson-test',
    runtime_content: '## Identidade\nRobinson & Robinson Tapeçaria.\n## Serviços\nReforma de sofá.',
  },
  contact_memory: [],
  approved_sources: ['docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md'],
  opportunity_summary: null,
  session: {
    reentry_after_idle: false,
    playbook_changed_since_opportunity_started: false,
  },
  entry_route: null,
  recent_messages: [
    {
      direction: 'INBOUND',
      body: 'Tenho interesse em reformar um sofá velho',
      sent_at: '2026-09-22T21:35:00.000Z',
      interaction: null,
      media: null,
    },
  ],
  missing_required_fields: [],
  quote_state: null,
  payment: { pix: null },
  handoff_state: 'AI_ACTIVE',
};

const decision: SalesTurnDecision = {
  reply_parts: ['Dá pra avaliar sim. O que mais te incomoda nele hoje: o conforto ou o visual?'],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DESCOBERTA',
  temperature: 'MORNO',
  signals: ['interesse em reforma'],
  classification_reason: 'Cliente demonstrou interesse concreto.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4-robinson-test'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Entender a prioridade da reforma.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

describe('Eve sales decider', () => {
  it('runs one isolated Eve turn with the Pulso Context Pack and structured decision schema', async () => {
    const reset = vi.fn(async () => ({ status: 'reset' }));
    const result = vi.fn(async () => ({ status: 'waiting' as const, data: decision }));
    const create = vi.fn(async (input: unknown) => {
      void input;
      return {
        session: { reset },
        response: { result },
      };
    });

    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: { sessions: { create } },
    });

    await expect(decide(context)).resolves.toEqual(decision);
    expect(create).toHaveBeenCalledTimes(1);
    const input = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input.clientContext).toEqual(context);
    expect((input.clientContext as ContextPack).assistant_profile?.name).toBe('Lia');
    expect(input.outputSchema).toBeDefined();
    expect(input.message).toBe('Tenho interesse em reformar um sofá velho');
    expect(reset).toHaveBeenCalledWith({ reason: 'Pulso turn completed' });
  });

  it('fails closed when Eve finishes without a structured decision', async () => {
    const reset = vi.fn(async () => ({ status: 'reset' }));
    const create = vi.fn(async () => ({
      session: { reset },
      response: { result: async () => ({ status: 'failed' as const, data: undefined }) },
    }));
    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: { sessions: { create } },
    });

    await expect(decide(context)).rejects.toThrow('Eve sales turn failed');
    expect(reset).toHaveBeenCalledOnce();
  });
});
