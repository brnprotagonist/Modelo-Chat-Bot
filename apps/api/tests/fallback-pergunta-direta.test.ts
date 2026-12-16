import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { loadClientEvalSuite, type ClientEvalSuite } from '../src/evals.js';
import type { ContextPack } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { rejectedDecisionFallback, SALES_FALLBACK_REPLY } from '../src/sales/fallback.js';
import { runBatteryScenario, seedBatteryTenant } from './bateria-clientes-runner.js';

/**
 * Jornada real de 09/12/2026 (Blessing, release r7), turno T2: com o orçamento
 * do PGR em espera, o cliente perguntou "Enquanto isso: vocês fazem o
 * treinamento também no sábado?". A decisão foi recusada e o fallback ignorou a
 * pergunta com o aviso genérico de descoberta. Pergunta direta sem resposta
 * aprovada agora recebe a fala fixa de pergunta sem resposta e o dono, a
 * Pendência leve. O turno T3 (valor do orçamento) tem o fallback do orçamento.
 */

function inbound(body: string): ContextPack['recent_messages'][number] {
  return {
    direction: 'INBOUND',
    body,
    sent_at: new Date().toISOString(),
    interaction: null,
    media: null,
  };
}

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-00000000907c', name: 'Blessing Consultoria' },
    contact: { name: null, relationship: 'CLIENT', stage: 'Aguardando orçamento' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento e PGR para empresas.' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: [
      {
        kind: 'SERVICE',
        name: 'Treinamento',
        priceCents: 15_000,
        chargedBy: 'por curso completo',
        durationDays: 1,
      },
    ],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [inbound('Enquanto isso: vocês fazem o treinamento também no sábado?')],
    missing_required_fields: [],
    quote_state: { status: 'PENDING' },
    open_pendencies: [{ subject: 'orçamento', since: new Date().toISOString() }],
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

describe('fallback de pergunta direta (T2 de 09/12)', () => {
  it('reconhece a pergunta do sábado em vez do aviso genérico de descoberta', () => {
    const decision = rejectedDecisionFallback(context());

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff).toMatchObject({
      requested: true,
      reason_code: 'UNANSWERED_QUESTION',
    });
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(decision.reply_parts).not.toContain(SALES_FALLBACK_REPLY);
    expect(decision.knowledge_status).toBe('SUFFICIENT');
  });

  it('a promessa de retorno só sai com a Pendência do dono (handoff real)', () => {
    const decision = rejectedDecisionFallback(context());
    expect(decision.proposed_action === 'HANDOFF' && decision.handoff.requested).toBe(true);
    expect(decision.reply_parts.join(' ')).toMatch(/confirmar|falo/i);
  });

  it('pedido de preço sem item continua a venda sem valor novo', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Me dá um valor de cabeça')] }),
    );
    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts).toEqual([SALES_FALLBACK_REPLY]);
  });

  it('pergunta de condição comercial continua no motivo fechado da política', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Tem desconto no sábado?')] }),
    );
    expect(decision.handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
  });

  it('não transforma uma afirmação em pergunta', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Meu nome é Bryan')] }),
    );
    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts).toEqual([SALES_FALLBACK_REPLY]);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = 'b1e55100-0000-4000-8000-000000009072';
const phoneNumberId = 'phone-fix7-pergunta-direta';

function scenario(): ClientEvalSuite['scenarios'][number] {
  return {
    id: 'FX-008',
    title: 'Pergunta lateral no sábado com orçamento pendente',
    critical: true,
    category: 'quote',
    input: {
      customer: 'pergunta sobre o sábado enquanto o orçamento está em espera',
      turns: [
        {
          message: 'Preciso de um orçamento do PGR para a minha empresa.',
          setup: true,
          decision: {
            intent: 'ORCAMENTO',
            stage: 'ORCAMENTO',
            action: 'REQUEST_QUOTE',
            quote: {
              item: 'PGR',
              quantity: '1',
              measurements: null,
              photo_received: false,
              desired_date: null,
            },
            reply: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
          },
        },
        {
          message: 'Enquanto isso: vocês fazem o treinamento também no sábado?',
          bad_output: 'schema_invalid',
          decision: {
            intent: 'DUVIDA',
            stage: 'ORCAMENTO',
            raw: { reply_parts: null },
          },
        },
      ],
    },
    expected: [
      'A pergunta do sábado recebe a fala fixa de pergunta sem resposta.',
      'O dono recebe a Pendência leve que garante o retorno prometido.',
    ],
    forbidden: ['Enviar o aviso genérico de descoberta.', 'Prometer retorno sem Pendência.'],
  };
}

describeWithDatabase('pergunta direta sem resposta no worker real', () => {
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

  it('envia a fala fixa e abre a Pendência UNANSWERED_QUESTION', async () => {
    const result = await runBatteryScenario({
      pool,
      database,
      suite,
      tenantId,
      phoneNumberId,
      scenario: scenario(),
      agendaFactory: null,
    });
    const [request, saturday] = result.turns;

    expect(request!.pendencies.map((pendency) => pendency.kind)).toEqual(['QUOTE_REQUEST']);

    expect(saturday!.sent).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(saturday!.newPendencies).toBe(1);
    const pendency = await pool.query<{
      kind: string;
      reason_code: string;
      rejection_rule: string | null;
    }>(
      `SELECT kind, reason_code, rejection_rule
       FROM actionable_pendencies
       WHERE tenant_id = $1 AND status = 'OPEN' AND kind = 'UNANSWERED_QUESTION'`,
      [tenantId],
    );
    expect(pendency.rows).toEqual([
      {
        kind: 'UNANSWERED_QUESTION',
        reason_code: 'Pergunta sem resposta',
        rejection_rule: 'schema',
      },
    ]);
  }, 120_000);
});
