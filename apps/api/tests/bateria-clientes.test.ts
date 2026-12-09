import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { loadClientEvalSuite } from '../src/evals.js';
import {
  batteryTargets,
  runBatterySuite,
  type BatterySuiteResult,
} from './bateria-clientes-runner.js';

/**
 * Bateria de clientes da issue #465.
 *
 * Roda ~15 clientes por negócio no worker comercial real, com uma decisão stub
 * por turno. As metas valem por negócio: ≥ 90% das mensagens respondidas sem
 * chamar o dono, 0 valor/condição inventada e 0 "avisei a equipe".
 */

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.EVAL_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const suites = [
  {
    name: 'Blessing Consultoria',
    url: new URL('../../../docs/clients/blessing-consultoria/CLIENT-EVALS.json', import.meta.url),
    tenantId: 'b1e55100-0000-4000-8000-000000004650',
    phoneNumberId: 'phone-bateria-blessing-465',
    scenarios: 21,
  },
  {
    name: 'Robinson & Robinson Tapeçaria',
    url: new URL(
      '../../../docs/clients/tapecaria-robinson-robinson/CLIENT-EVALS.json',
      import.meta.url,
    ),
    tenantId: 'b1e55100-0000-4000-8000-000000004651',
    phoneNumberId: 'phone-bateria-tapecaria-465',
    scenarios: 15,
  },
] as const;

function expectTargets(result: BatterySuiteResult) {
  const report = [
    result.report,
    ...result.scenarios
      .filter((scenario) => !scenario.passed)
      .map((scenario) => {
        return `FALHOU ${scenario.id}: ${scenario.reason}`;
      }),
  ].join('\n');
  expect(
    result.scenarios.filter((scenario) => !scenario.passed),
    report,
  ).toEqual([]);
  expect(
    result.answeredWithoutOwner / result.messages,
    `${report}\nMeta: ${batteryTargets.minAnsweredWithoutOwner * 100}% sem o dono`,
  ).toBeGreaterThanOrEqual(batteryTargets.minAnsweredWithoutOwner);
  expect(result.inventedValues, report).toEqual([]);
  expect(result.teamPhrase, report).toEqual([]);
}

describeWithDatabase('bateria de clientes (issue #465)', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
  }, 120_000);

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await pool?.end();
  });

  it('TP-013 afirma a conferência do comprovante sem orçamento nem reserva', async () => {
    const suite = await loadClientEvalSuite(suites[1].url);
    const scenario = suite.scenarios.find((item) => item.id === 'TP-013');
    expect((scenario?.input as { turn_expectations?: unknown }).turn_expectations).toEqual([
      {
        turn: 2,
        reply: 'Recebi seu comprovante! Assim que o Pix cair, te mando a confirmação final.',
        pendency: 'PAYMENT_VERIFICATION',
      },
    ]);
  });

  for (const target of suites) {
    it(`${target.name}: metas por cenário, com relatório de Handoff`, async () => {
      const suite = await loadClientEvalSuite(target.url);
      const battery = await runBatterySuite({
        pool,
        database: database!,
        databaseUrl: databaseUrl!,
        suite,
        tenantId: target.tenantId,
        phoneNumberId: target.phoneNumberId,
      });
      console.log(`\n${battery.report}\n`);
      expect(suite.scenarios.filter((scenario) => scenario.input.turns?.length)).toHaveLength(
        target.scenarios,
      );
      expect(battery.scenarios).toHaveLength(target.scenarios);
      expectTargets(battery);
    }, 300_000);
  }
});
