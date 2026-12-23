import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type ClaimedSalesJob } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Bateria ao vivo de 23/12/2026 em 02e3ab80: dois turnos com os preços publicados
 * certos viraram uma fala fixa. Os turnos gravados estão no replay
 * (`petshop-live-decisions.json`, bateria r12); aqui ficam as variações deles.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Message = ['INBOUND' | 'OUTBOUND', string];

function petshop(customer: string, earlier: Message[] = []): Promise<ContextPack> {
  const messages: Message[] = [...earlier, ['INBOUND', customer]];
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
        sentAt: new Date(Date.UTC(2026, 11, 23, 4, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' }, loadOpenPendencies: async () => [] },
  );
}

function raw(reply_parts: string[], overrides: Record<string, unknown> = {}) {
  return {
    reply_parts,
    intent: 'DUVIDA_PRECO',
    commercial_stage: 'Descoberta',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Resposta com o catálogo publicado.',
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['catalog:owner-approved'],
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

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
async function turn(context: ContextPack, decision: unknown): Promise<SalesTurnDecision> {
  try {
    return (await acceptSalesDecision(async () => decision, context)).decision;
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('leva-e-traz: só o que não tem fonte sai do lado dos preços publicados', () => {
  const EACH = 'entendi. e o banho porte grande com leva e traz, qto fica cada um?';
  const PRICES =
    'O banho porte grande é R$ 95,00 por banho, e o leva e traz é R$ 20,00 por ida e volta';
  const NEXT = 'Me diz o dia que você quer o banho?';

  it.each([
    'Juntos fica R$ 115,00.',
    'Dá R$ 115,00 pra você.',
    'Sai por R$ 115.',
    'Os 2 saem R$ 115,00.',
    'Então seria R$ 115 no fim.',
  ])('tira só a soma: "%s"', async (sum) => {
    const context = await petshop(EACH);
    expect((await turn(context, raw([`${PRICES}. ${sum}`, NEXT]))).reply_parts).toEqual([
      `${PRICES}.`,
      NEXT,
    ]);
    expect((await turn(context, raw([`${PRICES}.`, `${sum} ${NEXT}`]))).reply_parts).toEqual([
      `${PRICES}.`,
      NEXT,
    ]);
  });

  it('tira a soma do fim da frase sem cortar os centavos', async () => {
    const { reply_parts } = await turn(
      await petshop(EACH),
      raw([`${PRICES}, então R$ 115,00.`, NEXT]),
    );
    expect(reply_parts).toEqual([PRICES, NEXT]);
  });

  it.each(['já com as duas pernas', 'com os dois trajetos', 'já com o transporte'])(
    '"%s" é a ida e volta publicada',
    async (roundTrip) => {
      const parts = [`O leva e traz é R$ 20,00 por ida e volta, ${roundTrip}.`, NEXT];
      const context = await petshop('qto é o leva e traz? cobra ida e volta separado?');
      expect((await turn(context, raw(parts))).reply_parts).toEqual(parts);
    },
  );

  it('outro item não ganha as duas pernas', async () => {
    const context = await petshop('qto é o banho porte grande?');
    const reply = 'O banho porte grande é R$ 95,00 por banho, já com as duas pernas.';
    expect(() => validateSalesDecision(raw([reply]), context)).toThrow(/unapproved price/);
  });

  it.each<[string, string[], string[]]>([
    [
      'no fim, com a soma depois',
      [`${PRICES}, com motorista próprio.`, `Juntos fica R$ 115,00. ${NEXT}`],
      [`${PRICES}.`, NEXT],
    ],
    [
      'entre os dois preços',
      [
        'O banho porte grande é R$ 95,00 por banho, já com hidratação, e o leva e traz é R$ 20,00 por ida e volta.',
        NEXT,
      ],
      [`${PRICES}.`, NEXT],
    ],
  ])('tira só o complemento que ninguém pediu: %s', async (_, parts, expected) => {
    expect((await turn(await petshop(EACH), raw(parts))).reply_parts).toEqual(expected);
  });

  it('mantém a recusa quando o cliente pediu o complemento num turno anterior', async () => {
    const context = await petshop('grande. e o leva e traz, qto é?', [
      ['INBOUND', 'qto é o banho com hidratação?'],
      ['OUTBOUND', 'Qual o porte do seu pet?'],
    ]);
    const reply =
      'O banho porte grande é R$ 95,00 por banho, já com hidratação, e o leva e traz é R$ 20,00 por ida e volta.';
    expect(() => validateSalesDecision(raw([reply]), context)).toThrow(/unapproved price/);
  });

  it('"as duas" de um complemento não é soma e não deixa a frase pela metade', async () => {
    const { reply_parts } = await turn(
      await petshop('qto é o banho porte grande com as duas escovações e o leva e traz?'),
      raw([
        'O banho porte grande é R$ 95,00 por banho, já com as duas escovações.',
        'O leva e traz é R$ 20,00 por ida e volta.',
      ]),
    );
    expect(reply_parts).toEqual(['O leva e traz é R$ 20,00 por ida e volta.']);
  });

  it.each<[string, string, string[]]>([
    [
      'o complemento que o cliente pediu',
      'qto é o banho porte grande com hidratação e o leva e traz?',
      [
        'O banho porte grande é R$ 95,00 por banho, já com hidratação, e o leva e traz é R$ 20,00 por ida e volta.',
      ],
    ],
    ['a soma sozinha', EACH, ['O banho porte grande com leva e traz fica R$ 115,00.', NEXT]],
    [
      'outro porte',
      EACH,
      ['O banho porte médio é R$ 95,00 por banho e o leva e traz é R$ 20,00 por ida e volta.'],
    ],
    [
      'valor errado',
      EACH,
      ['O banho porte grande é R$ 90,00 por banho e o leva e traz é R$ 20,00 por ida e volta.'],
    ],
    ['parcela calculada', EACH, [`${PRICES}, ou 3x de R$ 38,33.`]],
    ['desconto não publicado', EACH, [`${PRICES}, com desconto R$ 103,50.`]],
    ['soma errada', EACH, [`${PRICES}. Sai por R$ 110.`]],
  ])('continua recusando %s', async (_, customer, parts) => {
    const context = await petshop(customer);
    expect(() => validateSalesDecision(raw(parts), context)).toThrow(/unapproved price/);
  });
});

describe('mensagem-longa-com-tudo: o Handoff incoerente mantém a resposta', () => {
  const FERNANDA =
    'Oi boa noite! Me chamo Fernanda, tenho um vira lata chamado Paçoca, porte médio, queria banho e tosa na quinta de tarde umas 15h e preciso q busquem ele em casa, moro na Av. Ana Costa 245 apto 32 Gonzaga. qto fica o banho e tosa e o leva e traz? e aceita cartão?';
  const HELLO = 'Boa noite, Fernanda! Vamos cuidar do Paçoca então 🐶';
  const PRICES =
    'O banho e tosa porte médio fica R$ 120 por atendimento, e o leva e traz R$ 20 por ida e volta.';
  const TEAM =
    'Sim, aceitamos cartão e Pix. Sobre quinta às 15h, quem confirma o horário é a nossa equipe: já passo seu pedido pra eles.';
  const handoff = {
    requested: true,
    reason: 'Cliente pediu horário específico (quinta às 15h); confirmar disponibilidade.',
    reason_code: 'UNANSWERED_QUESTION',
  };
  const quote_request = {
    item: 'Banho e tosa porte médio + Leva e traz',
    quantity: '1 banho e tosa + 1 leva e traz',
    measurements: 'porte médio',
    photo_received: false,
    desired_date: 'quinta-feira, 15h',
  };

  it.each<[string, Record<string, unknown>]>([
    ['REQUEST_QUOTE com o Handoff pedido', { proposed_action: 'REQUEST_QUOTE', quote_request }],
    ['REPLY_ONLY com o Handoff pedido', { proposed_action: 'REPLY_ONLY' }],
    [
      'HANDOFF sem o pedido marcado',
      { proposed_action: 'HANDOFF', handoff: { ...handoff, requested: false } },
    ],
  ])('%s: o cliente lê os preços e o dono recebe a pergunta', async (_, overrides) => {
    const parts = [HELLO, PRICES, TEAM];
    const sent = await turn(await petshop(FERNANDA), raw(parts, { handoff, ...overrides }));
    expect(sent.reply_parts).toEqual(parts);
    expect(sent).toMatchObject({ proposed_action: 'HANDOFF', handoff });
    expect(
      handoffPendencyForDecision(sent, { conversationId: 'conversa' } as ClaimedSalesJob),
    ).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it.each<[string, string[], string[]]>([
    ['a soma', [HELLO, `${PRICES} Sai por R$ 140.`, TEAM], [HELLO, PRICES, TEAM]],
    [
      'o preço errado',
      [HELLO, 'O banho e tosa porte médio fica R$ 100 por atendimento.', TEAM],
      [HELLO, TEAM],
    ],
  ])('as travas continuam tirando %s', async (_, parts, expected) => {
    const { reply_parts } = await turn(
      await petshop(FERNANDA),
      raw(parts, { proposed_action: 'REQUEST_QUOTE', quote_request, handoff }),
    );
    expect(reply_parts).toEqual(expected);
  });

  it.each<[string, Record<string, unknown>]>([
    ['outro motivo', { handoff: { ...handoff, reason_code: 'COMPLAINT_OR_REFUND' } }],
    ['sem motivo', { handoff: { ...handoff, reason_code: null } }],
    [
      'ação de agenda',
      {
        handoff,
        agendaAction: { type: 'cancel' },
      },
    ],
  ])('continua recusando o par incoerente com %s', async (_, overrides) => {
    const context = await petshop(FERNANDA);
    expect(() =>
      validateSalesDecision(
        raw([PRICES], { proposed_action: 'REQUEST_QUOTE', ...overrides }),
        context,
      ),
    ).toThrow(/inconsistent handoff/);
  });
});
