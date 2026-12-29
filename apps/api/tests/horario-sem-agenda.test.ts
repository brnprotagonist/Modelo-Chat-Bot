import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES, validateSalesDecision } from '../src/sales/decision.js';
import { buildSalesRoundContext } from '../src/sales/round.js';
import { TIME_PREFERENCE_REPLY } from '../src/sales/unconfirmed-time.js';

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

const REQUEST = 'Quero agendar banho e tosa pro Thor na sexta às 14h';
const QUESTION = 'Me confirma o porte dele e o seu nome, por favor?';
/** O Handoff junta as duas frases numa bolha: elas têm pontuação entre si. */
const finished = (phrase: string, action: string) =>
  action === 'HANDOFF' && /[\p{L}\d]$/u.test(phrase) ? `${phrase}.` : phrase;
const BACKEND_QUESTION = 'Pra pedir a confirmação do horário, me passa seu nome e o porte do pet?';

/** Decisão real do comparativo de 22/12/2026, conversa 1, turno 5. */
const DECISION = {
  reply_parts: ['Fechado, sexta às 14h pro Thor 🐾', QUESTION],
  intent: 'agendar banho e tosa',
  commercial_stage: 'Fechamento',
  contact_stage: 'Em atendimento',
  temperature: 'QUENTE',
  signals: ['pediu agendamento com dia e horário definidos'],
  classification_reason: 'Cliente pronto para agendar banho e tosa.',
  owner_summary: 'Cliente quer banho e tosa pro Thor na sexta às 14h.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['catalog:owner-approved'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['nome do tutor', 'porte do pet'],
  next_best_action: 'Coletar nome do tutor e porte do pet.',
  proposed_action: 'REQUEST_QUOTE',
  chasing_pending_subject: true,
  out_of_scope: false,
  quote_request: {
    item: 'Banho e tosa',
    quantity: '1',
    measurements: null,
    photo_received: false,
    desired_date: 'sexta-feira às 14h',
  },
  handoff: { requested: false, reason: null, reason_code: null },
  agendaAction: null,
  memory_updates: [],
  opportunity_updates: [],
};

const ACTIONS: Record<'REQUEST_QUOTE' | 'REPLY_ONLY' | 'HANDOFF', Record<string, unknown>> = {
  REQUEST_QUOTE: {},
  REPLY_ONLY: { proposed_action: 'REPLY_ONLY', quote_request: null },
  // O Handoff com ação de agenda não tem fala fixa: o texto do modelo é enviado.
  HANDOFF: {
    proposed_action: 'HANDOFF',
    quote_request: null,
    handoff: { requested: true, reason: 'Confirmar horário', reason_code: null },
    agendaAction: { type: 'cancel' },
  },
};
const ACTION_NAMES = Object.keys(ACTIONS) as Array<keyof typeof ACTIONS>;

/** Vaga real de sexta, 25/12/2026, às 14h em São Paulo. */
const AGENDA = {
  services: [
    {
      catalogItemId: 'banho-e-tosa',
      name: 'Banho e tosa',
      offeredSlots: [{ start: '2026-12-25T17:00:00.000Z', label: 'sexta, 25/12 às 14:00' }],
    },
  ],
  openReservation: null,
} as unknown as NonNullable<ContextPack['agenda']>;

