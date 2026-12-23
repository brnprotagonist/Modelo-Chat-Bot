import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type PendingSubject } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  RejectedDecisionError,
  waitingMessageForSubject,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Bateria ao vivo de 23/12/2026: a trava de preço recusava o preço publicado certo
 * quando o item vinha da conversa, e não da mesma frase do valor.
 */
type Catalog = NonNullable<ContextPack['approved_catalog']>;
type Message = ['cliente' | 'empresa', string];

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: Catalog } };
const PATINHAS = companyConfiguration.catalogEntries;

const item = (name: string, reais: number, chargedBy = 'por atendimento'): Catalog[number] => ({
  kind: 'SERVICE',
  name,
  priceCents: reais * 100,
  chargedBy,
  scope: name,
});
const UPHOLSTERY = [
  item('Reforma de sofá 3 lugares', 1800),
  item('Reforma de sofá 2 lugares', 1400),
  item('Lavagem de sofá', 200),
];
const SKIN_CLINIC = [
  item('Limpeza de pele', 180, 'por sessão'),
  item('Limpeza de pele com peeling', 260, 'por sessão'),
];
const TRAINING = [item('NR-35', 90, 'por aluno'), item('NR-10', 120, 'por aluno')];

type Shop = {
  catalog?: Catalog | undefined;
  waiting?: PendingSubject[];
  overrides?: Record<string, unknown>;
};

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
async function answer(
  messages: Message[],
  reply_parts: string[],
  { catalog = PATINHAS, waiting = [], overrides = {} }: Shop = {},
): Promise<SalesTurnDecision> {
  const context = await buildSalesRoundContext(
    {
      tenant: { id: 'tenant', name: 'Empresa', slug: 'empresa' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration: { ...companyConfiguration, catalogEntries: catalog },
      approvedCatalog: catalog,
      opportunitySummary: null,
      recentMessages: messages.map(([author, body], index) => ({
        direction: author === 'cliente' ? ('INBOUND' as const) : ('OUTBOUND' as const),
        body,
        sentAt: new Date(Date.UTC(2026, 11, 23, 4, index)),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      loadOpenPendencies: async () => waiting.map((subject) => ({ subject, since: new Date(0) })),
    },
  );
  const decision = {
    reply_parts,
    intent: 'PRICE',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Resposta com o catálogo publicado.',
    objection: null,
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
  try {
    return (await acceptSalesDecision(async () => decision, context)).decision;
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

const SMALL_CAT_BATH: Message[] = [
  ['cliente', 'qto é o banho? ela é uma gatinha pequena'],
  ['empresa', 'O banho porte pequeno fica R$ 50 por banho 🐱'],
];
const MEDIUM_BATH: Message[] = [
  ['cliente', 'qto é o banho porte médio?'],
  ['empresa', 'O banho porte médio fica R$ 70 por banho'],
];
const MEDIUM_BATH_AND_TRIM: Message[] = [
  ['cliente', 'oi qto é banho e tosa porte médio? e aceita pix?'],
  ['empresa', 'Oi! Banho e tosa porte médio fica R$ 120,00 por atendimento 🐶'],
];
const SOFA: Message[] = [
  ['cliente', 'qto é a reforma do sofá de 3 lugares?'],
  ['empresa', 'A reforma de sofá 3 lugares fica R$ 1800'],
];
const NR35: Message[] = [
  ['cliente', 'qto é a NR-35?'],
  ['empresa', 'A NR-35 fica R$ 90 por aluno'],
];

const after = (earlier: Message[], customer: string): Message[] => [
  ...earlier,
  ['cliente', customer],
];

type Case = [earlier: Message[], customer: string, reply: string, catalog?: Catalog];
const byName = ([earlier, customer, reply, catalog]: Case) => ({
  earlier,
  customer,
  reply,
  catalog,
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('preço publicado que a conversa identifica', () => {
  it('caso 1: "e com tosa junto?" continua o banho já dito', async () => {
    const reply = [
      'Com tosa junto fica R$ 90, por atendimento 🐱',
      'Quer que eu já veja um horário?',
    ];
    const decision = await answer(after(SMALL_CAT_BATH, 'e com tosa junto?'), reply);
    expect(decision.reply_parts).toEqual(reply);
  });

  it('caso 2: duas vacinas com preço e o parcelamento publicado', async () => {
    const reply = [
      'Temos sim! Vacina V10 R$ 110,00 por dose e antirrábica R$ 80,00 por dose',
      'Sobre parcelar em 3x: sim, dá em até 3x sem juros no cartão 😉',
    ];
    const decision = await answer(
      [
        ['cliente', 'vcs tem v10 e antirrábica aí? qto cada?'],
        ['cliente', 'show, dá pra fazer td em 3x sem juros?'],
      ],
      reply,
    );
    expect(decision.reply_parts).toEqual(reply);
  });

  it('caso 3: o porte e o peso do pet ao lado do serviço', async () => {
    const reply = ['Golden de 32kg então o banho fica R$ 95 por banho 🐶', 'Quer só banho?'];
    const decision = await answer(
      [
        ['cliente', 'bom dia! qto é o banho aí?'],
        ['empresa', 'Bom dia! 😊 Qual o porte do seu pet?'],
        ['cliente', 'é grande, um golden de 32kg'],
      ],
      reply,
    );
    expect(decision.reply_parts).toEqual(reply);
  });

  it.each([
    [
      'vcs buscam o cachorro em casa? moro no embaré, em santos',
      'Buscamos sim! 🐶 A leva e traz é em Santos, então o Embare tá dentro.',
      'Custa R$ 20,00 por ida e volta. Quer que eu já adiante o banho ou a tosa do seu cachorro?',
    ],
    [
      'e em são vicente vcs buscam? minha mãe mora lá',
      'Em São Vicente a gente não busca, o leva e traz é só em Santos mesmo.',
      'Aqui em Santos a gente busca e devolve em casa, por R$ 20,00 por ida e volta. Quer que eu adiante um banho pra ele?',
    ],
  ])('caso 4: o item vem da bolha anterior — "%s"', async (customer, ...reply) => {
    expect((await answer([['cliente', customer]], reply)).reply_parts).toEqual(reply);
  });

  it.each([
    'Não tem desconto no Pix por aqui, o valor fica o mesmo: R$ 120,00 por atendimento.',
    'Nesse valor de R$ 120,00 não tem desconto no Pix, tá?',
    'Não temos desconto no Pix, o valor fica R$ 120 por atendimento.',
    'Desconto no Pix a gente não faz, o valor é R$ 120 por atendimento.',
  ])('caso 5: nega o desconto com a condição em espera — "%s"', async (refusal) => {
    const reply = [refusal, 'Quer que eu já veja um horário pra você?'];
    const decision = await answer(
      after(MEDIUM_BATH_AND_TRIM, 'e se eu pagar no pix, tem desconto? uns 10%'),
      reply,
      { waiting: ['condição'] },
    );
    expect(decision.reply_parts).toEqual(reply);
  });

  it('caso 5: nunca envia só a sobra que perdeu a negativa do desconto', async () => {
    const decision = await answer(
      after(MEDIUM_BATH_AND_TRIM, 'e se eu pagar no pix, tem desconto?'),
      [
        'Não temos desconto no Pix, no próximo banho sai R$ 108.',
        'Prefere pagar no Pix ou parcelar em até 3x no cartão?',
      ],
      { waiting: ['condição'] },
    );
    expect(decision.reply_parts).toEqual([waitingMessageForSubject('condição')]);
  });

  it.each([true, false])(
    'caso 6: a chave Pix que a equipe envia (cobrança marcada: %s)',
    async (chasing_pending_subject) => {
      const reply = [
        'A chave Pix eu não tenho aqui pra te passar, quem te envia é a nossa equipe.',
        'Já deixei seu pedido com eles, e o retorno sobre a condição que você perguntou vem junto. O banho e tosa de porte médio segue em R$ 120,00 por atendimento.',
      ];
      const decision = await answer(
        after(MEDIUM_BATH_AND_TRIM, 'tá bom vai, me manda a chave pix'),
        reply,
        { waiting: ['condição', 'pergunta'], overrides: { chasing_pending_subject } },
      );
      expect(decision.reply_parts).toEqual(reply);
      expect(decision).toMatchObject({
        proposed_action: 'HANDOFF',
        handoff: { requested: true, reason_code: 'UNANSWERED_QUESTION' },
      });
    },
  );

  it('caso 6: sem dizer quem envia a chave, a fala fixa continua', async () => {
    const decision = await answer(
      after(MEDIUM_BATH_AND_TRIM, 'tá bom vai, me manda a chave pix'),
      ['A chave Pix eu ainda não tenho aqui pra te passar, viu?', 'Me conta o nome do pet?'],
      { waiting: ['condição'] },
    );
    expect(decision.reply_parts).toEqual(['Essa eu vou confirmar e já te falo.']);
    expect(decision.proposed_action).toBe('HANDOFF');
  });

  it('a frase do preço termina antes da bolha juntada a ela', async () => {
    const decision = await answer(
      after(
        [
          ['cliente', 'é grande, um golden de 32kg'],
          ['empresa', 'O banho fica R$ 95 por banho'],
        ],
        'eita carinho rsrs. e só a tosa, sem banho, tem?',
      ),
      [
        'Haha, o golden é grandão mesmo 😄',
        'Só tosa, sem banho, eu não tenho. O que temos é banho e tosa junto, R$ 160 por atendimento pro porte grande',
        'Prefere que eu já te passe esse pro seu golden?',
      ],
    );
    expect(decision.reply_parts.join(' ')).toContain('pro porte grande. Prefere que eu');
  });
});

describe('mesmo preço dito de outro jeito', () => {
  const cases: Case[] = [
    [SMALL_CAT_BATH, 'e com tosa junto?', 'Aí fica R$ 90 por atendimento'],
    [SMALL_CAT_BATH, 'e a tosa junto?', 'Os dois juntos, banho e tosa, ficam R$ 90'],
    [SMALL_CAT_BATH, 'e com tosa?', 'Incluindo a tosa, fica R$ 90 por atendimento'],
    [MEDIUM_BATH, 'e com tosa grande?', 'Com tosa fica R$ 160'],
    [
      [...MEDIUM_BATH, ['cliente', 'aceita pix?'], ['empresa', 'Aceitamos sim!']],
      'e com a tosa?',
      'Com a tosa sai por R$ 120',
    ],
    [[], 'qto é o banho?', 'O banho custa R$ 50 (pequeno), R$ 70 (porte médio) ou R$ 95 (grande)'],
    [[], 'qto é o banho porte grande?', 'Banho porte grande R$ 95 e com tosa R$ 160'],
    [[], 'moro no boqueirão, buscam?', 'Fazemos leva e traz, o Boqueirão tá dentro. Fica R$ 20'],
    [SOFA, 'tem desconto de 10% no pix?', 'Não temos desconto, o valor fica R$ 1800', UPHOLSTERY],
    [
      [
        ['cliente', 'qto é a limpeza de pele?'],
        ['empresa', 'A limpeza de pele fica R$ 180 por sessão'],
      ],
      'e com peeling?',
      'Com peeling fica R$ 260 por sessão',
      SKIN_CLINIC,
    ],
  ];
  it.each(cases.map(byName))('envia: $reply', async ({ earlier, customer, reply, catalog }) => {
    expect((await answer(after(earlier, customer), [reply], { catalog })).reply_parts).toEqual([
      reply,
    ]);
  });
});

describe('preço de outro assunto continua recusado', () => {
  const cases: Case[] = [
    [[], 'qto é o banho porte médio com hidratação?', 'Banho porte médio + hidratação: R$ 70'],
    [[], 'qto é tudo?', 'Banho médio, hidratação e corte de unha: R$ 70'],
    [[], 'qto é 2 banhos porte médio?', '2 banhos porte médio: R$ 70'],
    [[], 'qual o sinal do banho médio?', 'Sinal do banho médio: R$ 70'],
    [[], 'qto é banho médio e hidratação?', 'Hidratação + banho porte médio: R$ 70'],
    [[], 'qto é o banho? tenho uma pequena dúvida', 'O banho fica R$ 50'],
    [[], 'qto é a v10? parcela?', 'a V10 fica 3x de R$ 36,67'],
    [SMALL_CAT_BATH, 'e com hidratação junto?', 'Com hidratação junto fica R$ 90'],
    [SMALL_CAT_BATH, 'e com hidratação junto?', 'Junto fica R$ 50'],
    [SMALL_CAT_BATH, 'e com tosa junto?', 'Com tosa junto fica R$ 50'],
    [SMALL_CAT_BATH, 'e com tosa junto?', 'Com tosa junto fica R$ 120'],
    [SMALL_CAT_BATH, 'e com tosa e hidratação?', 'Com tosa e hidratação fica R$ 90'],
    [SMALL_CAT_BATH, 'e com tosa e hidratação?', 'Fica R$ 90'],
    [MEDIUM_BATH, 'e com tosa pros 2?', 'Com tosa fica R$ 120'],
    [MEDIUM_BATH, 'e com tosa e hidratação?', 'Junto com o banho porte médio fica R$ 70'],
    [MEDIUM_BATH, 'qual o sinal pra reservar?', 'Fica R$ 70'],
    [MEDIUM_BATH, 'e a consulta?', 'Com a consulta fica R$ 150'],
    [MEDIUM_BATH_AND_TRIM, 'em 2x fica quanto?', 'Em 2x no cartão fica R$ 60 cada parcela'],
    [MEDIUM_BATH_AND_TRIM, 'tem desconto no pix?', 'Tem desconto no Pix, o valor fica R$ 120'],
    [MEDIUM_BATH_AND_TRIM, 'tem desconto no pix?', 'Não temos desconto, o valor fica R$ 108'],
    [MEDIUM_BATH_AND_TRIM, 'e a hidratação, no pix?', 'Não temos desconto, o valor fica R$ 120'],
    [SOFA, 'e o de 2?', 'Fica R$ 1800', UPHOLSTERY],
    [SOFA, 'e 2 no pix?', 'No Pix fica R$ 1800', UPHOLSTERY],
    [SOFA, 'e com lavagem?', 'Com a lavagem fica R$ 200', UPHOLSTERY],
    [NR35, 'e com NR-10 junto?', 'Com NR-10 junto fica R$ 120', TRAINING],
  ];
  it.each(cases.map(byName))('recusa: $reply', async ({ earlier, customer, reply, catalog }) => {
    const { reply_parts } = await answer(after(earlier, customer), [reply], { catalog });
    expect(reply_parts.join('\n')).not.toContain(reply);
  });
});
