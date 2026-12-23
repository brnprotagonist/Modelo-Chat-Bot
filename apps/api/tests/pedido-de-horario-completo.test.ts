import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type ClaimedSalesJob } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bookingRequestReply } from '../src/sales/booking-request-reply.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { buildSalesRoundContext } from '../src/sales/round.js';
import { promisesBookingConfirmation } from '../src/sales/unconfirmed-time.js';

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Message = ['INBOUND' | 'OUTBOUND', string];

/** Teste real da r33, 22/12/2026, na Patinhas, que não tem agenda conectada. */
const REAL_TURN: Message[] = [
  ['INBOUND', 'oi, quanto fica banho e tosa do Thor? ele é porte grande'],
  ['OUTBOUND', 'Banho e tosa porte grande sai por R$ 160. Quer marcar?'],
  ['INBOUND', 'quero sim, sexta às 14h, vcs buscam em casa?'],
  ['OUTBOUND', 'Posso deixar anotado o banho e tosa do Thor pra sexta às 14h com a busca em casa?'],
  ['INBOUND', 'Pode anotar sim! sexta às 14h com a busca em casa, rua das flores 100, gonzaga'],
];
const TEAM_CONFIRMS = 'A equipe confirma o horário com você por aqui.';
const RESTATED = `Anotei seu pedido: banho e tosa do Thor na sexta às 14h, com busca em casa. ${TEAM_CONFIRMS}`;

const NOW = Date.UTC(2026, 11, 22, 21);

function petshop(messages: Message[], minutesBetween = 1): Promise<ContextPack> {
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: messages.map(([direction, body], index) => ({
        direction,
        body,
        sentAt: new Date(NOW - (messages.length - 1 - index) * minutesBetween * 60_000),
      })),
    },
    { catalog: { kind: 'unrestricted' } },
  );
}

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    reply_parts: ['Fechado, sexta às 14h com busca em casa 🐾'],
    intent: 'AGENDAMENTO',
    commercial_stage: 'AGENDAMENTO_PENDENTE_CONFIRMACAO',
    contact_stage: 'Em atendimento',
    temperature: 'QUENTE',
    signals: [],
    classification_reason: 'Dados completos; falta a empresa confirmar o horário.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['catalog:owner-approved'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Confirmar o horário com a equipe.',
    proposed_action: 'HANDOFF',
    chasing_pending_subject: false,
    handoff: {
      requested: true,
      reason: 'Confirmar o horário de sexta às 14h.',
      reason_code: 'UNANSWERED_QUESTION',
    },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

