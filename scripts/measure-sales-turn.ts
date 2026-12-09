import { readFile } from 'node:fs/promises';
import { loadClientEvalSuite } from '../apps/api/src/evals.js';
import { contextForEve } from '../apps/api/src/sales/eve.js';
import { salesDecisionOutputSchemaForEve } from '../apps/api/src/sales/openai.js';
import { buildSalesRoundContext } from '../apps/api/src/sales/round.js';
import {
  EVAL_CONTEXT_NOW,
  evalFixtureAgenda,
  evalScenarioSource,
} from '../apps/api/tests/eval-context-fixture.js';

/**
 * Mede o custo fixo de um turno real do Sales Brain na Eve: instrução
 * estática + output schema + Context Pack serializado.
 *
 * O pacote é o de uma conversa da Blessing com agenda, pendência aberta e oito
 * mensagens recentes — o pior caso do turno real. A serialização imita a Eve
 * 0.64.0 (`parseClientContextField` → `toClientContextMessage`): JSON compacto
 * precedido de `Client context:\n`. Rode com `pnpm measure:sales-turn`.
 */

const root = new URL('..', import.meta.url);
const instructionsUrl = new URL('../apps/eve-agent/agent/instructions.md', import.meta.url);
const blessingSuiteUrl = new URL(
  '../docs/clients/blessing-consultoria/CLIENT-EVALS.json',
  import.meta.url,
);

/** Conversa de treinamento da Blessing, oito mensagens, como no turno real. */
const recentMessages = [
  { direction: 'OUTBOUND' as const, body: 'Oi! Tudo bem? Como posso ajudar a sua empresa?' },
  { direction: 'INBOUND' as const, body: 'Oi! Vocês fazem treinamento para empresas?' },
  { direction: 'OUTBOUND' as const, body: 'Fazemos sim. É para a sua equipe?' },
  { direction: 'INBOUND' as const, body: 'É para uma transportadora com 12 funcionários' },
  {
    direction: 'OUTBOUND' as const,
    body: 'Boa. O Treinamento é feito com a equipe toda junta.',
  },
  { direction: 'INBOUND' as const, body: 'E como funciona no dia?' },
  {
    direction: 'OUTBOUND' as const,
    body: 'A gente monta um treinamento de 1 dia, com prática e material. Quer ver os horários?',
  },
  { direction: 'INBOUND' as const, body: 'Quero sim, queria o valor também' },
];

const CHARS_PER_TOKEN = 3.6;

function chars(value: unknown): number {
  return typeof value === 'string' ? value.length : JSON.stringify(value).length;
}

function rows(label: string, entries: Array<[string, number]>) {
  const total = entries.reduce((sum, [, value]) => sum + value, 0);
  console.log(`\n${label}`);
  for (const [name, value] of entries) {
    const share = total === 0 ? 0 : Math.round((value / total) * 100);
    console.log(
      `  ${name.padEnd(34)} ${String(value).padStart(7)} chars  ${String(share).padStart(3)}%`,
    );
  }
  console.log(`  ${'total'.padEnd(34)} ${String(total).padStart(7)} chars`);
  return total;
}

const instructions = await readFile(instructionsUrl, 'utf8');
const suite = await loadClientEvalSuite(blessingSuiteUrl);
const source = evalScenarioSource(suite, 'BL-001');
source.recentMessages = recentMessages.map((message, index) => ({
  ...message,
  sentAt: new Date(EVAL_CONTEXT_NOW.getTime() + index * 60_000),
}));
const agenda = evalFixtureAgenda(suite);
const context = await buildSalesRoundContext(source, {
  catalog: { kind: 'unrestricted' },
  ...(agenda ? { loadAgenda: async () => agenda } : {}),
  loadOpenPendencies: async () => [{ subject: 'orçamento', since: EVAL_CONTEXT_NOW }],
});
const schema = salesDecisionOutputSchemaForEve(context);
const schemaJson = JSON.stringify(schema);
const modelContext = contextForEve(context);
const contextJson = JSON.stringify(modelContext);
const fullContextJson = JSON.stringify(context);
const eveContextMessage = `Client context:\n${contextJson}`;

const instructionChars = chars(instructions);
const schemaChars = schemaJson.length;
const contextChars = contextJson.length;
const evePrefixChars = eveContextMessage.length - contextChars;

console.log(`Sales Brain turn — instrução + schema + Context Pack (${root.pathname})`);
console.log(`instructions.md: ${instructionChars} chars`);
console.log(`output schema:   ${schemaChars} chars`);
console.log(
  `Context Pack:    ${contextChars} chars (+${evePrefixChars} do prefixo da Eve; ${fullContextJson.length} sem o recorte do modelo)`,
);

const contextEntries: Array<[string, number]> = [
  ['motor_rules', chars(modelContext.motor_rules)],
  [
    'playbook.runtime_content',
    chars((modelContext.playbook as Record<string, unknown>).runtime_content),
  ],
  ['recent_messages', chars(modelContext.recent_messages)],
  ['agenda', chars(modelContext.agenda)],
  ['company_configuration', chars(modelContext.company_configuration)],
  ['assistant_profile', chars(modelContext.assistant_profile)],
  ['approved_catalog', chars(modelContext.approved_catalog)],
  ['open_pendencies', chars(modelContext.open_pendencies)],
  [
    'payment/contact/session/sources',
    chars({
      payment: modelContext.payment,
      contact: modelContext.contact,
      session: modelContext.session,
      approved_sources: modelContext.approved_sources,
    }),
  ],
  [
    'demais campos',
    chars({
      tenant: modelContext.tenant,
      entry_route: modelContext.entry_route,
      opportunity_summary: modelContext.opportunity_summary,
      contact_memory: modelContext.contact_memory,
      quote_state: modelContext.quote_state,
      approved_quote: modelContext.approved_quote,
      missing_required_fields: modelContext.missing_required_fields,
      crm_fields: modelContext.crm_fields,
      handoff_state: modelContext.handoff_state,
    }),
  ],
];
rows('Context Pack por seção', contextEntries);

const total = instructionChars + schemaChars + contextChars;
rows('Turno completo', [
  ['instructions.md', instructionChars],
  ['output schema', schemaChars],
  ['Context Pack', contextChars],
]);
console.log(
  `\nestimado (${CHARS_PER_TOKEN} chars/token): ${Math.round(total / CHARS_PER_TOKEN)} tokens`,
);
console.log(`alvo de 6.000 tokens com margem: até ${Math.round(6_000 * CHARS_PER_TOKEN)} chars`);
