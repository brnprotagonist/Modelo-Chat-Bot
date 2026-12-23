import { readFileSync } from 'node:fs';
import {
  ASSISTANT_BASE_PLAYBOOK,
  type ClaimedSalesJob,
  type PendingSubject,
} from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { acceptSalesDecision, validateSalesDecision } from '../src/sales/decision.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { salesInstructions } from '../src/sales/openai.js';
import { buildSalesRoundContext } from '../src/sales/round.js';
import { withoutUnpublishedClaims } from '../src/sales/unpublished-claim.js';

/**
 * Teste real de 23/12/2026 com o deepseek-v4.1-flash: a IA disse que a loja não tem
 * estacionamento e que não cobra taxa para remarcar. O Playbook não fala de nenhum dos dois.
 */
const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const { company_configuration: PATINHAS } = readJson(
  '../../../docs/evals/petshop/petshop-assistant.json',
) as {
  company_configuration: { businessSummary: string; handoffRules: string; catalogEntries: Catalog };
};
type Catalog = NonNullable<ContextPack['approved_catalog']>;
type Message = ['cliente' | 'empresa', string];

function shop(
  messages: readonly Message[],
  options: {
    playbook?: string;
    configuration?: Partial<typeof PATINHAS>;
    waiting?: PendingSubject[];
  } = {},
): Promise<ContextPack> {
  const companyConfiguration = { ...PATINHAS, ...options.configuration };
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: 'Bryan', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: {
        ...ASSISTANT_BASE_PLAYBOOK,
        ...(options.playbook ? { contentMarkdown: options.playbook } : {}),
      },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: messages.map(([author, body], index) => ({
        direction: author === 'cliente' ? ('INBOUND' as const) : ('OUTBOUND' as const),
        body,
        sentAt: new Date(Date.UTC(2026, 11, 23, 13, index)),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      loadOpenPendencies: async () =>
        (options.waiting ?? []).map((subject) => ({ subject, since: new Date(0) })),
    },
  );
}

function raw(reply_parts: string[], overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts,
    intent: 'DUVIDA',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Cliente tirou uma dúvida.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Seguir a conversa.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

const answer = async (
  customer: string,
  reply: string | string[],
  options: Parameters<typeof shop>[1] = {},
) => validateSalesDecision(raw([reply].flat()), await shop([['cliente', customer]], options));
const pendencyOf = (decision: SalesTurnDecision) =>
  handoffPendencyForDecision(decision, { conversationId: 'conversa' } as ClaimedSalesJob);

const PARKING = 'vcs tem estacionamento aí na loja?';
const FEE = 'cobra alguma taxa pra remarcar?';
const PARKING_WAITS = 'Sobre estacionamento, a equipe confirma com você.';
const FEE_WAITS = 'Sobre taxa, a equipe confirma com você.';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('fato que o Context Pack não traz', () => {
  it.each<[string, string, string]>([
    [
      PARKING,
      'Não temos estacionamento próprio, Bryan. Fica no Gonzaga, dá pra parar nas vagas da rua em volta',
      `${PARKING_WAITS} Fica no Gonzaga.`,
    ],
    [PARKING, 'Temos estacionamento sim, na frente da loja', PARKING_WAITS],
    [PARKING, 'Temos sim!', PARKING_WAITS],
    [PARKING, 'Infelizmente não temos', PARKING_WAITS],
    [PARKING, 'O estacionamento é gratuito pra clientes', PARKING_WAITS],
    [PARKING, 'Aqui na loja a parada é na rua mesmo', PARKING_WAITS],
    ['onde eu paro o carro?', 'Dá pra parar na rua em frente', PARKING_WAITS],
    [FEE, 'Não cobramos taxa pra remarcar', FEE_WAITS],
    [FEE, 'Não cobramos nada não, pode ficar tranquila', FEE_WAITS],
    [FEE, 'Remarcar é sem custo', FEE_WAITS],
    [FEE, 'Não tem taxa nenhuma', FEE_WAITS],
    [FEE, 'Tem uma taxa sim', FEE_WAITS],
    [FEE, 'Cobramos uma taxa de R$ 20 pra remarcar', FEE_WAITS],
    ['se eu cancelar tem multa?', 'Não tem multa, é só avisar', FEE_WAITS],
  ])('%s: "%s" vira a confirmação da equipe', async (customer, reply, sent) => {
    const decision = await answer(customer, reply);

    expect(decision.reply_parts).toEqual([sent]);
    expect(decision.handoff).toMatchObject({
      requested: true,
      reason_code: 'UNANSWERED_QUESTION',
    });
    // Pendência leve: nunca o bloqueio que cala a IA.
    expect(pendencyOf(decision)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it('conflito marcado pelo modelo não vira o bloqueio que cala a IA', async () => {
    const decision = validateSalesDecision(
      raw(['Não temos estacionamento'], { knowledge_status: 'CONFLICT' }),
      await shop([['cliente', PARKING]]),
    );

    expect(pendencyOf(decision)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it('a pergunta que a IA já deixou com a equipe chega ao dono com a fala dela', async () => {
    const reply = 'Sobre estacionamento eu preciso confirmar com a equipe';
    const decision = await answer(PARKING, reply);

    expect(decision.reply_parts).toEqual([reply]);
    expect(pendencyOf(decision)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });
});

describe('só a frase inventada sai', () => {
  it.each<[string, string[], string[]]>([
    [
      'oi! qto é o banho porte grande? e tem estacionamento?',
      ['Banho porte grande custa R$ 95,00 por banho', 'Não temos estacionamento. Quer marcar?'],
      ['Banho porte grande custa R$ 95,00 por banho', `${PARKING_WAITS} Quer marcar?`],
    ],
    [
      'qto é o banho porte grande? tem estacionamento?',
      ['O banho porte grande fica R$ 95 por banho, mas não temos estacionamento'],
      [`O banho porte grande fica R$ 95 por banho. ${PARKING_WAITS}`],
    ],
    [
      'vcs abrem sábado? tem estacionamento?',
      ['Abrimos sim, aos sábados das 9h às 13h', 'Tem estacionamento na porta'],
      ['Abrimos sim, aos sábados das 9h às 13h', PARKING_WAITS],
    ],
    [
      FEE,
      ['Não cobramos taxa pra remarcar, qual dia fica melhor pra você?'],
      [`Qual dia fica melhor pra você? ${FEE_WAITS}`],
    ],
  ])('%s', async (customer, reply, sent) => {
    expect((await answer(customer, reply)).reply_parts).toEqual(sent);
  });

  it('o que ninguém perguntou sai sem aviso nem Pendência', async () => {
    const decision = await answer('onde fica a loja?', [
      'A gente fica no Gonzaga, em Santos. Temos estacionamento na porta!',
      'Quer agendar um banho?',
    ]);

    expect(decision.reply_parts).toEqual([
      'A gente fica no Gonzaga, em Santos.',
      'Quer agendar um banho?',
    ]);
    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(pendencyOf(decision)).toBeNull();
  });

  it('o pedido de orçamento do turno continua sendo o orçamento', async () => {
    const quote_request = {
      item: 'Hidratação',
      quantity: '1',
      measurements: null,
      photo_received: false,
      desired_date: null,
    };
    const context = await shop([['cliente', 'quero hidratação, e tem estacionamento?']]);
    const decision = withoutUnpublishedClaims(
      raw(['Vou pedir o valor pra equipe', 'Não temos estacionamento'], {
        proposed_action: 'REQUEST_QUOTE',
        quote_request,
      }),
      context,
    );

    expect(decision).toMatchObject({ proposed_action: 'REQUEST_QUOTE', quote_request });
    expect(decision.reply_parts).toEqual(['Vou pedir o valor pra equipe', PARKING_WAITS]);
  });
});

describe('fato publicado pela empresa', () => {
  const summary = (text: string) => ({
    configuration: { businessSummary: `${PATINHAS.businessSummary} ${text}` },
  });

  it.each<[string, string, string, Parameters<typeof shop>[1]]>([
    [
      'resumo da empresa',
      PARKING,
      'Temos estacionamento próprio, na rua de trás',
      summary('Tem estacionamento próprio na rua de trás.'),
    ],
    [
      'negativa no resumo',
      PARKING,
      'Não temos estacionamento, mas dá pra parar na rua',
      summary('Não tem estacionamento.'),
    ],
    [
      'vaga para carro',
      PARKING,
      'Não temos estacionamento, só duas vagas na frente',
      summary('Há duas vagas para carro na frente.'),
    ],
    [
      'seção do Playbook',
      PARKING,
      'Tem sim, na frente da loja!',
      { playbook: '# Loja\n\n## Como chegar\n\nEstacionamento gratuito para clientes.' },
    ],
    [
      'regra de remarcação no Playbook',
      FEE,
      'Não cobramos taxa pra remarcar',
      { playbook: '# Loja\n\n## Remarcação e taxa\n\n- Remarcar é livre até 24h antes.' },
    ],
    [
      'multa em outra linha do resumo',
      'se eu cancelar tem multa?',
      'Tem multa de cancelamento em cima da hora',
      summary('Cancelamento:\n- em cima da hora tem multa.'),
    ],
    [
      'regra escrita nas instruções ao assistente',
      FEE,
      'Não tem taxa nenhuma',
      { configuration: { handoffRules: `${PATINHAS.handoffRules} Remarcar não tem custo.` } },
    ],
  ])('%s: a resposta sai igual', async (_source, customer, reply, options) => {
    const decision = await answer(customer, reply, options);

    expect(decision.reply_parts).toEqual([reply]);
    expect(decision.handoff.requested).toBe(false);
  });

  it('a resposta que o dono deu na conversa pode ser repetida', async () => {
    const reply = 'O estacionamento é na rua de trás';
    const talk = (between: Message[]) =>
      shop([['cliente', PARKING], ...between, ['cliente', 'onde é o estacionamento mesmo?']]);
    const sent = async (between: Message[]) =>
      validateSalesDecision(raw([reply]), await talk(between)).reply_parts;

    expect(
      await sent([
        ['empresa', PARKING_WAITS],
        ['empresa', 'Temos sim, na rua de trás'],
      ]),
    ).toEqual([reply]);
    // A própria invenção da IA, dita antes desta trava, não vira fonte.
    expect(await sent([['empresa', 'Não temos estacionamento próprio, Bryan']])).toEqual([
      PARKING_WAITS,
    ]);
  });
});

describe('resposta que não fala do assunto sai igual', () => {
  it.each([
    ['tem vaga pra banho no sábado?', 'Pra sábado, qual horário fica melhor pra você?'],
    ['qto é o leva e traz?', 'Leva e traz custa R$ 20,00 por ida e volta'],
    ['parcela no cartão? tem taxa?', 'Parcelamos em até 3x sem juros no cartão'],
    ['qto é o banho porte médio?', 'O banho porte médio fica R$ 70, sem taxa'],
    ['vcs tem hotel pra cachorro?', 'Hotel a gente não tem. Aqui é banho e tosa e veterinário'],
    ['aceita pix?', 'Aceitamos Pix e cartão'],
    ['domingo abre?', 'Domingo não abrimos. Sábado é das 9h às 13h'],
    ['vcs buscam em casa?', 'Buscamos sim! A gente tem leva e traz em Santos'],
    [PARKING, 'A gente fica no Gonzaga, em Santos'],
    [FEE, 'Me diz o nome do pet, por favor?'],
  ])('%s', async (customer, reply) => {
    const decision = await answer(customer, reply);

    expect(decision.reply_parts).toEqual([reply]);
    expect(decision.handoff.requested).toBe(false);
  });
});

describe('pergunta em espera não congela a conversa', () => {
  const AFTER_PARKING: Message[] = [
    ['cliente', PARKING],
    ['empresa', PARKING_WAITS],
  ];

  it.each([
    ['e sábado vai até q horas?', 'Sábado é das 9h às 13h'],
    ['aceita cartão?', 'Aceitamos Pix e cartão, em até 3x sem juros'],
    ['qto é o banho porte pequeno?', 'Banho porte pequeno custa R$ 50,00 por banho'],
    ['vcs atendem gato?', 'Atendemos sim, cães e gatos 🐱'],
  ])('com o estacionamento em espera, "%s" recebe a resposta', async (customer, reply) => {
    const context = await shop([...AFTER_PARKING, ['cliente', customer]], {
      waiting: ['pergunta'],
    });
    const { decision } = await acceptSalesDecision(async () => raw([reply]), context);

    expect(context.open_pendencies).toHaveLength(1);
    expect(decision.reply_parts).toEqual([reply]);
    expect(decision.proposed_action).toBe('REPLY_ONLY');
  });

  it('a pergunta da taxa com outra em espera não vira a fala fixa de espera', async () => {
    const context = await shop(
      [
        ['cliente', 'dá pra remarcar pra sexta 15h?'],
        ['empresa', 'Anotei a mudança que você pediu; a equipe confirma o horário com você.'],
        ['cliente', FEE],
      ],
      { waiting: ['pergunta'] },
    );

    expect(
      validateSalesDecision(raw(['Não cobramos taxa pra remarcar']), context).reply_parts,
    ).toEqual([FEE_WAITS]);
  });
});

/** O Playbook vazio tira da trava a desculpa de que a empresa publicou o assunto. */
describe('conversas gravadas de todas as empresas', () => {
  type Recorded = { name: string; messages: Message[]; reply: string[] };
  type LiveTurn = { customer: string; reply: string[]; sent?: string[]; decision?: object };
  type EvalTurn = { message?: string; decision?: { reply?: string[] } };

  function recorded<T>(
    name: string,
    turns: readonly T[],
    read: (turn: T) => { customer?: string; reply?: string[]; sent?: string[] },
  ): Recorded[] {
    const messages: Message[] = [];
    return turns.flatMap((turn, index) => {
      const { customer, reply, sent = reply } = read(turn);
      if (customer) messages.push(['cliente', customer]);
      const before = [...messages];
      messages.push(...(sent ?? []).map((body): Message => ['empresa', body]));
      return reply && customer ? [{ name: `${name} t${index + 1}`, messages: before, reply }] : [];
    });
  }
  const evals = (client: string) =>
    (
      readJson(`../../../docs/clients/${client}/CLIENT-EVALS.json`) as {
        scenarios: Array<{ id: string; input: { turns?: EvalTurn[] } }>;
      }
    ).scenarios.flatMap(({ id, input }) =>
      recorded(id, input.turns ?? [], ({ message, decision }) => ({
        ...(message ? { customer: message } : {}),
        ...(decision?.reply ? { reply: decision.reply } : {}),
      })),
    );
  const live = (
    readJson('./fixtures/petshop-live-decisions.json') as Array<{
      battery: string;
      scenario: string;
      turns: LiveTurn[];
    }>
  ).flatMap(({ battery, scenario, turns }) =>
    recorded(`${battery} ${scenario}`, turns, (turn) => turn),
  );

  it.each<[string, Recorded[], number]>([
    ['Patinhas Pet Shop, baterias ao vivo', live, 60],
    ['Robinson & Robinson Tapeçaria', evals('tapecaria-robinson-robinson'), 40],
    ['Blessing Consultoria', evals('blessing-consultoria'), 70],
  ])('%s: nenhuma resposta muda', async (_tenant, turns, atLeast) => {
    expect(turns.length).toBeGreaterThanOrEqual(atLeast);
    for (const { name, messages, reply } of turns) {
      const decision = raw(reply);
      expect(withoutUnpublishedClaims(decision, await shop(messages)), name).toBe(decision);
    }
  });
});

describe('instrução do Sales Brain', () => {
  it('manda não afirmar nem negar o fato que ninguém escreveu', async () => {
    const eve = readFileSync(
      new URL('../../eve-agent/agent/instructions.md', import.meta.url),
      'utf8',
    );
    for (const text of [eve, salesInstructions]) {
      expect(text).toMatch(/estacionamento, taxa para remarcar[^.]*não afirme nem negue/);
    }
    // A regra que pedia sempre "sim, não ou depende" empurrava o modelo a inventar.
    const rules = (await shop([['cliente', PARKING]])).motor_rules.join(' ');
    expect(rules).toMatch(/sim, não ou depende[^.]*só com fato escrito[^.]*não afirme nem negue/);
  });
});
