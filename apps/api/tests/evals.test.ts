import { describe, expect, it } from 'vitest';
import {
  clientEvalProbeGroups,
  coreEvalProbeGroups,
  formatEvalReport,
  loadClientEvalSuite,
  resolveEvalDatabaseUrl,
  runClientEvalSuite,
  runtimeEvalProbeGroups,
} from '../src/evals.js';

const clientEvalUrls = [
  new URL('../../../docs/clients/blessing-consultoria/CLIENT-EVALS.json', import.meta.url),
  new URL('../../../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json', import.meta.url),
] as const;

async function loadAllSuites() {
  return Promise.all(clientEvalUrls.map((url) => loadClientEvalSuite(url)));
}

describe('Sales Dojo eval runner', () => {
  it('loads every canonical Client Eval suite with the same shape as its file', async () => {
    const [blessing, tapecaria] = await loadAllSuites();

    expect(blessing?.client).toBe('Blessing Consultoria');
    expect(blessing?.scenarios.length).toBe(23);
    expect(blessing?.scenarios.some((scenario) => scenario.id === 'BL-022')).toBe(true);
    expect(blessing?.scenarios.some((scenario) => scenario.id === 'BL-023')).toBe(true);
    expect(blessing?.scenarios.every((scenario) => scenario.input.turns?.length)).toBe(true);
    expect(blessing?.scenarios.some((scenario) => scenario.critical)).toBe(true);

    expect(tapecaria?.client).toBe('Robinson & Robinson Tapeçaria');
    expect(tapecaria?.playbookVersion).toBe('0.4');
    // A bateria da tapeçaria convive com os Client Evals canônicos (RR).
    const tapecariaBattery = tapecaria?.scenarios.filter(
      (scenario) => scenario.input.turns?.length,
    );
    expect(tapecariaBattery?.length).toBe(15);
    expect(tapecaria?.scenarios.some((scenario) => scenario.input.messages?.length)).toBe(true);
  });

  it('uses a two-letter suite prefix and a three-digit scenario id', async () => {
    const suites = await loadAllSuites();
    const ids = suites.flatMap((suite) => suite.scenarios.map((scenario) => scenario.id));

    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[A-Z]{2}-\d{3}$/);
    expect(ids).toContain('BL-001');
    expect(ids).toContain('TP-001');
    expect(ids).toContain('RR-034');
  });

  it('prefers a dedicated eval database over the ordinary test database', () => {
    expect(
      resolveEvalDatabaseUrl({
        TEST_DATABASE_URL: 'postgresql://test-db',
        EVAL_DATABASE_URL: 'postgresql://eval-db',
      }),
    ).toBe('postgresql://eval-db');
    expect(resolveEvalDatabaseUrl({ TEST_DATABASE_URL: 'postgresql://test-db' })).toBe(
      'postgresql://test-db',
    );
  });

  it('maps every canonical Client Eval and every required Core Eval to real runtime probes', async () => {
    const suites = await loadAllSuites();
    const scenarioIds = suites.flatMap((suite) => suite.scenarios.map((scenario) => scenario.id));
    expect(Object.keys(clientEvalProbeGroups).sort()).toEqual([...scenarioIds].sort());
    expect(Object.keys(coreEvalProbeGroups).sort()).toEqual(
      [
        'configurator-agenda',
        'conversation-style',
        'etapa',
        'handoff',
        'idempotency',
        'knowledge-gap-conflict',
        'memory',
        'multimodal',
        'prompt-injection',
        'risk',
        'safety',
        'scheduling',
        'security',
      ].sort(),
    );
    expect(runtimeEvalProbeGroups.memory).toEqual(
      expect.objectContaining({
        commands: [{ project: 'database', files: ['tests/sales-memory.test.ts'] }],
      }),
    );
    expect(clientEvalProbeGroups['RR-021']).toContain('memory');

    const registeredGroups = new Set(Object.keys(runtimeEvalProbeGroups));
    for (const groups of [
      ...Object.values(clientEvalProbeGroups),
      ...Object.values(coreEvalProbeGroups),
    ]) {
      for (const group of groups) expect(registeredGroups.has(group)).toBe(true);
    }
  });

  it('reports scenario outcome and redacts probe errors', async () => {
    const suite = (await loadAllSuites())[1]!;
    const target = {
      ...suite,
      scenarios: [suite.scenarios.find((scenario) => scenario.id === 'RR-002')!],
    };
    const report = await runClientEvalSuite(target, {
      'RR-002': async () => {
        throw new Error('token=super-secret-value provider failed');
      },
    });
    const text = formatEvalReport('Client Evals', report.results);

    expect(text).toContain('RR-002');
    expect(text).toContain('FAIL');
    expect(text).toContain('token=<REDACTED> provider failed');
    expect(report.results[0]?.reason).toBe('token=<REDACTED> provider failed');
    expect(text).not.toContain(['fixture', 'credential'].join('-'));
  });

  it('treats an uncovered critical Client Eval as a blocking failure', async () => {
    const suites = await loadAllSuites();
    for (const suite of suites) {
      const report = await runClientEvalSuite(suite, {});

      expect(report.results).toHaveLength(suite.scenarios.length);
      expect(report.results.filter((result) => !result.passed)).toHaveLength(
        suite.scenarios.length,
      );
      expect(report.blockingFailures).toHaveLength(
        suite.scenarios.filter((scenario) => scenario.critical).length,
      );
    }
    const [blessing] = suites;
    const blessingReport = await runClientEvalSuite(blessing!, {});
    expect(blessingReport.blockingFailures[0]).toEqual(
      expect.objectContaining({
        passed: false,
        critical: true,
        reason: 'runtime probe not registered',
      }),
    );
  });
});
