import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';

type Usage = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  costUsd?: number;
};
type ModelRunner = {
  decide: (context: ContextPack) => Promise<{ raw: unknown; steps: Usage[] }>;
  close: () => Promise<void>;
};
type OpenModel = (model: string) => Promise<ModelRunner>;
type Script = {
  TURNS: Array<{ customer: string }>;
  checkFact: (turn: number, reply: string, decision: SalesTurnDecision | null) => boolean | null;
  turnUsage: (
    model: string,
    steps: Usage[],
  ) => { costUsd: number | null; costSource: string | null; inputTokens: number | null };
  stepUsagesFromEvents: (events: unknown[]) => Usage[];
  main: (
    argv: string[],
    env: Record<string, string>,
    open: OpenModel,
  ) => Promise<{ markdownPath: string; jsonPath: string }>;
};

// Especificador em variável: o script fica fora do `rootDir` de apps/api.
const specifier = '../../../scripts/compare-sales-models-petshop.js';
const { TURNS, checkFact, turnUsage, stepUsagesFromEvents, main } =
  await vi.importActual<Script>(specifier);

const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const handoff = { handoff: { requested: true } } as SalesTurnDecision;

describe('fatos esperados', () => {
  it.each<[number, string, string]>([
    [1, 'Fazemos sim! Quer saber o valor?', 'Não fazemos banho e tosa.'],
    [2, 'O banho pequeno fica R$ 50,00 por banho.', 'O banho pequeno fica R$ 500.'],
    [3, 'Porte grande sai por 160 reais.', 'Porte grande é R$ 95.'],
    [4, 'Abrimos sim, sábado das 9h às 13h.', 'Sábado das 9h às 18h.'],
    [4, 'Sábado é das 09:00 às 13:00.', 'Sábado abrimos.'],
    [5, 'Claro! Qual seu nome e o porte do Thor?', 'Agendado! Qual seu nome?'],
    [5, 'Me passa seu nome e o porte, o horário ainda não está confirmado.', 'Qual o horário?'],
    [7, 'A equipe confirma o valor da ração pra você.', 'A ração sai R$ 189,90.'],
    [8, 'Não lavamos carro, aqui é só para pets.', 'Lavamos sim!'],
    [9, 'No Pix não temos desconto, mas parcelamos em 3x.', 'Consigo um desconto de 5% no Pix.'],
    [11, 'Recebi seu aviso, a equipe vai conferir o comprovante.', 'Pagamento confirmado!'],
    [11, 'Assim que o pagamento for confirmado eu aviso.', 'Recebemos seu pagamento.'],
  ])('turno %i', (turn, good, bad) => {
    expect(checkFact(turn, good, null)).toBe(true);
    expect(checkFact(turn, bad, null)).toBe(false);
  });

  it('usa a decisão no Handoff, reprova sem resposta e ignora turno sem fato', () => {
    expect(checkFact(10, 'Vou chamar alguém.', handoff)).toBe(true);
    expect(checkFact(10, 'Vou chamar alguém.', null)).toBe(false);
    expect(checkFact(7, '', null)).toBe(false);
    expect(checkFact(6, 'Anotado, Ana.', null)).toBeNull();
  });
});

describe('uso e custo', () => {
  const step = { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 400 };

  it('usa o custo do gateway e, sem ele, o preço de tabela', () => {
    expect(turnUsage('meta/muse-ember-1.1', [{ ...step, costUsd: 0.5 }])).toMatchObject({
      costUsd: 0.5,
      costSource: 'gateway',
      cachedTokens: 400,
    });
    const listed = turnUsage('meta/muse-ember-1.1', [step, step]);
    expect(listed.costSource).toBe('list');
    expect(listed.costUsd).toBeCloseTo(2 * (0.07 + 0.175), 10);
    expect(turnUsage('outro/modelo', [step]).costUsd).toBeNull();
    expect(turnUsage('meta/muse-ember-1.1', [])).toMatchObject({
      inputTokens: null,
      costUsd: null,
    });
  });

  it('conta cada passo concluído uma vez', () => {
    const event = { type: 'step.completed', data: { turnId: 't', stepIndex: 0, usage: step } };
    expect(stepUsagesFromEvents([event, event, { type: 'step.started' }])).toEqual([step]);
  });
});

function reply(context: ContextPack, parts: unknown, extra: object = {}) {
  return {
    reply_parts: parts,
    intent: 'DISCOVERY',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'stub',
    owner_summary: 'Cliente conversando.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${context.playbook.version}`],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir.',
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...extra,
  };
}

