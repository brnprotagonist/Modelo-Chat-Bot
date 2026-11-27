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

const clientEvalUrl = new URL(
  '../../../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json',
  import.meta.url,
);

describe('Sales Dojo eval runner', () => {
  it('loads the canonical Robinson & Robinson Client Eval suite', async () => {
    const suite = await loadClientEvalSuite(clientEvalUrl);

    expect(suite.client).toBe('Robinson & Robinson Tapeçaria');
    expect(suite.playbookVersion).toBe('0.4');
    expect(suite.scenarios).toHaveLength(30);
    expect(suite.scenarios.filter((scenario) => scenario.critical)).toHaveLength(26);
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
    const suite = await loadClientEvalSuite(clientEvalUrl);
    expect(Object.keys(clientEvalProbeGroups).sort()).toEqual(
      suite.scenarios.map((scenario) => scenario.id).sort(),
    );
    expect(Object.keys(coreEvalProbeGroups).sort()).toEqual(
      [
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
    const suite = await loadClientEvalSuite(clientEvalUrl);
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
    const suite = await loadClientEvalSuite(clientEvalUrl);
    const report = await runClientEvalSuite(suite, {});

    expect(report.results).toHaveLength(30);
    expect(report.results.filter((result) => !result.passed)).toHaveLength(30);
    expect(report.blockingFailures).toHaveLength(26);
    expect(report.blockingFailures[0]).toEqual(
      expect.objectContaining({
        passed: false,
        critical: true,
        reason: 'runtime probe not registered',
      }),
    );
  });
});
