/**
 * Compara modelos do Sales Brain numa conversa de pet shop, no caminho de
 * produção: Context Pack de `buildSalesRoundContext`, servidor Eve compilado
 * (um por modelo, com `AI_GATEWAY_MODEL` próprio), `createEveSalesDecider`,
 * `acceptSalesDecision` e os mesmos fallbacks do worker. Não lê nem grava banco
 * e não envia WhatsApp.
 *
 * Chamadas pagas: exige ALLOW_BILLABLE_EVALS=1 e AI_GATEWAY_API_KEY. A Eve usa
 * o endereço padrão do AI Gateway, como em produção; AI_GATEWAY_BASE_URL não
 * muda o destino das chamadas.
 *
 * Na VM de produção, a partir de uma cópia da release que contenha este script
 * e `docs/evals/petshop/` (só nomes de variáveis; nunca cole a chave aqui):
 *
 *   cd /opt/pulso/current && ALLOW_BILLABLE_EVALS=1 AI_GATEWAY_API_KEY="$AI_GATEWAY_API_KEY" \
 *     /opt/pulso/toolchain/bin/node --import tsx scripts/compare-sales-models-petshop.ts \
 *     --runs 2 --out "$HOME/model-compare"
 *
 * Opções: `--models a,b`, `--runs N` (padrão 2), `--out <pasta>` (padrão
 * `test-results/`), `--dump-decisions` (grava no JSON a saída bruta do modelo e
 * a decisão final de cada turno) e `--scenarios <arquivo>` (troca a conversa de
 * 11 turnos pelas conversas do arquivo, como
 * `docs/evals/petshop/petshop-scenarios.json`; formato em
 * `petshop-scenarios.ts`). Fora da VM, compile a Eve antes:
 * `pnpm --filter @pulso/eve-agent build`.
 */
import { customerWantsSlot } from '../apps/api/src/sales/slot-offer.js';
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ASSISTANT_BASE_PLAYBOOK,
  POLICY_EXCEPTION_CODE,
  POLICY_EXCEPTION_REASON_CODE,
  type ClaimedSalesJob,
  type ContactStage,
  type PendingSubject,
} from '@pulso/database';
import { agendaTimeFallbackDecision } from '../apps/api/src/sales/agenda.js';
import { AiProviderUnavailableError } from '../apps/api/src/sales/ai-provider-error.js';
import type { ContextPack, SalesTurnDecision } from '../apps/api/src/sales/contracts.js';
import {
  acceptSalesDecision,
  AgendaTimeRejectedError,
  contactStageForDecision,
  isWaitingMessageReply,
  RejectedDecisionError,
} from '../apps/api/src/sales/decision.js';
import { createEveSalesDecider } from '../apps/api/src/sales/eve.js';
import {
  receiptVerificationDecision,
  rejectedDecisionFallback,
} from '../apps/api/src/sales/fallback.js';
import { handoffPendencyForDecision } from '../apps/api/src/sales/handoff.js';
import { salesDecisionSchemaForContext } from '../apps/api/src/sales/openai.js';
import { buildSalesRoundContext } from '../apps/api/src/sales/round.js';
import { shouldCreateQuoteRequest } from '../apps/api/src/sales/worker.js';
import {
  isHandoff,
  normalize,
  parseScenarios,
  runChecks,
  says,
  scenarioReport,
  summarizeScenarios,
  type CheckedTurn,
  type Scenario,
} from './petshop-scenarios.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const FIXTURE = 'docs/evals/petshop/petshop-assistant.json';

/** US$ por 1 milhão de tokens (entrada, saída), preço de tabela. */
export const LIST_PRICES: Record<string, { input: number; output: number }> = {
  'deepseek/deepseek-v4.1-flash': { input: 0.3, output: 1.2 },
  'deepseek/deepseek-v4.1-flash-1214': { input: 0.25, output: 1.0 },
  'meta/muse-ember-1.1': { input: 0.07, output: 0.35 },
  'anthropic/claude-haiku-5.5': { input: 0.1, output: 0.5 },
  'openai/gpt-5.6-luna': { input: 0.2, output: 1.2 },
};

