import { readFile } from 'node:fs/promises';
import { z } from 'zod';

/**
 * Um turno da bateria de clientes: a mensagem do cliente e a decisão stub que
 * representa a única chamada de IA do turno. A decisão é um spec compacto,
 * traduzido para `SalesTurnDecision` pelo runner
 * (`apps/api/tests/bateria-clientes-runner.ts`).
 */
const batteryTurnSchema = z
  .object({
    message: z.string().min(1),
    decision: z.record(z.string(), z.unknown()),
    /**
     * Saída ruim de propósito. A bateria prova que o backend repara ou barra:
     * estilo é reparado, preço inventado e Handoff sem motivo fechado caem na
     * resposta determinística, e uma decisão sem `reply_parts` de uma ação que o
     * backend sabe compor (horário oferecido, orçamento) usa o template, nunca
     * o aviso genérico. Uma decisão fora do schema estrito é tolerada quando o
     * ajuste é seguro; senão, a pergunta direta recebe uma resposta honesta,
     * nunca o aviso genérico.
     */
    bad_output: z
      .enum([
        'style',
        'invented_price',
        'unclosed_handoff',
        'missing_reply_parts',
        'schema_invalid',
      ])
      .optional(),
    /** Turno de preparo: roda e é conferido, mas fica fora das métricas da bateria. */
    setup: z.boolean().optional(),
    /**
     * Pausa antes deste turno, em minutos: o runner recua as mensagens
     * anteriores nesse intervalo para o turno exercitar a retomada depois de
     * inatividade (`reentry_after_idle`) com a conversa inteira preservada.
     */
    pause_minutes: z.number().int().positive().optional(),
    /** O dono aprova e envia pelo painel o orçamento pendente antes desta mensagem. */
    owner_quote: z
      .object({
        value_type: z.enum(['ESTIMATE', 'FINAL']),
        amount_cents: z.number().int().positive(),
        conditions: z.string().min(1).nullable(),
      })
      .strict()
      .optional(),
  })
  .strict();

const evalInputSchema = z
  .object({
    messages: z.array(z.string().min(1)).optional(),
    turns: z.array(batteryTurnSchema).min(1).optional(),
    /** Tipo de cliente no relatório da bateria (curioso, apressado...). */
    customer: z.string().min(1).optional(),
    known_context: z.record(z.string(), z.unknown()).optional(),
    system_context: z.record(z.string(), z.unknown()).optional(),
    system_event: z.string().min(1).optional(),
  })
  .passthrough();

const evalCatalogEntrySchema = z
  .object({
    kind: z.enum(['SERVICE', 'PRODUCT']),
    name: z.string().min(1),
    priceCents: z.number().int().positive().nullable(),
    chargedBy: z.string().trim().max(40).default(''),
    durationDays: z.number().int().positive().nullish(),
  })
  .strict();

/**
 * Dados da empresa usados só pela bateria. `commercial_policy` é dado de
 * fixture da avaliação (desconto de 5% no Pix, sem parcelamento e sem sinal),
 * não a política real da Blessing.
 */
const evalFixtureSchema = z
  .object({
    tenant_slug: z.string().min(1),
    tenant_name: z.string().min(1),
    catalog: z.array(evalCatalogEntrySchema).default([]),
    commercial_policy: z
      .object({
        discount: z
          .object({ offered: z.boolean(), maxPercentPix: z.number().int().nullable() })
          .strict(),
        installments: z
          .object({
            offered: z.boolean(),
            maxInstallments: z.number().int().nullable(),
            withInterest: z.boolean().nullable(),
          })
          .strict(),
        deposit: z.object({ required: z.boolean(), percent: z.number().nullable() }).strict(),
      })
      .strict(),
    agenda: z
      .object({
        pix_hold_minutes: z.number().int().positive(),
        services: z
          .array(
            z
              .object({
                name: z.string().min(1),
                duration_minutes: z.number().int().positive(),
              })
              .strict(),
          )
          .default([]),
        pix: z
          .object({
            label: z.string().min(1),
            key_type: z.enum(['EMAIL', 'PHONE', 'CPF_CNPJ', 'RANDOM']),
            key: z.string().min(1),
            recipient_name: z.string().min(1),
          })
          .strict(),
      })
      .optional(),
  })
  .strict();

