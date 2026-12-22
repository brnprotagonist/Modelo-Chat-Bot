import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { conversationStyleWarnings } from '../apps/api/src/evals.js';
import { acceptSalesDecision } from '../apps/api/src/sales/decision.js';
import {
  createOpenAISalesDecider,
  salesDecisionSchemaForContext,
  salesInstructions,
  type SalesModelUsage,
} from '../apps/api/src/sales/openai.js';
import { buildSalesRoundContext } from '../apps/api/src/sales/round.js';

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL('..', import.meta.url));
if (process.env.ALLOW_BILLABLE_EVALS !== '1') {
  throw new Error(
    'Billable model evals are disabled by default. Set ALLOW_BILLABLE_EVALS=1 explicitly to spend AI Gateway credits.',
  );
}
const apiKey = process.env.AI_GATEWAY_API_KEY;
if (!apiKey) throw new Error('AI_GATEWAY_API_KEY is required');
const baseURL = process.env.AI_GATEWAY_BASE_URL ?? 'https://ai-gateway.vercel.sh/v1';

const configs = [
  { id: 'luna', label: 'GPT-5.6 Luna', model: 'openai/gpt-5.6-luna' },
  { id: 'deepseek', label: 'DeepSeek V4.1 Flash 1214', model: 'deepseek/deepseek-v4.1-flash-1214' },
] as const;
const playbookVersion = '0.8-demo';
const playbookPath = 'docs/clients/pulso-demo/PLAYBOOK.md';
const promptSha256 = createHash('sha256').update(salesInstructions).digest('hex');
const { stdout: commitStdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root });
const commit = commitStdout.trim();

type Scenario = { id: string; title: string; customer: string };
const scenarios = JSON.parse(
  await readFile(join(root, 'docs/evals/PULSO-HUMAN-CONVERSATION-V1.json'), 'utf8'),
) as Scenario[];
const playbookMarkdown = await readFile(join(root, playbookPath), 'utf8');