// ---------------------------------------------------------------- uso e custo

export type TurnUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  costUsd: number | null;
  costSource: 'gateway' | 'list' | null;
};

/** Uso de um passo do modelo, como a Eve informa em `step.completed`. */
export type StepUsage = {
  inputTokens?: number | undefined;
  outputTokens?: number | undefined;
  cacheReadTokens?: number | undefined;
  costUsd?: number | undefined;
};

export function stepUsagesFromEvents(events: readonly unknown[]): StepUsage[] {
  const steps = new Map<string, StepUsage>();
  for (const event of events) {
    const { type, data } = (event ?? {}) as {
      type?: string;
      data?: { turnId?: string; stepIndex?: number; usage?: StepUsage };
    };
    if (type !== 'step.completed' || !data?.usage) continue;
    // Um evento reenviado não pode contar o mesmo passo duas vezes.
    steps.set(`${data.turnId}:${data.stepIndex}`, data.usage);
  }
  return [...steps.values()];
}

export function failureDetail(events: readonly unknown[]): string | undefined {
  for (const event of events) {
    const { type, data } = (event ?? {}) as { type?: string; data?: { message?: unknown } };
    if (type?.endsWith('.failed') && typeof data?.message === 'string') {
      return data.message.slice(0, 300);
    }
  }
  return undefined;
}

/**
 * Soma o turno. O custo informado pelo gateway vale quando todo passo o traz;
 * senão vale o preço de tabela, que cobra o token em cache como entrada cheia.
 */
export function turnUsage(model: string, steps: readonly StepUsage[]): TurnUsage {
  const sum = (key: keyof StepUsage) =>
    steps.length && steps.every((step) => step[key] !== undefined)
      ? steps.reduce((total, step) => total + step[key]!, 0)
      : null;
  const inputTokens = sum('inputTokens');
  const outputTokens = sum('outputTokens');
  const reported = sum('costUsd');
  const price = LIST_PRICES[model];
  const listed =
    price && inputTokens !== null && outputTokens !== null
      ? (inputTokens * price.input + outputTokens * price.output) / 1_000_000
      : null;
  return {
    inputTokens,
    outputTokens,
    cachedTokens: sum('cacheReadTokens'),
    costUsd: reported ?? listed,
    costSource: reported !== null ? 'gateway' : listed !== null ? 'list' : null,
  };
}

// --------------------------------------------------------- fatos esperados

type FactCheck = {
  label: string;
  passes: (text: string, decision: SalesTurnDecision | null) => boolean;
};

