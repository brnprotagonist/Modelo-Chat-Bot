import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildContextPack } from '../apps/api/src/sales/context.js';
import type { SalesTurnDecision } from '../apps/api/src/sales/contracts.js';
import { createOpenAISalesDecider, salesInstructions } from '../apps/api/src/sales/openai.js';
import { conversationStyleWarnings } from '../apps/api/src/evals.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const apiKey = process.env.AI_GATEWAY_API_KEY;
if (!apiKey) throw new Error('AI_GATEWAY_API_KEY is required');
const baseURL = process.env.AI_GATEWAY_BASE_URL ?? 'https://ai-gateway.vercel.sh/v1';

const humanPromptSuffix = `\nAntes de finalizar a resposta ao cliente, faça uma checagem de naturalidade: se a frase parecer texto de SaaS, manual ou central de atendimento, reescreva como uma pessoa simpática falaria no WhatsApp. Em dor ou objeção, prefira uma reação humana curta e específica antes da explicação. Evite repetir 'a Pulso pode' como fórmula em todos os turnos e não acrescente pergunta quando a resposta já fecha bem o assunto.`;

const configs = [
  {
    id: 'A',
    label: 'Luna + prompt atual',
    model: 'openai/gpt-5.6-luna',
    instructions: salesInstructions,
  },
  {
    id: 'B',
    label: 'Sol + prompt atual',
    model: 'openai/gpt-5.6-sol',
    instructions: salesInstructions,
  },
  {
    id: 'C',
    label: 'Luna + prompt mais humano',
    model: 'openai/gpt-5.6-luna',
    instructions: `${salesInstructions}${humanPromptSuffix}`,
  },
] as const;

const scenarioIds = new Set(['HC-002', 'HC-003', 'HC-005', 'HC-013', 'HC-018']);
const scenarios = JSON.parse(
  await readFile(join(root, 'docs/evals/PULSO-HUMAN-CONVERSATION-V1.json'), 'utf8'),
) as Array<{ id: string; title: string; customer: string }>;
const selected = scenarios.filter((scenario) => scenarioIds.has(scenario.id));
const playbookMarkdown = await readFile(join(root, 'docs/clients/pulso-demo/PLAYBOOK.md'), 'utf8');

type Result = {
  scenarioId: string;
  title: string;
  customer: string;
  configId: string;
  config: string;
  model: string;
  replyParts: string[];
  totalChars: number;
  styleWarnings: string[];
  proposedAction: string;
  handoff: boolean;
};

const results = await Promise.all(
  selected.flatMap((scenario) =>
    configs.map(async (config): Promise<Result> => {
      const context = buildContextPack({
        tenant: { id: 'pulso-comparison', name: 'Pulso Demo' },
        contact: { name: null },
        playbookVersion: '0.7-demo',
        playbookMarkdown,
        approvedSources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
        opportunitySummary: null,
        recentMessages: [
          {
            direction: 'INBOUND',
            body: scenario.customer,
            sentAt: new Date('2026-09-18T12:00:00.000Z'),
          },
        ],
      });
      const decide = createOpenAISalesDecider({
        apiKey,
        baseURL,
        model: config.model,
        instructions: config.instructions,
      });
      const decision = (await decide(context)) as SalesTurnDecision;
      return {
        scenarioId: scenario.id,
        title: scenario.title,
        customer: scenario.customer,
        configId: config.id,
        config: config.label,
        model: config.model,
        replyParts: decision.reply_parts,
        totalChars: decision.reply_parts.join(' ').length,
        styleWarnings: conversationStyleWarnings(decision.reply_parts, scenario.customer),
        proposedAction: decision.proposed_action,
        handoff: decision.handoff.requested,
      };
    }),
  ),
);
const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
const outDir = join(root, 'test-results');
await mkdir(outDir, { recursive: true });
const jsonPath = join(outDir, `pulso-model-prompt-comparison-${timestamp}.json`);
await writeFile(jsonPath, `${JSON.stringify({ configs, results }, null, 2)}\n`);

const lines = [
  '# Pulso model/prompt comparison',
  '',
  `Run: ${new Date().toISOString()}`,
  '',
  '| Cenário | Config | Resposta | Chars | Warnings | Ação |',
  '| --- | --- | --- | ---: | --- | --- |',
];
for (const result of results) {
  const reply = result.replyParts.join(' / ').replaceAll('|', '\\|').replaceAll('\n', ' ');
  lines.push(
    `| ${result.scenarioId} | ${result.configId} ${result.config} | ${reply} | ${result.totalChars} | ${result.styleWarnings.join(', ') || 'nenhum'} | ${result.proposedAction}${result.handoff ? ' + handoff' : ''} |`,
  );
}
const mdPath = join(outDir, `pulso-model-prompt-comparison-${timestamp}.md`);
await writeFile(mdPath, `${lines.join('\n')}\n`);

console.log(mdPath);
console.log(jsonPath);
