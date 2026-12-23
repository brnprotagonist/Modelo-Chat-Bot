import { defineAgent, defineDynamic } from 'eve';

/**
 * Teto econômico de cada sessão da Eve, que é efêmera: uma sessão por turno.
 *
 * Fonte: docs/engineering/auditoria-custo-ia-20261203.md, seções "Por que cada
 * turno ficou mais caro" e "Fase 1", itens 1 e 2. Sem raciocínio, uma decisão do
 * deepseek-v4.1-flash-1214 usa cerca de 810 tokens de saída na mediana e até
 * 1.312 num turno normal; o teto de 2.000 dá folga, e o turno custa no máximo
 * US$ 0,01. O runtime confere o uso antes de cada chamada ao modelo: a chamada
 * que cruza o teto termina e entrega a decisão, e nenhuma outra é paga. O teto de
 * saída não trunca a decisão nem estaciona um turno com decisão válida.
 */
export const EVE_SESSION_BUDGET = {
  reasoning: 'none',
  maxOutputTokensPerSession: 2_000,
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
