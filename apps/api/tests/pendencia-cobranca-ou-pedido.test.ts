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
  isWaitingMessageReply,
  RejectedDecisionError,
  validateSalesDecision,
  waitingMessageForSubject,
} from '../src/sales/decision.js';
import { rejectedDecisionFallback } from '../src/sales/fallback.js';
import { handoffPendencyForDecision, openHandoffPendency } from '../src/sales/handoff.js';
import { buildSalesRoundContext } from '../src/sales/round.js';

const { company_configuration: companyConfiguration } = JSON.parse(
  readFileSync(
    new URL('../../../docs/evals/petshop/petshop-assistant.json', import.meta.url),
    'utf8',
  ),
) as { company_configuration: { catalogEntries: NonNullable<ContextPack['approved_catalog']> } };

type Message = ['INBOUND' | 'OUTBOUND', string];
const job = { tenantId: 'tenant', conversationId: 'conversa' } as ClaimedSalesJob;

/** Cenário `remarcar-e-cancelar` da bateria ao vivo de 23/12/2026. */
const BOOKING: Message[] = [
  ['INBOUND', 'oi, aqui é a Carla, tenho um banho marcado pro Bob quinta 10h'],
  ['OUTBOUND', 'Oi, Carla! Como posso ajudar com o banho do Bob?'],
];
const RESCHEDULE: Message[] = [
  ...BOOKING,
  ['INBOUND', 'não vou conseguir ir, dá pra remarcar pra sexta 15h?'],
  ['OUTBOUND', 'Anotei a mudança que você pediu; a equipe confirma o horário com você.'],
];
const FEE: Message[] = [
  ...RESCHEDULE,
  ['INBOUND', 'cobra alguma taxa pra remarcar?'],
  ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.QUESTION],
];
const CANCELLATION = 'ah qr saber, cancela o banho dele, desisto';

function petshop(messages: Message[], pending: PendingSubject[]): Promise<ContextPack> {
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
        sentAt: new Date(Date.UTC(2026, 11, 23, 12, index)),
      })),
    },
    {
      catalog: { kind: 'unrestricted' },
      loadOpenPendencies: async () =>
        pending.map((subject, index) => ({ subject, since: new Date(index) })),
    },
  );
}

/** Fora do schema como a decisão da bateria: textos longos demais e sem `objection`. */
function raw(reply: string[], overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    reply_parts: reply,
    intent: 'cancelar_agendamento',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'O cliente escreveu sobre o pedido que está com a equipe. '.repeat(20),
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar a resposta da equipe e avisar o cliente por aqui. '.repeat(20),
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
  handoff: { requested: true, reason: 'Cliente escreveu', reason_code },
});
const chasing = { chasing_pending_subject: true };

/** O caminho do worker: aceita a decisão ou usa o fallback da recusa. */
function turn(context: ContextPack, decision: Record<string, unknown>): SalesTurnDecision {
  try {
    return validateSalesDecision(decision, context);
  } catch (error) {
    if (!(error instanceof RejectedDecisionError)) throw error;
    return rejectedDecisionFallback(context);
  }
}

