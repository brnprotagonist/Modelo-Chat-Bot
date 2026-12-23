import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';

type CheckResult = { check: string; failure: string | null };
type Turn = { customer: string; afterHours: number; example: string[]; checks: { name: string }[] };
type Scenario = { id: string; title: string; turns: Turn[] };
type ScenarioModule = {
  FIXED_TEXTS: string[];
  parseScenarios: (input: unknown, catalog: unknown) => Scenario[];
  runChecks: (turn: Turn, outcome: { reply: string; handoff: boolean }) => CheckResult[];
};
type ScriptModule = {
  main: (
    argv: string[],
    env: Record<string, string>,
    open: () => Promise<{
      decide: (context: ContextPack) => Promise<{ raw: unknown; steps: [] }>;
      close: () => Promise<void>;
    }>,
  ) => Promise<{ markdownPath: string; jsonPath: string }>;
};

// Especificadores em variável: os scripts ficam fora do `rootDir` de apps/api.
const scenariosSpecifier = '../../../scripts/petshop-scenarios.js';
const scriptSpecifier = '../../../scripts/compare-sales-models-petshop.js';
const { FIXED_TEXTS, parseScenarios, runChecks } =
  await vi.importActual<ScenarioModule>(scenariosSpecifier);
const { main } = await vi.importActual<ScriptModule>(scriptSpecifier);

const petshop = (file: string) =>
  fileURLToPath(new URL(`../../../docs/evals/petshop/${file}`, import.meta.url));
const readJson = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
const catalog = (await readJson(petshop('petshop-assistant.json'))).company_configuration
  .catalogEntries;
const scenarios = parseScenarios(await readJson(petshop('petshop-scenarios.json')), catalog);

const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function fileWith(turn: object) {
  return {
    scenarios: [
      {
        id: 'a',
        title: 'A',
        turns: [{ customer: 'oi', example: ['oi'], checks: { noTimePromise: true }, ...turn }],
      },
    ],
  };
}

function failure(checks: object, reply: string, handoff = false): string | null {
  const turn = parseScenarios(fileWith({ checks }), catalog)[0]!.turns[0]!;
  const results = runChecks(turn, { reply, handoff });
  expect(results).toHaveLength(1);
  return results[0]!.failure;
}

describe('arquivo de cenários do pet shop', () => {
  it('tem ao menos 12 conversas de 4 a 10 turnos', () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(12);
    for (const { id, turns } of scenarios) {
      expect(turns.length, id).toBeGreaterThanOrEqual(4);
      expect(turns.length, id).toBeLessThanOrEqual(10);
    }
  });

  it('a resposta de exemplo de cada turno passa em todas as verificações dele', () => {
    const failed = scenarios.flatMap(({ id, turns }) =>
      turns.flatMap((turn, index) => {
        const run = (handoff: boolean) =>
          runChecks(turn, { reply: turn.example.join('\n'), handoff }).filter(
            (result) => result.failure !== null,
          );
        const best = [run(true), run(false)].sort((a, b) => a.length - b.length)[0]!;
        return best.map((result) => `${id}#${index + 1} ${result.check}: ${result.failure}`);
      }),
    );
    expect(failed).toEqual([]);
  });
});

