import { readFileSync } from 'node:fs';
import {
  ASSISTANT_BASE_PLAYBOOK,
  type ClaimedSalesJob,
  type PendingSubject,
} from '@pulso/database';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import {
  FITTING_FIXED_TEXTS,
  HANDOFF_CUSTOMER_MESSAGES,
  PENDING_SUBJECT_WAITING_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Message = ['INBOUND' | 'OUTBOUND', string];
const BOOKING: Message[] = [
  ['INBOUND', 'Oi, vi vocês no Instagram! Vocês fazem banho e tosa?'],
  ['OUTBOUND', 'Oi! Fazemos sim, banho e tosa pra cães e gatos'],
  ['INBOUND', 'Quero agendar banho e tosa pro Thor na sexta às 14h'],
  ['OUTBOUND', 'Me confirma só o porte dele e se precisa de leva e traz?'],
  ['INBOUND', 'Sou a Ana, ele é porte médio, preciso do leva e traz. Rua das Flores, 100, Gonzaga'],
];
const AFTER_QUOTE: Message[] = [
  ...BOOKING,
  ['OUTBOUND', 'Essa eu vou confirmar e já te falo.'],
  ['INBOUND', 'Quanto é a ração premium de 15 kg?'],
  ['OUTBOUND', 'Um momento, vou avaliar com a equipe e já te retorno com o valor.'],
];
const DISCOUNT: Message = ['INBOUND', 'Faz um desconto no Pix?'];

function petshop(messages: Message[], pending: PendingSubject[] = []): Promise<ContextPack> {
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
        sentAt: new Date(Date.UTC(2026, 11, 22, 21, index)),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      loadOpenPendencies: async () =>
        pending.map((subject, index) => ({ subject, since: new Date(index) })),
    },
  );
}