async function replyFor(
  reply_parts: string[],
  {
    action = 'REQUEST_QUOTE' as keyof typeof ACTIONS,
    customer = REQUEST,
    overrides = {} as Record<string, unknown>,
    context = {} as Partial<ContextPack>,
  } = {},
): Promise<string> {
  const pack = await buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: [
        { direction: 'INBOUND', body: 'Oi, vocês dão banho?', sentAt: new Date(1) },
        { direction: 'OUTBOUND', body: 'Damos sim!', sentAt: new Date(2) },
        { direction: 'INBOUND', body: customer, sentAt: new Date(3) },
      ],
    },
    { catalog: { kind: 'unrestricted' } },
  );
  const decision = validateSalesDecision(
    { ...DECISION, ...ACTIONS[action], reply_parts, ...overrides },
    { ...pack, ...context },
  );
  return decision.reply_parts.join(' ');
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const CONFIRMATIONS = [
  'Fechado, banho e tosa pro Thor na sexta às 14h 🐾',
  'Fechado, sexta às 14h',
  'Tá marcado',
  'Agendado pra sexta',
  'Te espero sexta às 14h',
  'Combinado!',
  'Boa, sexta às 14h pro Thor 🐾',
  'Marquei o banho do Thor',
  'Pode trazer o Thor na sexta às 14h',
  'Temos vaga na sexta às 14h',
  'Consigo sexta às 14 horas',
  'Vou agendar pra sexta, tá?',
  'Seu horário está confirmado',
  'Sexta às 14h, combinado?',
  'Até sexta!',
  'A equipe confirmou, sexta às 14h',
  'O Thor já tem o banho agendado por aqui',
  'É marcado sim, sexta às 14h',
  'É agendado, sim',
  'Consigo manter o preço e te encaixar na sexta',
];

describe.each(ACTION_NAMES)('%s sem vaga da agenda', (action) => {
  it.each(CONFIRMATIONS)('tira só a frase "%s" e mantém a pergunta', async (phrase) => {
    expect(await replyFor([phrase, QUESTION], { action })).toBe(QUESTION);
    expect(await replyFor([`${phrase.replace(/[^.!?]$/u, '$&.')} ${QUESTION}`], { action })).toBe(
      QUESTION,
    );
  });

  it.each(CONFIRMATIONS)('"%s" sozinha vira a pergunta pelos dados', async (phrase) => {
    expect(await replyFor([phrase], { action })).toBe(BACKEND_QUESTION);
  });

  it('sem dado a pedir, repete o pedido e diz que a equipe confirma', async () => {
    const reply = await replyFor(['Fechado, sexta às 14h', 'Obrigada 🐾'], {
      action,
      overrides: { missing_required_fields: [] },
    });
    expect(reply).toBe(
      'Anotei seu pedido: banho e tosa do Thor na sexta às 14h. A equipe confirma o horário com você por aqui.',
    );
  });

  it('sem dado a pedir e sem a hora na conversa, só diz que a equipe confirma', async () => {
    const reply = await replyFor(['Fechado, sexta de manhã', 'Obrigada 🐾'], {
      action,
      customer: 'Quero agendar banho e tosa pro Thor na sexta',
      overrides: { missing_required_fields: [] },
    });
    expect(reply).toBe(TIME_PREFERENCE_REPLY);
  });

  it.each([
    'Anotei sua preferência por sexta às 14h, a equipe confirma',
    'Vou passar seu pedido de sexta às 14h pro pessoal confirmar',
    'Você prefere sexta às 14h mesmo?',
    'Quer que eu deixe marcado pra sexta às 14h?',
    'O horário só fica marcado depois que a equipe confirmar',
    'O horário fica confirmado quando a equipe responder',
    'Ainda não está agendado, falta a equipe confirmar',
    'Abrimos sábado das 9h às 13h',
    'Funcionamos de segunda a sexta, das 9h às 18h',
    'Sábado a gente atende das 9h às 13h 🐾',
    'Domingo estamos fechados',
    'Atendemos com horário marcado',
    'O banho do Thor segue em análise com a equipe pro horário de sexta às 14h',
  ])('mantém "%s"', async (phrase) => {
    expect(await replyFor([phrase, QUESTION], { action })).toBe(
      `${finished(phrase, action)} ${QUESTION}`,
    );
  });
});