/** O texto que o dono lê no item aberto, ou `null` quando o item não muda. */
async function ownerRequest(
  messages: Message[],
  decision: SalesTurnDecision,
): Promise<string | null> {
  const pendency = handoffPendencyForDecision(decision, job);
  if (!pendency) return null;
  const ensureActionablePendency = vi.fn<(input: { requestText?: string }) => Promise<string>>(
    async () => 'id',
  );
  await openHandoffPendency(
    {
      ensureActionablePendency,
      hasOpenQuestionPendency: async () => true,
      holdConversationForHuman: vi.fn(),
    } as unknown as Parameters<typeof openHandoffPendency>[0],
    job,
    pendency,
    messages.map(([direction, body]) => ({ direction, body })),
  );
  return ensureActionablePendency.mock.calls[0]?.[0].requestText ?? null;
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

const MODEL_TURNS: Array<[string, Record<string, unknown>]> = [
  ['marcou como cobrança', raw(['Tudo bem, Carla! Vou avisar a equipe'], chasing)],
  ['copiou a espera fixa', raw([waitingMessageForSubject('pergunta')], chasing)],
  ['prometeu o cancelamento', raw(['Poxa, Carla. Vou pedir o cancelamento do banho do Bob.'])],
  ['disse que cancelou', raw(['Pronto, o banho do Bob foi cancelado!'])],
  ['respondeu sem avisar ninguém', raw(['Sem problema, Carla!'])],
  ['pediu uma pessoa', raw([], { ...handoff('COMPLAINT_OR_REFUND'), ...chasing })],
  ['levou como pergunta', raw(['Vou ver'], { ...handoff('UNANSWERED_QUESTION'), ...chasing })],
  ['usou um motivo desconhecido', raw(['Vou ver'], { ...handoff('CANCEL'), ...chasing })],
  ['não trouxe uma decisão', { reply_parts: ['Vou ver'] }],
];

describe('cancelar com um pedido de horário em espera', () => {
  const PENDING: PendingSubject[][] = [
    ['pergunta'],
    ['atendimento'],
    ['pergunta', 'atendimento'],
    ['condição', 'pergunta'],
    ['orçamento'],
  ];

  describe.each(PENDING.map((pending) => [pending.join(' e '), pending] as const))(
    '%s em espera',
    (_label, pending) => {
      it.each(MODEL_TURNS)('o modelo %s: o cancelamento chega ao dono', async (_turn, decision) => {
        const result = turn(await petshop([...FEE, ['INBOUND', CANCELLATION]], pending), decision);

        expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
        expect(result.handoff.requested).toBe(true);
        expect(handoffPendencyForDecision(result, job)).not.toBeNull();
      });
    },
  );

  it.each([
    'Cancela por favor',
    'quero cancelar',
    'pode desmarcar o de quinta?',
    'ninguém confirma, cancela o banho do Bob de quinta 10h',
    'não quero mais',
    'desisto',
  ])('"%s" atualiza o item que o dono já tem', async (request) => {
    const messages: Message[] = [...FEE, ['INBOUND', request]];
    const result = turn(await petshop(messages, ['pergunta']), raw(['Tudo bem!'], chasing));

    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
    expect(await ownerRequest(messages, result)).toContain(request);
  });

  it('com um pedido de pessoa já aberto, o cancelamento abre o próprio item', async () => {
    const messages: Message[] = [...FEE, ['INBOUND', CANCELLATION]];
    const result = turn(
      await petshop(messages, ['atendimento']),
      raw([], handoff('PAID_RESCHEDULE_OR_CANCEL')),
    );

    expect(handoffPendencyForDecision(result, job)).toMatchObject({ kind: 'UNANSWERED_QUESTION' });
    expect(await ownerRequest(messages, result)).toBe(CANCELLATION);
  });

  it('o cliente volta atrás e o dono fica sabendo', async () => {
    const messages: Message[] = [
      ...FEE,
      ['INBOUND', CANCELLATION],
      ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.PERSON],
      ['INBOUND', 'não cancela não'],
    ];
    const result = turn(
      await petshop(messages, ['pergunta']),
      raw(['Pode deixar, não vou cancelar'], chasing),
    );

    expect(result.reply_parts).toEqual([FITTING_FIXED_TEXTS.PERSON_AGAIN]);
    expect(await ownerRequest(messages, result)).toBe('não cancela não');
  });

  it('a pergunta que vem junto continua respondida', async () => {
    const result = turn(
      await petshop(
        [...FEE, ['INBOUND', 'cancela o banho dele. Vocês abrem sábado?']],
        ['pergunta'],
      ),
      raw(['Abrimos sim, aos sábados das 9h às 13h']),
    );

    expect(result.reply_parts).toEqual([
      'Abrimos sim, aos sábados das 9h às 13h',
      HANDOFF_CUSTOMER_MESSAGES.PERSON,
    ]);
    expect(result.handoff.requested).toBe(true);
  });

  it('"não quero mais nada" encerra a conversa e não cancela o pedido', async () => {
    const result = turn(
      await petshop([...FEE, ['INBOUND', 'não quero mais nada, obrigada']], ['pergunta']),
      raw(['Tranquilo, Carla! Tô por aqui']),
    );

    expect(result.reply_parts).toEqual(['Tranquilo, Carla! Tô por aqui']);
    expect(result.handoff.requested).toBe(false);
  });

  it('depois do pagamento o motivo é cancelar um pedido pago', async () => {
    const context = await petshop([...FEE, ['INBOUND', CANCELLATION]], ['pergunta']);
    context.contact.stage = 'Comprou';

    expect(turn(context, raw(['Tudo bem!'], chasing))).toMatchObject({
      reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON],
      handoff: { requested: true, reason_code: 'PAID_RESCHEDULE_OR_CANCEL' },
    });
  });

  it('a condição pedida com ameaça de cancelar continua uma condição', async () => {
    const result = turn(
      await petshop(
        [...FEE, ['INBOUND', 'se não fizer um desconto eu cancelo o banho']],
        ['pergunta'],
      ),
      raw([], handoff('COMMERCIAL_POLICY_EXCEPTION')),
    );

    expect(result).toMatchObject({
      reply_parts: [HANDOFF_CUSTOMER_MESSAGES.CONDITION],
      handoff: { requested: true, reason_code: 'COMMERCIAL_POLICY_EXCEPTION' },
    });
  });

  it('com agenda conectada, a reserva sem pagamento segue o cancelamento da agenda', async () => {
    const context = await petshop([...BOOKING, ['INBOUND', 'cancela o banho']], ['pergunta']);
    context.agenda = {
      services: [],
      pixHoldMinutes: 30,
      pixKey: 'chave',
      openReservation: {
        id: 'reserva',
        catalogItemId: 'banho',
        start: '2026-12-24T13:00:00.000Z',
        label: 'quinta, 24/12 às 10:00',
        status: 'AGUARDANDO_PIX',
        holdExpiresAt: '2026-12-23T14:00:00.000Z',
      },
    };
    const result = turn(
      context,
      raw(['Tudo bem, Carla!'], { ...chasing, agendaAction: { type: 'cancel' } }),
    );

    expect(result.agendaAction).toEqual({ type: 'cancel' });
    expect(isWaitingMessageReply(result.reply_parts)).toBe(false);
  });

  it('desistir do desconto não cancela o pedido', async () => {
    const reply = 'Tranquilo! Me diz o melhor dia pro banho';
    const result = turn(
      await petshop([...BOOKING, ['INBOUND', 'desisto do desconto então']], ['condição']),
      raw([reply]),
    );

    expect(result.reply_parts).toEqual([reply]);
    expect(result.handoff.requested).toBe(false);
  });

  it('sem Pendência aberta a decisão do modelo não muda', async () => {
    const result = turn(
      await petshop([...FEE, ['INBOUND', CANCELLATION]], []),
      raw(['Sem problema, Carla!']),
    );

    expect(result.reply_parts).toEqual(['Sem problema, Carla!']);
    expect(result.handoff.requested).toBe(false);
  });
});