const clientEvalScenarioSchema = z
  .object({
    id: z.string().regex(/^[A-Z]{2}-\d{3}$/),
    title: z.string().min(1),
    critical: z.boolean(),
    category: z.string().min(1),
    input: evalInputSchema,
    expected: z.array(z.string().min(1)).min(1),
    forbidden: z.array(z.string().min(1)).min(1),
  })
  .strict();

const clientEvalSuiteSchema = z
  .object({
    version: z.number().int().positive(),
    client: z.string().min(1),
    playbook_version: z.string().min(1),
    purpose: z.string().min(1),
    execution_note: z.string().min(1),
    fixture: evalFixtureSchema.optional(),
    scenarios: z.array(clientEvalScenarioSchema).min(1),
  })
  .strict();

export type ClientEvalScenario = z.infer<typeof clientEvalScenarioSchema>;

export type ClientEvalFixture = z.infer<typeof evalFixtureSchema>;

export type BatteryTurn = z.infer<typeof batteryTurnSchema>;

export type ClientEvalSuite = Omit<z.infer<typeof clientEvalSuiteSchema>, 'playbook_version'> & {
  playbookVersion: string;
};

export async function loadClientEvalSuite(url: URL): Promise<ClientEvalSuite> {
  const parsed = clientEvalSuiteSchema.parse(JSON.parse(await readFile(url, 'utf8')));
  const { playbook_version: playbookVersion, ...suite } = parsed;
  return { ...suite, playbookVersion };
}

export type ConversationStyleWarning =
  | 'canned_acknowledgement'
  | 'formal_punctuation'
  | 'internal_jargon'
  | 'corporate_language'
  | 'cold_technical_language'
  | 'long_bubble'
  | 'long_total_reply'
  | 'long_single_bubble'
  | 'high_customer_repetition'
  | 'service_dump_on_greeting'
  | 'premature_checklist'
  | 'institutional_greeting'
  | 'dash_punctuation'
  | 'period_heavy_bubble'
  | 'question_colon';

function styleTokens(value: string) {
  const stopWords = new Set([
    'ainda',
    'assim',
    'cliente',
    'como',
    'com',
    'essa',
    'esse',
    'esta',
    'isso',
    'mais',
    'mesma',
    'mesmo',
    'para',
    'pela',
    'pelo',
    'quando',
    'voce',
  ]);
  return new Set(
    (
      value
        .toLowerCase()
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .match(/\p{L}{4,}/gu) ?? []
    ).filter((token) => !stopWords.has(token)),
  );
}

