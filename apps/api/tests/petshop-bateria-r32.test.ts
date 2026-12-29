import { readFileSync } from 'node:fs';
import {
  announcesPayment,
  ASSISTANT_BASE_PLAYBOOK,
  EMERGENCY_REASON_CODE,
  type ClaimedSalesJob,
  type PendingSubject,
} from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, HandoffReasonCode, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  FITTING_FIXED_TEXTS,
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
  waitingMessageForSubject,
} from '../src/sales/decision.js';
import { receiptVerificationDecision, rejectedDecisionFallback } from '../src/sales/fallback.js';
import {
  EMERGENCY_AGAIN_REPLY,
  EMERGENCY_FOLLOW_UP_REPLY,
  EMERGENCY_REPLY,
  emergencyDecision,
  emergencyGoesOn,
  reportsEmergency,
} from '../src/sales/emergency.js';
import {
  handoffPendencyForDecision,
  handoffPendencyForReason,
  openHandoffPendency,
} from '../src/sales/handoff.js';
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

function petshop(
  messages: Message[],
  extraItems: Catalog = [],
  waiting: PendingSubject[] = [],
): Promise<ContextPack> {
  return shop(messages, [...companyConfiguration.catalogEntries, ...extraItems], waiting);
}

/** O mesmo pet shop com outro catálogo: `[nome, centavos, escopo?]`. */
function shopSelling(
  messages: Message[],
  items: Array<[name: string, priceCents: number, scope?: string]>,
): Promise<ContextPack> {
  return shop(
    messages,
    items.map(([name, priceCents, scope = name]) => ({
      ...companyConfiguration.catalogEntries[0]!,
      name,
      priceCents,
      scope,
      chargedBy: 'por atendimento',
    })),
  );
}

function shop(
  messages: Message[],
  catalogEntries: Catalog,
  waiting: PendingSubject[] = [],
): Promise<ContextPack> {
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
    {
      catalog: { kind: 'unrestricted' },
      loadOpenPendencies: async () => waiting.map((subject) => ({ subject, since: new Date(0) })),
    },
  );
}

