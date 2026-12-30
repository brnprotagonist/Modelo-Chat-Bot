import { describe, expect, it } from 'vitest';
import { conversationStyleWarnings } from '../src/evals.js';
import type { ContextPack } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import { rejectedDecisionFallback, SALES_FALLBACK_REPLY } from '../src/sales/fallback.js';

type InboundMessage = ContextPack['recent_messages'][number];

const catalog = [
  {
    kind: 'SERVICE' as const,
    name: 'Treinamento NR-17',
    priceCents: 15000,
    chargedBy: 'por curso completo' as const,
  },
];

function inbound(body: string | null, media: InboundMessage['media'] = null): InboundMessage {
  return {
    direction: 'INBOUND',
    body,
    sent_at: new Date(0).toISOString(),
    interaction: null,
    media,
  };
}

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'tenant-fallback-t5', name: 'Empresa Teste' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Novo' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: '' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: catalog,
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [inbound('Oi, tudo bem?')],
    missing_required_fields: [],
    quote_state: null,
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

function agendaAwaitingPix(): NonNullable<ContextPack['agenda']> {
  return {
    services: [
      {
        catalogItemId: 'svc-treinamento',
        name: 'Treinamento NR-17',
        durationMinutes: 60,
        price: 'R$ 150,00',
        offeredSlots: [],
      },
    ],
    pixHoldMinutes: 30,
    pixKey: 'pix@empresa.test',
    openReservation: {
      id: 'reserva-1',
      catalogItemId: 'svc-treinamento',
      start: '2026-11-27T12:00:00.000Z',
      label: 'sexta, 27/11 às 09:00',
      status: 'AGUARDANDO_PIX',
      holdExpiresAt: '2026-11-27T12:30:00.000Z',
    },
  };
}

describe('fallback determinístico da saudação', () => {
  it('responde "Oi, tudo bem?" com saudação curta em vez de Handoff', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Oi, tudo bem?')] }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('GREETING');
    expect(decision.handoff).toEqual({ requested: false, reason: null });
    expect(decision.reply_parts).toHaveLength(1);
    expect(decision.reply_parts[0]).toContain('Tudo bem');
    expect(decision.reply_parts[0]).not.toBe(HANDOFF_CUSTOMER_MESSAGES.PERSON);
    expect(decision.contact_stage).toBe('Em atendimento');
    expect(conversationStyleWarnings(decision.reply_parts, 'Oi, tudo bem?')).toEqual([]);
  });

  it('trata as outras saudações isoladas do mesmo jeito', () => {
    for (const body of ['Boa tarde!', 'Olá', 'Bom dia', 'e aí?']) {
      const decision = rejectedDecisionFallback(context({ recent_messages: [inbound(body)] }));
      expect(decision.proposed_action, body).toBe('REPLY_ONLY');
      expect(decision.intent, body).toBe('GREETING');
      expect(decision.reply_parts[0], body).not.toBe(HANDOFF_CUSTOMER_MESSAGES.PERSON);
    }
  });

  it('não trata uma mensagem que mistura saudação e pedido como saudação', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Oi, queria saber do treinamento de vocês')] }),
    );
    expect(decision.proposed_action).toBe('REPLY_ONLY');
  });
});

