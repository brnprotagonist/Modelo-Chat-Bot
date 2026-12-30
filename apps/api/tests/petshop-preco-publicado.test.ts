import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type PendingSubject } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { loadSalesAgenda, type SalesAgendaDeps } from '../src/sales/agenda.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  FITTING_FIXED_TEXTS,
  HANDOFF_CUSTOMER_MESSAGES,
  PENDING_SUBJECT_WAITING_MESSAGES,
  RejectedDecisionError,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { buildSalesRoundContext, type SalesRoundOptions } from '../src/sales/round.js';

/**
 * Comparação de 22/12/2026: 5 modelos responderam "Essa eu vou confirmar e já
 * te falo." a preços publicados. O catálogo da fixture tem 12 itens, acima do
 * limite do Context Pack, e chegava vazio à IA.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

const BATH_PRICE = 'Quanto é o banho pra um cachorro pequeno?';
const GROOMING_PRICE = 'E banho e tosa de porte grande?';
type Message = ['cliente' | 'empresa', string];
const TURN_2: Message[] = [
  ['cliente', 'Oi, vi vocês no Instagram! Vocês fazem banho e tosa?'],
  ['empresa', 'Oi! Fazemos banho e tosa sim! Me conta, é cão ou gato?'],
  ['cliente', BATH_PRICE],
];
const TURN_3: Message[] = [
  ...TURN_2,
  ['empresa', 'Essa eu vou confirmar e já te falo.'],
  ['cliente', GROOMING_PRICE],
];
const BATH_CHASE: Message[] = [
  ['cliente', BATH_PRICE],
  ['empresa', 'Essa eu vou confirmar e já te falo.'],
  ['cliente', 'E aí, quanto é o banho pra um cachorro pequeno?'],
];
const BATH_REPLY = 'Banho porte pequeno custa R$ 50,00 por banho. Posso fechar pra você?';
const bathWithoutGrooming = {
  ...companyConfiguration.catalogEntries[0]!,
  name: 'Banho',
  scope: 'Banho simples, não inclui tosa',
};

function petshop(
  messages: Message[],
  options: { pending?: PendingSubject } & Partial<SalesRoundOptions> = {},
): Promise<ContextPack> {
  const { pending, ...round } = options;
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: messages.map(([author, body], index) => ({
        direction: author === 'cliente' ? ('INBOUND' as const) : ('OUTBOUND' as const),
        body,
        sentAt: new Date(Date.UTC(2026, 11, 22, 21, index)),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      ...(pending
        ? { loadOpenPendencies: async () => [{ subject: pending, since: new Date(0) }] }
        : {}),
      ...round,
    },
  );
}

const ask = (question: string) => petshop([['cliente', question]]);

function raw(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    intent: 'PRICE',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['pediu preço'],
    classification_reason: 'O preço do item não está no catálogo recebido.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'GAP',
    missing_required_fields: [],
    next_best_action: 'Confirmar o valor com a equipe.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

const handoff = (reason_code: string | null) => ({
  proposed_action: 'HANDOFF',
  handoff: { requested: true, reason: 'Preço não encontrado', reason_code },
});

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
async function turn(context: ContextPack, decision: unknown): Promise<SalesTurnDecision> {
  try {
    return (await acceptSalesDecision(async () => decision, context)).decision;
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

const SHAPES: Array<[string, Record<string, unknown>]> = [
  ['Handoff de pergunta sem reply_parts', raw(handoff('UNANSWERED_QUESTION'))],
  [
    'Handoff de pergunta com lista vazia',
    raw({ ...handoff('UNANSWERED_QUESTION'), reply_parts: [] }),
  ],
  [
    'Handoff de pergunta com fala',
    raw({ ...handoff('UNANSWERED_QUESTION'), reply_parts: ['Vou confirmar o valor com a equipe'] }),
  ],
  [
    'Handoff sem motivo fechado',
    raw({ ...handoff(null), reply_parts: ['Vou confirmar pra você'] }),
  ],
  [
    'orçamento fora do catálogo',
    raw({ ...handoff('UNCATALOGUED_QUOTE'), quote_request: { item: 'banho' } }),
  ],
  ['pedido de orçamento sem fala', raw({ proposed_action: 'REQUEST_QUOTE' })],
  ['resposta sem reply_parts', raw({})],
];

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('Context Pack com catálogo acima do limite', () => {
  const prices = (context: ContextPack) =>
    new Map(context.approved_catalog?.map((entry) => [entry.name, entry.priceCents]));

  it('leva os preços ligados ao pedido e deixa os outros itens de fora', async () => {
    expect(companyConfiguration.catalogEntries).toHaveLength(12);
    expect([...prices(await petshop(TURN_2))]).toEqual([
      ['Banho porte pequeno', 5000],
      ['Banho porte médio', 7000],
      ['Banho porte grande', 9500],
      ['Banho e tosa porte pequeno', 9000],
      ['Banho e tosa porte médio', 12000],
      ['Banho e tosa porte grande', 16000],
    ]);
    expect(prices(await petshop(TURN_3)).get('Banho e tosa porte grande')).toBe(16000);
    expect([...prices(await ask('Quanto custam as vacinas?')).keys()]).toEqual([
      'Vacina V10',
      'Vacina antirrábica',
    ]);
    expect([...prices(await ask('Vocês lavam carro?')).keys()]).toEqual([]);
  });

  it('a mensagem atual vence a conversa quando há itens demais', async () => {
    const context = await petshop([
      ['cliente', 'Quero saber de banho, tosa, consulta, vacinas, leva e traz e acessórios'],
      ['empresa', 'Claro! Por onde começamos?'],
      ['cliente', 'Quanto é a ração?'],
    ]);

    expect(prices(context).has('Ração')).toBe(true);
  });
});

describe('decisões vistas na comparação', () => {
  it.each(SHAPES)('turno 2, %s: diz R$ 50', async (_label, decision) => {
    const result = await turn(await petshop(TURN_2), decision);

    expect(result.reply_parts).toEqual([
      'Banho porte pequeno custa R$\u00a050,00 por banho. Posso fechar pra você?',
    ]);
    expect(result.handoff.requested).toBe(false);
  });

  it.each([
    ...SHAPES,
    [
      'cobrança do assunto em espera',
      raw({ chasing_pending_subject: true, reply_parts: ['Ainda estou vendo pra você'] }),
    ] as (typeof SHAPES)[number],
  ])('turno 3 com pergunta em espera, %s: diz R$ 160', async (_label, decision) => {
    const result = await turn(await petshop(TURN_3, { pending: 'pergunta' }), decision);

    expect(result.reply_parts).toEqual([
      'Banho e tosa porte grande custa R$\u00a0160,00 por atendimento. Posso fechar pra você?',
    ]);
    expect(result.handoff.requested).toBe(false);
  });

  it.each(SHAPES)('sem o porte, %s: pergunta o porte', async (_label, decision) => {
    const result = await turn(await ask('Quanto é o banho pro meu cachorro?'), decision);

    expect(result.reply_parts).toEqual(['Qual é o porte? Aí te passo o valor certinho']);
    expect(result.handoff.requested).toBe(false);
  });
});

describe('fala do modelo com o preço publicado', () => {
  const says = async (messages: Message[], reply: string) =>
    acceptSalesDecision(
      async () => raw({ reply_parts: [reply], knowledge_status: 'SUFFICIENT' }),
      await petshop(messages),
    );

  it.each<[Message[], string]>([
    [TURN_2, 'O banho pra cachorro pequeno fica R$ 50 😊'],
    [TURN_2, 'Pra cachorro pequeno, o banho fica R$ 50'],
    [TURN_2, 'Banho porte pequeno fica R$ 50 por banho'],
    [TURN_3, 'O banho e tosa pra porte grande sai R$ 160'],
  ])('%# passa: %s', async (messages, reply) => {
    expect((await says(messages, reply)).decision.reply_parts).toEqual([reply]);
  });

  it.each<[Message[], string]>([
    [TURN_2, 'O banho pra cachorro pequeno fica R$ 45'],
    [TURN_2, 'O banho e tosa pra cachorro pequeno fica R$ 50'],
    [TURN_2, 'O banho pra cachorro grande fica R$ 50'],
    [TURN_2, 'O laudo pra cachorro pequeno fica R$ 50'],
    [[['cliente', 'Quanto é o banho?']], 'Fica R$ 50'],
    [
      [['cliente', 'Quanto é o banho com hidratação pra cachorro pequeno?']],
      'Pra porte pequeno, fica R$ 50',
    ],
    [
      [['cliente', 'Quanto é o banho pra cachorro pequeno com hidratação?']],
      'Fica R$ 50 por banho',
    ],
  ])('%# continua barrada: %s', async (messages, reply) => {
    await expect(says(messages, reply)).rejects.toThrow(/unapproved price/);
  });

  it('as palavras do escopo do item não autorizam outro serviço', async () => {
    const context = await petshop([['cliente', 'Quanto é o banho e tosa?']]);
    context.approved_catalog = [bathWithoutGrooming];

    await expect(
      acceptSalesDecision(async () => raw({ reply_parts: ['O banho e tosa fica R$ 50'] }), context),
    ).rejects.toThrow(/unapproved price/);
  });
});

describe('assunto em espera com o dono', () => {
  const chase = (reply: string) => raw({ chasing_pending_subject: true, reply_parts: [reply] });

  it.each<[PendingSubject, string]>([
    ['comprovante', 'PAYMENT_RECEIPT'],
    ['condição', 'COMMERCIAL_POLICY_EXCEPTION'],
    ['atendimento', 'CUSTOMER_ASKED_PERSON'],
  ])('%s: a cobrança com Handoff %s recebe a espera, nunca o preço', async (pending, reason) => {
    const result = await turn(
      await petshop(BATH_CHASE, { pending }),
      raw({ ...handoff(reason), chasing_pending_subject: true }),
    );

    expect(result.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES[pending]]);
  });

  it.each([
    ['CUSTOMER_ASKED_PERSON', HANDOFF_CUSTOMER_MESSAGES.PERSON],
    ['COMPLAINT_OR_REFUND', FITTING_FIXED_TEXTS.COMPLAINT],
    ['PAYMENT_RECEIPT', HANDOFF_CUSTOMER_MESSAGES.RECEIPT],
    ['COMMERCIAL_POLICY_EXCEPTION', HANDOFF_CUSTOMER_MESSAGES.CONDITION],
  ])(
    'Handoff %s de um assunto que ainda não está em espera chega ao dono',
    async (reason, reply) => {
      const result = await turn(
        await petshop(BATH_CHASE, { pending: 'pergunta' }),
        raw({ ...handoff(reason), chasing_pending_subject: true }),
      );

      expect(result.reply_parts).toEqual([reply]);
      expect(result.handoff).toMatchObject({ requested: true, reason_code: reason });
    },
  );

  it.each<PendingSubject>(['atendimento', 'condição', 'orçamento'])(
    '%s pode mudar o valor: a cobrança recebe a espera',
    async (pending) => {
      for (const reply of [
        'Ainda estou vendo pra você',
        PENDING_SUBJECT_WAITING_MESSAGES[pending],
      ]) {
        const result = await turn(await petshop(BATH_CHASE, { pending }), chase(reply));

        expect(result.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES[pending]]);
      }
    },
  );

  it('comprovante em espera não segura o preço publicado', async () => {
    const result = await turn(
      await petshop(BATH_CHASE, { pending: 'comprovante' }),
      chase('Ainda estou vendo pra você'),
    );

    expect(result.reply_parts).toEqual([BATH_REPLY]);
  });

  it('conflito entre as fontes nunca vira preço na cobrança', async () => {
    const result = await turn(
      await petshop(BATH_CHASE, { pending: 'pergunta' }),
      raw({
        chasing_pending_subject: true,
        knowledge_status: 'CONFLICT',
        reply_parts: ['Vou ver'],
      }),
    );

    expect(result.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES.pergunta]);
  });

  it('a cobrança de um serviço fora do catálogo não recebe o preço do banho', async () => {
    const context = await petshop(
      [
        ['cliente', 'Quanto é o banho com hidratação pra cachorro pequeno?'],
        ['empresa', 'Essa eu vou confirmar e já te falo.'],
        ['cliente', 'E aí, quanto é o banho com hidratação pra cachorro pequeno?'],
      ],
      { pending: 'pergunta' },
    );
    const result = await turn(context, chase('Ainda estou vendo pra você'));

    expect(result.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES.pergunta]);
  });
});

describe('o que continua com a pessoa', () => {
  it.each([
    'Quanto é o banho com hidratação pra cachorro pequeno?',
    'Quanto é o banho pra cachorro pequeno? Ele tem alergia, pode?',
    'Quanto é a ração premium?',
    'E vocês atendem coelho?',
  ])('%s mantém o Handoff da IA', async (question) => {
    const result = await turn(await ask(question), raw(handoff('UNANSWERED_QUESTION')));

    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(result.handoff.requested).toBe(true);
  });

  it('pedido de pessoa nunca vira preço', async () => {
    const result = await turn(await petshop(TURN_2), raw(handoff('CUSTOMER_ASKED_PERSON')));

    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
  });

  it('conflito entre as fontes continua com o dono', async () => {
    const conflict = raw({
      ...handoff(null),
      reply_parts: ['Vou ver'],
      knowledge_status: 'CONFLICT',
    });
    const result = await turn(await petshop(TURN_2), conflict);

    expect(result.handoff.requested).toBe(true);
    expect(result.knowledge_status).toBe('CONFLICT');
  });

  it.each<[string, boolean]>([
    ['Vocês abrem no sábado? E no pix tem desconto?', true],
    ['Aceitam cartão? Dá pra fazer em 3 vezes?', true],
    ['Vocês abrem no sábado?', false],
    ['Aceitam pix ou cartão de crédito?', false],
  ])('antes do preço, "%s": Handoff mantido = %s', async (earlier, kept) => {
    const context = await petshop([
      ['cliente', earlier],
      ['empresa', 'Sim! Sobre o resto, vou confirmar e já te falo.'],
      ['cliente', BATH_PRICE],
    ]);
    const result = await turn(context, raw(handoff('UNANSWERED_QUESTION')));

    expect(result.handoff.requested).toBe(kept);
    expect(result.reply_parts).toEqual([kept ? HANDOFF_CUSTOMER_MESSAGES.QUESTION : BATH_REPLY]);
  });

  it('o escopo "não inclui tosa" não transforma banho e tosa em banho', async () => {
    const context = await ask('Quanto é o banho e tosa?');
    context.approved_catalog = [bathWithoutGrooming];
    const result = await turn(context, raw(handoff('UNANSWERED_QUESTION')));

    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(result.handoff.requested).toBe(true);
  });

  it('uma mensagem anterior do mesmo turno mantém o Handoff da IA', async () => {
    const context = await petshop([
      ['cliente', 'Vocês atendem gato bravo?'],
      ['cliente', BATH_PRICE],
    ]);
    const result = await turn(context, raw(handoff('UNANSWERED_QUESTION')));

    expect(result.handoff.requested).toBe(true);
  });
});

describe('agenda com catálogo acima do limite', () => {
  const names = companyConfiguration.catalogEntries
    .filter((entry) => entry.kind === 'SERVICE')
    .map((entry) => entry.name);
  const slot = { start: new Date('2026-12-28T12:00:00Z'), end: new Date('2026-12-28T13:00:00Z') };
  const deps = {
    database: {
      getAgendaSettings: async () => ({
        timeZone: 'America/Sao_Paulo',
        pixHoldMinutes: 30,
        weeklyHours: {},
        services: names.map((name) => ({
          catalogItemId: agendaCatalogItemId(name),
          durationMinutes: 60,
          capacity: 1,
        })),
      }),
      getOpenReservationForConversation: async () => null,
      listActiveReservations: async () => [],
    },
    availability: {
      getFreeSlotsBatch: async ({ services }: { services: Array<{ catalogItemId: string }> }) => ({
        failure: null,
        slots: Object.fromEntries(services.map((service) => [service.catalogItemId, [slot]])),
      }),
    },
  } as unknown as SalesAgendaDeps;
  const withAgenda = (question: string, catalog: SalesRoundOptions['catalog']) =>
    petshop([['cliente', question]], {
      catalog,
      loadAgenda: async (context, entries) =>
        (
          await loadSalesAgenda({
            deps,
            tenantId: context.tenant.id,
            conversationId: 'conversa',
            catalog: entries,
            paymentPix: { label: 'Pix', key_type: 'EMAIL', key: 'k', recipient_name: 'Patinhas' },
            recentMessages: context.recent_messages,
          })
        ).agenda,
    });

  it('oferece serviços com preço mesmo quando a mensagem não cita nenhum', async () => {
    const context = await withAgenda('Quero marcar um horário', { kind: 'unrestricted' });

    expect(context.agenda?.services).toHaveLength(5);
    // O preço que a agenda mostra à IA também está no catálogo que a trava lê.
    expect(context.approved_catalog?.map((entry) => entry.name)).toEqual(
      expect.arrayContaining(context.agenda!.services.map((service) => service.name)),
    );
  });

  it('põe o serviço pedido entre os oferecidos', async () => {
    const context = await withAgenda('Quero marcar uma consulta', { kind: 'unrestricted' });

    expect(context.agenda?.services[0]?.name).toBe('Consulta veterinária');
  });

  it('não entrega o catálogo a um tenant fora do escopo', async () => {
    const context = await withAgenda('Quero marcar uma consulta', {
      kind: 'tenant',
      slug: 'outra',
    });

    expect(context.agenda).toBeUndefined();
    expect(context.approved_catalog).toEqual([]);
  });
});