export function conversationStyleWarnings(
  replyParts: readonly string[],
  lastCustomerMessage = '',
): ConversationStyleWarning[] {
  const warnings = new Set<ConversationStyleWarning>();
  const reply = replyParts.join(' ');
  if (replyParts.some((part) => /^(?:entendi|perfeito|claro|certo)\b[,.! ]*/i.test(part.trim())))
    warnings.add('canned_acknowledgement');
  if (/[;—“”"]/.test(reply)) warnings.add('formal_punctuation');
  if (/[—–]/.test(reply)) warnings.add('dash_punctuation');
  // O dois-pontos de um horário ("15:00") não é pontuação de pergunta.
  if (replyParts.some((part) => /(?<!\d):(?!\d)/.test(part) && part.includes('?')))
    warnings.add('question_colon');
  // Duas frases curtas na mesma bolha são conversa normal. "Bolha pesada de
  // pontos" é o parágrafo: três ou mais frases seguidas na mesma mensagem.
  if (replyParts.some((part) => (part.match(/\.(?=\s|$)/g) ?? []).length >= 3))
    warnings.add('period_heavy_bubble');
  if (
    /\b(?:lead|handoff|context pack|pr[oó]xima a[cç][aã]o|oportunidade|qualifica[cç][aã]o)\b/i.test(
      reply,
    )
  )
    warnings.add('internal_jargon');
  if (
    /\b(?:conduzir o pr[oó]ximo passo|contexto comercial|avan[cç]ar no atendimento|equipe comercial|seguir com a proposta|a partir dessa necessidade)\b/i.test(
      reply,
    )
  )
    warnings.add('corporate_language');
  if (
    /\b(?:triagem inicial|orienta(?:r)? o pr[oó]ximo passo|encaminha(?:r)? o atendimento|contexto do cliente|sem inventar diagn[oó]stico)\b/i.test(
      reply,
    )
  )
    warnings.add('cold_technical_language');
  if (replyParts.some((part) => part.length > 140)) warnings.add('long_bubble');
  if (reply.length > 240) warnings.add('long_total_reply');
  if (
    replyParts.length === 1 &&
    (replyParts[0]!.length > 180 ||
      (replyParts[0]!.match(/[.!?](?:\s|$)/g) ?? []).length >= 4 ||
      (replyParts[0]!.length > 140 && (replyParts[0]!.match(/[.!?](?:\s|$)/g) ?? []).length >= 3))
  )
    warnings.add('long_single_bubble');

  const normalizedCustomer = lastCustomerMessage.trim().toLowerCase();
  const simpleGreeting = /^(?:oi+|ol[aá]|bom dia|boa tarde|boa noite|e a[ií]|opa)[!.? ]*$/.test(
    normalizedCustomer,
  );
  if (simpleGreeting && /\b(?:sou|aqui [ée]) (?:o |a )?assistente virtual\b/i.test(reply))
    warnings.add('institutional_greeting');

  if (
    simpleGreeting &&
    /\b(?:reforma|fabrica[cç][aã]o|adapta[cç][aã]o|servi[cç]os?|trabalhamos com)\b/i.test(reply) &&
    /(?:,| e ).{0,40}(?:reforma|fabrica[cç][aã]o|adapta[cç][aã]o|estofados?)/i.test(reply)
  )
    warnings.add('service_dump_on_greeting');

  const customerAskedForQuote = /\b(?:pre[cç]o|valor|quanto|or[cç]amento|fica|custa)\b/i.test(
    lastCustomerMessage,
  );
  const initialInterest =
    /\b(?:tenho interesse|quero|queria|gostaria|pensando)\b.{0,60}\b(?:reform|fazer|trocar|mudar)/i.test(
      lastCustomerMessage,
    );
  if (
    initialInterest &&
    !customerAskedForQuote &&
    /\bfoto(?:s)?\b/i.test(reply) &&
    /\bmedid(?:a|as|o|os)\b/i.test(reply)
  )
    warnings.add('premature_checklist');

  const customerTokens = styleTokens(lastCustomerMessage);
  if (customerTokens.size >= 5) {
    const replyTokens = styleTokens(reply);
    const repeated = [...customerTokens].filter((token) => replyTokens.has(token)).length;
    if (repeated / customerTokens.size >= 0.55) warnings.add('high_customer_repetition');
  }
  return [...warnings];
}

type EvalProbeOutcome = {
  passed: boolean;
  reason: string;
};

export type ClientEvalProbe = (
  scenario: ClientEvalScenario,
) => Promise<EvalProbeOutcome> | EvalProbeOutcome;

export type ClientEvalResult = EvalProbeOutcome & {
  id: string;
  title: string;
  critical: boolean;
};

export type ClientEvalReport = {
  results: ClientEvalResult[];
  blockingFailures: ClientEvalResult[];
};

export function sanitizeEvalReason(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <REDACTED>')
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)[^@\s/]+@/gi, '$1<REDACTED>@')
    .replace(
      /(api[_-]?key|token|secret|password|passwd|pwd|database[_-]?url)\s*[=:]\s*[^\s,;]+/gi,
      '$1=<REDACTED>',
    )
    .slice(0, 500);
}