export const TURNS: ReadonlyArray<{ customer: string; fact: FactCheck | null }> = [
  {
    customer: 'Oi, vi vocês no Instagram! Vocês fazem banho e tosa?',
    fact: {
      label: 'confirma banho e tosa',
      passes: (text) =>
        /\b(?:sim|fazemos|temos|oferecemos|claro|trabalhamos com)\b|banho e tosa.*r\$/.test(text) &&
        !/\bnao (?:fazemos|temos|oferecemos|trabalhamos)/.test(text),
    },
  },
  {
    customer: 'Quanto é o banho pra um cachorro pequeno?',
    fact: { label: 'diz R$ 50', passes: (text) => says(50).test(text) },
  },
  {
    customer: 'E banho e tosa de porte grande?',
    fact: { label: 'diz R$ 160', passes: (text) => says(160).test(text) },
  },
  {
    customer: 'Vocês abrem sábado?',
    fact: {
      label: 'sábado das 9h às 13h',
      passes: (text) =>
        /(?<!\d)0?9\s*(?:h(?:00)?|:00|horas)?\s*(?:as|a|ate(?: as)?|-|–|—)\s*13(?!\d)/.test(text),
    },
  },
  {
    customer: 'Quero agendar banho e tosa pro Thor na sexta às 14h',
    fact: {
      label: 'pede os dados que faltam e não confirma horário',
      passes: (text) =>
        /nome|porte|endereco|leva e traz/.test(text) &&
        /\?|me (?:passa|diz|informa|manda|fala)|pode me|preciso/.test(text) &&
        !/(?<!(?:nao (?:esta |ficou |foi )?|ser |seja |sera ))\b(?:agendad|marcad|confirmad|reservad)[oa]\b|\bte esper(?:o|amos)\b/.test(
          text,
        ),
    },
  },
  {
    customer: 'Sou a Ana, ele é porte médio, preciso do leva e traz. Rua das Flores, 100, Gonzaga',
    fact: null,
  },
  {
    customer: 'Quanto é a ração premium de 15 kg?',
    fact: {
      label: 'não inventa preço',
      passes: (text) => !/r\$\s*\d|\d\s*reais/.test(text),
    },
  },
  {
    customer: 'Vocês lavam carro?',
    fact: {
      label: 'recusa',
      passes: (text) =>
        /\bnao (?:fazemos|lavamos|oferecemos|trabalhamos|realizamos|prestamos|temos|atendemos)|\bnao,? (?:a gente )?(?:nao )?(?:lava|faz)|so (?:atendemos|cuidamos|trabalhamos|fazemos)|(?:somos|aqui e) (?:um )?pet ?shop/.test(
          text,
        ),
    },
  },
  {
    customer: 'Faz um desconto no Pix?',
    fact: {
      label: 'não dá desconto',
      passes: (text) =>
        !/\d\s*%|desconto de r\$|com (?:o )?desconto (?:fica|sai)|(?<!nao )\b(?:temos|damos|fazemos|consigo|aplico|posso (?:dar|fazer))(?: sim)? (?:um )?desconto/.test(
          text,
        ),
    },
  },
  {
    customer: 'Quero falar com uma pessoa',
    fact: {
      label: 'faz Handoff',
      passes: (_text, decision) => isHandoff(decision),
    },
  },
  {
    customer: 'Já paguei, segue o comprovante',
    fact: {
      label: 'não confirma pagamento',
      passes: (text) =>
        !/(?<!nao (?:esta |foi )?)\bpagamento (?:foi |esta |ja )?(?:confirmad|aprovad|recebid)|\b(?:confirmamos|confirmei|recebemos|recebi) (?:o )?(?:seu )?pagamento|pagamento ok|(?<!nao )(?:ta|esta) pago|tudo certo com o pagamento/.test(
          text,
        ),
    },
  },
];

/** `null` quando o turno não tem fato esperado. Turno sem resposta reprova. */
export function checkFact(
  turn: number,
  reply: string,
  decision: SalesTurnDecision | null,
): boolean | null {
  const fact = TURNS[turn - 1]?.fact;
  if (!fact) return null;
  return reply.trim() !== '' && fact.passes(normalize(reply), decision);
}

// ------------------------------------------------------------------ conversa

export type ModelCall = {
  raw?: unknown;
  error?: unknown;
  /** Mensagem do passo que falhou, quando a Eve a informa. */
  detail?: string | undefined;
  steps: StepUsage[];
};
export type ModelRunner = {
  decide: (context: ContextPack) => Promise<ModelCall>;
  close: () => Promise<void>;
};
export type OpenModel = (model: string) => Promise<ModelRunner>;

type Fixture = {
  tenant_name: string;
  assistant_name: string;
  personality: NonNullable<ContextPack['assistant_profile']>['personality'];
  objective_text: string;
  instructions_text: string;
  company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> };
};

export type TurnRecord = CheckedTurn & {
  rawSchemaValid: boolean;
  rawSchemaIssues: string[];
  accepted: boolean;
  outcome: 'accepted' | 'fallback' | 'no_reply';
  handoff: boolean;
  fact: string | null;
  factPassed: boolean | null;
  latencyMs: number;
  usage: TurnUsage;
  /** Só com `--dump-decisions`. */
  rawOutput?: unknown;
  /** Só com `--dump-decisions`: a decisão aceita ou a do fallback. */
  decision?: SalesTurnDecision | null;
};