describe('remarcar com um assunto em espera', () => {
  const REQUESTS = [
    'dá pra remarcar pra sexta 15h?',
    'remarca pra sexta 15h',
    'muda pra sexta de tarde',
    'quero trocar o horário',
  ];

  it.each(
    REQUESTS.flatMap((request) =>
      (['pergunta', 'atendimento'] as const).map((pending) => [request, pending] as const),
    ),
  )('"%s" com %s em espera chega ao dono', async (request, pending) => {
    const context = await petshop([...BOOKING, ['INBOUND', request]], [pending]);
    for (const decision of [
      raw(['Vou ver e já te aviso'], chasing),
      raw(['Vou pedir pra remarcarem']),
      raw([waitingMessageForSubject(pending)]),
      raw(['Anotei!'], { ...handoff('UNANSWERED_QUESTION'), ...chasing }),
      raw([], { ...handoff('PAID_RESCHEDULE_OR_CANCEL'), ...chasing }),
    ]) {
      const result = turn(context, decision);

      expect(isWaitingMessageReply(result.reply_parts)).toBe(false);
      expect(result.handoff.requested).toBe(true);
    }
  });

  it.each(['pergunta', 'atendimento'] as const)(
    'a taxa de remarcação com %s em espera não recebe a espera',
    async (pending) => {
      const context = await petshop(FEE.slice(0, -1), [pending]);
      for (const decision of [
        raw(['Vou ver e já te aviso'], chasing),
        raw(['Não cobramos pra remarcar']),
        raw(['Vou ver'], { ...handoff('UNANSWERED_QUESTION'), ...chasing }),
      ]) {
        const result = turn(context, decision);
        // A taxa não publicada vira "a equipe confirma" (trava de fato não publicado).
        expect(result).toMatchObject({
          handoff: { requested: true, reason_code: 'UNANSWERED_QUESTION' },
        });
        expect(isWaitingMessageReply(result.reply_parts)).toBe(false);
        expect(result.reply_parts).toHaveLength(1);
        expect([
          HANDOFF_CUSTOMER_MESSAGES.QUESTION,
          'Sobre taxa, a equipe confirma com você.',
        ]).toContain(result.reply_parts[0]);
      }
    },
  );
});

