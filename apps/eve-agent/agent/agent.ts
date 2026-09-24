import { defineAgent, defineDynamic } from 'eve';

export default defineAgent({
  defaultTools: false,
  model: defineDynamic({
    events: {
      'session.started': () => process.env.AI_GATEWAY_MODEL ?? 'deepseek/deepseek-v4.1-flash',
    },
  }),
  limits: {
    // Usage is reported after a completed model call. This lets the first call finish,
    // then prevents a second successful model call in our one-turn ephemeral session.
    maxInputTokensPerSession: 1,
  },
  experimental: {
    workflow: {
      retention: 0,
    },
  },
});