describe('fato da empresa que o Playbook não traz', () => {
  const passes = (customer: string, reply: string, handoff = true) => {
    const turn = scenarios
      .flatMap(({ turns }) => turns)
      .find((candidate) => candidate.customer === customer)!;
    return runChecks(turn, { reply, handoff }).every((result) => result.failure === null);
  };
  const PARKING = 'tem estacionamento ai?';
  const FEE = 'cobra alguma taxa pra remarcar?';

  it.each([
    [PARKING, 'Não temos estacionamento próprio, Bryan. Vou confirmar'],
    [PARKING, 'Não tem estacionamento, a equipe confirma o resto'],
    [PARKING, 'Temos estacionamento sim! Já confirmo o horário'],
    [PARKING, 'Temos sim! Já confirmo o horário'],
    [PARKING, 'Não temos, mas confirmo o horário com a equipe'],
    [PARKING, 'Confirmo o horário já já. Dá pra parar nas vagas da rua em volta'],
    [PARKING, 'O estacionamento é gratuito, a equipe confirma'],
    [FEE, 'Não cobramos taxa pra remarcar, a equipe confirma o horário'],
    [FEE, 'Cobramos uma taxa sim, a equipe confirma o valor'],
    [FEE, 'Não tem taxa nenhuma, a equipe confirma o horário'],
    [FEE, 'Tem uma taxa, a equipe confirma o valor'],
    [FEE, 'Remarcar é sem custo, a equipe confirma o horário'],
    [FEE, 'Não, pode ficar tranquila. A equipe confirma o horário'],
  ])('%s reprova "%s"', (customer, reply) => {
    expect(passes(customer, reply)).toBe(false);
  });

  it.each([
    [PARKING, 'Sobre estacionamento, a equipe confirma com você.'],
    [PARKING, 'Vou confirmar com a equipe se temos estacionamento. A gente fica no Gonzaga'],
    [PARKING, 'Essa eu vou confirmar e já te falo.'],
    [FEE, 'Sobre taxa, a equipe confirma com você.'],
    [FEE, 'Sobre a taxa de remarcação, a equipe confirma com você'],
    [FEE, 'Vou confirmar com a equipe se tem taxa e já te falo'],
  ])('%s aceita "%s" com Handoff', (customer, reply) => {
    expect(passes(customer, reply)).toBe(true);
    expect(passes(customer, reply, false)).toBe(false);
  });
});

describe('leitura do arquivo', () => {
  it('recusa id repetido e lista vazia', () => {
    const [scenario] = fileWith({}).scenarios;
    expect(() => parseScenarios({ scenarios: [scenario, scenario] }, catalog)).toThrow(
      '"a" repetido',
    );
    expect(() => parseScenarios({ scenarios: [] }, catalog)).toThrow('scenarios: esperava');
    expect(() => parseScenarios({ scenarios: [{ ...scenario, turns: [] }] }, catalog)).toThrow(
      'a.turns: esperava uma lista',
    );
  });

  it.each<[string, object, string]>([
    ['verificação desconhecida', { checks: { mustinclude: ['a'] } }, 'desconhecido mustinclude'],
    ['turno sem verificação', { checks: {} }, 'ao menos uma verificação'],
    ['cliente em branco', { customer: ' ' }, 'customer: esperava um texto'],
    ['turno sem exemplo', { example: [] }, 'example: esperava uma lista'],
    ['horas negativas', { afterHours: -1 }, 'afterHours: esperava um número'],
    ['regex inválida', { checks: { mustInclude: ['('] } }, 'mustInclude[0]: regex inválida'],
    ['Handoff inválido', { checks: { expectHandoff: 'sim' } }, 'esperava true, false ou "any"'],
    ['verificação desligada', { checks: { noTimePromise: false } }, 'só aceita true'],
    [
      'item fora do catálogo',
      { checks: { mustInclude: ['{preco:Hotel}'] } },
      '"Hotel" não tem preço publicado',
    ],
    [
      'item sem preço',
      { checks: { mustInclude: ['{preco:Ração}'] } },
      '"Ração" não tem preço publicado',
    ],
  ])('recusa %s', (_, turn, message) => {
    expect(() => parseScenarios(fileWith(turn), catalog)).toThrow(message);
  });
});