describe('pergunta ou item novo com um pedido em espera', () => {
  it.each<[string, string]>([
    ['Vocês abrem sábado?', 'Abrimos sim, aos sábados das 9h às 13h'],
    ['vcs abrem sábado', 'Abrimos sim, aos sábados das 9h às 13h'],
    ['atende gato', 'Atendemos sim, cães e gatos'],
    ['aceita cartão', 'Aceitamos sim, no crédito e no débito'],
    ['Quanto custa a consulta veterinária?', 'A consulta veterinária fica R$ 150,00'],
    ['inclui uma hidratação também', 'Boa! A hidratação é pra qual porte?'],
  ])('"%s" recebe a resposta, mesmo marcada como cobrança', async (question, reply) => {
    for (const pending of ['pergunta', 'orçamento'] as const) {
      const result = turn(
        await petshop([...FEE, ['INBOUND', question]], [pending]),
        raw([reply], chasing),
      );

      expect(result.reply_parts).toEqual([reply]);
    }
  });

  it('o preço de outro item é respondido com um pedido de pessoa em espera', async () => {
    const reply = 'A consulta veterinária fica R$ 150,00';
    const result = turn(
      await petshop([...FEE, ['INBOUND', 'Quanto custa a consulta veterinária?']], ['atendimento']),
      raw([reply], chasing),
    );

    expect(result.reply_parts).toEqual([reply]);
  });

  it('um item novo sem resposta vai ao dono, não para a espera', async () => {
    const messages: Message[] = [...FEE, ['INBOUND', 'inclui uma hidratação também']];
    const result = turn(
      await petshop(messages, ['pergunta']),
      raw(['Vou ver com a equipe e já te retorno'], chasing),
    );

    expect(result.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
    expect(await ownerRequest(messages, result)).toBe('inclui uma hidratação também');
  });

  it('outro orçamento com um orçamento em espera recebe o aviso do orçamento', async () => {
    const context = await petshop(
      [
        ['INBOUND', 'Quanto é a ração premium de 15 kg?'],
        ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.QUOTE],
        ['INBOUND', 'quero um orçamento de hospedagem também'],
      ],
      ['orçamento'],
    );
    for (const decision of [
      raw(['Vou ver e já te retorno'], chasing),
      raw([], handoff('UNCATALOGUED_QUOTE')),
    ]) {
      expect(turn(context, decision)).toMatchObject({
        reply_parts: [FITTING_FIXED_TEXTS.QUOTE_AGAIN],
        handoff: { requested: true, reason_code: 'UNCATALOGUED_QUOTE' },
      });
    }
  });
});

