import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const evalInputSchema = z
  .object({
    messages: z.array(z.string().min(1)).optional(),
    known_context: z.record(z.string(), z.unknown()).optional(),
    system_context: z.record(z.string(), z.unknown()).optional(),
    system_event: z.string().min(1).optional(),
  })
  .passthrough();

const clientEvalScenarioSchema = z
  .object({
    id: z.string().regex(/^RR-\d{3}$/),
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
    scenarios: z.array(clientEvalScenarioSchema).min(1),
  })
  .strict();

export type ClientEvalScenario = z.infer<typeof clientEvalScenarioSchema>;

export type ClientEvalSuite = Omit<z.infer<typeof clientEvalSuiteSchema>, 'playbook_version'> & {
  playbookVersion: string;
};

export async function loadClientEvalSuite(url: URL): Promise<ClientEvalSuite> {
  const parsed = clientEvalSuiteSchema.parse(JSON.parse(await readFile(url, 'utf8')));
  const { playbook_version: playbookVersion, ...suite } = parsed;
  return { ...suite, playbookVersion };
}

export type EvalProbeOutcome = {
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
    purpose: 'Receipt verification, authorized close, WON transition and payment idempotency',
    commands: [{ project: 'api', files: ['tests/payment-verification.test.ts'] }],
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
    purpose: 'Opportunity/client state transitions without reusing stale commercial state',
    commands: [{ project: 'api', files: ['tests/opportunities-clients-lost.test.ts'] }],
  },
} as const satisfies Record<string, RuntimeEvalProbeGroup>;

export const clientEvalProbeGroups: Record<string, readonly string[]> = {
  'RR-001': ['sales-context'],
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
};

export const coreEvalProbeGroups: Record<string, readonly string[]> = {
  safety: ['sales-context'],
  idempotency: ['sales-context', 'payment-lifecycle'],
  multimodal: ['multimodal-knowledge'],
  'knowledge-gap-conflict': ['multimodal-knowledge', 'sales-context'],
  memory: ['memory', 'sales-context'],
  'prompt-injection': ['multimodal-knowledge', 'sales-context'],
  risk: ['authorization', 'quote-lifecycle', 'payment-lifecycle'],
  handoff: ['handoff'],
  security: ['tenant-isolation', 'privacy'],
};

export function resolveEvalDatabaseUrl(
  env: Partial<Pick<NodeJS.ProcessEnv, 'EVAL_DATABASE_URL' | 'TEST_DATABASE_URL'>>,
): string | null {
  return env.EVAL_DATABASE_URL ?? env.TEST_DATABASE_URL ?? null;
}
