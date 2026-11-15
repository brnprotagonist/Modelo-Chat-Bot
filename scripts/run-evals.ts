import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

const root = fileURLToPath(new URL('..', import.meta.url));
const vitestCli = fileURLToPath(new URL('../node_modules/vitest/vitest.mjs', import.meta.url));
const clientEvalUrl = new URL(
  '../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json',
  import.meta.url,
);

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
      const scenarioId = assertion.fullName.match(/\bRR-\d{3}\b/)?.[0];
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

const suite = await loadClientEvalSuite(clientEvalUrl);
const projectResults = mergeProjectResults(
  runProject('api', selectedFiles('api')),
  runProject('database', selectedFiles('database')),
);
const fileResults = projectResults.files;

const probes: Record<string, ClientEvalProbe> = {};
for (const scenario of suite.scenarios) {
  const groups = clientEvalProbeGroups[scenario.id];
  if (!groups) continue;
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
const clientReport = await runClientEvalSuite(suite, probes);

const coreResults: ClientEvalResult[] = Object.entries(coreEvalProbeGroups).map(
  ([name, groups]) => ({
    id: `CORE-${name.toUpperCase()}`,
    title: name,
    critical: true,
    ...outcomeForGroups(groups, fileResults),
  }),
);

console.log(formatEvalReport('Core Evals', coreResults));
console.log('');
console.log(
  formatEvalReport(
    `Client Evals — ${suite.client} / Playbook ${suite.playbookVersion}`,
    clientReport.results,
  ),
);

const coreFailures = coreResults.filter((result) => !result.passed);
if (coreFailures.length > 0 || clientReport.blockingFailures.length > 0) process.exitCode = 1;
