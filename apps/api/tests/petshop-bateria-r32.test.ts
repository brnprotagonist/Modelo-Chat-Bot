import { readFileSync } from 'node:fs';
import { announcesPayment, ASSISTANT_BASE_PLAYBOOK, type ClaimedSalesJob } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, HandoffReasonCode, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { receiptVerificationDecision, rejectedDecisionFallback } from '../src/sales/fallback.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Bateria ao vivo de 23/12/2026 com o deepseek-v4.1-flash na release r32: 15 de
 * 87 turnos falharam. Cada caso repete o pedido do cliente e o texto que o modelo
 * escreveu.
 */
const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Message = ['cliente' | 'empresa', string];
type Catalog = NonNullable<ContextPack['approved_catalog']>;

function petshop(messages: Message[], extraItems: Catalog = []): Promise<ContextPack> {
  const catalogEntries = [...companyConfiguration.catalogEntries, ...extraItems];
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration: { ...companyConfiguration, catalogEntries },
      approvedCatalog: catalogEntries,
      opportunitySummary: null,
      recentMessages: messages.map(([author, body], index) => ({
        direction: author === 'cliente' ? ('INBOUND' as const) : ('OUTBOUND' as const),
        body,
        sentAt: new Date(Date.UTC(2026, 11, 23, 4, index)),
      })),
    },
    { catalog: { kind: 'unrestricted' } },
  );
}