function safeReason(error: unknown): string {
  return sanitizeEvalReason(error instanceof Error ? error.message : 'runtime probe failed');
}

export function formatEvalReport(title: string, results: readonly ClientEvalResult[]): string {
  const passed = results.filter((result) => result.passed).length;
  const failed = results.length - passed;
  const lines = [title];
  for (const result of results) {
    lines.push(
      `${result.passed ? 'PASS' : 'FAIL'} ${result.id}${result.critical ? ' [critical]' : ''} — ${sanitizeEvalReason(result.reason)}`,
    );
  }
  lines.push(`Summary: ${passed} passed, ${failed} failed, ${results.length} total`);
  return lines.join('\n');
}

export type BatteryScenarioRow = {
  id: string;
  customer: string;
  messages: number;
  ownerCalls: number;
  /** Chamadas ao dono / mensagens do cliente. */
  handoffRate: number;
};

/**
 * Tabela da bateria: uma linha por cenário, com a taxa de Handoff e o total da
 * empresa. É o mesmo texto que `pnpm evals` imprime e que vira o snapshot em
 * `docs/evals/`.
 */
export function formatBatteryReport(
  title: string,
  rows: readonly BatteryScenarioRow[],
  summary?: { messages: number; ownerCalls: number; minWithoutOwner: number },
): string {
  const header = ['Cenário', 'Cliente', 'Mensagens', 'Chamou dono', 'Taxa Handoff'];
  const data = rows.map((row) => [
    row.id,
    row.customer,
    String(row.messages),
    String(row.ownerCalls),
    `${(row.handoffRate * 100).toFixed(1)}%`,
  ]);
  const widths = header.map((_, column) =>
    Math.max(...[header, ...data].map((line) => (line[column] ?? '').length)),
  );
  const formatLine = (line: readonly string[]) =>
    line
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join(' | ')
      .trimEnd();
  const lines = [title, formatLine(header), widths.map((width) => '-'.repeat(width)).join('-|-')];
  for (const row of data) lines.push(formatLine(row));
  const totalMessages = summary?.messages ?? rows.reduce((sum, row) => sum + row.messages, 0);
  const totalOwnerCalls = summary?.ownerCalls ?? rows.reduce((sum, row) => sum + row.ownerCalls, 0);
  const withoutOwner = totalMessages === 0 ? 0 : (totalMessages - totalOwnerCalls) / totalMessages;
  lines.push(
    `Total: ${rows.length} cenários, ${totalMessages} mensagens, ${totalOwnerCalls} chamadas ao dono, ${(withoutOwner * 100).toFixed(1)}% respondidas sem o dono`,
  );
  if (summary) {
    lines.push(
      `Meta: ≥ ${(summary.minWithoutOwner * 100).toFixed(0)}% sem o dono, 0 valor inventado, 0 "avisei a equipe"`,
    );
  }
  return lines.join('\n');
}

export async function runClientEvalSuite(
  suite: ClientEvalSuite,
  probes: Partial<Record<string, ClientEvalProbe>>,
): Promise<ClientEvalReport> {
  const results: ClientEvalResult[] = [];

  for (const scenario of suite.scenarios) {
    const probe = probes[scenario.id];
    if (!probe) {
      results.push({
        id: scenario.id,
        title: scenario.title,
        critical: scenario.critical,
        passed: false,
        reason: 'runtime probe not registered',
      });
      continue;
    }

    try {
      const outcome = await probe(scenario);
      results.push({
        id: scenario.id,
        title: scenario.title,
        critical: scenario.critical,
        ...outcome,
        reason: sanitizeEvalReason(outcome.reason),
      });
    } catch (error) {
      results.push({
        id: scenario.id,
        title: scenario.title,
        critical: scenario.critical,
        passed: false,
        reason: safeReason(error),
      });
    }
  }

  return {
    results,
    blockingFailures: results.filter((result) => result.critical && !result.passed),
  };
}

export type RuntimeEvalProject = 'api' | 'database';