describe('horário sem vaga da agenda', () => {
  it('nunca envia a fala fixa de espera quando há dado a pedir', async () => {
    const reply = await replyFor(['Fechado, sexta às 14h', HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(reply).toBe(BACKEND_QUESTION);
  });

  it('mantém o preço publicado e pede os dados', async () => {
    const reply = await replyFor([
      'Tá marcado pra sexta às 14h',
      'Banho e tosa porte pequeno sai por R$ 90',
    ]);
    expect(reply).toBe(`Banho e tosa porte pequeno sai por R$ 90 ${BACKEND_QUESTION}`);
  });

  it('não esconde das outras travas um preço sem fonte na mesma frase', async () => {
    await expect(
      replyFor(['Fechado, sexta às 14h por R$ 45', QUESTION], {
        overrides: { chasing_pending_subject: false },
      }),
    ).rejects.toThrow(/unapproved price/);
  });

  it('no Handoff de pergunta, uma parte com preço sem fonte não deixa passar o horário', async () => {
    const reply = await replyFor(
      ['O banho sai por R$ 45', 'Fechado, sexta às 14h', 'Anotei o porte do Thor e o seu endereço'],
      {
        overrides: {
          proposed_action: 'HANDOFF',
          handoff: {
            requested: true,
            reason: 'Confirmar o horário',
            reason_code: 'UNANSWERED_QUESTION',
          },
          quote_request: null,
          missing_required_fields: [],
          chasing_pending_subject: false,
        },
      },
    );
    expect(reply).toBe(`${TIME_PREFERENCE_REPLY} Anotei o porte do Thor e o seu endereço`);
  });

  it('a repetição do orçamento enviado não leva junto a confirmação do horário', async () => {
    const approved_quote = {
      amountCents: 12000,
      conditions: 'Atendimento na sexta às 14h.',
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      item: 'Banho e tosa',
      quantity: null,
    } as unknown as NonNullable<ContextPack['approved_quote']>;
    const reply = await replyFor(['Sai por R$ 45', 'Fechado, sexta às 14h'], {
      context: { approved_quote },
    });
    expect(reply).toContain('Atendimento na sexta às 14h.');
    expect(reply).not.toContain('Fechado');
  });

  it('agenda conectada sem vaga não autoriza confirmar o dia', async () => {
    const agenda = { ...AGENDA, services: [] };
    expect(await replyFor(['Agendado pra sexta', QUESTION], { context: { agenda } })).toBe(
      QUESTION,
    );
  });

  it.each([
    ['Fechado! Quantos sacos de ração você quer?', 'Quero ração pro Thor'],
    ['Combinado, qualquer coisa me chama', 'Vou pensar e te falo'],
    ['Espero ter ajudado', 'Obrigada!'],
    ['A segunda dose da vacina é aplicada na clínica', 'Como é a vacina?'],
    ['O que mais te incomoda nele hoje?', 'O pelo dele tá ruim'],
    ['A consulta é agendada, sim. Pra qual pet seria?', 'E a consulta, precisa marcar antes?'],
    ['Consigo manter a condição de pagamento para fechar hoje.', 'E se eu fechar hoje?'],
  ])('fora de agendamento mantém "%s"', async (phrase, customer) => {
    const reply = await replyFor([phrase], {
      action: 'REPLY_ONLY',
      customer,
      overrides: { intent: 'conversa', missing_required_fields: [] },
    });
    expect(reply).toBe(phrase);
  });

  it.each([
    'Consigo manter os 5% no Pix para fechar hoje.',
    'Consigo 5% no Pix pra você fechar hoje',
  ])('mantém o desconto publicado de "%s"', async (phrase) => {
    const reply = await replyFor([phrase], {
      action: 'REPLY_ONLY',
      customer: 'E se eu fechar hoje?',
      overrides: { intent: 'negociação', missing_required_fields: [] },
      context: {
        commercial_policy: {
          discount: { offered: true, maxPercentPix: 5 },
          installments: null,
          deposit: null,
        },
      },
    });
    expect(reply).toBe(phrase);
  });
});

describe.each(ACTION_NAMES)('%s com vaga real da agenda', (action) => {
  it.each(['Fechado, sexta às 14h', 'Agendado pra sexta', 'Te espero sexta às 14h'])(
    'mantém "%s"',
    async (phrase) => {
      expect(await replyFor([phrase, QUESTION], { action, context: { agenda: AGENDA } })).toBe(
        `${finished(phrase, action)} ${QUESTION}`,
      );
    },
  );
});

it('com vaga real, um horário fora da oferta continua recusado', async () => {
  await expect(
    replyFor(['Fechado, sexta às 15h'], { context: { agenda: AGENDA } }),
  ).rejects.toThrow('AI reply mentioned a time outside the offered agenda slots');
});
