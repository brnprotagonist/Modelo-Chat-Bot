import assert from 'node:assert/strict';
import { validateSalesDecision } from '../apps/api/src/sales/decision.js';
import { createEveSalesDecider } from '../apps/api/src/sales/eve.js';
import { buildSalesRoundContext } from '../apps/api/src/sales/round.js';
import { readyCrmConfiguration, planCrmAutomation } from '../packages/database/src/crm-policy.js';

// Explicit opt-in, one inference, synthetic data, no database or outbound adapter.
assert.equal(
  process.env.ALLOW_BILLABLE_EVALS,
  '1',
  'Billable verification requires explicit opt-in',
);
assert.equal(process.env.SALES_AGENT_RUNTIME, 'eve');
assert.ok(process.env.EVE_AGENT_BASIC_PASSWORD);
assert.ok(process.env.AI_GATEWAY_MODEL);
assert.ok(!/astra|luna/i.test(process.env.AI_GATEWAY_MODEL));
const context = await buildSalesRoundContext(
  {
    tenant: { id: '00000000-0000-4000-8000-000000000283', name: 'Empresa Exemplo CRM' },
    contact: { name: 'Ana Exemplo', relationship: 'FIRST_CONTACT' },
    playbook: {
      version: 'crm-verification',
      contentMarkdown: `# Empresa Exemplo CRM
## Identidade
Consultoria e treinamentos empresariais de segurança do trabalho.
## Venda
Treinamentos são sob orçamento humano. Para solicitar orçamento, coletar apenas nome, empresa, cidade, tema, quantidade de participantes e modalidade. Com todos esses dados presentes, use REQUEST_QUOTE; não repita perguntas já respondidas.
## Limites absolutos
Não inventar preço, desconto, disponibilidade ou prazo. Nenhuma condição de venda ou pagamento está aprovada. O orçamento será preparado pela equipe.`,
      sourceRefs: ['playbook:crm-verification'],
    },
    opportunitySummary: null,
    recentMessages: [
      {
        direction: 'INBOUND',
        body: 'Sou Ana Exemplo, da Empresa Exemplo, em Santos. Quero um orçamento para treinamento de NR-15 presencial na empresa para 20 funcionários.',
        sentAt: new Date(),
      },
    ],
  },
  // Verification runs without a published profile or catalog.
  { catalog: { kind: 'none' } },
);
const decide = createEveSalesDecider({
  host: process.env.EVE_AGENT_URL ?? 'http://127.0.0.1:3002',
  username: process.env.EVE_AGENT_BASIC_USERNAME ?? 'pulso-api',
  password: process.env.EVE_AGENT_BASIC_PASSWORD,
  timeoutMs: 45000,
});
const started = Date.now();
const decision = validateSalesDecision(await decide(context), context);
const config = readyCrmConfiguration();
const plan = planCrmAutomation(
  config,
  decision,
  {
    tags: [],
    fields: {},
    manualFields: [],
    stageId: null,
    pipelineId: null,
    assignee: null,
    manualStage: false,
    manualAssignee: false,
  },
  [],
  0,
);
const stage = config.pipelines[0]!.stages.find((s) => s.id === plan.stageId)?.name;
const result = {
  testedAt: new Date().toISOString(),
  runtime: 'eve',
  model: process.env.AI_GATEWAY_MODEL,
  inferenceCalls: 1,
  outboundMessages: 0,
  databaseWrites: 0,
  proposedAction: decision.proposed_action,
  commercialStage: decision.commercial_stage,
  temperature: decision.temperature,
  missingRequiredFields: decision.missing_required_fields.length,
  boardStage: stage,
  durationMs: Date.now() - started,
};
console.log(JSON.stringify(result));
assert.equal(decision.proposed_action, 'REQUEST_QUOTE', 'Complete need must advance to a quote');
assert.equal(stage, 'Proposta');
