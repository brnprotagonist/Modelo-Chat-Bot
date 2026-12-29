import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { BOOKING_DAY_QUESTION } from '../src/sales/booking-acceptance.js';
import type { ContextPack, SalesAgendaContext } from '../src/sales/contracts.js';
import { acceptSalesDecision, RejectedDecisionError } from '../src/sales/decision.js';
import { ONGOING_SALE_FALLBACK_REPLY, rejectedDecisionFallback } from '../src/sales/fallback.js';
import { checkCommercialValues, isPlainAcceptance } from '../src/sales/price-authorization.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Conversa real de 29/12/2026: a IA disse o preço do banho, perguntou se podia
 * agendar, o cliente respondeu "sim" e recebeu "Me conta um pouco mais do que você
 * precisa". A trava recusou o mesmo preço que a empresa tinha acabado de dizer.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Line = ['INBOUND' | 'OUTBOUND', string];
const OFFER: Line[] = [
  ['INBOUND', 'oi, quero saber quanto custa um banho completo pro meu cachorro'],
  ['OUTBOUND', 'O banho do Thor, porte grande, fica R$ 95,00 por banho 🐾'],
  ['OUTBOUND', 'Quer que eu já deixe o banho agendado pra ele?'],
];

async function contextFor(lines: readonly Line[], agenda?: SalesAgendaContext) {
  const context = await buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: lines.map(([direction, body], index) => ({
        direction,
        body,
        sentAt: new Date(Date.UTC(2026, 11, 29, 20, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' }, loadOpenPendencies: async () => [] },
  );
  return agenda ? { ...context, agenda } : context;
}

function agendaWith(names: readonly string[], openReservation = null): SalesAgendaContext {
  return {
    services: names.map((name, index) => ({
      catalogItemId: agendaCatalogItemId(name),
      name,
      durationMinutes: 60,
      price: 'R$ 95,00',
      offeredSlots: [
        { start: `2026-12-30T1${index}:00:00.000Z`, label: `quarta, 30/12 às 1${index}:00` },
      ],
    })),
    pixHoldMinutes: 30,
    pixKey: 'pix@example.test',
    openReservation,
  };
}

const decisionWith = (reply: string) => ({
  reply_parts: [reply],
  intent: 'AGENDAMENTO',
  commercial_stage: 'Em atendimento',
  contact_stage: 'Em atendimento',
  temperature: 'MORNO',
  signals: [],
  classification_reason: 'Cliente aceitou agendar.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['catalog:owner-approved'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Perguntar o dia.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
});

async function sentFor(reply: string, context: ContextPack): Promise<string> {
  try {
    const { decision } = await acceptSalesDecision(async () => decisionWith(reply), context);
    return decision.reply_parts.join(' ');
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context).reply_parts.join(' ');
  }
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('"sim" para a oferta de agendamento', () => {
  it.each([
    'Perfeito! O banho do Thor fica R$ 95,00. Qual dia e horário fica melhor pra você?',
    'Fechado! Banho pro Thor, R$ 95,00. Qual dia fica melhor?',
    'O banho do Thor sai por R$ 95,00, qual dia fica melhor?',
  ])('autoriza o preço que a empresa acabou de dizer — %s', async (reply) => {
    const context = await contextFor([...OFFER, ['INBOUND', 'sim']]);
    expect(checkCommercialValues(reply, context, false).authorized).toBe(true);
    expect(await sentFor(reply, context)).toContain('R$ 95,00');
  });

  it.each([
    'O banho do Thor fica R$ 150,00. Qual dia?',
    'O banho e tosa do Thor fica R$ 95,00. Qual dia?',
    'A hidratação do Thor fica R$ 95,00. Qual dia?',
    'O banho do Thor fica R$ 95,00 com desconto. Qual dia?',
    'O banho porte pequeno fica R$ 95,00. Qual dia?',
    'O sinal do banho fica R$ 95,00. Qual dia?',
  ])('continua recusando o valor sem fonte — %s', async (reply) => {
    const context = await contextFor([...OFFER, ['INBOUND', 'sim']]);
    expect(checkCommercialValues(reply, context, false).authorized).toBe(false);
  });

  it('não reaproveita o preço quando o cliente pede outra coisa junto', async () => {
    const context = await contextFor([...OFFER, ['INBOUND', 'sim, e a tosa também']]);
    expect(checkCommercialValues('O banho do Thor fica R$ 95,00.', context, false).authorized).toBe(
      false,
    );
  });

  it.each(['sim', 'Sim, pode ser', 'quero sim', 'pode agendar', 'bora'])(
    'sem agenda do serviço, a recusa pergunta o dia em vez da fala genérica — %s',
    async (body) => {
      const context = await contextFor([...OFFER, ['INBOUND', body]]);
      const fallback = rejectedDecisionFallback(context);
      expect(fallback.reply_parts).toEqual([BOOKING_DAY_QUESTION]);
      expect(fallback.proposed_action).toBe('REPLY_ONLY');
    },
  );

  it('com agenda, a recusa oferece só os horários do serviço aceito', async () => {
    const agenda = agendaWith(['Banho porte pequeno', 'Banho porte grande']);
    const context = await contextFor([...OFFER, ['INBOUND', 'sim']], agenda);
    const reply = rejectedDecisionFallback(context).reply_parts.join(' ');
    expect(reply).toContain('quarta, 30/12 às 11:00');
    expect(reply).not.toContain('às 10:00');
  });

  it('nunca oferece o horário de outro serviço', async () => {
    const context = await contextFor([...OFFER, ['INBOUND', 'sim']], agendaWith(['Hidratação']));
    expect(rejectedDecisionFallback(context).reply_parts).toEqual([BOOKING_DAY_QUESTION]);
  });

  it('leva ao dono o dia que o cliente escolheu quando não há agenda', async () => {
    const context = await contextFor([
      ...OFFER,
      ['INBOUND', 'sim'],
      ['OUTBOUND', BOOKING_DAY_QUESTION],
      ['INBOUND', 'amanhã às 10h'],
    ]);
    const fallback = rejectedDecisionFallback(context);
    expect(fallback.proposed_action).toBe('HANDOFF');
    expect(fallback.handoff.reason_code).toBe('UNANSWERED_QUESTION');
  });

  it('um "sim" para outra pergunta não vira agendamento', async () => {
    const context = await contextFor([
      ['OUTBOUND', 'Quer que eu te conte como funciona a hidratação?'],
      ['INBOUND', 'sim'],
    ]);
    expect(rejectedDecisionFallback(context).reply_parts).toEqual([ONGOING_SALE_FALLBACK_REPLY]);
  });

  it('reconhece só o aceite puro', () => {
    for (const text of ['sim', 'Sim!', 'pode ser', 'claro, quero', 'ok']) {
      expect(isPlainAcceptance(text)).toBe(true);
    }
    for (const text of ['não', 'sim?', 'sim, dois banhos', 'sim, amanhã', 'obrigado', '']) {
      expect(isPlainAcceptance(text)).toBe(false);
    }
  });
});

/** O que a empresa nunca publicou só o dono sabe: "não temos" perde a venda. */
describe('serviço que a empresa não publicou', () => {
  const answer = async (body: string, reply: string) => {
    const context = await contextFor([['INBOUND', body]]);
    return (await acceptSalesDecision(async () => decisionWith(reply), context)).decision;
  };

  it.each([
    ['vcs tem hotel pra cachorro?', 'Hotel a gente não tem, tá?', 'Sobre hotel, vou ver'],
    ['e adestramento, vcs fazem?', 'Adestramento a gente não faz, não', 'Sobre adestramento, vou'],
    ['vendem coleira?', 'Coleira não vendemos por aqui', 'Sobre coleira, vou ver'],
  ])('"%s" vai para a equipe com Pendência', async (body, reply, expected) => {
    const decision = await answer(body, reply);
    expect(decision.reply_parts.join(' ')).toContain(expected);
    expect(decision.reply_parts.join(' ')).not.toContain('não');
    expect(decision.handoff.reason_code).toBe('UNANSWERED_QUESTION');
  });

  it('o preço publicado da mesma frase continua', async () => {
    const decision = await answer(
      'qto é o banho com hidratação? ele é porte médio',
      'Não fazemos hidratação, mas o banho porte médio fica R$ 70',
    );
    expect(decision.reply_parts.join(' ')).toContain('O banho porte médio fica R$ 70');
    expect(decision.reply_parts.join(' ')).toContain('Sobre hidratação, vou ver com a equipe');
  });

  it.each([
    ['tem desconto no pix?', 'Não temos desconto no Pix, tá?'],
    ['ela é brava, tem problema?', 'Não tem problema não, a gente cuida dela com calma'],
  ])('o que não é serviço sai igual: "%s"', async (body, reply) => {
    const decision = await answer(body, reply);
    expect(decision.reply_parts).toEqual([reply]);
    expect(decision.handoff.requested).toBe(false);
  });

  it('pergunta que só recebeu simpatia vai para a equipe', async () => {
    const decision = await answer('oi, vcs tem hotel pra cachorro?', 'Oi! Que bom te ver aqui 🐾');
    expect(decision.reply_parts).toEqual([
      'Oi! Que bom te ver aqui 🐾',
      'Vou ver com a equipe e já te retorno.',
    ]);
    expect(decision.handoff.requested).toBe(true);
  });

  it('cumprimento não vira Pendência', async () => {
    const decision = await answer('oi, tudo bem?', 'Oi! Tudo bem 😊');
    expect(decision.handoff.requested).toBe(false);
  });
});

describe('hora pedida que não está livre', () => {
  const offer = async (body: string) => {
    const context = await contextFor([['INBOUND', body]], agendaWith(['Banho porte pequeno']));
    return (
      await acceptSalesDecision(async () => decisionWith('Fechado, combinado então!'), context)
    ).decision.reply_parts;
  };

  it('diz que não está livre e lista as próximas', async () => {
    expect(await offer('quero marcar banho porte pequeno quarta 16h')).toEqual([
      'Esse horário não está livre. Os mais próximos são: quarta, 30/12 às 10:00.',
      'Qual fica melhor para você?',
    ]);
    expect(await offer('quero marcar banho porte pequeno pra sexta')).toEqual([
      'Nesse dia não tenho horário livre. Os mais próximos são: quarta, 30/12 às 10:00.',
      'Qual fica melhor para você?',
    ]);
  });

  it('livre, lista sem ressalva', async () => {
    expect((await offer('quero marcar banho porte pequeno quarta 10h'))[0]).toBe(
      'Tenho estes horários livres: quarta, 30/12 às 10:00.',
    );
  });
});

it('o dono lê o que o cliente aceitou, não só "quero sim"', async () => {
  const context = await contextFor([
    ['INBOUND', 'queria uma casinha sob medida'],
    ['OUTBOUND', 'Anotei. Quer que eu monte o orçamento da casinha?'],
    ['INBOUND', 'quero sim'],
  ]);
  const { decision } = await acceptSalesDecision(
    async () => decisionWith('Vou passar para a equipe montar o orçamento.'),
    context,
  );
  expect(decision.handoff).toMatchObject({
    requested: true,
    reason: 'Cliente aceitou: Quer que eu monte o orçamento da casinha?',
  });
});