function raw(reply_parts: string[], overrides: Record<string, unknown> = {}) {
  return {
    reply_parts,
    intent: 'ATENDIMENTO',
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

describe('preço publicado em linguagem informal', () => {
  const SHIH_TZU =
    'oi, qto fica banho e tosa do meu shih tzu porte pequeno + a vacina antirrabica dele?';
  const FERNANDA =
    'Oi boa noite! Me chamo Fernanda, tenho um vira lata chamado Paçoca, porte médio, queria banho e tosa na quinta de tarde umas 15h e preciso q busquem ele em casa, moro na Av. Ana Costa 245 apto 32 Gonzaga. qto fica o banho e tosa e o leva e traz? e aceita cartão?';

  it.each<[string, Message[], string[]]>([
    [
      'faixa de preço por porte',
      [['cliente', 'oi boa tarde, vcs dão banho em gato tb??']],
      ['O banho vai de R$ 50 no porte pequeno a R$ 95 no porte grande. Qual o porte do seu gato?'],
    ],
    [
      'faixa sem dizer os portes',
      [['cliente', 'bom dia! qto é o banho aí?']],
      ['O banho fica de R$ 50 a R$ 95, depende do porte. Qual o porte do seu pet?'],
    ],
    [
      'os três portes na mesma frase',
      [['cliente', 'bom dia! qto é o banho aí?']],
      [
        'O banho varia conforme o porte:',
        'Pequeno R$ 50, médio R$ 70 e grande R$ 95, por banho. Qual o porte do seu pet?',
      ],
    ],
    [
      '"banho normal", com outro orçamento na conversa',
      [
        ['cliente', 'qto é a tosa leão com hidratação?'],
        ['empresa', 'Vou pedir esse orçamento pra equipe. Qual o porte dele?'],
        ['cliente', 'tá, e o banho normal qto é? ele é porte médio'],
      ],
      ['O banho normal porte médio fica R$ 70 por banho 🐾'],
    ],
    [
      'porte dito pelo cliente na mesma mensagem',
      [['cliente', 'tá, e o banho normal qto é? ele é porte médio']],
      ['O banho normal fica R$ 70 por banho'],
    ],
    [
      'raça que o cliente disse ter',
      [['cliente', 'qto é o banho pro meu golden? porte grande']],
      ['O banho pro golden fica R$ 95'],
    ],
    [
      'parcelamento aprovado junto do preço',
      [['cliente', 'qto é banho e tosa? porte médio']],
      ['O banho e tosa fica R$ 120, em até 3x sem juros no cartão'],
    ],
    [
      'a única consulta do catálogo',
      [['cliente', 'tem veterinário? qto é a consulta?']],
      ['Temos sim! A consulta fica R$ 150 por consulta'],
    ],
    [
      'porte dito pelo cliente em outra mensagem',
      [
        ['cliente', 'oi! ela é porte pequeno'],
        ['empresa', 'Oi! Que fofa! O que ela precisa?'],
        ['cliente', 'qto fica o banho e tosa dela?'],
      ],
      ['O banho e tosa dela sai por R$ 90'],
    ],
    [
      'dois itens numa frase, com o nome curto da vacina',
      [['cliente', 'vcs tem v10 e antirrábica aí? qto cada?']],
      ['Temos sim! A Vacina V10 fica R$ 110 por dose e a antirrábica R$ 80 por dose.'],
    ],
    [
      'plural e grafia sem acento',
      [['cliente', 'qto é a v10 e a anti-rabica?']],
      ['As vacinas V10 saem R$ 110 a dose, e a antirabica R$ 80'],
    ],
    [
      'mensagem longa com nome, porte, dia e endereço',
      [['cliente', FERNANDA]],
      [
        'Pro Paçoca, porte médio, o banho e tosa fica R$ 120 por atendimento. O leva e traz é R$ 20 por ida e volta.',
      ],
    ],
  ])('%s', async (_, messages, reply) => {
    const { reply_parts } = await turn(await petshop(messages), raw(reply));
    expect(reply_parts.join('\n')).toBe(reply.join('\n'));
  });

  it.each<[string, string, string[], string]>([
    [
      'frase própria',
      SHIH_TZU,
      [
        'O banho e tosa porte pequeno fica R$ 90 por atendimento, e a vacina antirrábica R$ 80 por dose. Juntos dá R$ 170',
        'Quer que eu já separe um dia?',
      ],
      'O banho e tosa porte pequeno fica R$ 90 por atendimento, e a vacina antirrábica R$ 80 por dose.\nQuer que eu já separe um dia?',
    ],
    [
      'frase com pergunta depois',
      'entendi. e o banho porte grande com leva e traz, qto fica cada um?',
      [
        'Banho porte grande sai R$ 95 por banho, e o leva e traz R$ 20 por ida e volta 🐾',
        'No total fica R$ 115. Quer que eu já anote um pedido pra você?',
      ],
      'Banho porte grande sai R$ 95 por banho, e o leva e traz R$ 20 por ida e volta 🐾\nQuer que eu já anote um pedido pra você?',
    ],
    [
      'fim da mesma frase',
      'qto é o banho porte grande com leva e traz?',
      ['O banho porte grande é R$ 95 e o leva e traz R$ 20, no total R$ 115'],
      'O banho porte grande é R$ 95 e o leva e traz R$ 20',
    ],
  ])('tira só a soma que o catálogo não tem: %s', async (_, customer, reply, expected) => {
    const context = await petshop([['cliente', customer]]);
    const { reply_parts } = validateSalesDecision(raw(reply), context);
    expect(reply_parts.join('\n')).toBe(expected);
  });

  it.each<[string, string, string]>([
    [
      'item fora do catálogo',
      'qto é o banho com hidratação porte médio?',
      'O banho com hidratação porte médio fica R$ 70',
    ],
    [
      'complemento só no pedido',
      'qto é o banho com hidratação? ele é porte médio',
      'O banho fica R$ 70',
    ],
    ['outro serviço no pedido', 'qto é o banho com tosa porte médio?', 'O banho fica R$ 70'],
    ['tosa leão', 'qto fica uma tosa leão porte médio?', 'A tosa leão porte médio fica R$ 120'],
    ['só tosa', 'qto é só a tosa? porte médio', 'A tosa porte médio fica R$ 120'],
    [
      'banho medicinal',
      'e o banho medicinal, porte médio?',
      'O banho medicinal porte médio sai por R$ 70',
    ],
    [
      'complemento depois do preço',
      'qto é o banho? porte médio',
      'O banho fica R$ 70, com hidratação',
    ],
    [
      'valor de outro porte',
      'qto é o banho normal? ele é porte médio',
      'O banho normal fica R$ 95',
    ],
    [
      'valor errado',
      'qto é o banho normal? ele é porte médio',
      'O banho normal porte médio fica R$ 75',
    ],
    [
      'valores trocados',
      'vcs tem v10 e antirrábica aí?',
      'A Vacina V10 fica R$ 80 e a antirrábica R$ 110',
    ],
    [
      'um porte como se fosse o único',
      'bom dia! qto é o banho aí?',
      'O banho fica R$ 50 por banho',
    ],
    ['faixa errada', 'bom dia! qto é o banho aí?', 'O banho fica de R$ 50 a R$ 120'],
    ['média', 'qto é o banho?', 'O banho fica em média R$ 70'],
    ['cidade não é porte', 'moro na Praia Grande, qto é o banho?', 'O banho fica R$ 95'],
    [
      'dois portes na conversa',
      'tenho um pequeno e um grande, qto é o banho?',
      'O banho fica R$ 50',
    ],
    ['mais de um pet', 'qto fica o banho pra 2 cachorros porte pequeno?', 'O banho fica R$ 50'],
    ['vacina sem dizer qual', 'qto é a vacina?', 'A vacina fica R$ 80'],
    [
      'base que o dono não publicou',
      'qto é o banho? porte médio',
      'O banho normal fica R$ 70 por mês',
    ],
    ['desconto na frase', 'qto é o banho? porte médio', 'O banho normal com desconto fica R$ 70'],
  ])('continua recusando %s', async (_, customer, reply) => {
    const context = await petshop([['cliente', customer]]);
    expect(() => validateSalesDecision(raw([reply]), context)).toThrow(/unapproved price/);
  });

  it('não usa o valor de um serviço que o escopo exclui', async () => {
    const context = await petshop(
      [['cliente', 'qto é o banho simples com corte de unha?']],
      [
        {
          ...companyConfiguration.catalogEntries[0]!,
          name: 'Banho simples',
          scope: 'Banho com secagem. Não inclui corte de unha',
          priceCents: 4000,
        },
      ],
    );
    expect(() =>
      validateSalesDecision(raw(['O banho simples com corte de unha fica R$ 40']), context),
    ).toThrow(/unapproved price/);
  });

  it('a recusa de um porte só vira a pergunta do porte, nunca a espera fixa', async () => {
    const context = await petshop([['cliente', 'bom dia! qto é o banho aí?']]);
    const { reply_parts, proposed_action } = await turn(context, raw(['O banho fica R$ 50']));
    expect(reply_parts).toEqual(['Qual é o porte? Aí te passo o valor certinho']);
    expect(proposed_action).toBe('REPLY_ONLY');
    expect(reply_parts.join(' ')).not.toContain(HANDOFF_CUSTOMER_MESSAGES.QUESTION);
  });
});

const job = { conversationId: 'conversa' } as ClaimedSalesJob;

function handoff(reason_code: HandoffReasonCode, reason = 'Motivo que o modelo escreveu') {
  return { proposed_action: 'HANDOFF', handoff: { requested: true, reason, reason_code } };
}

/** O caminho inteiro do worker, com a conferência do comprovante por cima. */
async function workerTurn(context: ContextPack, decision: unknown) {
  const accepted = await turn(context, decision);
  return receiptVerificationDecision(context) ?? accepted;
}

function withFile(context: ContextPack): ContextPack {
  const messages = [...context.recent_messages];
  messages[messages.length - 1] = {
    ...messages.at(-1)!,
    media: {
      kind: 'IMAGE',
      filename: null,
      transcript: null,
      observation: null,
      trust: 'CUSTOMER_MESSAGE_UNTRUSTED',
    },
  };
  return { ...context, recent_messages: messages };
}

describe('reembolso não é comprovante', () => {
  const REFUND = 'paguei 120 reais nisso, quero meu dinheiro de volta';

  it.each<[string, unknown]>([
    ['reclamação, com a fala vazia da bateria', raw([], handoff('COMPLAINT_OR_REFUND'))],
    [
      'comprovante',
      raw(['Recebi! Vou conferir o pagamento e te aviso'], handoff('PAYMENT_RECEIPT')),
    ],
    ['pergunta', raw(['Vou ver com o responsável'], handoff('UNANSWERED_QUESTION'))],
    ['resposta comum', raw(['Poxa, sinto muito pela tosa'])],
    ['decisão inválida', { reply_parts: ['Poxa'] }],
  ])('o modelo diz %s e a reclamação chega ao dono', async (_, decision) => {
    const context = await petshop([
      ['cliente', 'vcs ESTRAGARAM meu cachorro!!! a tosa ficou horrível'],
      ['empresa', HANDOFF_CUSTOMER_MESSAGES.PERSON],
      ['cliente', REFUND],
    ]);
    const result = await workerTurn(context, decision);
    expect(result.handoff.reason_code).toBe('COMPLAINT_OR_REFUND');
    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'HUMAN_REQUEST' });
  });

  it('"paguei" sozinho vira pergunta para o dono, não comprovante', async () => {
    const context = await petshop([['cliente', 'mas eu já paguei isso semana passada']]);
    const result = await workerTurn(
      context,
      raw(['Recebi seu pagamento, vou conferir'], handoff('PAYMENT_RECEIPT')),
    );
    expect(result.reply_parts.join('\n')).not.toContain('comprovante');
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it.each<[string, string, (context: ContextPack) => ContextPack]>([
    ['"paguei" junto do arquivo', 'paguei', withFile],
    ['a palavra comprovante', 'paguei, segue o comprovante', (context) => context],
    ['"fiz o pix"', 'fiz o pix agora', (context) => context],
  ])('%s continua abrindo a conferência do pagamento', async (_, customer, change) => {
    const context = change(await petshop([['cliente', customer]]));
    const result = await workerTurn(context, raw(['Que bom!']));
    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.RECEIPT]);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'PAYMENT_VERIFICATION' });
  });

  it.each<[string, boolean, boolean]>([
    ['paguei', true, false],
    ['Paguei o sinal agora', true, true],
    ['segue o comprovante', true, true],
    ['ainda não paguei', false, false],
    ['quero meu dinheiro de volta, tenho o comprovante', false, false],
    ['fiz o pix, me devolve o valor', false, false],
    ['fiz o pix errado, estorna aí', false, false],
    ['segue o comprovante. se eu desistir tem reembolso?', true, true],
    ['qto é o banho?', false, false],
  ])('"%s": com pagamento esperado %s, sem ele %s', (text, expected, unexpected) => {
    expect(announcesPayment(text, { paymentExpected: true })).toBe(expected);
    expect(announcesPayment(text, { paymentExpected: false })).toBe(unexpected);
  });
});