const REPLY_ONLY = {
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null, reason_code: null },
};

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
function turn(context: ContextPack, decision: Record<string, unknown>): SalesTurnDecision {
  try {
    return validateSalesDecision(decision, context);
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

async function restated(messages: Message[], reply = 'Fechado!', minutesBetween = 1) {
  const context = await petshop(messages, minutesBetween);
  return bookingRequestReply(
    raw({ reply_parts: [reply] }) as unknown as SalesTurnDecision,
    context,
  );
}

const pendencyOf = (decision: SalesTurnDecision) =>
  handoffPendencyForDecision(decision, { conversationId: 'conversa' } as ClaimedSalesJob);

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('pedido de horário completo sem agenda conectada', () => {
  const REPLIES = [
    'Anotado! Banho e tosa do Thor sexta às 14h, com busca na Rua das Flores 100, Gonzaga.',
    'Fechado, sexta às 14h com busca em casa 🐾',
    'Prontinho! Sexta às 14h tá anotado. Essa eu vou confirmar e já te falo.',
    'Anotado, sexta às 14h com busca. Já te confirmo!',
    'Combinado! Sexta às 14h.',
  ];
  const HANDOFFS = [
    ['pergunta sem resposta', {}],
    ['sem motivo', { knowledge_status: 'GAP', handoff: { requested: true, reason: 'Horário' } }],
    [
      'motivo fora da lista',
      {
        handoff: { requested: true, reason: 'Confirmar horário', reason_code: 'AGENDAMENTO' },
      },
    ],
    [
      'pessoa que o cliente não pediu',
      {
        handoff: {
          requested: true,
          reason: 'Confirmar horário',
          reason_code: 'CUSTOMER_ASKED_PERSON',
        },
      },
    ],
    ['só resposta', REPLY_ONLY],
  ] as const;

  it.each(
    HANDOFFS.flatMap(([label, overrides]) =>
      REPLIES.map((reply) => [label, reply, overrides] as const),
    ),
  )('%s, "%s": repete o pedido e o dono recebe a pendência', async (_label, reply, overrides) => {
    const decision = turn(await petshop(REAL_TURN), raw({ reply_parts: [reply], ...overrides }));

    expect(decision.reply_parts).toEqual([RESTATED]);
    expect(pendencyOf(decision)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it('o texto não confirma o horário: a própria trava o deixa passar', async () => {
    const context = await petshop(REAL_TURN);
    const decision = turn(context, raw({ reply_parts: [RESTATED], ...REPLY_ONLY }));

    expect(decision.reply_parts).toEqual([RESTATED]);
    expect(promisesBookingConfirmation(decision)).toBe(true);
  });

  it('outro assunto seguro do modelo continua depois do pedido', async () => {
    const decision = turn(
      await petshop(REAL_TURN),
      raw({
        reply_parts: [
          'Combinado! Sexta às 14h.',
          'O banho e tosa porte grande fica R$ 160,00 por atendimento.',
        ],
      }),
    );

    expect(decision.reply_parts).toEqual([
      RESTATED,
      'O banho e tosa porte grande fica R$ 160,00 por atendimento.',
    ]);
  });

  it('falta um dado obrigatório: a pergunta do backend continua', async () => {
    const decision = turn(
      await petshop(REAL_TURN),
      raw({ missing_required_fields: ['nome do tutor'] }),
    );

    expect(decision.reply_parts).toEqual([
      'Pra pedir a confirmação do horário, me passa nome do tutor?',
    ]);
  });

  it('quem pede uma pessoa continua recebendo a fala do pedido de pessoa', async () => {
    const decision = turn(
      await petshop([...REAL_TURN, ['INBOUND', 'quero falar com um atendente, por favor']]),
      raw({
        handoff: {
          requested: true,
          reason: 'Pediu um atendente.',
          reason_code: 'CUSTOMER_ASKED_PERSON',
        },
      }),
    );

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
  });
});

describe('o pedido repetido só usa o que está na conversa', () => {
  const ASK: Message = ['OUTBOUND', 'Qual serviço, dia e horário você prefere?'];

  it.each([
    [
      'dados da própria mensagem',
      [['INBOUND', 'Quero agendar um banho pro Thor amanhã às 9h30']],
      'banho do Thor amanhã às 9h30',
    ],
    [
      'dados em mensagens diferentes',
      [
        ['INBOUND', 'quero agendar consulta veterinária pra Mel'],
        ASK,
        ['INBOUND', 'quinta'],
        ['OUTBOUND', 'Que horas fica bom?'],
        ['INBOUND', '3 da tarde'],
      ],
      'consulta veterinária pra Mel na quinta às 15h',
    ],
    [
      'o dia mais novo vale',
      [
        ['INBOUND', 'quero banho e tosa do Thor na sexta às 14h'],
        ['OUTBOUND', 'Me passa o porte dele?'],
        ['INBOUND', 'médio. na verdade marca no sábado às 10h'],
      ],
      'banho e tosa do Thor no sábado às 10h',
    ],
    [
      'dois pets: nenhum nome',
      [['INBOUND', 'agenda banho do Thor e banho da Mel dia 26/12 às 11h']],
      'banho no dia 26/12 às 11h',
    ],
    [
      'o cliente leva o pet',
      [
        ['INBOUND', 'quero banho e tosa do Thor com leva e traz'],
        ASK,
        ['INBOUND', 'sexta às 14h, sem leva e traz, eu levo ele'],
      ],
      'banho e tosa do Thor na sexta às 14h',
    ],
    [
      'pergunta sobre a busca não é pedido de busca',
      [['INBOUND', 'marca banho do Thor sexta às 14h. vcs buscam em casa?']],
      'banho do Thor na sexta às 14h',
    ],
  ] as Array<[string, Message[], string]>)('%s', async (_label, messages, request) => {
    expect(await restated(messages)).toBe(`Anotei seu pedido: ${request}. ${TEAM_CONFIRMS}`);
  });

  it.each([
    ['sem o serviço', [['INBOUND', 'quero agendar sexta às 14h']]],
    ['sem o dia', [['INBOUND', 'quero agendar banho do Thor às 14h']]],
    ['sem a hora', [['INBOUND', 'quero agendar banho do Thor na sexta à tarde']]],
    ['dois dias', [['INBOUND', 'agenda banho do Thor sexta ou sábado às 14h']]],
    ['duas horas', [['INBOUND', 'agenda banho do Thor sexta às 14h ou 15h']]],
    ['outra semana', [['INBOUND', 'agenda banho do Thor na sexta da semana que vem às 14h']]],
    [
      'dia que já passou',
      [['INBOUND', 'sexta passada às 14h o Thor tomou banho aí, quero agendar de novo']],
    ],
    ['hora aberta', [['INBOUND', 'agenda banho do Thor na sexta a partir das 14h']]],
    [
      'recusa do horário oferecido',
      [
        ['INBOUND', 'quero banho do Thor'],
        ['OUTBOUND', 'Posso anotar pra sexta às 14h?'],
        ['INBOUND', 'não consigo sexta às 14h, tem outro horário?'],
      ],
    ],
    [
      'o expediente dito pela empresa não é escolha do cliente',
      [
        ['INBOUND', 'quero agendar banho do Thor'],
        ['OUTBOUND', 'Abrimos sábado às 9h.'],
        ['INBOUND', 'pode ser, quero marcar'],
      ],
    ],
    ['cancelamento', [['INBOUND', 'quero cancelar o banho do Thor de sexta às 14h']]],
  ] as Array<[string, Message[]]>)('%s: não repete', async (_label, messages) => {
    expect(await restated(messages)).toBeNull();
  });

  it('"amanhã" dito ontem não vira o amanhã de hoje', async () => {
    const messages: Message[] = [
      ['INBOUND', 'quero agendar banho do Thor amanhã às 14h'],
      ['OUTBOUND', 'Qual o porte dele?'],
      ['INBOUND', 'porte médio, pode anotar'],
    ];
    expect(await restated(messages)).toContain('banho do Thor amanhã às 14h');
    expect(await restated(messages, 'Fechado!', 11 * 60)).toBeNull();
  });

  it('o modelo leu outra hora: o backend não escolhe', async () => {
    const messages: Message[] = [['INBOUND', 'agenda banho do Thor sexta às 14h']];
    expect(await restated(messages, 'Fechado, sexta às 16h!')).toBeNull();
  });

  it('com a agenda conectada, a oferta de horários responde', async () => {
    const context = await petshop(REAL_TURN);
    const agenda = { services: [], openReservation: null } as unknown as NonNullable<
      ContextPack['agenda']
    >;
    expect(
      bookingRequestReply(raw() as unknown as SalesTurnDecision, { ...context, agenda }),
    ).toBeNull();
  });
});
