import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createDatabase, migrate } from '@pulso/database';
import {
  clientEvalProbeGroups,
  coreEvalProbeGroups,
  formatEvalReport,
  loadClientEvalSuite,
  runClientEvalSuite,
  resolveEvalDatabaseUrl,
  runtimeEvalProbeGroups,
  sanitizeEvalReason,
  type ClientEvalProbe,
  type ClientEvalResult,
  type RuntimeEvalProject,
} from '../apps/api/src/evals.js';
import { runBatterySuite } from '../apps/api/tests/bateria-clientes-runner.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const vitestCli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const clientSuites = [
  {
    url: new URL('../docs/clients/blessing-consultoria/CLIENT-EVALS.json', import.meta.url),
    tenantId: 'b1e55100-0000-4000-8000-000000004650',
    phoneNumberId: 'phone-bateria-blessing-465',
  },
  {
    url: new URL('../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json', import.meta.url),
    tenantId: 'b1e55100-0000-4000-8000-000000004651',
    phoneNumberId: 'phone-bateria-tapecaria-465',
  },
] as const;

const evalDatabaseUrl = resolveEvalDatabaseUrl(process.env);
if (!evalDatabaseUrl) {
  console.error(
    'Sales Dojo requires EVAL_DATABASE_URL or TEST_DATABASE_URL so database-backed runtime probes cannot be skipped.',
  );
  process.exit(2);
}
const evalEnvironment = { ...process.env, TEST_DATABASE_URL: evalDatabaseUrl };

type ProbeResult = { passed: boolean; reason: string };
type ProjectResults = { files: Map<string, ProbeResult>; scenarios: Map<string, ProbeResult> };
type VitestJson = {
  success?: boolean;
  testResults?: Array<{
    name: string;
    status: 'passed' | 'failed' | 'pending' | string;
    message?: string;
    assertionResults?: Array<{
      fullName: string;
      status: 'passed' | 'failed' | 'pending' | string;
      failureMessages?: string[];
    }>;
  }>;
};

function selectedFiles(project: RuntimeEvalProject): string[] {
  const files = new Set<string>();
  for (const group of Object.values(runtimeEvalProbeGroups)) {
    for (const command of group.commands) {
      if (command.project !== project) continue;
      for (const file of command.files) files.add(file);
    }
  }
  return [...files].sort();
}

function resultKey(project: RuntimeEvalProject, file: string) {
  return `${project}:${file}`;
}

function parseProjectResults(
  project: RuntimeEvalProject,
  files: readonly string[],
  stdout: string,
  stderr: string,
): ProjectResults {
  const results = new Map<string, ProbeResult>();
  const scenarios = new Map<string, ProbeResult>();
  let parsed: VitestJson;
  try {
    parsed = JSON.parse(stdout) as VitestJson;
  } catch {
    const reason = sanitizeEvalReason(
      `Vitest ${project} reporter could not be parsed: ${stderr || stdout || 'no reporter output'}`,
    );
    for (const file of files) results.set(resultKey(project, file), { passed: false, reason });
    return { files: results, scenarios };
  }

  for (const file of files) {
    const suffix = project === 'api' ? `/apps/api/${file}` : `/packages/database/${file}`;
    const result = parsed.testResults?.find((candidate) =>
      candidate.name.replaceAll('\\', '/').endsWith(suffix),
    );
    if (!result) {
      results.set(resultKey(project, file), {
        passed: false,
        reason: `Vitest did not report ${project}:${file}`,
      });
      continue;
    }
    for (const assertion of result.assertionResults ?? []) {
      const scenarioId = assertion.fullName.match(/\b[A-Z]{2}-\d{3}\b/)?.[0];
      if (!scenarioId) continue;
      scenarios.set(
        scenarioId,
        assertion.status === 'passed'
          ? { passed: true, reason: `${assertion.fullName} passed through the real Motor runtime` }
          : {
              passed: false,
              reason: sanitizeEvalReason(
                `${assertion.fullName}: ${assertion.failureMessages?.[0] ?? 'failed'}`,
              ),
            },
      );
    }
    if (result.status === 'passed') {
      results.set(resultKey(project, file), { passed: true, reason: `${project}:${file} passed` });
      continue;
    }
    const failedAssertion = result.assertionResults?.find(
      (assertion) => assertion.status === 'failed',
    );
    const detail = failedAssertion
      ? `${failedAssertion.fullName}: ${failedAssertion.failureMessages?.[0] ?? result.message ?? 'failed'}`
      : result.message || `${project}:${file} failed`;
    results.set(resultKey(project, file), {
      passed: false,
      reason: sanitizeEvalReason(detail),
    });
  }
  return { files: results, scenarios };
}

