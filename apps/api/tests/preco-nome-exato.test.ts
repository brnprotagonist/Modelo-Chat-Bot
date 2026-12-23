import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';
import { validateSalesDecision } from '../src/sales/decision.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

/**
 * Revisão de 23/12/2026: a resposta com o nome publicado inteiro passava mesmo quando
 * o preço era dito como sinal, soma de serviços ou preço de outra espécie.
 */
type Catalog = NonNullable<ContextPack['approved_catalog']>;

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: Catalog } };

const item = (
  name: string,
  reais: number,
  chargedBy = 'por atendimento',
  scope = name,
  kind: Catalog[number]['kind'] = 'SERVICE',
): Catalog[number] => ({ kind, name, priceCents: reais * 100, chargedBy, scope });

const PATINHAS = companyConfiguration.catalogEntries;
const SELLS_HYDRATION = [...PATINHAS, item('Hidratação', 30)];
const DOGS_ONLY = [item('Banho cachorro porte médio', 70)];
const DOGS_ONLY_BY_SCOPE = [item('Banho porte médio', 70, 'por atendimento', 'Banho para cães')];
const DOGS_AND_CATS = [item('Banho porte médio', 70, 'por atendimento', 'Banho para cães e gatos')];
const TRAINING = [
  item('NR-35', 90, 'por aluno', 'Trabalho em altura, com certificado'),
  item('NR-10', 120, 'por aluno', 'Segurança em eletricidade'),
  item('Primeiros Socorros', 600, 'por turma', 'Turma de até 20 alunos'),
];
const UPHOLSTERY = [
  item('Reforma de sofá 3 lugares', 1800, '', 'Troca de espuma e tecido'),
  item('Almofada', 80, 'por unidade', 'Capa com zíper', 'PRODUCT'),
];
const CLINIC = [
  item('Limpeza de pele', 180, 'por sessão', 'Extração e máscara'),
  item('Botox', 900, '', 'Testa e olhos'),
  item('Consulta', 250, '', 'Avaliação com dermatologista'),
  item('Retorno', 100, '', 'Retorno da consulta'),
];

