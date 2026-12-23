import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ASSISTANT_BASE_PLAYBOOK, createDatabase, migrate } from '@pulso/database';
import {
  SIMULATION_PAYMENT_NOTICE,
  simulateAssistant,
  simulateAssistantTurn,
} from '../src/assistant-simulation.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = 'b6666666-6666-4666-8666-666666666663';

/** Decisão válida no schema; cada teste troca só o que o cenário precisa. */
function decision(overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts: ['Oi! Que tipo de atendimento você procura?'],
    intent: 'ATENDIMENTO',
    commercial_stage: 'DISCOVERY',
    temperature: 'MORNO',
    signals: ['cliente pediu atendimento'],
    classification_reason: 'Atendimento inicial sem dados comerciais confirmados.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${ASSISTANT_BASE_PLAYBOOK.version}`],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar o cliente explicar a necessidade.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

withDatabase('simulador do Meu Assistente com Handoff e comprovante', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  /** A simulação recebe um banco de verdade e ainda assim não grava nada. */
  const simulate = (content: string, decide: () => Promise<SalesTurnDecision>) =>
    simulateAssistantTurn({
      tenant: { id: tenantId, name: 'Empresa Simulada' },
      draft: {
        assistantName: 'Lia',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Atender o cliente e agendar serviços.',
        revision: 1,
      },
      playbook: null,
      messages: [{ role: 'user', content }],
      decider: { model: 'fake-provider-in-test-only', decide },
      agenda: { database, paymentPix: null },
    });

  const count = async (table: string): Promise<number> => {
    const result = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ${table} WHERE tenant_id = $1`,
      [tenantId],
    );
    return Number(result.rows[0]!.n);
  };

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await admin.query(
      `INSERT INTO tenants (id,slug,name) VALUES ($1,'simulator-handoff','Empresa Simulador')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
  });

  afterAll(async () => {
    await admin?.end();
  });

  it('mostra o aviso de Handoff com o motivo e não abre Pendência', async () => {
    const before = await count('actionable_pendencies');
    const result = await simulate('quero falar com uma pessoa sobre um caso especial', async () =>
      decision({
        reply_parts: ['Vou chamar alguém da equipe.'],
        proposed_action: 'HANDOFF',
        handoff: {
          requested: true,
          reason_code: 'CUSTOMER_ASKED_PERSON',
          reason: 'Cliente pediu atendimento humano sobre um caso especial.',
        },
      }),
    );

    // O cliente vê o mesmo aviso único do WhatsApp; o dono vê o que aconteceria.
    expect(result.replyParts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
    expect(result.notices).toEqual([
      {
        kind: 'HANDOFF',
        text: 'Aqui a IA passa o assunto para você: Cliente pediu atendimento humano sobre um caso especial.',
      },
    ]);
    expect(await count('actionable_pendencies')).toBe(before);
  });

  it('mostra o aviso do comprovante e não cria verificação de pagamento', async () => {
    const before = await count('payment_verifications');
    const result = await simulate('paguei, segue o comprovante', async () =>
      decision({
        reply_parts: [
          'Recebi seu comprovante! Assim que o Pix cair, te mando a confirmação final.',
        ],
        intent: 'PAYMENT',
        commercial_stage: 'CLOSING',
      }),
    );

    expect(result.replyParts).toEqual([
      'Recebi seu comprovante! Assim que o Pix cair, te mando a confirmação final.',
    ]);
    expect(result.notices).toEqual([{ kind: 'PAYMENT', text: SIMULATION_PAYMENT_NOTICE }]);
    expect(await count('payment_verifications')).toBe(before);
  });

  it('um pedido de reembolso não mostra o aviso do comprovante', async () => {
    const result = await simulate('paguei 120 reais nisso, quero meu dinheiro de volta', async () =>
      decision(),
    );

    expect(result.notices).toEqual([
      { kind: 'HANDOFF', text: expect.stringContaining('dinheiro de volta') },
    ]);
  });

  it('não mostra aviso num turno comum e mantém a resposta do WhatsApp', async () => {
    const result = await simulate('oi', async () => decision());

    expect(result.notices).toEqual([]);
    // A função antiga continua devolvendo só as bolhas que o cliente veria.
    await expect(
      simulateAssistant({
        tenant: { id: tenantId, name: 'Empresa Simulada' },
        draft: {
          assistantName: 'Lia',
          personality: 'FRIENDLY_CLOSE',
          objectiveText: 'Atender o cliente e agendar serviços.',
          revision: 1,
        },
        playbook: null,
        messages: [{ role: 'user', content: 'oi' }],
        decider: { model: 'fake-provider-in-test-only', decide: async () => decision() },
      }),
    ).resolves.toEqual(decision().reply_parts);
  });
});
