import { readFileSync } from 'node:fs';
import { ASSISTANT_BASE_PLAYBOOK, type ClaimedSalesJob } from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES, validateSalesDecision } from '../src/sales/decision.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

const REQUEST = 'Quero agendar banho e tosa pro Thor na sexta às 14h';
const BACKEND_QUESTION =
  'Pra pedir a confirmação do horário, me passa nome do tutor, porte do pet e endereço (se leva e traz)?';

/** Decisão do `deepseek/deepseek-v4.1-flash-1214` em 22/12/2026, conversa 3, turno 5 (#539). */
const DECISION = {
  reply_parts: [
    'Fechado, banho e tosa pro Thor na sexta às 14h 🐾',
    'Me confirma só o porte dele e o seu nome, e se a gente busca e traz em casa',
  ],
  intent: 'agendar_banho_e_tosa',
  commercial_stage: 'Coleta de dados do agendamento',
  contact_stage: 'Em atendimento',
  temperature: 'QUENTE',
  signals: ['Cliente pediu agendamento', 'Pet: Thor', 'Sexta às 14h', 'Banho e tosa'],
  classification_reason:
    'Cliente informou pet, serviço, dia e horário; faltam nome do tutor, porte e se há leva e traz. Horário precisa ser confirmado por uma pessoa, então o pedido segue para o dono confirmar.',
  owner_summary:
    'Cliente quer agendar banho e tosa pro Thor na sexta às 14h. Falta o nome do tutor e o porte (memória indica pequeno, precisa confirmar), e se quer leva e traz com endereço. Pedido pronto pra você confirmar o horário.',
  facts_learned: [
    { key: 'servico', value: 'banho e tosa' },
    { key: 'pet', value: 'Thor' },
    { key: 'dia_preferido', value: 'sexta' },
    { key: 'horario_preferido', value: '14h' },
  ],
  media_observations: [],
  knowledge_sources_used: ['catalog:owner-approved'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['nome do tutor', 'porte do pet', 'endereço (se leva e traz)'],
  next_best_action: 'Pedir nome do tutor e porte do Thor (confirmar), e se quer leva e traz.',
  proposed_action: 'HANDOFF',
  chasing_pending_subject: false,
  out_of_scope: false,
  quote_request: null,
  handoff: {
    requested: true,
    reason:
      'Cliente pediu para agendar banho e tosa do Thor na sexta às 14h; precisa de confirmação de horário.',
    reason_code: 'UNANSWERED_QUESTION',
  },
  agendaAction: null,
  memory_updates: [{ key: 'nome_do_pet', value: 'Thor' }],
  opportunity_updates: [{ key: 'pedido_agendamento', value: 'banho e tosa, Thor, sexta 14h' }],
};

async function decide(
  overrides: Record<string, unknown> = {},
  { customer = REQUEST, context = {} as Partial<ContextPack> } = {},
) {
  const pack = await buildSalesRoundContext(
    {
      tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop', slug: 'patinhas' },
      contact: { name: null, relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
      playbook: { ...ASSISTANT_BASE_PLAYBOOK },
      companyConfiguration,
      approvedCatalog: companyConfiguration.catalogEntries,
      opportunitySummary: null,
      recentMessages: [
        { direction: 'INBOUND', body: 'Vocês abrem sábado?', sentAt: new Date(1) },
        { direction: 'OUTBOUND', body: 'Abrimos sim, das 9h às 13h', sentAt: new Date(2) },
        { direction: 'INBOUND', body: customer, sentAt: new Date(3) },
      ],
    },
    { catalog: { kind: 'unrestricted' } },
  );
  return validateSalesDecision({ ...DECISION, ...overrides }, { ...pack, ...context });
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('agendamento com dados faltando (#539)', () => {
  it('envia só a pergunta do modelo e mantém o pedido com o dono', async () => {
    const decision = await decide();

    expect(decision.reply_parts).toEqual([DECISION.reply_parts[1]]);
    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff).toEqual(DECISION.handoff);
    expect(
      handoffPendencyForDecision(decision, { conversationId: 'conversa' } as ClaimedSalesJob),
    ).toMatchObject({ kind: 'UNANSWERED_QUESTION', dedupeKey: 'conversa' });
  });

  it('com a agenda ligada, o horário fora da oferta não derruba a pergunta', async () => {
    const agenda = { services: [], openReservation: null } as unknown as NonNullable<
      ContextPack['agenda']
    >;
    const decision = await decide({}, { context: { agenda } });

    expect(decision.reply_parts).toEqual([DECISION.reply_parts[1]]);
  });

  it.each([
    ['confirma o horário na mesma frase', ['Fechado, sexta às 14h! Qual horário fica bom?']],
    ['confirma junto da pergunta', ['Agendado, me passa o porte dele?']],
    ['promete o dia', ['Te espero na sexta, qual o porte dele?']],
    ['cita preço sem fonte', ['Me diz o porte dele, que sai por R$ 45']],
    ['confirma pagamento', ['Pagamento confirmado, me diz o porte dele?']],
    ['promete retorno', ['Me diz o porte dele que já te retorno']],
    ['não pede dado', ['Fechado, sexta às 14h 🐾', 'Quer seguir?']],
    ['repete a fala fixa', [HANDOFF_CUSTOMER_MESSAGES.QUESTION]],
    ['não tem fala', []],
  ])('fala do modelo que %s vira a pergunta do backend', async (_label, reply_parts) => {
    const decision = await decide({ reply_parts });

    expect(decision.reply_parts).toEqual([BACKEND_QUESTION]);
    expect(decision.handoff.requested).toBe(true);
  });

  it('pede só o que o cliente pode informar, em uma mensagem curta', async () => {
    const decision = await decide({
      reply_parts: ['Fechado!'],
      missing_required_fields: [
        'Confirmação do horário',
        'nome_do_tutor',
        `observações ${'muito longas '.repeat(9)}`,
        'Porte do pet (confirmar)',
      ],
    });

    expect(decision.reply_parts).toEqual([
      'Pra pedir a confirmação do horário, me passa nome do tutor e porte do pet (confirmar)?',
    ]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['sem dados faltando', { missing_required_fields: [] }, REQUEST],
    [
      'quando só falta a confirmação do dono',
      { missing_required_fields: ['confirmação do horário'] },
      REQUEST,
    ],
    [
      'quando o assunto não é agendamento',
      { intent: 'pergunta_sobre_racao' },
      'Essa ração serve pra gato?',
    ],
  ])(
    'sem pergunta do backend, entrega a parte segura do modelo %s',
    async (_l, overrides, customer) => {
      const decision = await decide(overrides, { customer });

      expect(decision.reply_parts).toEqual([DECISION.reply_parts[1]]);
      expect(decision.handoff.requested).toBe(true);
    },
  );

  it('mantém a fala fixa quando o cliente quer cancelar', async () => {
    const decision = await decide({}, { customer: 'Quero cancelar o agendamento do Thor' });

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(decision.handoff.requested).toBe(true);
  });

  it('não troca a fala fixa de outro motivo fechado', async () => {
    const decision = await decide(
      { handoff: { ...DECISION.handoff, reason_code: 'CUSTOMER_ASKED_PERSON' } },
      { customer: `${REQUEST}. Quero falar com uma pessoa` },
    );

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
  });
});