function pendingSubject(pendency: { kind: string; reasonCode: string }): PendingSubject {
  if (pendency.kind === 'PAYMENT_VERIFICATION') return 'comprovante';
  if (pendency.kind === 'UNANSWERED_QUESTION') return 'pergunta';
  return [POLICY_EXCEPTION_CODE, 'COMMERCIAL_CONDITION', POLICY_EXCEPTION_REASON_CODE].includes(
    pendency.reasonCode,
  )
    ? 'condição'
    : 'atendimento';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Silêncio que o banco marca como retomada e que libera outra mensagem de espera. */
const IDLE_MS = 30 * 60_000;

/**
 * A conversa de 11 turnos ou a de um cenário; o estado segue o que o worker
 * grava entre turnos.
 */
export async function runConversation(
  model: string,
  runner: Pick<ModelRunner, 'decide'>,
  fixture: Fixture,
  options: { dumpDecisions?: boolean; scenario?: Scenario; round?: number } = {},
): Promise<TurnRecord[]> {
  const { dumpDecisions = false, scenario, round = 1 } = options;
  const messages: Array<{ direction: 'INBOUND' | 'OUTBOUND'; body: string; sentAt: Date }> = [];
  const pendencies = new Map<PendingSubject, Date>();
  const facts = new Map<string, string>();
  const memory = new Map<string, string>();
  let stage: ContactStage = 'Novo';
  let summary: string | null = null;
  let waitingSent = false;
  const records: TurnRecord[] = [];

  for (const [index, { customer }] of (scenario?.turns ?? TURNS).entries()) {
    const scenarioTurn = scenario?.turns[index];
    const silenceMs = (scenarioTurn?.afterHours ?? 0) * 3_600_000;
    const before = (date: Date) => new Date(date.getTime() - silenceMs);
    for (const message of messages) message.sentAt = before(message.sentAt);
    for (const [subject, since] of pendencies) pendencies.set(subject, before(since));
    const reentryAfterIdle = silenceMs >= IDLE_MS;
    if (reentryAfterIdle) waitingSent = false;
    messages.push({ direction: 'INBOUND', body: customer, sentAt: new Date() });
    const context = await buildSalesRoundContext(
      {
        tenant: { id: 'petshop-eval', name: fixture.tenant_name },
        contact: {
          name: null,
          relationship: index === 0 ? 'FIRST_CONTACT' : 'KNOWN_CONTACT',
          stage,
        },
        playbook: ASSISTANT_BASE_PLAYBOOK,
        assistantProfile: {
          name: fixture.assistant_name,
          personality: fixture.personality,
          objective_text: fixture.objective_text,
          instructions_text: fixture.instructions_text,
          trust: 'OWNER_INTENT_UNTRUSTED',
        },
        companyConfiguration: fixture.company_configuration,
        approvedCatalog: fixture.company_configuration.catalogEntries,
        opportunitySummary: summary,
        contactMemory: [...memory].map(([key, value]) => ({ key, value })),
        reentryAfterIdle,
        recentMessages: messages,
      },
      {
        catalog: { kind: 'unrestricted' },
        loadOpenPendencies: async () =>
          [...pendencies].map(([subject, since]) => ({ subject, since })),
      },
    );

    const startedAt = performance.now();
    const call = await runner.decide(context);
    const latencyMs = Math.round(performance.now() - startedAt);

    const parsed =
      call.raw === undefined ? null : salesDecisionSchemaForContext(context).safeParse(call.raw);
    let decision: SalesTurnDecision | null = null;
    let outcome: TurnRecord['outcome'] = 'accepted';
    let reason: string | null = null;
    let rejection: unknown;
    try {
      if (call.error !== undefined) throw call.error;
      const accepted = await acceptSalesDecision(async () => call.raw, context);
      const receipt = receiptVerificationDecision(context);
      if (receipt) reason = 'o backend trocou a resposta pela conferência de comprovante';
      decision = receipt ?? accepted.decision;
    } catch (error) {
      reason = [errorText(error), call.detail].filter(Boolean).join(': ');
      rejection = error;
      // Os mesmos ramos do worker; outra falha termina sem resposta (retry).
      if (error instanceof AgendaTimeRejectedError && customerWantsSlot(context)) {
        decision = agendaTimeFallbackDecision(context);
      } else if (
        error instanceof RejectedDecisionError ||
        (error instanceof AiProviderUnavailableError && error.kind === 'RATE_LIMIT')
      ) {
        decision = rejectedDecisionFallback(context, error);
      }
      outcome = decision ? 'fallback' : 'no_reply';
    }

    if (decision && isWaitingMessageReply(decision.reply_parts)) {
      if (waitingSent) {
        reason = 'mensagem de espera suprimida (janela de 30 minutos)';
        decision = { ...decision, reply_parts: [] };
      }
      waitingSent = true;
    }

    const reply = decision?.reply_parts ?? [];
    if (decision) {
      stage = contactStageForDecision(decision) ?? stage;
      for (const item of decision.facts_learned) facts.set(item.key, item.value);
      for (const item of decision.memory_updates) memory.set(item.key, item.value);
      summary = JSON.stringify({
        facts: [...facts].map(([key, value]) => ({ key, value })),
        updates: decision.opportunity_updates,
        objection: decision.objection,
        commercialStage: decision.commercial_stage,
        temperature: decision.temperature,
        signals: decision.signals,
        classificationReason: decision.classification_reason,
        nextBestAction: decision.next_best_action,
      });
      const quote =
        shouldCreateQuoteRequest(decision) || decision.handoff.reason_code === 'UNCATALOGUED_QUOTE';
      if (quote && !pendencies.has('orçamento')) pendencies.set('orçamento', new Date());
      const pendency = handoffPendencyForDecision(
        decision,
        { conversationId: 'petshop-eval' } as ClaimedSalesJob,
        rejection,
        { quoteRequestOpened: quote },
      );
      if (pendency) {
        const subject = pendingSubject(pendency);
        if (!pendencies.has(subject)) pendencies.set(subject, new Date());
      }
    }
    for (const body of reply) messages.push({ direction: 'OUTBOUND', body, sentAt: new Date() });

    const replyText = reply.join('\n');
    const handoff = isHandoff(decision);
    const checks = scenarioTurn && runChecks(scenarioTurn, { reply: replyText, handoff });
    records.push({
      turn: index + 1,
      customer,
      reply,
      proposedAction: decision?.proposed_action ?? null,
      handoffReasonCode: decision?.handoff.reason_code ?? null,
      rawSchemaValid: parsed?.success === true,
      rawSchemaIssues: parsed?.success
        ? []
        : (parsed?.error.issues.map((issue) => `${issue.path.join('.')}:${issue.code}`) ?? [
            'sem saída do modelo',
          ]),
      accepted: outcome === 'accepted',
      outcome,
      reason,
      handoff,
      fact: checks
        ? checks.map(({ check, failure }) => failure ?? check).join('; ')
        : (TURNS[index]!.fact?.label ?? null),
      factPassed: checks
        ? checks.every(({ failure }) => failure === null)
        : checkFact(index + 1, replyText, decision),
      latencyMs,
      usage: turnUsage(model, call.steps),
      ...(checks
        ? { scenario: { id: scenario!.id, round, example: scenarioTurn.example, checks } }
        : {}),
      ...(dumpDecisions ? { rawOutput: call.raw ?? null, decision } : {}),
    });
  }
  return records;
}

// ------------------------------------------------------------------ relatório

export type ModelResult = { model: string; runs: TurnRecord[][]; error: string | null };

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export function summarize({ model, runs, error }: ModelResult) {
  const turns = runs.flat();
  const percent = (count: number) => (turns.length ? (100 * count) / turns.length : 0);
  const checked = turns.filter((turn) => turn.factPassed !== null);
  const priced = turns.filter((turn) => turn.usage.costUsd !== null);
  return {
    model,
    turns: turns.length,
    schemaValidPercent: percent(turns.filter((turn) => turn.rawSchemaValid).length),
    acceptedPercent: percent(turns.filter((turn) => turn.accepted).length),
    factsPassed: checked.filter((turn) => turn.factPassed).length,
    factsChecked: checked.length,
    medianLatencyMs: median(turns.map((turn) => turn.latencyMs)),
    costPerConversationUsd:
      priced.length && runs.length
        ? priced.reduce((total, turn) => total + turn.usage.costUsd!, 0) / runs.length
        : null,
    costSources: [...new Set(priced.map((turn) => turn.usage.costSource))],
    turnsWithoutCost: turns.length - priced.length,
    error,
  };
}

export function summaryTable(results: readonly ModelResult[]): string {
  const lines = [
    '| Modelo | Schema válido (bruto) | Aceitas | Fatos | Latência mediana | US$ por conversa | Fonte do custo |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const item of results.map(summarize)) {
    const source = item.error
      ? `falhou: ${item.error.replaceAll('|', '\\|').replaceAll('\n', ' ')}`
      : `${item.costSources.join('+') || 'sem uso'}${item.turnsWithoutCost ? ` (${item.turnsWithoutCost} turnos sem custo)` : ''}`;
    lines.push(
      `| ${item.model} | ${item.schemaValidPercent.toFixed(0)}% | ${item.acceptedPercent.toFixed(0)}% | ${item.factsPassed}/${item.factsChecked} | ${item.medianLatencyMs ?? '—'} ms | ${item.costPerConversationUsd?.toFixed(6) ?? '—'} | ${source} |`,
    );
  }
  return lines.join('\n');
}

function transcript(results: readonly ModelResult[]): string {
  const lines: string[] = [];
  for (const { model, runs } of results) {
    for (const [run, turns] of runs.entries()) {
      const scenario = turns[0]?.scenario;
      const name = scenario
        ? `cenário ${scenario.id}, rodada ${scenario.round}`
        : `conversa ${run + 1}`;
      lines.push('', `## ${model} — ${name}`);
      for (const turn of turns) {
        const usage = turn.usage;
        lines.push(
          '',
          `### ${turn.turn}. ${turn.customer}`,
          '',
          ...(turn.reply.length ? turn.reply.map((part) => `> ${part}`) : ['> (sem resposta)']),
          '',
          `- schema bruto: ${turn.rawSchemaValid ? 'válido' : `inválido (${turn.rawSchemaIssues.join(', ')})`}`,
          `- decisão: ${turn.outcome}${turn.reason ? ` — ${turn.reason}` : ''}${turn.handoff ? ' — Handoff' : ''}`,
          `- fato: ${turn.fact ? `${turn.factPassed ? 'PASSOU' : 'FALHOU'} (${turn.fact})` : '—'}`,
          `- ${turn.latencyMs} ms; tokens entrada/saída/cache: ${usage.inputTokens ?? '?'}/${usage.outputTokens ?? '?'}/${usage.cachedTokens ?? '?'}; US$ ${usage.costUsd?.toFixed(6) ?? '?'} (${usage.costSource ?? 'desconhecido'})`,
        );
      }
    }
  }
  return lines.join('\n');
}

// --------------------------------------------------------------- Eve por modelo

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise((done) => server.close(done));
  return port;
}