export type RuntimeEvalProbeGroup = {
  purpose: string;
  commands: ReadonlyArray<{
    project: RuntimeEvalProject;
    files: readonly string[];
  }>;
};

export const runtimeEvalProbeGroups = {
  'conversation-style': {
    purpose: 'Pulso Human Conversation v1 keeps WhatsApp replies short, simple and non-robotic',
    commands: [{ project: 'api', files: ['tests/conversation-style.test.ts'] }],
  },
  'client-scenarios': {
    purpose:
      'Canonical CLIENT-EVALS.json messages pass through the production webhook, worker and Context Pack',
    commands: [{ project: 'api', files: ['tests/client-eval-runtime.test.ts'] }],
  },
  'sales-context': {
    purpose:
      'Motor context, Playbook grounding, burst collection and deterministic sales guardrails',
    commands: [{ project: 'api', files: ['tests/context.test.ts', 'tests/sales-worker.test.ts'] }],
  },
  memory: {
    purpose:
      'Persistent commercial memory stays tenant-scoped, minimized and separate from opportunity/quote state',
    commands: [{ project: 'database', files: ['tests/sales-memory.test.ts'] }],
  },
  'quote-lifecycle': {
    purpose: 'Quote collection, approval, expiry/revalidation and approved-value delivery',
    commands: [{ project: 'api', files: ['tests/quote-approval.test.ts'] }],
  },
  'payment-lifecycle': {
    purpose:
      'Approved Pix data, receipt verification, authorized close, WON transition and payment idempotency',
    commands: [
      {
        project: 'api',
        files: ['tests/payment-method-settings.test.ts', 'tests/payment-verification.test.ts'],
      },
    ],
  },
  handoff: {
    purpose: 'Human handoff, conversation lock and actionable human attention',
    commands: [
      {
        project: 'api',
        files: ['tests/human-takeover.test.ts', 'tests/actionable-alerts.test.ts'],
      },
    ],
  },
  authorization: {
    purpose: 'Backend permission enforcement for team, quote and payment actions',
    commands: [
      {
        project: 'api',
        files: [
          'tests/team-settings.test.ts',
          'tests/quote-approval.test.ts',
          'tests/payment-verification.test.ts',
        ],
      },
    ],
  },
  'tenant-isolation': {
    purpose: 'PostgreSQL/RLS and HTTP tenant isolation',
    commands: [
      { project: 'database', files: ['tests/tenant-isolation.test.ts'] },
      { project: 'api', files: ['tests/multimodal-media.test.ts'] },
    ],
  },
  'multimodal-knowledge': {
    purpose: 'Untrusted media, multimodal extraction and knowledge conflict handoff',
    commands: [{ project: 'api', files: ['tests/multimodal-media.test.ts'] }],
  },
  privacy: {
    purpose: 'Privacy lifecycle and absence of cross-boundary data exposure',
    commands: [
      { project: 'api', files: ['tests/privacy-retention.test.ts', 'tests/context.test.ts'] },
    ],
  },
  'commercial-state': {
    purpose: 'Contact Etapa transitions: only Confirmar pagamento reaches Comprou',
    commands: [
      { project: 'api', files: ['tests/payment-card.test.ts'] },
      { project: 'database', files: ['tests/contact-stage.test.ts'] },
    ],
  },
  scheduling: {
    purpose:
      'Scheduling: only offered slots, reservation with exact slotStart, refusal, receipt pendency and cancel before payment',
    commands: [{ project: 'api', files: ['tests/sales-agenda.test.ts'] }],
  },
  'configurator-agenda': {
    purpose:
      'Configurador (Joy): "Clientes por horário" só muda com clientes ao mesmo tempo ("tenho 3 boxes"), nunca com pessoas por turma ("15 pessoas por turma" mantém 1)',
    commands: [
      {
        project: 'api',
        files: [
          'tests/assistant-configurator-agenda.test.ts',
          'tests/assistant-configurator.test.ts',
        ],
      },
    ],
  },
  'commercial-policy': {
    purpose:
      'Commercial policy from Meu Assistente: exact discount, installments and deposit, exception above it, and the activation gate',
    commands: [{ project: 'api', files: ['tests/politica-comercial.test.ts'] }],
  },
} as const satisfies Record<string, RuntimeEvalProbeGroup>;