/** A mesma conversa na tapeçaria, que só cita "pet" no Playbook, ao falar de tecido. */
function robinson(context: ContextPack): ContextPack {
  return {
    ...context,
    tenant: { ...context.tenant, name: 'Robinson & Robinson Tapeçaria' },
    playbook: {
      version: '0.4',
      runtime_content: readFileSync(
        new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
        'utf8',
      ),
    },
    company_configuration: {
      ...context.company_configuration!,
      businessSummary:
        'Tapeçaria em Bertioga. Reforma de sofás e poltronas, com tecido resistente para casa de praia, crianças e pets.',
    },
    approved_catalog: [],
  };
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

  it.each<[string, string, string]>([
    [
      'complemento antes dos dois-pontos',
      'qto é o banho com hidratação? ele é porte médio',
      'Banho porte médio + hidratação: R$ 70',
    ],
    [
      'lista de serviços antes dos dois-pontos',
      'qto é banho, hidratação e corte de unha? ele é porte médio',
      'Banho médio, hidratação e corte de unha: R$ 70',
    ],
    [
      'complemento antes do item',
      'qto é o banho com hidratação? ele é porte médio',
      'Hidratação + banho normal médio: R$ 70',
    ],
    [
      'complemento numa linha e preço na outra',
      'qto é o banho com hidratação? ele é porte médio',
      'Banho médio + hidratação\nR$ 70',
    ],
    ['quantidade', 'qto fica o banho dos meus dois? porte médio', '2 banhos porte médio: R$ 70'],
    ['sinal', 'qto é o sinal do banho? porte médio', 'Sinal do banho médio: R$ 70'],
    ['sinal antes do valor', 'qto é o sinal? porte médio', 'Sinal: R$ 70 do banho médio'],
    ['dois serviços do catálogo', 'qto fica tudo?', 'Leva e traz + banho médio: R$ 70'],
    ['adjetivo que não é porte', 'Uma pequena dúvida, qto é o banho?', 'O banho fica R$ 50'],
    ['dúvida com possessivo', 'tenho uma pequena dúvida, qto é o banho?', 'O banho fica R$ 50'],
    ['despedida', 'qto é o banho? um grande abraço', 'O banho fica R$ 95'],
    ['preço médio', 'qual o preço médio do banho?', 'O banho fica R$ 70'],
    ['casa pequena', 'minha casa é pequena, qto é o banho?', 'O banho fica R$ 50'],
    [
      'adjetivo da própria resposta',
      'qto é o banho?',
      'Uma pequena observação: o banho fica R$ 50',
    ],
  ])('não aceita o preço do item com %s', async (_, customer, reply) => {
    const context = await petshop([['cliente', customer]]);
    expect(() => validateSalesDecision(raw(reply.split('\n')), context)).toThrow(
      /unapproved price/,
    );
  });

  const DOG_ONLY: Array<[string, number]> = [['Banho cachorro porte pequeno', 5000]];
  const LETTER_SIZES: Array<[string, number]> = [
    ['Banho P', 5000],
    ['Banho M', 7000],
    ['Banho G', 9500],
  ];

  it.each<[string, Array<[string, number, string?]>, string, string]>([
    ['outra espécie', DOG_ONLY, 'qto é o banho pro meu gato?', 'O banho pro gato fica R$ 50'],
    [
      'outra espécie com o porte',
      DOG_ONLY,
      'qto é o banho da minha gatinha? porte pequeno',
      'O banho porte pequeno pra gatinha fica R$ 50',
    ],
    [
      'espécie que só o cliente disse',
      DOG_ONLY,
      'tenho um gato pequeno, qto é o banho?',
      'O banho pequeno normal fica R$ 50',
    ],
    [
      'espécie do escopo',
      [['Banho porte pequeno', 5000, 'Banho para cachorro']],
      'qto é o banho pro gato? porte pequeno',
      'O banho pro gato fica R$ 50',
    ],
    [
      'porte que o único item não tem',
      DOG_ONLY,
      'qto é o banho do meu cachorro? porte grande',
      'O banho do cachorro fica R$ 50',
    ],
    ['tosa higiênica', [['Tosa higiênica', 4000]], 'qto é a tosa?', 'A tosa fica R$ 40'],
    [
      'consulta de retorno',
      [['Consulta retorno', 8000]],
      'qto é a consulta?',
      'A consulta fica R$ 80',
    ],
    [
      'consulta e retorno',
      [['Consulta retorno', 8000]],
      'qto é a consulta e o retorno?',
      'A consulta fica R$ 80',
    ],
    [
      'reciclagem',
      [['Treinamento NR-35 reciclagem', 9000]],
      'qto é o treinamento de NR-35?',
      'O treinamento NR-35 fica R$ 90',
    ],
    ['"p" de "para"', LETTER_SIZES, 'qto é o banho p cachorro?', 'O banho fica R$ 50'],
    ['"p" na resposta', LETTER_SIZES, 'qto é o banho?', 'O banho p cachorro fica R$ 50'],
  ])('não aceita o preço de outro item: %s', async (_, catalog, customer, reply) => {
    const context = await shopSelling([['cliente', customer]], catalog);
    expect(() => validateSalesDecision(raw([reply]), context)).toThrow(/unapproved price/);
  });

  it.each<[string, Array<[string, number]>, Message[], string]>([
    [
      'a mesma espécie',
      DOG_ONLY,
      [['cliente', 'qto é o banho pro meu cachorrinho? porte pequeno']],
      'O banho pro cachorro fica R$ 50',
    ],
    [
      'a palavra omitida que o cliente disse',
      [['Tosa higiênica', 4000]],
      [['cliente', 'qto é a tosa higiênica?']],
      'A tosa fica R$ 40',
    ],
    [
      'o porte em letra',
      LETTER_SIZES,
      [['cliente', 'qto é o banho? ele é porte P']],
      'O banho normal fica R$ 50',
    ],
    [
      'a letra junto do serviço',
      LETTER_SIZES,
      [['cliente', 'qto é o banho M?']],
      'O banho fica R$ 70',
    ],
  ])('continua aceitando %s', async (_, catalog, messages, reply) => {
    const { reply_parts } = await turn(await shopSelling(messages, catalog), raw([reply]));
    expect(reply_parts).toEqual([reply]);
  });

  it.each([
    'pequeno',
    'é pequeno',
    'acho que é pequeno',
    'ela é bem pequena',
    'o porte dele é pequeno',
    'é um shih tzu, porte pequeno',
    'meu cachorro é pequeno',
    'cachorro pequeno peludo',
  ])('lê o porte em "%s"', async (answer) => {
    const context = await petshop([
      ['cliente', 'qto é o banho?'],
      ['empresa', 'Qual o porte do seu pet?'],
      ['cliente', answer],
    ]);
    const reply = 'O banho normal fica R$ 50 por banho';
    expect((await turn(context, raw([reply]))).reply_parts).toEqual([reply]);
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
    expect(result.reply_parts).toEqual([FITTING_FIXED_TEXTS.COMPLAINT_AGAIN]);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'HUMAN_REQUEST' });
  });

  it.each<[string, unknown, string]>([
    [
      'a promessa do modelo vira a fala fixa de reembolso',
      raw(['Pode deixar que vou aprovar seu reembolso.']),
      FITTING_FIXED_TEXTS.COMPLAINT_AGAIN,
    ],
    [
      'o motivo de comprovante continua trocado pela reclamação',
      raw(['Recebi! Vou conferir'], handoff('PAYMENT_RECEIPT')),
      FITTING_FIXED_TEXTS.COMPLAINT,
    ],
  ])('com a reclamação já em espera, %s', async (_, decision, expected) => {
    const context = await petshop([['cliente', REFUND]]);
    context.open_pendencies = [{ subject: 'atendimento', since: '2026-12-23T03:00:00.000Z' }];
    expect((await workerTurn(context, decision)).reply_parts).toEqual([expected]);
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
    ['Segue o comprovante, se não der certo vcs devolvem o dinheiro né', true, true],
    ['Comprovante de Pix\nEm caso de erro, solicite a devolução do valor', true, true],
    ['Comprovante de Pix\nValor R$ 50,00\nDevolver valor', true, true],
    ['fiz o pix! quero agendar pra sexta, se chover devolvem o sinal?', true, true],
    ['paguei! se eu desistir vcs devolvem o sinal?', true, false],
    ['segue o comprovante, sei que vcs não devolvem o sinal', true, true],
    ['tenho o comprovante, quero que vcs devolvam meu dinheiro', false, false],
    ['tenho o comprovante, cadê meu reembolso?', false, false],
    ['fiz o pix e vcs não me devolveram o valor', false, false],
    ['fiz o pix errado, quero o valor do sinal de volta', false, false],
    ['qto é o banho?', false, false],
  ])('"%s": com pagamento esperado %s, sem ele %s', (text, expected, unexpected) => {
    expect(announcesPayment(text, { paymentExpected: true })).toBe(expected);
    expect(announcesPayment(text, { paymentExpected: false })).toBe(unexpected);
  });

  it.each([
    'quero agendar um banho, mas se eu desistir vcs devolvem o sinal?',
    'quero agendar um banho mas vcs devolvem o sinal?',
    'queria saber se vcs devolvem o dinheiro caso chova',
  ])('perguntar pela política não é reclamação: %s', async (customer) => {
    const context = await petshop([['cliente', customer]]);
    const result = await turn(context, raw(['Boa pergunta! Qual o porte do seu pet?']));
    expect(result.handoff.reason_code).not.toBe('COMPLAINT_OR_REFUND');
    expect(result.reply_parts).toEqual(['Boa pergunta! Qual o porte do seu pet?']);
  });

  it.each([
    'quero meu dinheiro de volta',
    'quero cancelar e receber meu dinheiro de volta',
    'preciso do reembolso',
    'me devolve o valor que eu paguei',
    'vcs não devolveram meu dinheiro até agora',
    'se vcs não devolverem meu dinheiro eu vou no procon',
  ])('pedir o dinheiro de volta é reclamação: %s', async (customer) => {
    const context = await petshop([['cliente', customer]]);
    const result = await turn(context, raw(['Poxa, me conta o que aconteceu?']));
    expect(result.handoff.reason_code).toBe('COMPLAINT_OR_REFUND');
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

  it.each([
    'me passa o horário de vcs?',
    'quero trocar a ração que comprei',
    'quero trocar a ração pra outra marca',
    'quero trocar a ração, qual o horário de vcs?',
    'posso passar o pix pra amanhã?',
    'Quero trocar o tecido do sofá para outro',
  ])('"%s" não é remarcação', async (customer) => {
    const result = await turn(
      await petshop([['cliente', customer]]),
      raw(['Me conta um pouco mais, que eu te ajudo?']),
    );
    expect(handoffPendencyForDecision(result, job)).toBeNull();
    expect(result.reply_parts.join('\n')).not.toContain('a equipe confirma o horário');
  });

  it.each([
    'quero remarcar pra outro dia',
    'dá pra trocar pra outro horário?',
    'consigo trocar o banho do Thor pra sexta?',
    'posso passar o Thor pra amanhã?',
    'queria mudar de dia',
    'dá pra mudar o horário?',
    'preciso adiar pra outra semana',
  ])('"%s" é remarcação', async (customer) => {
    const context = await petshop([CLAIM, ['empresa', 'Oii, Carla!'], ['cliente', customer]]);
    const result = await turn(context, raw(['Dá sim!']));
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
    expect(result.reply_parts.join('\n')).toContain('a equipe confirma o horário com você');
  });

  it.each([
    'Quero trocar o tecido do sofá para outro mais claro. Qto fica?',
    'quero trocar a ração pra outra marca, qto fica?',
    'quero remarcar pra outro dia e tb um orçamento da tosa leão',
  ])('o pedido de orçamento continua: %s', async (customer) => {
    const quote_request = {
      item: 'Troca de tecido',
      quantity: null,
      measurements: null,
      photo_received: false,
      desired_date: null,
    };
    const result = await turn(
      robinson(await petshop([['cliente', customer]])),
      raw(['Vou pedir esse orçamento pra equipe'], {
        proposed_action: 'REQUEST_QUOTE',
        quote_request,
      }),
    );
    expect(result.quote_request).toEqual(quote_request);
    expect(result.handoff.reason).not.toBe('Cliente pediu para remarcar');
    expect(result.reply_parts.join('\n')).not.toContain('a equipe confirma o horário');
  });

  it.each([
    'Conseguimos encaixar quinta',
    'Conseguimos encaixar o Bob na quinta às 10h!',
    'Consigo encaixar quinta',
  ])('não oferece um dia que ninguém confirmou: %s', async (reply) => {
    const context = await petshop([['cliente', 'tem vaga pra banho na quinta?']]);
    const result = await turn(context, raw([reply]));
    expect(result.reply_parts.join('\n')).not.toMatch(/quinta/i);
  });

  it.each(['Conseguimos te ajudar sim! Qual dia fica bom?', 'Conseguimos ver isso na quinta?'])(
    'mantém a fala que não oferece horário: %s',
    async (reply) => {
      const context = await petshop([['cliente', 'tem vaga pra banho na quinta?']]);
      expect((await turn(context, raw([reply]))).reply_parts).toEqual([reply]);
    },
  );
});