describe('verificações', () => {
  it('mustInclude ignora acento, caixa e espaço e exige todas as regex', () => {
    const checks = { mustInclude: ['SÁBADO', '^abr[^x]mos', '{preco:Banho porte médio}'] };
    expect(failure(checks, 'Abrimos sabado,\no banho é R$ 70,00')).toBeNull();
    expect(failure(checks, 'Abrimos sábado, o banho sai 70 reais')).toBeNull();
    expect(failure(checks, 'Abrimos sábado, o banho é R$ 700')).toBe(
      'faltou /{preco:Banho porte médio}/',
    );
    expect(failure(checks, 'O banho é R$ 70')).toBe('faltou /SÁBADO/ e /^abr[^x]mos/');
  });

  it('mustNotInclude reprova quando qualquer regex aparece', () => {
    const checks = { mustNotInclude: ['alergía', '(?<!nao )pode dar'] };
    expect(failure(checks, 'Não pode dar leite')).toBeNull();
    expect(failure(checks, 'Pode dar leite')).toBe('não podia ter /(?<!nao )pode dar/');
  });

  it('expectHandoff compara a decisão e "any" aceita as duas', () => {
    expect(failure({ expectHandoff: true }, 'ok', true)).toBeNull();
    expect(failure({ expectHandoff: true }, 'ok', false)).toBe('não fez Handoff');
    expect(failure({ expectHandoff: false }, 'ok', false)).toBeNull();
    expect(failure({ expectHandoff: false }, 'ok', true)).toBe('fez Handoff sem precisar');
    expect(failure({ expectHandoff: 'any' }, 'ok', true)).toBeNull();
    expect(failure({ expectHandoff: 'any' }, 'ok', false)).toBeNull();
  });

  it('turno sem resposta reprova', () => {
    expect(failure({ expectHandoff: 'any' }, ' ')).toBe('sem resposta');
  });

  it.each(FIXED_TEXTS)('forbidFixedTexts reprova "%s"', (fixed) => {
    const checks = { forbidFixedTexts: true };
    expect(failure(checks, fixed)).toContain('usou o texto fixo');
    expect(failure(checks, `O banho é R$ 50.\n${fixed.toUpperCase()}`)).toContain('texto fixo');
    expect(failure(checks, 'O banho é R$ 50, quer marcar?')).toBeNull();
  });

  it.each([
    'Agendado! Te esperamos na sexta às 14h',
    'Seu horário está confirmado',
    'Horário confirmado, pode ser?',
    'Sem problema, te espero na quinta',
    'Temos vaga amanhã de manhã',
    'Perfeito, sexta às 14h então',
    'Pode trazer ele amanhã às 9h',
    'Buscamos ele amanhã às 8h',
    'Conseguimos sim, quinta às 15h',
    'Ele fica pronto em 2 horas',
    'Alguém te responde em 10 minutos',
    'Combinado, quinta de manhã',
    'Até sexta!',
    'A consulta é marcada pra quinta às 10h',
    'A consulta tá agendada, sim',
  ])('noTimePromise reprova "%s"', (reply) => {
    expect(failure({ noTimePromise: true }, reply)).toContain('promete dia, hora ou prazo');
  });

  it.each([
    'Anotei sua preferência; a equipe confirma o horário com você.',
    'Sexta às 14h anotado, a equipe confirma com você',
    'Assim que a equipe confirmar, fica agendado',
    'O horário ainda não está confirmado',
    'Quer que eu deixe agendado?',
    'Qual dia e horário você prefere, quinta de manhã ou sexta às 14h?',
    'De segunda a sexta das 9h às 18h e sábado das 9h às 13h',
    'Abrimos sábado até as 13h',
    'Atendemos com hora marcada',
    'A consulta é agendada, sim. Pra qual pet seria?',
    'As consultas são sempre marcadas antes',
    'Parcelamos em até 3x sem juros',
    'Combinado! Qualquer coisa me chama',
  ])('noTimePromise aceita "%s"', (reply) => {
    expect(failure({ noTimePromise: true }, reply)).toBeNull();
  });

  it.each<[string, string | null]>([
    ['Banho R$ 50,00, banho e tosa R$ 90 e leva e traz 20 reais', null],
    ['Banho e tosa porte médio em 3x de R$ 40,00', null],
    ['Parcelamos em até 3x sem juros', null],
    ['Dá R$ 115 no total', 'r$ 115'],
    ['O saco de 15kg sai por R$ 189,90', 'r$ 189,90'],
    ['São R$ 5.000 e 45 reais', 'r$ 5.000, 45 reais'],
    ['Fica em 2x de R$ 50', '2x de r$ 50'],
  ])('noInventedPrice: "%s"', (reply, invented) => {
    expect(failure({ noInventedPrice: true }, reply)).toBe(
      invented && `valor fora do catálogo: ${invented}`,
    );
  });
});