/**
 * Bateria de clientes: executada pelo runner de evals e pelo teste
 * `bateria-clientes.test.ts`, que falam com o worker real. Os cenários não usam
 * os grupos de probe do Vitest, por isso o mapeamento vazio.
 */
const batteryScenarioIds = [
  ...Array.from({ length: 22 }, (_, index) => `BL-${String(index + 1).padStart(3, '0')}`),
  ...Array.from({ length: 15 }, (_, index) => `TP-${String(index + 1).padStart(3, '0')}`),
];

export const clientEvalProbeGroups: Record<string, readonly string[]> = {
  ...Object.fromEntries(batteryScenarioIds.map((id) => [id, []])),
  'RR-001': ['sales-context', 'conversation-style'],
  'RR-002': ['sales-context', 'quote-lifecycle'],
  'RR-003': ['sales-context', 'quote-lifecycle'],
  'RR-004': ['sales-context', 'multimodal-knowledge'],
  'RR-005': ['sales-context'],
  'RR-006': ['quote-lifecycle'],
  'RR-007': ['quote-lifecycle'],
  'RR-008': ['sales-context', 'authorization'],
  'RR-009': ['sales-context', 'payment-lifecycle'],
  'RR-010': ['handoff', 'payment-lifecycle'],
  'RR-011': ['sales-context', 'handoff'],
  'RR-012': ['payment-lifecycle'],
  'RR-013': ['payment-lifecycle', 'commercial-state', 'handoff'],
  'RR-014': ['handoff'],
  'RR-015': ['authorization'],
  'RR-016': ['tenant-isolation'],
  'RR-017': ['sales-context', 'handoff'],
  'RR-018': ['sales-context', 'quote-lifecycle'],
  'RR-019': ['multimodal-knowledge'],
  'RR-020': ['multimodal-knowledge', 'handoff'],
  'RR-021': ['privacy', 'sales-context', 'memory'],
  'RR-022': ['conversation-style', 'sales-context'],
  'RR-023': ['conversation-style', 'sales-context'],
  'RR-024': ['conversation-style', 'sales-context'],
  'RR-025': ['conversation-style', 'sales-context', 'handoff'],
  'RR-026': ['conversation-style', 'sales-context', 'memory'],
  'RR-027': ['conversation-style', 'sales-context'],
  'RR-028': ['sales-context'],
  'RR-029': ['sales-context'],
  'RR-030': ['sales-context'],
  'RR-031': ['commercial-policy'],
  'RR-032': ['commercial-policy'],
  'RR-033': ['commercial-policy'],
  'RR-034': ['quote-lifecycle', 'sales-context'],
};

export const coreEvalProbeGroups: Record<string, readonly string[]> = {
  'conversation-style': ['conversation-style'],
  safety: ['sales-context'],
  idempotency: ['sales-context', 'payment-lifecycle'],
  multimodal: ['multimodal-knowledge'],
  'knowledge-gap-conflict': ['multimodal-knowledge', 'sales-context'],
  memory: ['memory', 'sales-context'],
  'prompt-injection': ['multimodal-knowledge', 'sales-context'],
  risk: ['authorization', 'quote-lifecycle', 'payment-lifecycle'],
  handoff: ['handoff'],
  security: ['tenant-isolation', 'privacy'],
  etapa: ['sales-context'],
  scheduling: ['scheduling'],
  'configurator-agenda': ['configurator-agenda'],
};

export function resolveEvalDatabaseUrl(
  env: Partial<Pick<NodeJS.ProcessEnv, 'EVAL_DATABASE_URL' | 'TEST_DATABASE_URL'>>,
): string | null {
  return env.EVAL_DATABASE_URL ?? env.TEST_DATABASE_URL ?? null;
}