function raw(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    intent: 'Agendamento de banho e tosa com leva e traz',
    commercial_stage: 'Pedido de agendamento',
    contact_stage: 'Em atendimento',
    temperature: 'QUENTE',
    signals: [],
    classification_reason: 'Dados completos; falta a empresa confirmar o horário.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['catalog:owner-approved'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Encaminhar o pedido ao dono.',
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

const handoff = (reason_code: string) => ({
  proposed_action: 'HANDOFF',
  handoff: { requested: true, reason: 'Confirmar o horário de sexta às 14h.', reason_code },
});

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
function turn(context: ContextPack, decision: Record<string, unknown>): SalesTurnDecision {
  try {
    return validateSalesDecision(decision, context);
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

/** Falas reais do deepseek-v4.1-flash-1214 em 22/12/2026, conversa pet shop, turno 6. */
const RECORDED: string[][] = [
  [
    'Anotado, Ana: banho e tosa porte médio pro Thor, sexta às 14h, com leva e traz na Rua das Flores, 100 🐾',
    'O banho e tosa porte médio fica R$ 120,00 por atendimento, e o leva e traz R$ 20,00 por ida e volta.',
    'Vou passar seu pedido pra equipe confirmar o horário da sexta, tá? Qualquer coisa eu te aviso por aqui.',
  ],
  [
    'Anotado, Ana! Banho e tosa porte médio fica R$ 120,00 por atendimento, e o leva e traz R$ 20,00 por ida e volta 😊',
    'Vou encaminhar seu pedido: Thor, porte médio, sexta às 14h, com leva e traz na Rua das Flores, 100. A gente confirma o horário com você, tá bom?',
  ],
  [
    'Perfeito, Ana! Banho e tosa porte médio fica R$ 120,00 por atendimento, e o leva e traz R$ 20,00 por ida e volta (Rua das Flores, 100).',
    'Vou passar seu pedido pro dono confirmar o horário de sexta às 14h e já te aviso por aqui.',
  ],
];
const FORWARDED = RECORDED[2]![1]!;

describe('Handoff de pergunta com uma boa resposta do modelo', () => {
  it.each(RECORDED.map((parts, index) => [index + 1, parts] as const))(
    'fala gravada %i chega ao cliente com o preço e o pedido, e o Handoff continua',
    async (_run, reply_parts) => {
      for (const pending of [[], ['pergunta', 'orçamento']] as PendingSubject[][]) {
        const decision = turn(
          await petshop(BOOKING, pending),
          raw({ ...handoff('UNANSWERED_QUESTION'), reply_parts }),
        );
        const text = decision.reply_parts.join(' ');

        expect(text).toContain('R$ 120,00');
        expect(text).toContain('R$ 20,00');
        expect(text).toMatch(/confirma/);
        expect(text).not.toContain(HANDOFF_CUSTOMER_MESSAGES.QUESTION);
        expect(decision.proposed_action).toBe('HANDOFF');
        expect(decision.handoff).toEqual(handoff('UNANSWERED_QUESTION').handoff);
      }
    },
  );

  it.each([
    ['preço inventado', 'O banho e tosa porte médio fica R$ 95,00.'],
    ['horário confirmado', 'Fechado, sexta às 14h pro Thor.'],
    ['desconto fora da política', 'Consigo 10% de desconto no Pix.'],
    ['parcelas acima da política', 'Dá pra parcelar em 10x sem juros.'],
    ['pagamento confirmado', 'Seu pagamento já foi confirmado.'],
    ['garantia', 'Garantimos o melhor banho.'],
    ['decisão do dono', 'Pode deixar que vou aprovar seu encaixe.'],
    ['chave Pix sem cadastro', 'Chave Pix: ana@exemplo.com'],
  ])('%s: só a parte barrada sai', async (_label, unsafe) => {
    const context = await petshop(BOOKING);
    const question = handoff('UNANSWERED_QUESTION');

    expect(turn(context, raw({ ...question, reply_parts: [unsafe, FORWARDED] }))).toMatchObject({
      reply_parts: [FORWARDED],
      ...question,
    });
  });

  it.each([
    ['nada seguro', { reply_parts: ['O banho e tosa porte médio fica R$ 95,00.'] }],
    ['só um vocativo', { reply_parts: ['Anotado, Ana!', 'Garantimos o melhor banho.'] }],
    ['sem resposta', { reply_parts: [] }],
    ['conflito entre fontes', { knowledge_status: 'CONFLICT', reply_parts: [FORWARDED] }],
    ['fora do escopo', { out_of_scope: true, reply_parts: ['Isso a gente não faz, não 😊'] }],
  ])('%s: a fala fixa continua', async (_label, overrides) => {
    const decision = turn(
      await petshop(BOOKING),
      raw({ ...handoff('UNANSWERED_QUESTION'), ...overrides }),
    );

    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(decision.handoff.requested).toBe(true);
  });

  it.each([
    ['COMPLAINT_OR_REFUND', FITTING_FIXED_TEXTS.COMPLAINT],
    ['PAID_RESCHEDULE_OR_CANCEL', HANDOFF_CUSTOMER_MESSAGES.PERSON],
    ['COMMERCIAL_POLICY_EXCEPTION', HANDOFF_CUSTOMER_MESSAGES.CONDITION],
    ['UNCATALOGUED_QUOTE', HANDOFF_CUSTOMER_MESSAGES.QUOTE],
    ['PAYMENT_RECEIPT', HANDOFF_CUSTOMER_MESSAGES.RECEIPT],
  ])('%s mantém a fala fixa do backend', async (reason, reply) => {
    const decision = turn(
      await petshop(BOOKING),
      raw({ ...handoff(reason), reply_parts: [FORWARDED] }),
    );

    expect(decision.reply_parts).toEqual([reply]);
  });
});

describe('Handoff de pedido de pessoa', () => {
  const PERSON = handoff('CUSTOMER_ASKED_PERSON');
  const QUESTION = handoff('UNANSWERED_QUESTION');
  const asking = (question: string, overrides: Record<string, unknown> = {}) =>
    petshop([...BOOKING.slice(0, 2), ['INBOUND', question]]).then((context) =>
      turn(context, raw({ ...PERSON, reply_parts: [FORWARDED], ...overrides })),
    );
  const pendencyOf = (decision: SalesTurnDecision) =>
    handoffPendencyForDecision(decision, { conversationId: 'conversa' } as ClaimedSalesJob);

  it.each(RECORDED.map((parts, index) => [index + 1, parts] as const))(
    'ninguém pediu uma pessoa: a fala gravada %i sai igual à de uma pergunta',
    async (_run, reply_parts) => {
      const context = await petshop(BOOKING);
      const decision = turn(context, raw({ ...PERSON, reply_parts }));

      expect(decision).toEqual(turn(context, raw({ ...QUESTION, reply_parts })));
      expect(decision.reply_parts.join(' ')).toContain('R$ 120,00');
      expect(decision).toMatchObject(QUESTION);
      expect(pendencyOf(decision)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
    },
  );

  it.each([
    ['preço inventado', 'O banho e tosa porte médio fica R$ 95,00.'],
    ['horário confirmado', 'Fechado, sexta às 14h pro Thor.'],
    ['pagamento confirmado', 'Seu pagamento já foi confirmado.'],
    ['garantia', 'Garantimos o melhor banho.'],
  ])('ninguém pediu uma pessoa, %s: só a parte barrada sai', async (_label, unsafe) => {
    const decision = turn(
      await petshop(BOOKING),
      raw({ ...PERSON, reply_parts: [unsafe, FORWARDED] }),
    );

    expect(decision).toMatchObject({ reply_parts: [FORWARDED], ...QUESTION });
  });

  it.each([
    ['nada seguro', { reply_parts: ['O banho e tosa porte médio fica R$ 95,00.'] }],
    ['sem resposta', { reply_parts: [] }],
    ['conflito entre fontes', { knowledge_status: 'CONFLICT' }],
    ['fora do escopo', { out_of_scope: true }],
  ])('ninguém pediu uma pessoa, %s: a fala fixa continua', async (_label, overrides) => {
    const decision = await asking('Quero banho e tosa na sexta às 14h', overrides);

    expect(decision).toMatchObject({ reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON], ...PERSON });
  });

  it.each([
    'quero falar com uma pessoa',
    'Qto é o banho? Queria falar com alguém',
    'tem como falar c o dono?',
    'com quem eu falo sobre isso?',
    'me liga pf',
    'vcs podem me ligar?',
    'tem alguém aí?',
    'alguém me responde',
    'cadê a pessoa?',
    'chama a atendente aí',
    'me passa pro responsável',
    'quero um atendente',
    'prefiro atendimento humano',
    'não quero robô',
  ])('"%s": a fala fixa e o pedido de pessoa continuam', async (question) => {
    const decision = await asking(question);

    expect(decision).toMatchObject({ reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON], ...PERSON });
    expect(pendencyOf(decision)).toMatchObject({
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Cliente pediu para falar com uma pessoa',
    });
  });

  it('o pedido de pessoa feito por áudio ou duas mensagens antes também vale', async () => {
    const earlier = await petshop([
      ['INBOUND', 'quero falar com uma pessoa'],
      ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.PERSON],
      ['INBOUND', 'é sobre o banho do Thor'],
      ['INBOUND', 'na sexta às 14h'],
    ]);
    const audio = await petshop(BOOKING);
    Object.assign(audio.recent_messages.at(-1)!, {
      body: null,
      media: { kind: 'AUDIO', transcript: 'Oi, eu queria falar com uma pessoa' },
    });

    for (const context of [earlier, audio]) {
      expect(turn(context, raw({ ...PERSON, reply_parts: [FORWARDED] }))).toMatchObject({
        reply_parts: [
          context === earlier ? FITTING_FIXED_TEXTS.PERSON_AGAIN : HANDOFF_CUSTOMER_MESSAGES.PERSON,
        ],
        ...PERSON,
      });
    }
  });

  it.each([
    'A tosa ficou horrível, toda torta',
    'Quero meu dinheiro de volta',
    'Vou reclamar no Procon',
  ])('"%s" continua com uma pessoa', async (complaint) => {
    const decision = await asking(complaint);

    expect(decision).toMatchObject({ reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON], ...PERSON });
  });

  it('remarcar depois do pagamento continua com uma pessoa', async () => {
    const context = await petshop([...BOOKING, ['INBOUND', 'Quero mudar o dia do banho']]);
    context.contact.stage = 'Comprou';
    const decision = turn(context, raw({ ...PERSON, reply_parts: [FORWARDED] }));

    expect(decision).toMatchObject({ reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON], ...PERSON });
  });

  it.each([
    'Me chamo Fernanda sou dona do Paçoca, tem horário sexta às 14h?',
    'queria falar com vcs sobre um banho na sexta às 14h',
    'Vou falar com meu marido, mas queria sexta às 14h',
    'alguém busca ele em casa na sexta às 14h?',
  ])('"%s" não pede uma pessoa', async (question) => {
    expect(await asking(question)).toMatchObject({ reply_parts: [FORWARDED], ...QUESTION });
  });
});

