import { readFile } from 'node:fs/promises';
import { simulateAssistant } from '../apps/api/src/assistant-simulation.js';
import { parseSalesProviderEnv, useAgenticSalesRuntime } from '../apps/api/src/config/env.js';
import { createEveSalesDecider } from '../apps/api/src/sales/eve.js';
import { createOpenAISalesDecider } from '../apps/api/src/sales/openai.js';
import { validateSalesDecision } from '../apps/api/src/sales/decision.js';

// One explicit paid turn, synthetic history, no database or external sender.
const env = parseSalesProviderEnv();
const agentic = useAgenticSalesRuntime(env.SALES_AGENT_RUNTIME, env.ALLOW_AGENTIC_SALES_RUNTIME);
const decide = agentic
  ? createEveSalesDecider({
      host: env.EVE_AGENT_URL,
      username: env.EVE_AGENT_BASIC_USERNAME,
      password: env.EVE_AGENT_BASIC_PASSWORD!,
    })
  : createOpenAISalesDecider({
      apiKey: env.AI_GATEWAY_API_KEY,
      baseURL: env.AI_GATEWAY_BASE_URL,
      model: env.AI_GATEWAY_MODEL,
    });
let calls = 0;
let action: string | undefined;
let contextualFacts = false;
try {
  const reply = await simulateAssistant({
    tenant: { id: '00000000-0000-4000-8000-000000000028', name: 'Empresa sintética' },
    draft: {
      assistantName: 'Lia',
      personality: 'PROFESSIONAL_DIRECT',
      objectiveText: 'Entender a necessidade e levar para orçamento humano.',
      revision: 1,
    },
    playbook: {
      version: 'synthetic-context-smoke',
      contentMarkdown: await readFile(
        new URL('../docs/clients/pulso-demo/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
      sourceRefs: [],
    },
    messages: [
      {
        role: 'user',
        content:
          'Trabalho com consultoria de segurança do trabalho e treinamentos nas empresas. Quero otimizar o atendimento.',
      },
      { role: 'assistant', content: 'O que mais toma seu tempo no atendimento?' },
      {
        role: 'user',
        content:
          'Os clientes me procuram para dar treinamentos nas empresas deles. Conversar com interessados que não fecham me tira muito tempo. Gostaria de uma solução, quanto fica o serviço?',
      },
      { role: 'assistant', content: 'Quantos clientes você atende por mês?' },
      { role: 'user', content: 'Cerca de 50 clientes por mês' },
    ],
    decider: {
      model: env.AI_GATEWAY_MODEL,
      decide: async (context) => {
        calls++;
        // Mesmo caminho do worker: normaliza e valida estrito depois.
        const raw = await decide(context);
        const decision = validateSalesDecision(raw, context);
        action = decision.proposed_action;
        const facts = JSON.stringify([...decision.facts_learned, ...decision.opportunity_updates]);
        contextualFacts =
          /treinamento|seguran[çc]a/i.test(facts) &&
          /tempo|conversa|qualifica/i.test(facts) &&
          /50/.test(facts);
        // Devolve a decisão já normalizada: o `acceptSalesDecision` do simulador
        // valida de novo, mas sem repetir os logs de normalização/preenchimento.
        return decision;
      },
    },
  });
  if (
    calls !== 1 ||
    !['HANDOFF', 'REQUEST_QUOTE'].includes(action ?? '') ||
    !contextualFacts ||
    reply.some((part) => part.includes('?'))
  )
    throw new Error('contextual_quote_assertion_failed');
  console.log(
    JSON.stringify({
      status: 'passed',
      calls,
      runtime: agentic ? 'eve' : 'direct',
      model: env.AI_GATEWAY_MODEL,
      action,
      contextualFacts,
      noRepeatedDiscovery: true,
      externalSend: false,
      reply,
    }),
  );
} catch {
  console.error(JSON.stringify({ status: 'failed', calls, action, contextualFacts }));
  process.exitCode = 1;
}
