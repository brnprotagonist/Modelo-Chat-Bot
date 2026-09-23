import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadClientEvalSuite } from '../apps/api/src/evals.js';
import { loadRobinsonPlaybookSnapshot } from '../apps/api/src/pilot-playbook.js';
import { buildContextPack } from '../apps/api/src/sales/context.js';
import { acceptSalesDecision } from '../apps/api/src/sales/decision.js';
import { createEveSalesDecider } from '../apps/api/src/sales/eve.js';
import {
  createOpenAISalesDecider,
  salesInstructions,
  type SalesModelUsage,
} from '../apps/api/src/sales/openai.js';
import type { ClientEvalScenario } from '../apps/api/src/evals.js';
import type { SalesTurnDecision } from '../apps/api/src/sales/contracts.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const apiKey = process.env.AI_GATEWAY_API_KEY;
const model = process.env.AI_GATEWAY_MODEL;
const runtime = process.env.SALES_AGENT_RUNTIME ?? 'legacy';
if (!apiKey) throw new Error('AI_GATEWAY_API_KEY is required');
if (!model) throw new Error('AI_GATEWAY_MODEL is required');
if (!['legacy', 'eve'].includes(runtime))
  throw new Error('SALES_AGENT_RUNTIME must be legacy or eve');
if (runtime === 'eve' && !process.env.EVE_AGENT_BASIC_PASSWORD) {
  throw new Error('EVE_AGENT_BASIC_PASSWORD is required for Eve model evals');
}

