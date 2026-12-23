import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  acceptSalesDecision,
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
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
