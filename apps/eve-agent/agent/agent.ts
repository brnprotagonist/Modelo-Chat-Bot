import { defineAgent, defineDynamic } from 'eve';

/**
 * Teto econômico de cada sessão da Eve, que é efêmera: uma sessão por turno.
 *
 * Fonte: docs/engineering/auditoria-custo-ia-20261203.md, seções "Por que cada
 * turno ficou mais caro" e "Fase 1", itens 1 e 2. Sem raciocínio, a saída fica
 * perto de 1.200 tokens e o turno custa no máximo US$ 0,01. O runtime confere o
 * uso antes de cada chamada ao modelo: a chamada que cruza o teto termina e
 * nenhuma outra é paga, então um turno anormal para sozinho em vez de encadear
 * inferências.
 */
export const EVE_SESSION_BUDGET = {
  reasoning: 'none',
  maxOutputTokensPerSession: 1_200,
  maxTokenCostUsdPerSession: 0.01,
} as const;

export default defineAgent({
  defaultTools: false,
  model: defineDynamic({
    events: {
      'session.started': () => process.env.AI_GATEWAY_MODEL ?? 'deepseek/deepseek-v4.1-flash-1214',
    },
  }),
  reasoning: EVE_SESSION_BUDGET.reasoning,
  limits: {
    // Usage is reported after a completed model call. This lets the first call finish,
    // then prevents a second successful model call in our one-turn ephemeral session.
    maxInputTokensPerSession: 1,
    maxOutputTokensPerSession: EVE_SESSION_BUDGET.maxOutputTokensPerSession,
    maxTokenCostUsdPerSession: EVE_SESSION_BUDGET.maxTokenCostUsdPerSession,
  },
  experimental: {
    workflow: {
      retention: 0,
    },
  },
});