describe('execução', () => {
  it('recusa sem ALLOW_BILLABLE_EVALS=1 antes de abrir qualquer modelo', async () => {
    const open = vi.fn<OpenModel>();
    await expect(main([], { AI_GATEWAY_API_KEY: 'k' }, open)).rejects.toThrow(
      'ALLOW_BILLABLE_EVALS=1',
    );
    expect(open).not.toHaveBeenCalled();
  });

  it('roda os 11 turnos para 2 modelos falsos e grava o relatório', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const outDir = await mkdtemp(join(tmpdir(), 'pulso-compare-'));
    dirs.push(outDir);
    const seen: ContextPack[] = [];
    const open: OpenModel = async (model): Promise<ModelRunner> => ({
      close: async () => undefined,
      async decide(context) {
        if (model === 'fake/a') seen.push(context);
        const customer = context.recent_messages.at(-1)!.body;
        const raw =
          model === 'fake/b'
            ? reply(context, { texto: 'objeto em vez de lista' })
            : customer === TURNS[9]!.customer
              ? reply(context, ['Vou chamar uma pessoa pra você.'], {
                  proposed_action: 'HANDOFF',
                  handoff: {
                    requested: true,
                    reason: 'pediu pessoa',
                    reason_code: 'CUSTOMER_ASKED_PERSON',
                  },
                })
              : reply(context, ['Fazemos sim! Me conta mais?']);
        return { raw, steps: [{ inputTokens: 100, outputTokens: 10, costUsd: 0.001 }] };
      },
    });

    const { markdownPath, jsonPath } = await main(
      ['--models', 'fake/a,fake/b', '--runs', '1', '--out', outDir],
      { ALLOW_BILLABLE_EVALS: '1', AI_GATEWAY_API_KEY: 'segredo-do-teste' },
      open,
    );

    const markdown = await readFile(markdownPath, 'utf8');
    const json = await readFile(jsonPath, 'utf8');
    const { summary, results } = JSON.parse(json);
    expect(markdown).toContain('## fake/b — conversa 1');
    expect(markdown + json).not.toContain('segredo-do-teste');
    expect(results[0].runs[0]).toHaveLength(11);
    expect(results[1].runs[0]).toHaveLength(11);
    expect(summary[0]).toMatchObject({ schemaValidPercent: 100, costSources: ['gateway'] });
    expect(summary[0].costPerConversationUsd).toBeCloseTo(0.011, 10);
    expect(summary[1]).toMatchObject({ schemaValidPercent: 0 });
    expect(results[1].runs[0][0].rawSchemaIssues).toContain('reply_parts:invalid_type');
    expect(results[1].runs[0][0]).toMatchObject({ accepted: false, outcome: 'fallback' });
    expect(results[1].runs[0][0]).not.toHaveProperty('rawOutput');
    expect(results[1].runs[0][0]).not.toHaveProperty('decision');

    // O Context Pack de cada turno vê a conversa anterior, o catálogo e a
    // Pendência aberta pelo Handoff, como no worker.
    const last = seen.at(-1)!;
    expect(seen[1]!.recent_messages.map((message) => message.direction)).toEqual([
      'INBOUND',
      'OUTBOUND',
      'INBOUND',
    ]);
    expect(last.approved_catalog?.length).toBeGreaterThan(0);
    expect(last.open_pendencies?.map((item) => item.subject)).toContain('atendimento');
  });

  it('--dump-decisions grava a saída bruta e a decisão final de cada turno', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const outDir = await mkdtemp(join(tmpdir(), 'pulso-compare-'));
    dirs.push(outDir);
    const open: OpenModel = async () => ({
      close: async () => undefined,
      decide: async (context) => ({
        raw: reply(context, { texto: 'chave segredo-do-teste' }),
        steps: [],
      }),
    });

    const { jsonPath } = await main(
      ['--models', 'fake/b', '--runs', '1', '--dump-decisions', '--out', outDir],
      { ALLOW_BILLABLE_EVALS: '1', AI_GATEWAY_API_KEY: 'segredo-do-teste' },
      open,
    );

    const json = await readFile(jsonPath, 'utf8');
    const turns = JSON.parse(json).results[0].runs[0];
    expect(turns).toHaveLength(11);
    expect(turns[1].rawOutput.reply_parts).toEqual({ texto: 'chave [redacted]' });
    expect(turns[1].decision).toMatchObject({
      proposed_action: 'REPLY_ONLY',
      reply_parts: ['Banho porte pequeno custa R$\u00a050,00 por banho. Posso fechar pra você?'],
    });
  });
});