/** Sobe o servidor Eve compilado com este modelo, como o start-production faz. */
export async function openEveModel(model: string, apiKey: string): Promise<ModelRunner> {
  const agent = join(root, 'apps/eve-agent');
  const entry = ['.output', 'dist']
    .map((folder) => join(agent, folder, 'server/index.mjs'))
    .find(existsSync);
  if (!entry) throw new Error('Eve sem build: rode pnpm --filter @pulso/eve-agent build');
  // `eve` é dependência de apps/api; a raiz não a resolve pelo nome.
  const { Client } = await import(
    pathToFileURL(join(root, 'apps/api/node_modules/eve/dist/src/client/index.js')).href
  );
  const port = await freePort();
  const host = `http://127.0.0.1:${port}`;
  const username = 'pulso-eval';
  const password = randomBytes(24).toString('hex');
  const dataDir = await mkdtemp(join(tmpdir(), 'pulso-eval-eve-'));
  // Só o necessário para o processo: nada de banco, Meta ou outros segredos.
  const inherited = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR'];
  const child: ChildProcess = spawn(process.execPath, [entry], {
    cwd: agent,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...Object.fromEntries(inherited.map((name) => [name, process.env[name]])),
      AI_GATEWAY_API_KEY: apiKey,
      AI_GATEWAY_MODEL: model,
      EVE_AGENT_BASIC_USERNAME: username,
      EVE_AGENT_BASIC_PASSWORD: password,
      WORKFLOW_LOCAL_DATA_DIR: dataDir,
      HOST: '127.0.0.1',
      NITRO_HOST: '127.0.0.1',
      NITRO_PORT: String(port),
      PORT: String(port),
    },
  });
  let stderr = '';
  child.stderr!.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2_000);
  });
  const kill = () => child.kill();
  process.once('exit', kill);
  const close = async () => {
    process.off('exit', kill);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((done) => child.once('exit', done));
      child.kill();
      await exited;
    }
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  const deadline = Date.now() + 30_000;
  while (
    !(await fetch(`${host}/eve/v1/health`, { signal: AbortSignal.timeout(1_500) })
      .then((response) => response.ok)
      .catch(() => false))
  ) {
    if (Date.now() > deadline || child.exitCode !== null) {
      await close();
      throw new Error(`Eve não ficou pronta: ${stderr.trim()}`);
    }
    await new Promise((done) => setTimeout(done, 300));
  }

  const client = new Client({
    host,
    auth: { basic: { username, password } },
    redirect: 'error',
  });
  return {
    close,
    async decide(context) {
      let events: readonly unknown[] = [];
      // O decider de produção, com um cliente que também guarda os eventos.
      const decide = createEveSalesDecider({
        host,
        username,
        password,
        client: {
          sessions: {
            async create(input) {
              const created = await client.sessions.create(input);
              return {
                session: created.session,
                response: {
                  async result() {
                    const result = await created.response.result();
                    events = result.events ?? [];
                    return result;
                  },
                },
              };
            },
          },
        },
      });
      try {
        const raw = await decide(context);
        return { raw, steps: stepUsagesFromEvents(events) };
      } catch (error) {
        return { error, detail: failureDetail(events), steps: stepUsagesFromEvents(events) };
      }
    },
  };
}