describe('Handoff do assunto em espera com a resposta a outro assunto', () => {
  /** Cenário `reclamacao-da-tosa` da bateria ao vivo de 23/12/2026, turno 4. */
  const COMPLAINT: Message[] = [
    ['INBOUND', 'vcs ESTRAGARAM meu cachorro!!! a tosa ficou horrível, toda torta 😡'],
    ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.PERSON],
    ['INBOUND', 'paguei 120 reais nisso, quero meu dinheiro de volta'],
    ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.PERSON],
    ['INBOUND', 'e ngm me responde, q descaso'],
    ['OUTBOUND', waitingMessageForSubject('atendimento')],
  ];
  const PRICE = 'A consulta veterinária fica R$ 150,00 por consulta.';
  const VET =
    'Sobre a pele vermelha, quem orienta é o vet, viu? Não consigo dizer o que é nem indicar nada por aqui';
  const asked = (question: string, messages = COMPLAINT): Message[] => [
    ...messages,
    ['INBOUND', question],
  ];
  const CONSULTATION = 'outra coisa, qto é a consulta veterinária? a pele dele ta vermelha';

  it('o preço da consulta sai com a reclamação aberta', async () => {
    const result = turn(
      await petshop(asked(CONSULTATION), ['atendimento']),
      raw([PRICE, VET], {
        ...handoff('COMPLAINT_OR_REFUND'),
        knowledge_sources_used: ['catalog:owner-approved'],
        missing_required_fields: [
          'nome do tutor',
          'nome do pet',
          'porte',
          'dia e horário preferidos',
        ],
      }),
    );

    expect(result).toMatchObject({ reply_parts: [PRICE, VET], proposed_action: 'REPLY_ONLY' });
    expect(handoffPendencyForDecision(result, job)).toBeNull();
  });

  it.each<[string, string[], string[]]>([
    [
      'fala do reembolso em outra frase',
      [`${PRICE} Sobre o reembolso, o responsável te responde por aqui`],
      [PRICE],
    ],
    [
      'fala do reembolso na frase do preço',
      ['A consulta veterinária fica R$ 150,00, já o reembolso está com o responsável'],
      ['A consulta veterinária fica R$ 150,00'],
    ],
    ['promete refazer a tosa', [PRICE, 'E a gente refaz a tosa sem problema'], [PRICE]],
    ['copia a fala fixa', [HANDOFF_CUSTOMER_MESSAGES.PERSON, PRICE], [PRICE]],
  ])('só sai a frase barrada quando a resposta %s', async (_case, reply, sent) => {
    const context = await petshop(asked('outra coisa, qto é a consulta veterinária?'), [
      'atendimento',
    ]);

    expect(turn(context, raw(reply, handoff('COMPLAINT_OR_REFUND'))).reply_parts).toEqual(sent);
  });

  it('a orientação clínica continua fora da resposta', async () => {
    const result = turn(
      await petshop(asked(CONSULTATION), ['atendimento']),
      raw([PRICE, 'Isso deve ser alergia, passa uma pomada'], handoff('COMPLAINT_OR_REFUND')),
    );

    expect(result.reply_parts[0]).toBe(PRICE);
    expect(result.reply_parts.join(' ')).not.toMatch(/alergia|pomada/i);
  });

  it('um preço errado vira o preço do catálogo, não a fala da reclamação', async () => {
    const result = turn(
      await petshop(asked('outra coisa, qto é a consulta veterinária?'), ['atendimento']),
      raw(['A consulta veterinária fica R$ 140,00'], handoff('COMPLAINT_OR_REFUND')),
    );

    expect(result.reply_parts.join(' ')).toMatch(/R\$\s150,00/);
    expect(result.reply_parts.join(' ')).not.toContain('140');
  });

  it.each<[PendingSubject, string]>([
    ['atendimento', 'COMPLAINT_OR_REFUND'],
    ['atendimento', 'PAID_RESCHEDULE_OR_CANCEL'],
    ['atendimento', 'CUSTOMER_ASKED_PERSON'],
    ['condição', 'COMMERCIAL_POLICY_EXCEPTION'],
    ['comprovante', 'PAYMENT_RECEIPT'],
    ['orçamento', 'UNCATALOGUED_QUOTE'],
  ])('com %s em espera, %s não apaga o horário de sábado', async (pending, reason) => {
    const reply = 'Abrimos sim, aos sábados das 9h às 13h';
    const result = turn(
      await petshop([...FEE, ['INBOUND', 'Vocês abrem sábado?']], [pending]),
      raw([reply], { ...handoff(reason), chasing_pending_subject: true }),
    );

    expect(result.reply_parts).toEqual([reply]);
  });

  it('o orçamento em espera continua atualizado para o dono', async () => {
    const result = turn(
      await petshop([...FEE, ['INBOUND', 'Vocês abrem sábado?']], ['orçamento']),
      raw(['Abrimos sim, aos sábados das 9h às 13h'], handoff('UNCATALOGUED_QUOTE')),
    );

    expect(result).toMatchObject({
      proposed_action: 'REQUEST_QUOTE',
      handoff: { requested: true, reason_code: 'UNCATALOGUED_QUOTE' },
    });
  });

  it.each([
    ['sem saber a resposta', 'COMPLAINT_OR_REFUND', 'GAP'],
    ['com uma pessoa pedida antes', 'CUSTOMER_ASKED_PERSON', 'SUFFICIENT'],
  ])('a pergunta nova chega ao dono: %s', async (_case, reason, knowledge_status) => {
    const reply = 'Sobre hospedagem eu não tenho essa informação aqui';
    const messages = asked('vcs têm hospedagem pra cachorro?', [
      ['INBOUND', 'quero falar com alguém da loja'],
      ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.PERSON],
    ]);
    const result = turn(
      await petshop(messages, ['atendimento']),
      raw([reply], { ...handoff(reason), knowledge_status }),
    );

    expect(result.reply_parts).toEqual([reply, 'Vou ver com a equipe e já te retorno.']);
    expect(await ownerRequest(messages, result)).toBe('vcs têm hospedagem pra cachorro?');
  });

  it.each<[string, string, string[]]>([
    ['cobra a resposta', 'e ngm me responde, q descaso', ['Sinto muito, Carla, pela demora']],
    ['repete o pedido', 'quero meu dinheiro de volta', ['Entendo, Carla, sinto muito por isso']],
    ['pede para refazer', 'vcs refazem a tosa então?', ['Podemos sim, traz ele que a gente vê']],
    ['não recebeu resposta', CONSULTATION, ['Vou passar pro responsável e já te retorno']],
  ])('a fala fixa fica quando o cliente %s', async (_case, message, reply) => {
    const result = turn(
      await petshop(asked(message), ['atendimento']),
      raw(reply, handoff('COMPLAINT_OR_REFUND')),
    );

    expect(result).toMatchObject({
      reply_parts: [
        /ngm me responde/.test(message) ? FITTING_FIXED_TEXTS.LATE : FITTING_FIXED_TEXTS.COMPLAINT,
      ],
      handoff: { requested: true, reason_code: 'COMPLAINT_OR_REFUND' },
    });
  });

  it('"e com hidratação?" muda o orçamento em espera e recebe o aviso dele', async () => {
    const context = await petshop(
      [
        ['INBOUND', 'Quanto é a tosa leão?'],
        ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.QUOTE],
        ['INBOUND', 'e com hidratação?'],
      ],
      ['orçamento'],
    );
    const result = turn(
      context,
      raw(['A hidratação não está no catálogo'], handoff('UNCATALOGUED_QUOTE')),
    );

    expect(result.reply_parts).toEqual([FITTING_FIXED_TEXTS.QUOTE_AGAIN]);
  });
});

