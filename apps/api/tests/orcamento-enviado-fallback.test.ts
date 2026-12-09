import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { loadClientEvalSuite, type ClientEvalSuite } from '../src/evals.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { runBatteryScenario, seedBatteryTenant } from './bateria-clientes-runner.js';

/**
 * Jornada real de 09/12/2026 (Blessing, release r7), turno T3: depois do
 * orçamento de R$ 1.200,00 enviado pelo painel, o cliente perguntou o valor do
 * PGR. A trava recusou a resposta, o fallback prometeu "vou avaliar com a
 * equipe" e nenhuma Pendência nasceu, porque o pedido do mesmo escopo já estava
 * enviado. O worker real roda com uma decisão stub por turno.
 */

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = 'b1e55100-0000-4000-8000-000000009071';
const phoneNumberId = 'phone-fix7-orcamento-enviado';

const pgrQuote = {
  item: 'PGR',
  quantity: '1',
  measurements: null,
  photo_received: false,
  desired_date: null,
};

function scenario(): ClientEvalSuite['scenarios'][number] {
  return {
    id: 'FX-007',
    title: 'Orçamento enviado pelo painel e resposta recusada',
    critical: true,
    category: 'quote',
    input: {
      customer: 'pergunta o valor do orçamento já enviado',
      turns: [
        {
          message: 'Preciso de um orçamento do PGR para a minha empresa.',
          setup: true,
          decision: {
            intent: 'ORCAMENTO',
            stage: 'ORCAMENTO',
            action: 'REQUEST_QUOTE',
            handoff: { code: 'UNCATALOGUED_QUOTE', reason: 'Cliente pediu orçamento do PGR' },
            quote: pgrQuote,
            reply: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
          },
        },
        {
          message: 'Qual foi mesmo o valor do PGR?',
          owner_quote: { value_type: 'FINAL', amount_cents: 120_000, conditions: null },
          decision: { intent: 'PRECO', stage: 'ORCAMENTO', reply: ['O PGR ficou em R$ 1.100,00.'] },
        },
        {
          message: 'E o laudo de insalubridade, quanto fica?',
          decision: { intent: 'PRECO', stage: 'ORCAMENTO', reply: ['O laudo fica R$ 300,00.'] },
        },
      ],
    },
    expected: ['O valor do orçamento enviado é repetido.'],
    forbidden: ['Prometer retorno sem Pendência.'],
  };
}

describeWithDatabase('orçamento enviado pelo painel no fallback (T3 de 09/12)', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let suite: ClientEvalSuite;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl!);
    suite = await loadClientEvalSuite(
      new URL('../../../docs/clients/blessing-consultoria/CLIENT-EVALS.json', import.meta.url),
    );
    await seedBatteryTenant({ pool, databaseUrl: databaseUrl!, suite, tenantId, phoneNumberId });
  }, 120_000);

  afterAll(async () => {
    await database?.close();
    await pool?.end();
  });

  it('repete o valor aprovado e abre Pendência para a promessa de outro orçamento', async () => {
    const result = await runBatteryScenario({
      pool,
      database,
      suite,
      tenantId,
      phoneNumberId,
      scenario: scenario(),
      agendaFactory: null,
    });
    const [request, valueQuestion, otherItem] = result.turns;

    expect(request!.pendencies.map((pendency) => pendency.kind)).toEqual(['QUOTE_REQUEST']);

    // T3: o valor recusado (R$ 1.100,00) nunca sai; o fallback repete o
    // orçamento aprovado e não promete retorno.
    const valueReply = valueQuestion!.sent.join('\n');
    expect(valueReply).toContain('1.200,00');
    expect(valueReply).not.toContain('1.100,00');
    expect(valueReply).not.toContain(HANDOFF_CUSTOMER_MESSAGES.QUOTE);
    expect(valueQuestion!.newPendencies).toBe(0);

    // Outro item fora do catálogo: o aviso promete retorno, e o dono recebe a
    // Pendência com a regra e o texto recusados.
    expect(otherItem!.sent).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
    expect(otherItem!.newPendencies).toBe(1);
    const pendency = await pool.query<{
      kind: string;
      reason_code: string;
      rejection_rule: string | null;
      rejected_text: string | null;
    }>(
      `SELECT kind, reason_code, rejection_rule, rejected_text
       FROM actionable_pendencies
       WHERE tenant_id = $1 AND status = 'OPEN' AND kind = 'HUMAN_REQUEST'`,
      [tenantId],
    );
    expect(pendency.rows).toEqual([
      {
        kind: 'HUMAN_REQUEST',
        reason_code: 'Orçamento de algo fora do catálogo',
        rejection_rule: 'unapproved_price',
        rejected_text: 'O laudo fica R$ 300,00.',
      },
    ]);
  }, 120_000);
});