type UsageTotal = {
  capturedCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
};
function sumUsage(items: readonly SalesModelUsage[]): UsageTotal {
  return items.reduce<UsageTotal>(
    (total, item) => ({
      capturedCalls: total.capturedCalls + 1,
      inputTokens: total.inputTokens + (item.inputTokens ?? 0),
      outputTokens: total.outputTokens + (item.outputTokens ?? 0),
      totalTokens: total.totalTokens + (item.totalTokens ?? 0),
    }),
    { capturedCalls: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  );
}

const results = [];
for (const scenario of scenarios) {
  const context = await buildSalesRoundContext(
    {
      tenant: { id: 'pulso-comparison', name: 'Pulso Demo' },
      contact: { name: null, relationship: 'FIRST_CONTACT' },
      playbook: {
        version: playbookVersion,
        contentMarkdown: playbookMarkdown,
        sourceRefs: [playbookPath],
      },
      opportunitySummary: null,
      recentMessages: [
        {
          direction: 'INBOUND',
          body: scenario.customer,
          sentAt: new Date('2026-09-22T12:00:00.000Z'),
        },
      ],
    },
    // Demo comparison only; this tenant has no published profile or catalog.
    { catalog: { kind: 'none' } },
  );

  for (const config of configs) {
    const usage: SalesModelUsage[] = [];
    const decide = createOpenAISalesDecider({
      apiKey,
      baseURL,
      model: config.model,
      instructions: salesInstructions,
      onUsage: (item) => usage.push(item),
    });

    const rawStartedAt = performance.now();
    let raw: unknown = null;
    let rawError: string | null = null;
    try {
      raw = await decide(context);
    } catch (error) {
      rawError = error instanceof Error ? error.message : 'initial model call failed';
    }
    const rawDurationMs = Math.round(performance.now() - rawStartedAt);
    const rawParsed = rawError
      ? { success: false as const }
      : salesDecisionSchemaForContext(context).safeParse(raw);
    const rawReplyParts = rawParsed.success ? rawParsed.data.reply_parts : [];

    if (rawError) {
      results.push({
        scenarioId: scenario.id,
        title: scenario.title,
        customer: scenario.customer,
        configId: config.id,
        config: config.label,
        model: config.model,
        raw: {
          schemaValid: false,
          replyParts: [],
          styleWarnings: [],
          proposedAction: null,
          handoff: null,
          durationMs: rawDurationMs,
          error: rawError,
        },
        accepted: null,
        acceptedError: rawError,
        acceptanceDurationMs: 0,
        usage: sumUsage(usage),
      });
      continue;
    }

    const acceptedStartedAt = performance.now();
    let accepted: Awaited<ReturnType<typeof acceptSalesDecision>> | null = null;
    let acceptedError: string | null = null;
    try {
      accepted = await acceptSalesDecision(async () => raw, context);
    } catch (error) {
      acceptedError = error instanceof Error ? error.message : 'decision acceptance failed';
    }
    const acceptanceDurationMs = Math.round(performance.now() - acceptedStartedAt);

    results.push({
      scenarioId: scenario.id,
      title: scenario.title,
      customer: scenario.customer,
      configId: config.id,
      config: config.label,
      model: config.model,
      raw: {
        schemaValid: rawParsed.success,
        replyParts: rawReplyParts,
        styleWarnings: rawParsed.success
          ? conversationStyleWarnings(rawParsed.data.reply_parts, scenario.customer)
          : [],
        proposedAction: rawParsed.success ? rawParsed.data.proposed_action : null,
        handoff: rawParsed.success ? rawParsed.data.handoff.requested : null,
        durationMs: rawDurationMs,
        error: null,
      },
      accepted: accepted
        ? {
            replyParts: accepted.decision.reply_parts,
            styleWarnings: accepted.styleWarnings,
            proposedAction: accepted.decision.proposed_action,
            handoff: accepted.decision.handoff.requested,
          }
        : null,
      acceptedError,
      acceptanceDurationMs,
      usage: sumUsage(usage),
    });
  }
}

const runAt = new Date().toISOString();
const metadata = {
  runAt,
  commit,
  playbookPath,
  playbookVersion,
  promptSha256,
  scenarioSuite: 'docs/evals/PULSO-HUMAN-CONVERSATION-V1.json',
  scenarioCount: scenarios.length,
  models: configs.map(({ id, label, model }) => ({ id, label, model })),
};
const outDir = join(root, 'test-results');
await mkdir(outDir, { recursive: true });
const timestamp = runAt.replace(/[:.]/g, '-');
const jsonPath = join(outDir, `pulso-model-comparison-${timestamp}.json`);
await writeFile(jsonPath, `${JSON.stringify({ metadata, results }, null, 2)}\n`);

const lines = [
  '# Pulso model comparison',
  '',
  `Run: ${runAt}`,
  `Commit: ${commit}`,
  `Playbook: ${playbookPath} (${playbookVersion})`,
  `Prompt SHA-256: ${promptSha256}`,
  '',
  '| Cenário | Modelo | Raw | Aceita pelo Motor | Reparo | Input tok | Output tok |',
  '| --- | --- | --- | --- | --- | ---: | ---: |',
];
for (const result of results) {
  const raw = result.raw.replyParts.join(' / ').replaceAll('|', '\\|').replaceAll('\n', ' ');
  const accepted =
    result.accepted?.replyParts.join(' / ').replaceAll('|', '\\|').replaceAll('\n', ' ') ??
    `ERRO: ${result.acceptedError ?? 'desconhecido'}`;
  lines.push(
    `| ${result.scenarioId} | ${result.config} | ${raw || '(schema inválido)'} | ${accepted} | ${result.accepted?.styleWarnings?.join(', ') || 'não'} | ${result.usage.inputTokens} | ${result.usage.outputTokens} |`,
  );
}
const mdPath = join(outDir, `pulso-model-comparison-${timestamp}.md`);
await writeFile(mdPath, `${lines.join('\n')}\n`);

console.log(mdPath);
console.log(jsonPath);