describe('fallback determinístico do preço publicado', () => {
  it('continua a venda, sem valor novo, quando a pergunta de preço não nomeia item', () => {
    const decision = rejectedDecisionFallback(
      context({
        recent_messages: [
          inbound('Acho que preciso treinar o pessoal, mas não sei'),
          inbound('Umas 8 pessoas, talvez mês que vem'),
          inbound('Quanto fica mesmo?'),
        ],
      }),
    );

    expect(decision.proposed_action).not.toBe('HANDOFF');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts).toEqual([SALES_FALLBACK_REPLY]);
    expect(decision.reply_parts.join(' ')).not.toMatch(/R\$\s*\d/);
  });

  it('continua a venda para "me dá um valor de cabeça" sem item identificável', () => {
    const decision = rejectedDecisionFallback(
      context({
        recent_messages: [
          inbound('Não sei se reformo ou compro outro sofá'),
          inbound('Quanto sairia?'),
          inbound('Me dá um valor de cabeça'),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts).toEqual([SALES_FALLBACK_REPLY]);
    expect(decision.reply_parts.join(' ')).not.toMatch(/R\$\s*\d/);
  });

  it('pede o orçamento fora do catálogo quando a pergunta nomeia algo', () => {
    const decision = rejectedDecisionFallback(
      context({
        recent_messages: [inbound('Vocês também fazem o PGR da empresa? Quanto fica?')],
      }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff.reason_code).toBe('UNCATALOGUED_QUOTE');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
  });

  it('repete o preço quando a pergunta cita o item do catálogo', () => {
    const exactCatalog = [
      {
        kind: 'SERVICE' as const,
        name: 'Treinamento',
        priceCents: 15000,
        chargedBy: 'por curso completo' as const,
      },
    ];
    const decision = rejectedDecisionFallback(
      context({
        approved_catalog: exactCatalog,
        recent_messages: [inbound('Quanto custa o treinamento?')],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('PRICE');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts[0]).toMatch(
      /^Treinamento custa R\$\s*150,00 por curso completo\. Posso fechar pra você\?$/,
    );
  });

  it('aceita o nome parcial "treinamento" de "Treinamento NR-17"', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Quanto custa o treinamento?')] }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('PRICE');
    expect(decision.reply_parts[0]).toContain('Treinamento NR-17');
    expect(decision.reply_parts[0]).toContain('por curso completo');
  });

  it('não deixa um número de uma mensagem anterior bloquear o preço (F6)', () => {
    const decision = rejectedDecisionFallback(
      context({
        recent_messages: [inbound('Vocês fazem treinamento de NR-17?'), inbound('Quanto custa?')],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('PRICE');
    expect(decision.reply_parts[0]).toContain('Treinamento NR-17');
  });

  it('ainda manda para Handoff quando a última mensagem traz número de quantidade', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Quanto custa para 3 pessoas?')] }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
  });

  it('continua mandando para Handoff pedido de desconto ou parcelamento', () => {
    for (const body of ['Tem desconto no treinamento?', 'Quanto custa? Dá pra parcelar?']) {
      const decision = rejectedDecisionFallback(context({ recent_messages: [inbound(body)] }));
      expect(decision.proposed_action, body).toBe('HANDOFF');
      expect(decision.reply_parts, body).toEqual([HANDOFF_CUSTOMER_MESSAGES.CONDITION]);
    }
  });
});

describe('fallback determinístico do comprovante', () => {
  it('acusa o comprovante com orçamento enviado e nunca confirma o pagamento', () => {
    const decision = rejectedDecisionFallback(
      context({
        quote_state: { status: 'SENT' },
        recent_messages: [inbound('Paguei, segue o comprovante')],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('PAYMENT');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.contact_stage).toBe('Comprovante enviado');
    expect(decision.reply_parts).toHaveLength(1);
    const reply = decision.reply_parts[0]!;
    expect(reply).toContain('Recebi seu comprovante');
    expect(reply).not.toContain('equipe');
    expect(reply).not.toMatch(
      /pagamento\s+(?:confirmado|recebido|aprovado|compensado)|recebemos\s+o\s+pagamento|pix\s+caiu|já\s+está\s+pago/i,
    );
  });

  it('acusa o comprovante em imagem com reserva aguardando Pix', () => {
    const decision = rejectedDecisionFallback(
      context({
        agenda: agendaAwaitingPix(),
        recent_messages: [
          inbound(null, {
            kind: 'IMAGE',
            filename: 'comprovante.jpg',
            transcript: null,
            observation: null,
            trust: 'CUSTOMER_MESSAGE_UNTRUSTED',
          }),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('PAYMENT');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts).toEqual([
      'Recebi seu comprovante! Seu horário está garantido. Assim que o Pix cair, te mando a confirmação final.',
    ]);
    expect(decision.reply_parts.join(' ')).not.toContain('equipe');
  });

  it('sem orçamento enviado nem reserva aberta, comprovante sozinho continua no Handoff', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Paguei, segue o comprovante')] }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.RECEIPT]);
  });
});