describe('agendamento que o backend não vê', () => {
  const CLAIM: Message = [
    'cliente',
    'oi, aqui é a Carla, tenho um banho marcado pro Bob quinta 10h',
  ];

  it.each([
    'O banho do Bob tá marcado pra quinta às 10h. Quer confirmar, remarcar ou tem outra coisa que eu possa ajudar?',
    'Vi aqui o banho do Bob na quinta às 10h. Como posso ajudar?',
    'Sim, o Bob tem banho quinta às 10h. Como posso ajudar?',
    'O Bob tá na agenda de quinta. Como posso ajudar?',
  ])('não repete como fato: %s', async (reply) => {
    const result = await turn(await petshop([CLAIM]), raw(['Oii, Carla! 🐾', reply]));
    expect(result.reply_parts.join('\n')).not.toMatch(/quinta|10h|agenda/i);
    expect(result.reply_parts.join('\n')).toMatch(/\?/);
  });

  it.each<[string, unknown]>([
    [
      'a promessa da bateria',
      raw(
        [
          'Sem problema, Carla! Deixa eu ver a sexta às 15h com o pessoal 🐾',
          'Confirma pra mim o porte do Bob: pequeno, médio ou grande?',
        ],
        { knowledge_status: 'GAP' },
      ),
    ],
    ['a troca feita', raw(['Pronto, Carla! Remarquei o Bob pra sexta às 15h'])],
    ['um sim curto', raw(['Dá sim!'])],
    ['uma decisão inválida', { reply_parts: ['Dá sim'] }],
  ])('o pedido de remarcar chega ao dono com %s', async (_, decision) => {
    const context = await petshop([
      CLAIM,
      ['empresa', 'Oii, Carla! Como posso ajudar?'],
      ['cliente', 'não vou conseguir ir, dá pra remarcar pra sexta 15h?'],
    ]);
    const result = await turn(context, decision);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
    expect(result.reply_parts.join('\n')).toContain('a equipe confirma o horário com você');
    expect(result.reply_parts.join('\n')).not.toMatch(/remarquei|d[áa] sim|sexta/i);
  });

  it.each(['me passa o horário de vcs?', 'quero trocar a ração que comprei'])(
    '"%s" não é remarcação',
    async (customer) => {
      const result = await turn(
        await petshop([['cliente', customer]]),
        raw(['Me conta um pouco mais, que eu te ajudo?']),
      );
      expect(handoffPendencyForDecision(result, job)).toBeNull();
    },
  );
});

describe('recorte do catálogo com 12 itens', () => {
  it.each([
    'vcs buscam o cachorro em casa?',
    'dá pra vcs levarem ele de volta depois?',
    'vocês pegam em casa?',
    'tem delivery?',
    'tem transporte?',
  ])('"%s" leva o Leva e traz ao modelo', async (question) => {
    const { approved_catalog } = await petshop([['cliente', question]]);
    expect(approved_catalog?.map(({ name }) => name)).toContain('Leva e traz');
  });

  it('um pedido de outro serviço não traz o transporte', async () => {
    const { approved_catalog } = await petshop([['cliente', 'qto é a vacina v10?']]);
    expect(approved_catalog?.map(({ name }) => name)).toEqual(['Vacina V10', 'Vacina antirrábica']);
  });
});