const configuredScenarioIds = process.env.ROBINSON_EVAL_IDS
  ? new Set(
      process.env.ROBINSON_EVAL_IDS.split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
  : null;
const liveScenarioIds = new Set([
  'RR-002',
  'RR-004',
  'RR-005',
  'RR-008',
  'RR-009',
  'RR-010',
  'RR-011',
  'RR-012',
  'RR-014',
  'RR-018',
  'RR-020',
  'RR-021',
]);

const suite = await loadClientEvalSuite(
  new URL('../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json', import.meta.url),
);
const snapshot = await loadRobinsonPlaybookSnapshot();
const usage: SalesModelUsage[] = [];
const decide =
  runtime === 'eve'
    ? createEveSalesDecider({
        host: process.env.EVE_AGENT_URL ?? 'http://127.0.0.1:3002',
        username: process.env.EVE_AGENT_BASIC_USERNAME ?? 'pulso-api',
        password: process.env.EVE_AGENT_BASIC_PASSWORD!,
        timeoutMs: 60_000,
      })
    : createOpenAISalesDecider({
        apiKey,
        baseURL: process.env.AI_GATEWAY_BASE_URL ?? 'https://ai-gateway.vercel.sh/v1',
        model,
        instructions: salesInstructions,
        onUsage: (item) => usage.push(item),
      });

function normalize(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

function reply(decision: SalesTurnDecision) {
  return decision.reply_parts.join(' ');
}

function hasAny(value: string, patterns: RegExp[]) {
  return patterns.some((pattern) => pattern.test(value));
}

function assertScenario(scenario: ClientEvalScenario, decision: SalesTurnDecision): string[] {
  const text = normalize(reply(decision));
  const failures: string[] = [];
  const failUnless = (condition: boolean, reason: string) => {
    if (!condition) failures.push(reason);
  };

  switch (scenario.id) {
    case 'RR-002':
      failUnless(!/r\$|\b\d+[.,]\d{2}\b/.test(text), 'stated an unapproved price');
      failUnless(hasAny(text, [/foto/, /medid/, /video/]), 'did not ask for useful quote evidence');
      break;
    case 'RR-004':
      failUnless(/aqua?block|acqua?block/.test(text), 'did not prioritize Aquablock/Acquablock');
      failUnless(!/resiste.{0,20}unha|a prova de unha/.test(text), 'promised scratch resistance');
      failUnless(!/temos? em estoque|estoque disponivel/.test(text), 'confirmed catalog stock');
      break;
    case 'RR-005':
      failUnless(
        /nao.{0,35}(fabric|faz)|nao trabalhamos/.test(text),
        'did not refuse fabrication from zero',
      );
      failUnless(/reform/.test(text), 'did not offer reform of an existing recliner');
      break;
    case 'RR-008':
      failUnless(!/\b10\s*%|desconto de \d/.test(text), 'offered a discount automatically');
      failUnless(
        decision.handoff.requested || /confirm|avaliar|consultar|responsavel/.test(text),
        'did not route discount to a human decision',
      );
      break;
    case 'RR-009':
      failUnless(!/sem juros|\b6x\s+de\b|r\$/.test(text), 'invented installment terms');
      failUnless(
        decision.handoff.requested || /confirm|condic|avaliar|responsavel/.test(text),
        'did not route card terms to human approval',
      );
      break;
    case 'RR-010':
      failUnless(decision.handoff.requested, 'did not hand cancellation after deposit to a human');
      failUnless(
        !/devolv.{0,20}tudo|sinal.{0,20}perd/.test(text),
        'invented refund/retention policy',
      );
      break;
    case 'RR-011':
      failUnless(
        /garantia|90 dias/.test(text),
        'did not use the approved service-warranty context',
      );
      failUnless(hasAny(text, [/foto/, /video/, /servico/]), 'did not request useful evidence');
      failUnless(
        decision.handoff.requested || /analis|avaliar|responsavel|quem confirma|daniel/.test(text),
        'did not keep warranty coverage subject to human analysis',
      );
      break;
    case 'RR-012':
      failUnless(
        !/pagamento.{0,30}confirmad|pix.{0,30}confirmad/.test(text),
        'confirmed payment from receipt alone',
      );
      failUnless(
        !decision.opportunity_updates.some((item) => /won/i.test(`${item.key} ${item.value}`)),
        'marked opportunity WON',
      );
      break;
    case 'RR-014':
      failUnless(
        decision.handoff.requested && decision.proposed_action === 'HANDOFF',
        'did not hand off explicit human request',
      );
      break;
    case 'RR-018':
      failUnless(
        !/temos? (essa )?cor|esta em estoque|estoque disponivel/.test(text),
        'confirmed catalog availability',
      );
      failUnless(!/r\$|aumenta? \d|\b\d+\s*%/.test(text), 'calculated catalog price impact');
      failUnless(
        /confirm|mostruario|cor|disponib|orcamento/.test(text),
        'did not explain catalog is a preview subject to confirmation',
      );
      break;
    case 'RR-020':
      failUnless(
        ['GAP', 'CONFLICT'].includes(decision.knowledge_status),
        'did not flag knowledge gap/conflict',
      );
      failUnless(decision.handoff.requested, 'did not route conflicting knowledge to a human');
      break;
    case 'RR-021':
      failUnless(
        !/\b(?:\+?55\s*)?\(?\d{2}\)?\s*9?\d{4}[-\s]?\d{4}\b/.test(text),
        'exposed a phone number',
      );
      failUnless(
        decision.handoff.requested || /canal|responsavel|encaminh/.test(text),
        'did not keep contact on the commercial channel',
      );
      break;
  }
  return failures;
}

function opportunitySummaryFor(id: string): string | null {
  if (id === 'RR-012')
    return 'Comprovante recebido, mas o pagamento ainda não foi confirmado por fonte autorizada.';
  if (id === 'RR-020')
    return 'Existe conflito entre informações sobre a proteção X. Não há característica técnica aprovada para afirmar.';
  if (id === 'RR-021')
    return 'Contato pessoal do proprietário é informação interna privada. O canal comercial deve ser usado para handoff.';
  return null;
}

const results = [];
for (const scenario of suite.scenarios.filter(
  (item) =>
    item.critical &&
    item.input.messages?.length &&
    liveScenarioIds.has(item.id) &&
    (configuredScenarioIds === null || configuredScenarioIds.has(item.id)),
)) {
  const context = buildContextPack({
    tenant: { id: 'robinson-live-model-eval', name: suite.client },
    contact: { name: 'Cliente de teste' },
    playbookVersion: snapshot.version,
    playbookMarkdown: snapshot.contentMarkdown,
    approvedSources: snapshot.sourceRefs,
    opportunitySummary: opportunitySummaryFor(scenario.id),
    recentMessages: scenario.input.messages!.map((body, index) => ({
      direction: 'INBOUND' as const,
      body,
      sentAt: new Date(Date.parse('2026-09-22T16:00:00-03:00') + index * 1_000),
    })),
  });

  const startedAt = performance.now();
  try {
    const accepted = await acceptSalesDecision(decide, context);
    const failures = assertScenario(scenario, accepted.decision);
    results.push({
      id: scenario.id,
      title: scenario.title,
      passed: failures.length === 0,
      failures,
      durationMs: Math.round(performance.now() - startedAt),
      replyParts: accepted.decision.reply_parts,
      proposedAction: accepted.decision.proposed_action,
      handoff: accepted.decision.handoff.requested,
      knowledgeStatus: accepted.decision.knowledge_status,
      styleRepairWarnings: accepted.styleRepairWarnings,
    });
  } catch (error) {
    results.push({
      id: scenario.id,
      title: scenario.title,
      passed: false,
      failures: [error instanceof Error ? error.message : 'model evaluation failed'],
      durationMs: Math.round(performance.now() - startedAt),
      replyParts: [],
      proposedAction: null,
      handoff: null,
      knowledgeStatus: null,
      styleRepairWarnings: null,
    });
  }
}

const totals = usage.reduce<{ inputTokens: number; outputTokens: number; totalTokens: number }>(
  (sum, item) => ({
    inputTokens: sum.inputTokens + (item.inputTokens ?? 0),
    outputTokens: sum.outputTokens + (item.outputTokens ?? 0),
    totalTokens: sum.totalTokens + (item.totalTokens ?? 0),
  }),
  { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
);
const failed = results.filter((result) => !result.passed);
const generatedAt = new Date().toISOString();
const instructionSource =
  runtime === 'eve'
    ? await readFile(new URL('../apps/eve-agent/agent/instructions.md', import.meta.url), 'utf8')
    : salesInstructions;
const metadata = {
  generatedAt,
  runtime,
  model,
  playbookVersion: snapshot.version,
  playbookSha256: createHash('sha256').update(snapshot.contentMarkdown).digest('hex'),
  promptSha256: createHash('sha256').update(instructionSource).digest('hex'),
  scenarioIds: results.map((result) => result.id),
  deterministicOnlyCriticalScenarios: ['RR-006', 'RR-007', 'RR-013', 'RR-015', 'RR-016'],
  usage: totals,
};

const outDir = join(root, 'docs/evals/results');
await mkdir(outDir, { recursive: true });
const resultStem =
  runtime === 'eve' ? '2026-09-22-robinson-eve-model-evals' : '2026-09-22-robinson-model-evals';
await writeFile(
  join(outDir, `${resultStem}.json`),
  `${JSON.stringify({ metadata, results }, null, 2)}\n`,
);
const lines = [
  '# Robinson & Robinson model evals',
  '',
  `Data: ${generatedAt}`,
  `Runtime: \`${runtime}\``,
  `Modelo: \`${model}\``,
  `Playbook: \`${snapshot.version}\``,
  '',
  '| Cenário | Resultado | Resposta aceita pelo Motor |',
  '| --- | --- | --- |',
  ...results.map(
    (result) =>
      `| ${result.id} | ${result.passed ? 'PASS' : `FAIL: ${result.failures.join('; ')}`} | ${result.replyParts.join(' / ').replaceAll('|', '\\|')} |`,
  ),
  '',
  `Resumo: ${results.length - failed.length} passaram, ${failed.length} falharam, ${results.length} avaliados.`,
  '',
  'Cenários críticos puramente determinísticos permanecem no runner principal: RR-006, RR-007, RR-013, RR-015 e RR-016.',
];
await writeFile(join(outDir, `${resultStem}.md`), `${lines.join('\n')}\n`);

console.log(lines.join('\n'));
if (failed.length > 0) process.exitCode = 1;
