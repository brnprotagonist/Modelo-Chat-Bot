import { defineAgent, defineDynamic } from 'eve';

export default defineAgent({
  model: defineDynamic({
    events: {
      'session.started': () => process.env.AI_GATEWAY_MODEL ?? 'deepseek/deepseek-v4.1-flash',
    },
  }),
  experimental: {
    workflow: {
      retention: 0,
    },
  },
});