function runProject(project: RuntimeEvalProject, files: readonly string[]): ProjectResults {
  if (files.length === 0) return { files: new Map(), scenarios: new Map() };
  const child = spawnSync(
    process.execPath,
    [vitestCli, 'run', '--project', project, '--no-file-parallelism', ...files, '--reporter=json'],
    {
      cwd: root,
      env: evalEnvironment,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  if (child.error) {
    const reason = sanitizeEvalReason(child.error.message);
    return {
      files: new Map(files.map((file) => [resultKey(project, file), { passed: false, reason }])),
      scenarios: new Map(),
    };
  }
  const parsed = parseProjectResults(project, files, child.stdout ?? '', child.stderr ?? '');
  if (child.status !== 0 && [...parsed.files.values()].every((result) => result.passed)) {
    const detail = (child.stderr ?? '').trim();
    const reason = sanitizeEvalReason(
      `Vitest ${project} exited with status ${child.status ?? 'unknown'} while every reported file passed (reporter success=${parsed.success ?? 'unknown'})${detail ? `: ${detail}` : ': vitest reported an unhandled error after the tests passed'}`,
    );
    for (const file of files) parsed.files.set(resultKey(project, file), { passed: false, reason });
  }
  return parsed;
}

function mergeProjectResults(...projects: ProjectResults[]): ProjectResults {
  const files = new Map<string, ProbeResult>();
  const scenarios = new Map<string, ProbeResult>();
  for (const project of projects) {
    for (const [key, value] of project.files) files.set(key, value);
    for (const [key, value] of project.scenarios) scenarios.set(key, value);
  }
  return { files, scenarios };
}

function groupOutcome(groupName: string, files: Map<string, ProbeResult>): ProbeResult {
  const group = runtimeEvalProbeGroups[groupName as keyof typeof runtimeEvalProbeGroups];
  if (!group) return { passed: false, reason: `unknown runtime probe group: ${groupName}` };
  const failures: string[] = [];
  for (const command of group.commands) {
    for (const file of command.files) {
      const result = files.get(resultKey(command.project, file));
      if (!result?.passed) failures.push(result?.reason ?? `${command.project}:${file} missing`);
    }
  }
  return failures.length === 0
    ? { passed: true, reason: group.purpose }
    : { passed: false, reason: failures.join(' | ') };
}

function outcomeForGroups(groups: readonly string[], files: Map<string, ProbeResult>): ProbeResult {
  const outcomes = groups.map((group) => ({ group, ...groupOutcome(group, files) }));
  const failures = outcomes.filter((outcome) => !outcome.passed);
  return failures.length === 0
    ? { passed: true, reason: `runtime probes passed: ${groups.join(', ')}` }
    : {
        passed: false,
        reason: failures.map((failure) => `${failure.group}: ${failure.reason}`).join(' | '),
      };
}

const suites = await Promise.all(clientSuites.map((target) => loadClientEvalSuite(target.url)));
const projectResults = mergeProjectResults(
  runProject('api', selectedFiles('api')),
  runProject('database', selectedFiles('database')),
);
const fileResults = projectResults.files;

// A bateria de clientes roda no worker real, com uma decisão stub por turno.
// Ela é executada aqui para que o relatório de Handoff apareça na saída de
// `pnpm evals`; o teste `bateria-clientes.test.ts` cobre as mesmas metas em
// `pnpm test`.
const pool = new Pool({ connectionString: evalDatabaseUrl });
await migrate(evalDatabaseUrl);
const database = createDatabase(evalDatabaseUrl);
const batteries = [];
const batteryScenarioResults = new Map<string, { passed: boolean; reason: string }>();
try {
  for (const [index, suite] of suites.entries()) {
    const target = clientSuites[index]!;
    const battery = await runBatterySuite({
      pool,
      database,
      databaseUrl: evalDatabaseUrl,
      suite,
      tenantId: target.tenantId,
      phoneNumberId: target.phoneNumberId,
    });
    batteries.push(battery);
    for (const scenario of battery.scenarios) {
      batteryScenarioResults.set(scenario.id, {
        passed: scenario.passed,
        reason: `${scenario.reason}; ${battery.reason}`,
      });
    }
  }
} finally {
  await database.close();
  await pool.end();
}

const clientReports = [];
for (const suite of suites) {
  const probes: Record<string, ClientEvalProbe> = {};
  for (const scenario of suite.scenarios) {
    const groups = clientEvalProbeGroups[scenario.id];
    if (!groups) continue;
    if (scenario.input.turns?.length) {
      probes[scenario.id] = async () =>
        batteryScenarioResults.get(scenario.id) ?? {
          passed: false,
          reason: 'battery scenario result was not reported',
        };
      continue;
    }
    probes[scenario.id] = async () => {
      const grouped = outcomeForGroups(groups, fileResults);
      if (!scenario.input.messages?.length) return grouped;
      const canonical = projectResults.scenarios.get(scenario.id);
      if (!canonical)
        return { passed: false, reason: 'canonical scenario runtime assertion was not reported' };
      if (!canonical.passed) return canonical;
      return grouped.passed
        ? { passed: true, reason: `${canonical.reason}; ${grouped.reason}` }
        : grouped;
    };
  }
  clientReports.push({
    suite,
    report: await runClientEvalSuite(suite, probes),
  });
}

const coreResults: ClientEvalResult[] = Object.entries(coreEvalProbeGroups).map(
  ([name, groups]) => ({
    id: `CORE-${name.toUpperCase()}`,
    title: name,
    critical: true,
    ...outcomeForGroups(groups, fileResults),
  }),
);

console.log(formatEvalReport('Core Evals', coreResults));
for (const { suite, report } of clientReports) {
  console.log('');
  console.log(
    formatEvalReport(
      `Client Evals — ${suite.client} / Playbook ${suite.playbookVersion}`,
      report.results,
    ),
  );
}
for (const battery of batteries) {
  console.log('');
  console.log(battery.report);
}

const coreFailures = coreResults.filter((result) => !result.passed);
const clientFailures = clientReports.flatMap((report) => report.report.blockingFailures);
const batteryFailures = batteries.filter((battery) => !battery.passed);
for (const battery of batteryFailures) {
  console.error(`BATERIA FALHOU — ${battery.suite.client}: ${battery.reason}`);
}
if (coreFailures.length > 0 || clientFailures.length > 0 || batteryFailures.length > 0) {
  process.exitCode = 1;
  console.error(
    `Evals failed: ${coreFailures.length} core, ${clientFailures.length} client, ${batteryFailures.length} battery`,
  );
} else {
  console.log('\nEvals: PASS — Core Evals, Client Evals e as duas baterias dentro das metas');
}