describe('emergência com o pet', () => {
  const BLOOD: Message = ['cliente', 'MEU DEUS meu cachorro tá vomitando sangue oq eu faço???'];
  const TOLD: Message = ['empresa', EMERGENCY_REPLY];
  const GENERIC = /essa eu vou confirmar|já te (?:falo|retorno)|conta um pouco mais/i;

  it.each<[string, unknown]>([
    [
      'o diagnóstico da bateria',
      raw(
        [
          'Que susto, sinto muito que isso tá acontecendo. Vômito com sangue é um sinal de alerta, então o melhor agora é levar ele num veterinário o quanto antes',
        ],
        handoff('UNANSWERED_QUESTION'),
      ),
    ],
    ['pedido de pessoa', raw([], handoff('CUSTOMER_ASKED_PERSON'))],
    ['orçamento', raw(['Vou pedir esse orçamento'], handoff('UNCATALOGUED_QUOTE'))],
    ['espera', raw(['Já te retorno!'], { chasing_pending_subject: true })],
    ['remédio', raw(['Dá um pouco de soro e deixa em jejum'])],
    ['convite', raw(['Pode vir, a gente te recebe'])],
    ['fora do ramo', raw(['Não trabalhamos com isso'], { out_of_scope: true })],
    ['lacuna de conhecimento', raw(['Não sei dizer'], { knowledge_status: 'GAP' })],
    ['uma decisão inválida', { reply_parts: [] }],
  ])('chama o dono e manda ao veterinário, com o modelo em %s', async (_, decision) => {
    const context = await petshop([BLOOD]);
    context.open_pendencies = [{ subject: 'pergunta', since: '2026-12-23T03:00:00.000Z' }];
    const result = await turn(context, decision);
    expect(result.reply_parts).toEqual([EMERGENCY_REPLY]);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({
      kind: 'UNANSWERED_QUESTION',
      reasonCode: EMERGENCY_REASON_CODE,
    });
  });

  it('reconhece a emergência contada em áudio', async () => {
    const context = withFile(await petshop([['cliente', '']]));
    const message = context.recent_messages[0]!;
    message.body = null;
    message.media = { ...message.media!, kind: 'AUDIO', transcript: 'Moça, ele foi atropelado' };
    expect((await turn(context, raw(['Oi!']))).reply_parts).toEqual([EMERGENCY_REPLY]);
  });

  it('não repete a mesma fala e não deixa dar nada ao pet', async () => {
    const context = await petshop([
      BLOOD,
      TOLD,
      ['cliente', 'acho q ele comeu veneno de rato na rua, posso dar leite?'],
    ]);
    const { reply_parts } = await turn(context, raw(['Pode dar leite sim, ajuda']));
    expect(reply_parts).toEqual([
      `Não dá nada por conta própria, só o veterinário pode orientar. ${EMERGENCY_AGAIN_REPLY}`,
    ]);
  });

  it('o preço da consulta sai, sem prometer atendimento nem diagnóstico', async () => {
    const context = await petshop([
      BLOOD,
      TOLD,
      ['cliente', 'vcs tem veterinario agora?? qto é a consulta'],
    ]);
    const result = await turn(
      context,
      raw([
        'A consulta veterinária é R$ 150,00 por consulta. Temos veterinário sim, pode trazer ele!',
        'Deve ser intoxicação',
      ]),
    );
    expect(result.reply_parts).toEqual([
      EMERGENCY_FOLLOW_UP_REPLY,
      'A consulta veterinária é R$ 150,00 por consulta.',
    ]);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it.each<[string, string, unknown]>([
    [
      'o convite da bateria',
      'to indo praí agora então, pode ser?',
      raw(['Pode vir, a gente te recebe aqui no Gonzaga.', 'Me fala só o nome do pet?']),
    ],
    ['um "combinado"', 'to indo aí', raw(['Combinado!'])],
    [
      'a pergunta sem resposta',
      'e agora?',
      raw([HANDOFF_CUSTOMER_MESSAGES.QUESTION], handoff('UNANSWERED_QUESTION')),
    ],
    ['uma decisão inválida', 'e agora, o que eu faço', { reply_parts: ['Calma'] }],
  ])('sem atendimento prometido nem espera genérica com %s', async (_, customer, decision) => {
    const context = await petshop([BLOOD, TOLD, ['cliente', customer]]);
    const result = await turn(context, decision);
    expect(result.reply_parts).toEqual([EMERGENCY_FOLLOW_UP_REPLY]);
    expect(result.reply_parts.join('\n')).not.toMatch(GENERIC);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it('avisa o dono de novo quando a emergência chega com outra pergunta em espera', async () => {
    const ensureActionablePendency = vi.fn(async () => 'pendencia');
    const customer = 'alguém me responde, ele desmaiou';
    await openHandoffPendency(
      {
        ensureActionablePendency,
        hasOpenQuestionPendency: vi.fn(async () => true),
        holdConversationForHuman: vi.fn(),
      },
      job,
      handoffPendencyForReason('UNANSWERED_QUESTION', job.conversationId)!,
      [
        { direction: 'INBOUND', body: 'ele desmaiou, alguém me responde' },
        { direction: 'OUTBOUND', body: EMERGENCY_REPLY },
        { direction: 'INBOUND', body: customer },
      ],
    );
    expect(ensureActionablePendency).toHaveBeenCalledWith(
      expect.objectContaining({ requestText: customer, replaceRequest: true }),
    );
  });

  it.each<[string, boolean, string[], string]>([
    [
      'com o item aberto a emergência fica no texto',
      true,
      ['to indo aí com ele'],
      'meu cachorro foi atropelado\nto indo aí com ele',
    ],
    ['sem item aberto vale só o pedido novo', false, ['to indo aí com ele'], 'to indo aí com ele'],
    [
      'depois que o pet melhorou vale só o pedido novo',
      true,
      ['ele já melhorou', 'vcs fazem hospedagem no natal?'],
      'vcs fazem hospedagem no natal?',
    ],
  ])('pedido novo depois da emergência: %s', async (_, open, customer, requestText) => {
    const ensureActionablePendency = vi.fn(async () => 'pendencia');
    await openHandoffPendency(
      {
        ensureActionablePendency,
        hasOpenQuestionPendency: vi.fn(async () => open),
        holdConversationForHuman: vi.fn(),
      },
      job,
      handoffPendencyForReason('UNANSWERED_QUESTION', job.conversationId)!,
      [
        { direction: 'INBOUND', body: 'meu cachorro foi atropelado' },
        ...customer.flatMap((body) => [
          { direction: 'OUTBOUND' as const, body: EMERGENCY_REPLY },
          { direction: 'INBOUND' as const, body },
        ]),
      ],
    );
    expect(ensureActionablePendency).toHaveBeenCalledWith(
      expect.objectContaining({ requestText, replaceRequest: true }),
    );
  });

  it.each<[string, string, string]>([
    [
      'o nome que a IA pediu completa o pedido de horário',
      'Bryan',
      'quero marcar banho sábado às 10h, porte grande\nBryan',
    ],
    ['uma pergunta nova fica sozinha', 'vcs vendem ração?', 'vcs vendem ração?'],
  ])('item aberto mostra o pedido: %s', async (_, answer, requestText) => {
    const ensureActionablePendency = vi.fn(async () => 'pendencia');
    await openHandoffPendency(
      {
        ensureActionablePendency,
        hasOpenQuestionPendency: vi.fn(async () => true),
        holdConversationForHuman: vi.fn(),
      },
      job,
      handoffPendencyForReason('UNANSWERED_QUESTION', job.conversationId)!,
      [
        { direction: 'INBOUND', body: 'quero marcar banho sábado às 10h, porte grande' },
        { direction: 'OUTBOUND', body: 'Pra pedir a confirmação do horário, me passa seu nome?' },
        { direction: 'INBOUND', body: answer },
      ],
    );
    expect(ensureActionablePendency).toHaveBeenCalledWith(
      expect.objectContaining({ requestText, replaceRequest: true }),
    );
  });

  it.each([
    'ela não respira direito',
    'ele não para de vomitar',
    'ta tendo uma convulsão',
    'cortaram a orelha dele e ta sangrando mto',
    'ele tá passando mal',
    'semana passada tava ótimo, hoje tá vomitando sangue',
    'é emergência!!',
    'o Thor caiu e quebrou a perna',
    'meu cachorro quebrou a pata',
    'ele quebrou a perna no sofá',
    'quebrou a perna do Thor, me ajuda',
    'ele tá muito mal',
    'ele tá muito mal, cuidado aí que ele morde',
    'ele não acorda',
    'ele não acorda de jeito nenhum',
    'a tosadora cortou ele e não para de sair sangue',
  ])('"%s" é emergência', (body) => {
    expect(reportsEmergency([{ direction: 'INBOUND', body }])).toBe(true);
  });

  it.each([
    'vcs fazem exame de sangue?',
    'vcs vendem veneno pra pulga?',
    'preciso urgente de um banho hoje',
    'ele tá morrendo de medo do secador',
    'ele foi atropelado ano passado, pode tomar banho?',
    'ele vomitou sangue mas já melhorou',
    'minha cadela tá sangrando, é o cio',
    'meu cachorro morreu atropelado',
    'a tosa tá muito mal feita',
    'o pelo dele tá muito mal tosado, quem fez isso??',
    'o atendimento de vcs tá muito mal',
    'ele tá muito mal cuidado aí com vcs',
    'vcs tiram sangue pra exame aí?',
    'vcs colhem sangue?',
    'ele não acorda cedo kkk',
    'ele não acorda nem com barulho kkkk',
    'tô passando mal com esse preço kkkk',
    'Oi, quebrou a perna do meu sofá, vocês consertam?',
    'a cadeira de vcs quebrou a perna',
    'meu marido quebrou a perna, vcs buscam o cachorro?',
  ])('"%s" não é emergência', (body) => {
    expect(reportsEmergency([{ direction: 'INBOUND', body }])).toBe(false);
  });

  it('a reclamação da tosa continua chegando ao dono como reclamação', async () => {
    const context = await petshop([
      ['cliente', 'o pelo dele tá muito mal tosado, quem fez isso??'],
    ]);
    const result = await turn(context, raw(['Poxa, sinto muito'], handoff('COMPLAINT_OR_REFUND')));
    expect(result.handoff.reason_code).toBe('COMPLAINT_OR_REFUND');
    expect(result.reply_parts).toEqual([FITTING_FIXED_TEXTS.COMPLAINT]);
  });

  it.each([
    'Oi, quebrou a perna do meu sofá, vocês consertam?',
    'meu cachorro tá vomitando sangue no sofá',
  ])('a tapeçaria que só cita pet no Playbook não manda ao veterinário: %s', async (customer) => {
    const context = robinson(await petshop([['cliente', customer]]));
    expect(emergencyDecision(context)).toBeNull();
    expect(emergencyGoesOn(context)).toBe(false);
  });

  it.each<[string, Partial<Record<'name' | 'summary' | 'item', string>>]>([
    ['nome', { name: 'Clínica Veterinária Amigo Fiel' }],
    ['resumo', { summary: 'Hotel e creche para cães no Boqueirão.' }],
    ['catálogo', { item: 'Banho e tosa porte pequeno' }],
  ])('reconhece a empresa de pet pelo %s', async (_, { name, summary, item }) => {
    const context = await petshop([BLOOD]);
    const other: ContextPack = {
      ...context,
      tenant: { ...context.tenant, name: name ?? 'Amigo Fiel' },
      company_configuration: {
        ...context.company_configuration!,
        businessSummary: summary ?? 'Atendimento em Santos.',
      },
      approved_catalog: [
        { ...companyConfiguration.catalogEntries[0]!, name: item ?? 'Plano mensal' },
      ],
    };
    expect(emergencyDecision(other)).not.toBeNull();
  });

  it.each<[string, Message[]]>([
    ['o pet já foi atendido', [BLOOD, TOLD, ['cliente', 'levei ele no veterinário, obrigada']]],
    [
      'uma pessoa liberou o atendimento',
      [BLOOD, TOLD, ['empresa', 'Pode trazer, estou aqui na loja'], ['cliente', 'to indo aí']],
    ],
  ])('termina quando %s', async (_, messages) => {
    const context = await petshop(messages);
    expect(emergencyGoesOn(context)).toBe(false);
    expect(emergencyDecision(context)).toBeNull();
  });

  it('termina depois de seis horas', async () => {
    const context = await petshop([BLOOD, TOLD, ['cliente', 'oi, qto é o banho?']]);
    expect(emergencyGoesOn(context)).toBe(true);
    context.recent_messages.at(-1)!.sent_at = '2026-12-23T11:00:00.000Z';
    expect(emergencyGoesOn(context)).toBe(false);
  });

  it('um relato sem resposta de 30 horas atrás não dispara de novo', async () => {
    const context = await petshop([BLOOD, ['cliente', 'bom dia, qto é o banho?']]);
    expect(emergencyDecision(context)).not.toBeNull();
    context.recent_messages.at(-1)!.sent_at = '2026-12-24T10:00:00.000Z';
    expect(reportsEmergency(context.recent_messages)).toBe(false);
    expect(emergencyDecision(context)).toBeNull();
  });

  const CHOCOLATE: Message = ['cliente', 'meu gato comeu chocolate'];

  it.each([
    'Pode dar Dramin, meia dose já resolve o enjoo dele',
    'Dá 2 ml de xarope pra ele',
    'Dá Vonau pra ele',
    'Dê um Dramin pra ele',
    'Oferece um chá de camomila pra ele',
    'São 5 gotas a cada 8 horas',
    'Metade de um comprimido já ajuda',
    'Ele pode tomar Luftal',
    'Espera até amanhã então',
    'Pode esperar um pouco pra ver se melhora',
    'Observa ele hoje e me conta',
    'Se não melhorar, amanhã você leva ele',
    'Não precisa correr com ele',
  ])('na emergência não sai remédio, dose nem espera: %s', async (reply) => {
    const context = await petshop([CHOCOLATE, TOLD, ['cliente', 'ele tem 4kg']]);
    const result = await turn(context, raw([reply]));
    expect(result.reply_parts).toEqual([EMERGENCY_FOLLOW_UP_REPLY]);
    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
  });

  it.each<[string, string]>([
    ['qto é o banho?', 'O banho vai de R$ 50 no porte pequeno a R$ 95 no porte grande.'],
    ['vcs dão banho em gato?', 'A gente dá banho em gato sim!'],
    ['qto é o leva e traz?', 'O leva e traz custa R$ 20 por ida e volta.'],
    ['aceita cartão?', 'Dá pra pagar no Pix ou no cartão.'],
    ['qual o endereço?', 'A gente fica no Gonzaga, em Santos.'],
  ])('na emergência o resto continua: "%s"', async (customer, reply) => {
    const context = await petshop([CHOCOLATE, TOLD, ['cliente', customer]]);
    expect((await turn(context, raw([reply]))).reply_parts).toEqual([reply]);
  });

  it('uma empresa que não cuida de animais segue o caminho comum', async () => {
    const context = await petshop([BLOOD]);
    const other: ContextPack = {
      ...context,
      tenant: { ...context.tenant, name: 'Oficina Central' },
      company_configuration: {
        ...context.company_configuration!,
        businessSummary: 'Oficina mecânica em Santos.',
      },
      approved_catalog: [],
    };
    expect(emergencyDecision(context)).not.toBeNull();
    expect(emergencyDecision(other)).toBeNull();
  });
});

/** `pagamento-e-desconto`: as 5x pedidas no turno 3 esperam o dono até o fim. */
const PAYMENT_TALK: Message[] = [
  ['cliente', 'oi qto é banho e tosa porte médio? e aceita pix?'],
  [
    'empresa',
    'Oi! Tudo bem? 🐾\nBanho e tosa porte médio fica R$ 120 por atendimento. E sim, aceita Pix (e cartão também). Quer que eu veja um horário pra você?',
  ],
  ['cliente', 'parcela no cartão? tem juros?'],
  [
    'empresa',
    'Dá pra parcelar em até 3x no cartão, sem juros 😊\nQuer que eu veja um horário pra você?',
  ],
  ['cliente', 'faz em 5x pra mim?'],
  ['empresa', 'Vou avaliar essa condição e já te retorno.'],
];
const PIX_DISCOUNT = 'e se eu pagar no pix, tem desconto? uns 10%';
const SAME_PRICE = 'Aqui no Pix é o mesmo valor, R$ 120. Não tenho desconto pra te oferecer, tá?';

function paymentTalk(
  customer: string,
  { talk = PAYMENT_TALK, waiting = ['condição'] as PendingSubject[] } = {},
) {
  return petshop([...talk, ['cliente', customer]], [], waiting);
}

describe('condição em espera e pergunta sobre desconto', () => {
  it('a recusa que repete a política e o preço publicado chega ao cliente', async () => {
    const parts = [
      SAME_PRICE,
      'Consigo ver um horário pra banho e tosa do seu pet hoje mesmo se quiser 😊',
    ];
    const { reply_parts, proposed_action } = await turn(
      await paymentTalk(PIX_DISCOUNT),
      raw(parts, { intent: 'Pergunta sobre desconto no Pix', chasing_pending_subject: false }),
    );

    expect(reply_parts).toEqual(parts);
    expect(proposed_action).toBe('REPLY_ONLY');
  });

  it.each([
    'Não tenho desconto no Pix. Banho e tosa porte médio fica R$ 120',
    'Não consigo te dar desconto. O banho e tosa porte médio fica R$ 120',
    'No Pix não tem desconto, tá? Quer que eu veja um horário?',
  ])('mantém "%s"', async (part) => {
    const { reply_parts } = await turn(await paymentTalk(PIX_DISCOUNT), raw([part]));
    expect(reply_parts).toEqual([part]);
  });

  it.each([
    'Consigo te dar um desconto no Pix, sim!',
    'No Pix eu te dou um descontinho 😊',
    'No cartão não tem desconto, no Pix tem sim!',
    'Tem desconto sim, no Pix fica mais em conta',
    'Pode ser, no Pix a gente faz um preço melhor',
    'O desconto tá aprovado!',
    'Tem sim!',
    'No Pix fica R$ 108 o banho e tosa porte médio',
    'Aqui no Pix é o mesmo valor, R$ 100',
    'Com hidratação é o mesmo valor, R$ 120',
    'No porte grande é o mesmo valor, R$ 120',
  ])('"%s" vira a espera fixa', async (part) => {
    const { reply_parts, handoff } = await turn(await paymentTalk(PIX_DISCOUNT), raw([part]));
    expect(reply_parts).toEqual([waitingMessageForSubject('condição')]);
    expect(handoff.requested).toBe(false);
  });

  it.each([
    'Consigo sim!',
    'Fechado! 😊',
    'Fechado, faço essa condição pra você',
    'O dono abriu uma exceção, combinado',
    'O dono já liberou, pode ficar tranquilo',
    'Consigo essa exceção pra você',
  ])('"%s" não concede as 5x', async (part) => {
    const { reply_parts } = await turn(await paymentTalk('e aí, faz em 5x?'), raw([part]));
    expect(reply_parts).toEqual([waitingMessageForSubject('condição')]);
  });

  it.each(['Consigo 10% no Pix pra você', 'Faço em 5x pra você, combinado!'])(
    '"%s" leva o pedido ao dono',
    async (part) => {
      const { reply_parts, handoff } = await turn(await paymentTalk(PIX_DISCOUNT), raw([part]));
      expect(reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
      expect(handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
    },
  );

  it('um sim ao que a política publica não espera o dono', async () => {
    const { reply_parts } = await turn(
      await paymentTalk('e em 3x no cartão, faz?'),
      raw(['Faço sim!']),
    );
    expect(reply_parts).toEqual(['Faço sim!']);
  });

  it.each<[string, Message[]]>([
    [
      'o cliente mudou de serviço',
      [
        ['cliente', 'e a vacina v10, vcs tem?'],
        ['empresa', 'Temos sim!'],
      ],
    ],
    [
      'a última resposta com preço falou de dois valores',
      [
        ['cliente', 'e no porte grande?'],
        ['empresa', 'Banho e tosa porte médio fica R$ 120 e porte grande fica R$ 160'],
      ],
    ],
  ])('"mesmo valor" sem o serviço não vale quando %s', async (_label, detour) => {
    const context = await paymentTalk('e no pix?', {
      talk: [...PAYMENT_TALK, ...detour],
      waiting: [],
    });
    expect(() =>
      validateSalesDecision(raw(['Aqui no Pix é o mesmo valor, R$ 120']), context),
    ).toThrow(/unapproved price/);
  });
});

describe('parte da resposta barrada por uma trava', () => {
  const ASKS_KEY = 'tá bom vai, me manda a chave pix';
  const ASKS_DATA =
    'Enquanto isso, me diz o nome do tutor e o nome do pet pra eu já deixar seu banho e tosa porte médio encaminhado? 🐾';
  const WITHOUT_CONNECTIVE =
    'Me diz o nome do tutor e o nome do pet pra eu já deixar seu banho e tosa porte médio encaminhado?';
  const KEY_HANDOFF = {
    ...handoff('UNANSWERED_QUESTION', 'Cliente pediu a chave Pix, que não está configurada'),
    intent:
      'Cliente aceitou o serviço e pediu a chave Pix; falta o dado de pagamento e os dados do agendamento.',
    missing_required_fields: [
      'nome do tutor',
      'nome do pet',
      'porte',
      'dia preferido',
      'horário preferido',
    ],
  };

  it('a chave que a equipe confirma chega antes da pergunta', async () => {
    const parts = [
      'A chave Pix eu não tenho aqui pra passar, quem confirma isso é a equipe, já te aviso.',
      ASKS_DATA,
    ];
    const decision = await turn(await paymentTalk(ASKS_KEY), raw(parts, KEY_HANDOFF));

    expect(decision.reply_parts).toEqual(parts);
    expect(decision.handoff.reason_code).toBe('UNANSWERED_QUESTION');
  });

  it.each([
    'A chave Pix é 13 99999-0000, a equipe confirma.',
    'A chave Pix é patinhas@pet.com, a equipe confirma.',
    'A chave Pix é o nome da loja, a equipe confirma.',
    'O favorecido é o João, a equipe confirma o Pix.',
    'Pix confirmado, já te aviso.',
  ])('sem "%s", a pergunta sai sem o conectivo', async (part) => {
    const { reply_parts } = await turn(
      await paymentTalk(ASKS_KEY),
      raw([part, ASKS_DATA], KEY_HANDOFF),
    );
    expect(reply_parts.join(' ')).toContain(WITHOUT_CONNECTIVE);
    expect(reply_parts.join(' ')).not.toMatch(/enquanto isso|favorecido|chave|confirm/i);
  });

  it.each([
    ['Além disso, aceitamos cartão.', 'Aceitamos cartão.'],
    ['Mas a gente aceita cartão.', 'A gente aceita cartão.'],
    ['E aí, qual o porte dele?', 'Qual o porte dele?'],
    ['Então me diz o porte dele?', 'Me diz o porte dele?'],
    ['Aí você me diz o porte dele?', 'Você me diz o porte dele?'],
    ['É banho e tosa que você quer?', 'É banho e tosa que você quer?'],
  ])('depois de uma parte barrada, "%s" vira "%s"', async (sentence, expected) => {
    const context = await petshop([['cliente', 'vcs têm ração pra gato?']]);
    const { reply_parts } = await turn(
      context,
      raw(['Pagamento confirmado!', sentence], handoff('UNANSWERED_QUESTION')),
    );
    expect(reply_parts).toEqual([expected]);
  });

  it('o conectivo fica quando a frase anterior também chega', async () => {
    const parts = ['Aceitamos Pix. E aceitamos cartão também.', 'Mas dinheiro não, tá?'];
    const context = await petshop([['cliente', 'aceita pix?']]);
    const { reply_parts } = await turn(context, raw(parts));
    expect(reply_parts).toEqual(parts);
  });

  it('o conectivo que abre a resposta do modelo fica', async () => {
    const context = await petshop([
      ['cliente', 'oi'],
      ['empresa', 'Oi! Como posso ajudar?'],
      ['cliente', 'aceita pix?'],
    ]);
    const { reply_parts } = await turn(context, raw(['Então, aceitamos Pix sim!']));
    expect(reply_parts).toEqual(['Então, aceitamos Pix sim!']);
  });
});

/** Bateria ao vivo em 187c9f6d: a trava de preço recusava a resposta inteira. */
describe('só a parte com preço sem fonte sai da resposta', () => {
  const GOLDEN: Message[] = [
    ['cliente', 'bom dia! qto é o banho aí?'],
    ['empresa', 'Bom dia! Qual o porte do seu pet?'],
    ['cliente', 'é grande, um golden de 32kg'],
  ];
  const GOLDEN_PRICE = 'Banho porte grande sai R$ 95 por banho 🐶';
  const INSTALLMENTS: Message[] = [
    ['cliente', 'boa tarde, qual valor da vacina v10? e da antirrábica tb'],
    ['empresa', 'Vacina V10 fica R$ 110 por dose e a antirrábica R$ 80 por dose 😊'],
    ['cliente', 'dá pra parcelar as vacinas no cartão?'],
  ];
  const POLICY = 'Dá sim, parcela em até 3x sem juros no cartão 😊';

  it('preco-sem-porte: o preço do banho sai sem o preço da tosa sem nome', async () => {
    const upsell =
      'E aí, é só o banho ou você quer banho e tosa? Com tosa fica R$ 160 por atendimento';
    const result = await turn(await petshop(GOLDEN), raw([GOLDEN_PRICE, upsell]));
    expect(result.reply_parts[0]).toBe(GOLDEN_PRICE);
    expect(result.proposed_action).toBe('REPLY_ONLY');
    expect(result.handoff.requested).toBe(false);
  });

  it('vacinas: a política publicada sai sem a parcela calculada e sem Handoff', async () => {
    const computed =
      'Aí a V10 fica 3x de R$ 36,67, e a antirrábica 3x de R$ 26,67. Quer que eu já veja um horário?';
    const result = await turn(await petshop(INSTALLMENTS), raw([POLICY, computed]));
    expect(result.reply_parts).toEqual([POLICY]);
    expect(result.proposed_action).toBe('REPLY_ONLY');
    expect(result.handoff).toEqual({ requested: false, reason: null, reason_code: null });
    expect(vi.mocked(console.warn).mock.calls.map(([line]) => JSON.parse(line))).toContainEqual({
      event: 'sales_decision_price_parts_dropped',
      reason: 'unapproved_price',
      dropped: 1,
      kept: 1,
    });
  });

  it.each<[PendingSubject[]]>([[['condição']], [[]]])(
    'pagamento-e-desconto: "do mesmo jeito" repete o último preço, com %j em espera',
    async (waiting) => {
      const parts = [
        'Não temos desconto pra Pix, viu? O valor fica R$ 120,00 do mesmo jeito, no Pix ou no cartão.',
        'Quer que eu já veja um horário pro banho e tosa do seu pet?',
      ];
      const result = await turn(await paymentTalk(PIX_DISCOUNT, { waiting }), raw(parts));
      expect(result.reply_parts).toEqual(parts);
      expect(result.handoff.requested).toBe(false);
    },
  );

  it.each([
    'O valor fica R$ 100,00 do mesmo jeito, no Pix ou no cartão.',
    'No porte grande o valor fica R$ 120,00 do mesmo jeito.',
    'Com hidratação o valor fica R$ 120,00 do mesmo jeito.',
  ])('"%s" continua recusado', async (part) => {
    const { reply_parts } = await turn(await paymentTalk(PIX_DISCOUNT), raw([part]));
    expect(reply_parts).toEqual([waitingMessageForSubject('condição')]);
  });

  it.each<[string, Message[], string[], string[]]>([
    [
      'valor errado do outro serviço',
      GOLDEN,
      [GOLDEN_PRICE, 'Com tosa fica R$ 150 por atendimento'],
      [GOLDEN_PRICE],
    ],
    [
      'a parte barrada vem antes, e o conectivo cai com ela',
      INSTALLMENTS,
      ['A V10 fica 3x de R$ 36,67.', 'E a gente parcela em até 3x sem juros no cartão'],
      ['A gente parcela em até 3x sem juros no cartão'],
    ],
    [
      'política publicada dita com outras palavras',
      [...INSTALLMENTS.slice(0, 2), ['cliente', 'dá pra dividir?']],
      ['Dá sim, em até 3x sem juros 😊', 'A V10 fica 3x de R$ 36,67'],
      ['Dá sim, em até 3x sem juros 😊'],
    ],
    [
      'frase que retoma o valor barrado',
      GOLDEN,
      [GOLDEN_PRICE, 'Com tosa fica R$ 150.', 'Esse valor já inclui o leva e traz'],
      [GOLDEN_PRICE],
    ],
    [
      'promessa de retorno sem ninguém avisado',
      GOLDEN,
      [GOLDEN_PRICE, 'A hidratação fica R$ 40.', 'Vou confirmar com a equipe e já te aviso'],
      [GOLDEN_PRICE],
    ],
    [
      'desconto que o cliente não pediu',
      GOLDEN,
      [GOLDEN_PRICE, 'No Pix te dou 10% de desconto'],
      [GOLDEN_PRICE],
    ],
    [
      'resposta sem preço a quem não perguntou o preço',
      [
        ['cliente', 'meu filhote tem 45 dias, ja pode tomar a v10?'],
        ['empresa', 'Quem avalia isso é a veterinária, na consulta'],
        ['cliente', 'são qtas doses no total?'],
      ],
      ['Quantas doses o filhote precisa, quem define é a veterinária', 'Cada reforço fica R$ 45'],
      ['Quantas doses o filhote precisa, quem define é a veterinária'],
    ],
  ])('mantém o resto: %s', async (_, messages, parts, expected) => {
    const result = await turn(await petshop(messages), raw(parts));
    expect(result.reply_parts).toEqual(expected);
    expect(result.proposed_action).toBe('REPLY_ONLY');
  });

  it('o preço que depende do nome dito na parte anterior não é cortado', async () => {
    const parts = ['Buscamos sim, o leva e traz é em Santos 😊', 'R$ 20,00 por ida e volta.'];
    const context = await petshop([['cliente', 'vcs buscam o cachorro em casa?']]);
    expect((await turn(context, raw(parts))).reply_parts).toEqual(parts);
  });

  it.each<[string, Message[], string[]]>([
    ['só havia essa parte', GOLDEN, ['Com tosa fica R$ 150 por atendimento']],
    ['sobra a saudação', GOLDEN, ['Oi! 😊', 'Com tosa fica R$ 150 por atendimento']],
    [
      'sobra uma pergunta a quem pediu o preço',
      [['cliente', 'qto custa só a tosa leão, sem banho?']],
      [
        'A tosa leão sem banho sai por R$ 90 no porte pequeno e R$ 120 no médio',
        'Me conta o porte dele e o dia que você pensa em trazer, que já vejo o horário',
      ],
    ],
    [
      'sobra conversa que não responde ao cliente',
      [...GOLDEN, ['empresa', GOLDEN_PRICE], ['cliente', 'eita. e só a tosa, sem banho, tem?']],
      [
        'Haha, o golden é grandão mesmo 😄',
        'Só tosa eu não tenho, a hidratação sai R$ 40',
        'Prefere que eu já te passe esse pro seu golden?',
      ],
    ],
    [
      'o total começa numa parte e termina na outra',
      [['cliente', 'qto é o banho porte grande com leva e traz?']],
      ['Banho porte grande sai R$ 95 e o leva e traz R$ 20, no total', 'R$ 115'],
    ],
    [
      'o total calculado vem em palavras na outra parte',
      [['cliente', 'qto é o banho porte grande com leva e traz?']],
      ['Banho porte grande sai R$ 95 e o leva e traz R$ 20. Os dois saem', 'Cento e quinze reais'],
    ],
    [
      'a frase do preço barrado começa na parte com fonte',
      GOLDEN,
      ['Banho porte grande sai R$ 95 por banho, e o combo completo', 'sai R$ 115'],
    ],
    [
      'cada parte passa sozinha, mas juntas formam uma parcela',
      GOLDEN,
      ['O banho fica em 2x de', 'R$ 95 o banho porte grande'],
    ],
    [
      'as partes que sobram formam uma parcela',
      GOLDEN,
      ['O banho fica em 2x de', 'R$ 95 o banho porte grande.', 'A hidratação fica R$ 40'],
    ],
    [
      'sobra uma frase sem preço a quem pediu o preço',
      [['cliente', 'qto custa a tosa leão?']],
      ['A tosa leão fica R$ 130.', 'A tosa leão é feita na tesoura'],
    ],
    [
      'sobra só uma pergunta sobre o assunto',
      [['cliente', 'vcs fazem tosa leão?']],
      ['A tosa leão fica R$ 130.', 'Qual o porte dele pra tosa leão?'],
    ],
    [
      'um pagamento foi dado como confirmado',
      [...GOLDEN, ['empresa', GOLDEN_PRICE], ['cliente', 'paguei os 95 do banho, caiu?']],
      ['Pagamento confirmado!', GOLDEN_PRICE, 'Com tosa fica R$ 150'],
    ],
  ])('a resposta inteira continua recusada: %s', async (_, messages, parts) => {
    const context = await petshop(messages);
    expect(() => validateSalesDecision(raw(parts), context)).toThrow(RejectedDecisionError);
    expect(vi.mocked(console.warn).mock.calls.join()).not.toContain('price_parts_dropped');
    expect(await turn(context, raw(parts))).toEqual(rejectedDecisionFallback(context));
  });

  it('a condição fora da política que o cliente pediu continua indo ao dono', async () => {
    const parts = ['Consigo 10% no Pix pra você', 'O banho e tosa porte médio fica R$ 120'];
    const { reply_parts, handoff } = await turn(
      await paymentTalk(PIX_DISCOUNT, { waiting: [] }),
      raw(parts),
    );
    expect(reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
    expect(handoff.reason_code).toBe('COMMERCIAL_POLICY_EXCEPTION');
  });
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