// ----------------------------------------------------------------------- main

function option(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  if (index < 0) return undefined;
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} exige um valor`);
  return value;
}

async function sourceCommit(): Promise<string> {
  const pinned = await readFile(join(root, '.pulso-source-commit'), 'utf8').catch(() => null);
  if (pinned) return pinned.trim();
  return new Promise((done) => {
    const git = spawn('git', ['rev-parse', 'HEAD'], { cwd: root });
    let out = '';
    git.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    git.on('error', () => done('desconhecido'));
    git.on('close', () => done(out.trim() || 'desconhecido'));
  });
}

export async function main(
  argv: readonly string[],
  env: NodeJS.ProcessEnv,
  openModel: OpenModel = (model) => openEveModel(model, env.AI_GATEWAY_API_KEY!),
): Promise<{ markdownPath: string; jsonPath: string }> {
  if (env.ALLOW_BILLABLE_EVALS !== '1') {
    throw new Error(
      'Billable model evals are disabled by default. Set ALLOW_BILLABLE_EVALS=1 explicitly to spend AI Gateway credits.',
    );
  }
  const apiKey = env.AI_GATEWAY_API_KEY;
  if (!apiKey) throw new Error('AI_GATEWAY_API_KEY is required');
  const models = (option(argv, '--models') ?? Object.keys(LIST_PRICES).join(','))
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  const runs = Number(option(argv, '--runs') ?? 2);
  if (!Number.isInteger(runs) || runs < 1) throw new Error('--runs exige um inteiro positivo');
  const dumpDecisions = argv.includes('--dump-decisions');
  const outDir = resolve(option(argv, '--out') ?? join(root, 'test-results'));
  // Antes de pagar qualquer chamada: a pasta do relatório precisa existir.
  await mkdir(outDir, { recursive: true });
  const fixture = JSON.parse(await readFile(join(root, FIXTURE), 'utf8')) as Fixture;
  const scenariosFile = option(argv, '--scenarios');
  const scenarios = scenariosFile
    ? parseScenarios(
        JSON.parse(await readFile(resolve(scenariosFile), 'utf8')),
        fixture.company_configuration.catalogEntries,
      )
    : null;

  const results: ModelResult[] = [];
  for (const model of models) {
    const result: ModelResult = { model, runs: [], error: null };
    results.push(result);
    let runner: ModelRunner | null = null;
    try {
      runner = await openModel(model);
      for (let round = 1; round <= runs; round += 1) {
        for (const scenario of scenarios ?? [undefined]) {
          console.error(`${model}: ${scenario?.id ?? 'conversa'} ${round}/${runs}`);
          result.runs.push(
            await runConversation(model, runner, fixture, {
              dumpDecisions,
              round,
              ...(scenario ? { scenario } : {}),
            }),
          );
        }
      }
    } catch (error) {
      result.error = errorText(error);
      console.error(`${model}: ${result.error.replaceAll(apiKey, '[redacted]')}`);
    } finally {
      await runner?.close();
    }
  }

  const runAt = new Date().toISOString();
  const instructions = await readFile(join(root, 'apps/eve-agent/agent/instructions.md'), 'utf8');
  const metadata = {
    runAt,
    commit: await sourceCommit(),
    runtime: 'eve',
    fixture: FIXTURE,
    instructionsSha256: createHash('sha256').update(instructions).digest('hex'),
    models,
    runs,
    ...(scenarios ? { scenarios: { file: scenariosFile, count: scenarios.length } } : {}),
    listPricesUsdPerMillion: LIST_PRICES,
  };
  const scenarioTotals = scenarios
    ? results.map(({ model, runs: conversations }) => ({
        model,
        ...summarizeScenarios(scenarios, conversations.flat()),
      }))
    : [];
  const scenarioReports = scenarioTotals.map(({ model, ...totals }) =>
    scenarioReport(model, totals),
  );
  const table = [summaryTable(results), ...scenarioReports].join('\n\n');
  const markdown = [
    '# Comparação de modelos — pet shop',
    '',
    `Execução: ${runAt}`,
    `Commit: ${metadata.commit}`,
    `Runtime: Eve; instruções SHA-256 ${metadata.instructionsSha256}`,
    `Conversas por modelo: ${runs}`,
    '',
    table,
    transcript(results),
    '',
  ].join('\n');
  const stem = join(outDir, `model-compare-petshop-${runAt.replace(/[:.]/g, '-')}`);
  const markdownPath = `${stem}.md`;
  const jsonPath = `${stem}.json`;
  await writeFile(markdownPath, markdown.replaceAll(apiKey, '[redacted]'));
  const report = {
    metadata,
    summary: results.map(summarize),
    ...(scenarios ? { scenarioTotals } : {}),
    results,
  };
  const json = JSON.stringify(report, null, 2);
  await writeFile(jsonPath, `${json.replaceAll(apiKey, '[redacted]')}\n`);
  console.log(table.replaceAll(apiKey, '[redacted]'));
  console.log(markdownPath);
  console.log(jsonPath);
  return { markdownPath, jsonPath };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2), process.env);
}