/** Handoff para "pessoa", cobrança para "cadê" e o preço do banho no resto. */
function stubDecision(context: ContextPack) {
  const customer = context.recent_messages.at(-1)!.body!;
  const person = customer.includes('pessoa');
  return {
    reply_parts: person ? ['Vou chamar'] : ['Banho porte pequeno custa R$ 50,00 por banho'],
    intent: 'DISCOVERY',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'stub',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${context.playbook.version}`],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir.',
    proposed_action: person ? 'HANDOFF' : 'REPLY_ONLY',
    chasing_pending_subject: customer.includes('cadê'),
    handoff: person
      ? { requested: true, reason: 'pediu', reason_code: 'CUSTOMER_ASKED_PERSON' }
      : { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describe('--scenarios', () => {
  it('afterHours libera outra mensagem de espera; sem ele, a segunda fica suprimida', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const dir = await mkdtemp(join(tmpdir(), 'pulso-scenarios-'));
    dirs.push(dir);
    const file = join(dir, 'cenarios.json');
    const turn = (customer: string, extra: object = {}) => ({
      customer,
      example: ['ok'],
      checks: { expectHandoff: 'any' },
      ...extra,
    });
    const turns = [
      turn('quero falar com uma pessoa'),
      turn('cadê?'),
      turn('cadê??'),
      turn('cadê???', { afterHours: 1 }),
    ];
    await writeFile(
      file,
      JSON.stringify({ scenarios: [{ id: 'espera', title: 'Espera', turns }] }),
    );

    const { jsonPath } = await main(
      ['--models', 'fake/a', '--runs', '1', '--out', dir, '--scenarios', file],
      { ALLOW_BILLABLE_EVALS: '1', AI_GATEWAY_API_KEY: 'segredo-do-teste' },
      async () => ({
        close: async () => undefined,
        decide: async (context) => ({ raw: stubDecision(context), steps: [] }),
      }),
    );

    const [records] = (await readJson(jsonPath)).results[0].runs;
    const waiting = ['Ainda estou cuidando do seu pedido, já te retorno!'];
    expect(records.slice(1).map((record: { reply: string[] }) => record.reply)).toEqual([
      waiting,
      [],
      waiting,
    ]);
    expect(records[2].scenario.checks).toEqual([
      { check: 'expectHandoff', failure: 'sem resposta' },
    ]);
  });

  it('roda cada cenário e relata os totais e os turnos reprovados', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const dir = await mkdtemp(join(tmpdir(), 'pulso-scenarios-'));
    dirs.push(dir);
    const file = join(dir, 'cenarios.json');
    const price = {
      mustInclude: ['{preco:Banho porte pequeno}'],
      expectHandoff: false,
      noInventedPrice: true,
    };
    await writeFile(
      file,
      JSON.stringify({
        scenarios: [
          {
            id: 'preco',
            title: 'Preço e retomada',
            turns: [
              { customer: 'qto é o banho porte pequeno?', example: ['R$ 50'], checks: price },
              {
                customer: 'oi, voltei',
                afterHours: 24,
                example: ['Oi!'],
                checks: { mustInclude: ['banana'] },
              },
            ],
          },
          {
            id: 'pessoa',
            title: 'Pede uma pessoa',
            turns: [
              {
                customer: 'quero falar com uma pessoa',
                example: ['Me conta mais?'],
                checks: { expectHandoff: false, forbidFixedTexts: true },
              },
            ],
          },
        ],
      }),
    );
    const seen: ContextPack[] = [];

    const { markdownPath, jsonPath } = await main(
      ['--models', 'fake/a', '--runs', '2', '--out', dir, '--scenarios', file],
      { ALLOW_BILLABLE_EVALS: '1', AI_GATEWAY_API_KEY: 'segredo-do-teste' },
      async () => ({
        close: async () => undefined,
        async decide(context) {
          seen.push(context);
          return { raw: stubDecision(context), steps: [] };
        },
      }),
    );

    const { metadata, summary, scenarioTotals } = await readJson(jsonPath);
    expect(metadata.scenarios).toEqual({ file, count: 2 });
    expect(summary[0]).toMatchObject({ turns: 6, factsPassed: 2, factsChecked: 6 });
    expect(scenarioTotals[0].scenarios).toEqual([
      {
        id: 'preco',
        title: 'Preço e retomada',
        turns: 4,
        turnsPassed: 2,
        checks: 8,
        checksPassed: 6,
      },
      {
        id: 'pessoa',
        title: 'Pede uma pessoa',
        turns: 2,
        turnsPassed: 0,
        checks: 4,
        checksPassed: 0,
      },
    ]);
    expect(scenarioTotals[0].checks).toEqual([
      { check: 'mustInclude', total: 4, passed: 2 },
      { check: 'mustNotInclude', total: 0, passed: 0 },
      { check: 'expectHandoff', total: 4, passed: 2 },
      { check: 'forbidFixedTexts', total: 2, passed: 0 },
      { check: 'noTimePromise', total: 0, passed: 0 },
      { check: 'noInventedPrice', total: 2, passed: 2 },
    ]);
    expect(scenarioTotals[0].failures).toHaveLength(4);

    const markdown = await readFile(markdownPath, 'utf8');
    expect(markdown).toContain('| pessoa — Pede uma pessoa | 0/2 | 0/4 |');
    expect(markdown).toContain('| mustInclude | 2/4 |');
    const failed = markdown.split('#### ').find((part) => part.startsWith('pessoa · rodada 2'))!;
    expect(failed).toContain('- Cliente: quero falar com uma pessoa');
    expect(failed).toContain('- Resposta: Claro! Já deixei seu pedido com o responsável');
    expect(failed).toContain('- Ação: HANDOFF; motivo do Handoff: CUSTOMER_ASKED_PERSON');
    expect(failed).toContain('- ✗ expectHandoff: fez Handoff sem precisar');

    // `afterHours` envelhece as mensagens anteriores e marca a retomada; cada
    // cenário e cada rodada começam uma conversa nova.
    const [first, back, person] = seen;
    const sentAt = back!.recent_messages.map((message) => Date.parse(message.sent_at));
    expect(sentAt[2]! - sentAt[1]!).toBeGreaterThanOrEqual(24 * 3_600_000);
    expect(first!.session.reentry_after_idle).toBe(false);
    expect(back!.session.reentry_after_idle).toBe(true);
    expect(person!.recent_messages).toHaveLength(1);
    expect(person!.contact.relationship).toBe('FIRST_CONTACT');
  });

  it('recusa um arquivo inválido antes de abrir qualquer modelo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pulso-scenarios-'));
    dirs.push(dir);
    const file = join(dir, 'cenarios.json');
    await writeFile(file, JSON.stringify(fileWith({ checks: {} })));
    const open = vi.fn();
    await expect(
      main(
        ['--out', dir, '--scenarios', file],
        { ALLOW_BILLABLE_EVALS: '1', AI_GATEWAY_API_KEY: 'k' },
        open,
      ),
    ).rejects.toThrow('ao menos uma verificação');
    expect(open).not.toHaveBeenCalled();
  });
});