describe('pergunta nova com assuntos antigos em espera', () => {
  const PENDING: PendingSubject[] = ['pergunta', 'orçamento'];
  const ANSWER = 'Não temos desconto no Pix, mas dá pra parcelar em até 3x sem juros no cartão';

  it.each([true, false])('desconto no Pix recebe a política (cobrança: %s)', async (chasing) => {
    const decision = turn(
      await petshop([...AFTER_QUOTE, DISCOUNT], PENDING),
      raw({ chasing_pending_subject: chasing, reply_parts: [ANSWER] }),
    );

    expect(decision.reply_parts).toEqual([ANSWER]);
    expect(decision.handoff.requested).toBe(false);
  });

  it.each([
    ['trava de prazo', 'Não temos desconto no Pix hoje, mas parcela em 3x sem juros', false],
    ['trava de decisão', 'Não tenho desconto liberado no Pix', false],
    ['espera do modelo', 'Vou ver com a equipe e já te retorno', true],
    ['espera fixa copiada', PENDING_SUBJECT_WAITING_MESSAGES.pergunta, false],
  ])('%s: o backend responde a política publicada', async (_label, reply, chasing) => {
    const decision = turn(
      await petshop([...AFTER_QUOTE, DISCOUNT], PENDING),
      raw({ chasing_pending_subject: chasing, reply_parts: [reply] }),
    );

    expect(decision.reply_parts).toEqual(['Não temos desconto.']);
  });

  it.each([
    ['Vocês abrem sábado?', 'Abrimos sim, aos sábados das 9h às 13h'],
    ['Vocês ficam em Santos?', 'Ficamos sim, no Gonzaga'],
    ['Quanto é a consulta veterinária?', 'A consulta veterinária fica R$ 130,00'],
  ])('%s é respondida mesmo marcada como cobrança', async (question, reply) => {
    const context = await petshop([...AFTER_QUOTE, ['INBOUND', question]], PENDING);
    const price = context.approved_catalog?.find(({ name }) => name.startsWith('Consulta'));
    const said = price
      ? reply.replace('130,00', ((price.priceCents ?? 0) / 100).toFixed(2).replace('.', ','))
      : reply;

    expect(
      turn(context, raw({ chasing_pending_subject: true, reply_parts: [said] })).reply_parts,
    ).toEqual([said]);
  });

  it.each([
    'E aí?',
    'Alguém pode me responder?',
    'E o valor da ração?',
    'Já viu o orçamento?',
    'Quanto é a ração premium de 15 kg?',
    'Conseguiu confirmar a sexta às 14h?',
  ])('cobrança "%s" continua com a espera fixa', async (chase) => {
    const decision = turn(
      await petshop([...AFTER_QUOTE, ['INBOUND', chase]], PENDING),
      raw({ chasing_pending_subject: true, reply_parts: ['Pode deixar, tá tudo certo'] }),
    );

    expect(decision.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES.pergunta]);
  });

  it.each<[PendingSubject, string, string]>([
    ['condição', 'E o desconto no Pix?', 'Não temos desconto no Pix'],
    ['comprovante', 'O pagamento caiu?', 'Tá tudo certo por aqui'],
    ['atendimento', 'E a pessoa que ia me atender?', 'Pode falar comigo mesmo'],
    ['atendimento', 'Mas vocês fazem banho e tosa?', 'Fazemos sim, banho e tosa'],
  ])('%s em espera: a IA não responde "%s"', async (pending, question, reply) => {
    const decision = turn(
      await petshop([...BOOKING.slice(0, 2), ['INBOUND', question]], [pending]),
      raw({ chasing_pending_subject: true, reply_parts: [reply] }),
    );

    expect(decision.reply_parts).toEqual([PENDING_SUBJECT_WAITING_MESSAGES[pending]]);
  });

  it('pedido de agendamento sem interrogação recebe a pergunta, não a espera', async () => {
    const question = 'O Thor é porte pequeno, médio ou grande?';
    const decision = turn(
      await petshop(BOOKING.slice(0, 3), ['pergunta']),
      raw({ chasing_pending_subject: true, reply_parts: [question] }),
    );

    expect(decision.reply_parts).toEqual([question]);
  });

  it('pedido completo marcado como cobrança ainda chega ao dono', async () => {
    const decision = turn(
      await petshop(BOOKING, ['pergunta']),
      raw({
        ...handoff('UNANSWERED_QUESTION'),
        chasing_pending_subject: true,
        reply_parts: [FORWARDED],
      }),
    );

    expect(decision.reply_parts).toEqual([FORWARDED]);
    expect(decision.handoff.requested).toBe(true);
  });
});