function shop(customer: string, catalogEntries: Catalog): Promise<ContextPack> {
  return buildSalesRoundContext(
    {
      tenant: { id: 'tenant', name: 'Empresa', slug: 'empresa' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration: { ...companyConfiguration, catalogEntries },
      approvedCatalog: catalogEntries,
      opportunitySummary: null,
      recentMessages: [
        { direction: 'INBOUND', body: customer, sentAt: new Date('2026-12-23T04:00:00Z') },
      ],
    },
    { catalog: { kind: 'unrestricted' } },
  );
}

const reply = (text: string) => ({
  reply_parts: [text],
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
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const BATH = 'qto é o banho? porte médio';
const DEPOSIT = 'qto é o sinal do banho? porte médio';
const WITH_HYDRATION = 'qto é o banho com hidratação? ele é porte médio';
const CAT = 'qto é o banho pro meu gato? porte médio';
const TWO = 'qto fica o banho dos meus dois? porte médio';

describe('nome publicado inteiro com o preço de outro assunto', () => {
  it.each<[string, Catalog, string, string]>([
    ['sinal', PATINHAS, DEPOSIT, 'Sinal do banho porte médio: R$ 70'],
    ['sinal como rótulo', PATINHAS, DEPOSIT, 'Sinal: banho porte médio R$ 70'],
    ['valor do sinal', PATINHAS, DEPOSIT, 'O valor do sinal do banho porte médio é R$ 70'],
    ['sinal depois do preço', PATINHAS, DEPOSIT, 'Banho porte médio: R$ 70 de sinal'],
    ['sinal entre parênteses', PATINHAS, DEPOSIT, 'Banho porte médio: R$ 70 (sinal)'],
    ['taxa', PATINHAS, DEPOSIT, 'Taxa de cancelamento do banho porte médio: R$ 70'],
    ['metade', PATINHAS, DEPOSIT, 'Metade do banho porte médio: R$ 70'],
    [
      'serviço fora do catálogo somado antes',
      PATINHAS,
      WITH_HYDRATION,
      'Hidratação + banho porte médio: R$ 70',
    ],
    [
      'serviço do catálogo somado antes',
      SELLS_HYDRATION,
      WITH_HYDRATION,
      'Hidratação + banho porte médio: R$ 70',
    ],
    [
      'serviço com maiúscula depois de "da"',
      PATINHAS,
      WITH_HYDRATION,
      'O valor da Hidratação + Banho porte médio fica R$ 70',
    ],
    ['soma com "e"', PATINHAS, WITH_HYDRATION, 'A hidratação e o banho porte médio ficam R$ 70'],
    ['soma com "com"', PATINHAS, WITH_HYDRATION, 'Hidratação com banho porte médio: R$ 70'],
    [
      'lista de serviços',
      PATINHAS,
      WITH_HYDRATION,
      'Hidratação, corte de unha e banho porte médio: R$ 70',
    ],
    [
      'leva e traz somado',
      PATINHAS,
      'qto fica o banho porte médio com leva e traz?',
      'Leva e traz + banho porte médio: R$ 70',
    ],
    [
      'serviço depois do preço',
      PATINHAS,
      WITH_HYDRATION,
      'O banho porte médio fica R$ 70, com hidratação',
    ],
    ['outra espécie no nome', DOGS_ONLY, CAT, 'Banho porte médio pro seu gato: R$ 70'],
    ['outra espécie antes', DOGS_ONLY, CAT, 'Pro seu gato, banho cachorro porte médio: R$ 70'],
    [
      'outra espécie depois do preço',
      DOGS_ONLY,
      CAT,
      'O banho cachorro porte médio fica R$ 70 pro seu gato',
    ],
    [
      'outra espécie pelo escopo',
      DOGS_ONLY_BY_SCOPE,
      CAT,
      'Pro seu gato, banho porte médio: R$ 70',
    ],
    ['espécie que só o cliente disse', DOGS_ONLY_BY_SCOPE, CAT, 'O banho porte médio fica R$ 70'],
    ['quantidade em número', PATINHAS, TWO, '2 banhos porte médio: R$ 70'],
    ['quantidade por extenso', PATINHAS, TWO, 'Dois banhos porte médio: R$ 70'],
    ['quantidade de pets', PATINHAS, TWO, 'Pra 2 cachorros o banho porte médio fica R$ 70'],
    ['preço pelos dois', PATINHAS, TWO, 'O banho porte médio fica R$ 70 pelos dois'],
    ['matrícula do curso', TRAINING, 'qto é a matrícula da NR-35?', 'Matrícula da NR-35: R$ 90'],
    ['dois cursos', TRAINING, 'qto é NR-10 e NR-35?', 'NR-10 + NR-35: R$ 90'],
    ['turma pelo preço de um aluno', TRAINING, 'NR-35 pra 10', 'Para 10 alunos a NR-35 fica R$ 90'],
    [
      'frete com a reforma',
      UPHOLSTERY,
      'qto é a reforma de sofá 3 lugares?',
      'Frete + reforma de sofá 3 lugares: R$ 1.800',
    ],
    [
      'dois sofás',
      UPHOLSTERY,
      'são 3, qto é a reforma de sofá 3 lugares?',
      '3 reforma de sofá 3 lugares: R$ 1.800',
    ],
    ['pacote de sessões', CLINIC, 'e 3?', '3 sessões de limpeza de pele: R$ 180'],
    ['retorno vendido à parte', CLINIC, 'qto é a consulta?', 'A consulta fica R$ 250 com retorno'],
  ])('recusa %s', async (_, catalog, customer, text) => {
    const context = await shop(customer, catalog);
    const published = context.approved_catalog!.map(({ priceCents }) =>
      ((priceCents ?? 0) / 100).toLocaleString('pt-BR'),
    );
    expect(published.some((price) => text.includes(`R$ ${price}`))).toBe(true);
    expect(() => validateSalesDecision(reply(text), context)).toThrow(/unapproved price/);
  });
});

describe('nome publicado inteiro com palavras que não mudam o item', () => {
  it.each<[text: string, customer: string, catalog: Catalog]>([
    ['O banho porte médio fica R$ 70', BATH, PATINHAS],
    ['Banho porte médio: R$ 70 por atendimento', BATH, DOGS_AND_CATS],
    ['O valor atual do banho porte médio é R$ 70', BATH, PATINHAS],
    ['Confirmei aqui que o banho porte médio fica R$ 70', BATH, PATINHAS],
    ['Dei uma olhada e o banho porte médio fica R$ 70', BATH, PATINHAS],
    ['Pro shih tzu o banho porte médio fica R$ 70', BATH, PATINHAS],
    ['Pra Mel banho porte médio: R$ 70', BATH, PATINHAS],
    ['O banho porte médio fica R$ 70, sem taxa', BATH, PATINHAS],
    ['O banho porte médio fica R$ 70 com a nossa equipe', BATH, PATINHAS],
    [
      'O leva e traz fica R$ 20 e o banho porte médio R$ 70',
      'qto é o banho porte médio com leva e traz?',
      PATINHAS,
    ],
    [
      'Atendemos gato e o banho porte médio fica R$ 70',
      'vcs atendem gato? e o banho médio?',
      PATINHAS,
    ],
    [
      'O banho porte médio fica R$ 70 e a hidratação eu confirmo com a equipe',
      WITH_HYDRATION,
      PATINHAS,
    ],
    ['Não fazemos hidratação, mas o banho porte médio fica R$ 70', WITH_HYDRATION, PATINHAS],
    ['Pro seu gato, banho porte médio: R$ 70', CAT, DOGS_AND_CATS],
    ['Gato a gente não atende, mas o banho cachorro porte médio fica R$ 70', CAT, DOGS_ONLY],
    ['Pros dois o banho porte médio fica R$ 70 cada um', TWO, PATINHAS],
    ['Pra 2 cachorros, o banho porte médio fica R$ 70 por banho', TWO, PATINHAS],
    [
      'Pros dois cachorros: banho porte pequeno R$ 50 e banho porte médio R$ 70',
      'tenho um pequeno e um médio, qto é o banho?',
      PATINHAS,
    ],
    ['O curso de NR-35 custa R$ 90 por aluno, com certificado', 'qto é a NR-35?', TRAINING],
    ['Para 10 alunos a NR-35 fica R$ 90 por aluno', 'NR-35 pra 10', TRAINING],
    [
      'Para 15 alunos o Primeiros Socorros fica R$ 600',
      'qto é o Primeiros Socorros pra 15 alunos?',
      TRAINING,
    ],
    [
      'Para o seu sofá, a reforma de sofá 3 lugares sai por R$ 1.800 com troca de tecido',
      'qto é a reforma de sofá 3 lugares?',
      UPHOLSTERY,
    ],
    ['A sessão de limpeza de pele fica R$ 180', 'qto é a limpeza de pele?', CLINIC],
    ['A aplicação de botox custa R$ 900 com a Dra. Ana', 'qto é o botox?', CLINIC],
  ])('passa: %s', async (text, customer, catalog) => {
    const { reply_parts } = validateSalesDecision(reply(text), await shop(customer, catalog));
    expect(reply_parts.join('\n')).toBe(text);
  });
});