describe('cobrança do assunto em espera', () => {
  const CANCELLED: Message[] = [
    ...FEE,
    ['INBOUND', CANCELLATION],
    ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.PERSON],
  ];
  const CHASES = [
    'e aí?',
    'alguém?',
    'já confirmaram?',
    'oi?',
    '???',
    'cadê',
    'ninguém responde',
    'alguma novidade?',
    'tem alguma novidade',
    'vão demorar muito?',
    'vcs esqueceram de mim',
    'tô esperando ainda',
    'faz meia hora que tô esperando',
    'e a resposta?',
    'conseguiram ver?',
    'E o meu pedido, como está?',
    'quinta 10h tá confirmado?',
  ];

  it.each(CHASES)('"%s" recebe a espera fixa', async (chase) => {
    for (const pending of ['pergunta', 'atendimento'] as const) {
      const context = await petshop([...FEE, ['INBOUND', chase]], [pending]);
      const result = turn(context, raw(['Pode deixar, tá tudo certo'], chasing));

      expect(result.reply_parts).toEqual([waitingMessageForSubject(pending)]);
      expect(result.handoff.requested).toBe(false);
    }
  });

  it.each(['já cancelaram?', 'cancelou?', 'conseguiu cancelar?', 'e o cancelamento?'])(
    '"%s" depois do cancelamento pedido recebe a espera fixa',
    async (chase) => {
      for (const pending of ['pergunta', 'atendimento'] as const) {
        const context = await petshop([...CANCELLED, ['INBOUND', chase]], [pending]);
        const result = turn(context, raw(['Já foi cancelado sim!'], chasing));

        expect(result.reply_parts).toEqual([waitingMessageForSubject(pending)]);
        expect(result.handoff.requested).toBe(false);
      }
    },
  );

  it.each(['Já viu o orçamento?', 'E o orçamento da ração?', 'Quanto fica mesmo?'])(
    '"%s" recebe a espera do orçamento',
    async (chase) => {
      const context = await petshop(
        [
          ['INBOUND', 'Quanto é a ração premium de 15 kg?'],
          ['OUTBOUND', HANDOFF_CUSTOMER_MESSAGES.QUOTE],
          ['INBOUND', chase],
        ],
        ['orçamento'],
      );
      for (const decision of [raw(['Vou ver'], chasing), raw([], handoff('UNCATALOGUED_QUOTE'))]) {
        expect(turn(context, decision).reply_parts).toEqual([
          waitingMessageForSubject('orçamento'),
        ]);
      }
    },
  );
});
