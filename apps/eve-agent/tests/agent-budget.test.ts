import { describe, expect, it } from 'vitest';
import agent, { EVE_SESSION_BUDGET } from '../agent/agent.js';

describe('Eve turn budget', () => {
  it('runs without reasoning and caps the session at 2.000 output tokens and US$ 0,01', () => {
    // Fonte: docs/engineering/auditoria-custo-ia-20261203.md, "Por que cada
    // turno ficou mais caro" e "Fase 1", itens 1 e 2. O teto de saída tem folga
    // sobre os 1.312 tokens do maior turno normal da bateria do pet shop.
    expect(EVE_SESSION_BUDGET).toEqual({
      reasoning: 'none',
      maxOutputTokensPerSession: 2_000,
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
