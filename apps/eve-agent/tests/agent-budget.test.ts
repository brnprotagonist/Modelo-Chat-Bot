import { describe, expect, it } from 'vitest';
import agent, { EVE_SESSION_BUDGET } from '../agent/agent.js';

describe('Eve turn budget', () => {
  it('runs without reasoning and caps the session at 1.200 output tokens and US$ 0,01', () => {
    // Fonte: docs/engineering/auditoria-custo-ia-20261203.md, "Por que cada
    // turno ficou mais caro" e "Fase 1", itens 1 e 2.
    expect(EVE_SESSION_BUDGET).toEqual({
      reasoning: 'none',
      maxOutputTokensPerSession: 1_200,
      maxTokenCostUsdPerSession: 0.01,
    });
    expect(agent.reasoning).toBe(EVE_SESSION_BUDGET.reasoning);
    expect(agent.limits).toMatchObject({
      // A sessão é de um turno: nenhum segundo passo pago.
      maxInputTokensPerSession: 1,
      maxOutputTokensPerSession: EVE_SESSION_BUDGET.maxOutputTokensPerSession,
      maxTokenCostUsdPerSession: EVE_SESSION_BUDGET.maxTokenCostUsdPerSession,
    });
    expect(agent.defaultTools).toBe(false);
  });
});
