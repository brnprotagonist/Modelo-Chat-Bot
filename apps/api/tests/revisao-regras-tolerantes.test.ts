import { randomUUID } from 'node:crypto';
import type { ClaimedSalesJob } from '@pulso/database';
import { describe, expect, it } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { HANDOFF_CUSTOMER_MESSAGES, validateSalesDecision } from '../src/sales/decision.js';
import { receiptVerificationDecision } from '../src/sales/fallback.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';

/**
 * Revisão de fim de rodada de 11/12/2026 (.orchestrator/20261211-regras-tolerantes,
 * achados 3 e 4): a repetição do orçamento enviado não pode sair para outro
 * escopo, e o reconhecimento só fecha uma despedida de verdade — nunca um
 * comprovante de pagamento.
 */

const inSevenDays = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const fullPgr = 'PGR (Programa de Gerenciamento de Riscos)';
const repeatedValue = /R\$\s1\.800,00/;

const job = {
  id: randomUUID(),
  tenantId: 'a6300000-0000-4000-8000-000000005a1a',
  conversationId: randomUUID(),
  phoneNumberId: 'w-revisao',
  latestExternalMessageId: 'wamid.revisao.1',
  generation: 1,
} as unknown as ClaimedSalesJob;

type RecentMessage = ContextPack['recent_messages'][number];

function inbound(body: string | null, media: RecentMessage['media'] = null): RecentMessage {
  return {
    direction: 'INBOUND',
    body,
    sent_at: new Date().toISOString(),
    interaction: null,
    media,
  };
}

function receiptImage(caption: string | null): RecentMessage {
  return inbound(caption, {
    kind: 'IMAGE',
    filename: 'comprovante.jpg',
    transcript: null,
    observation: null,
    trust: 'CUSTOMER_MESSAGE_UNTRUSTED',
  });
}

function outbound(body: string): RecentMessage {
  return {
    direction: 'OUTBOUND',
    body,
    sent_at: new Date(Date.now() - 60_000).toISOString(),
    interaction: null,
    media: null,
  };
}

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: job.tenantId, name: 'Blessing Consultoria' },
    contact: { name: null, relationship: 'CLIENT', stage: 'Orçamento enviado' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento e PGR para empresas.' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [inbound('Só confirmando, quanto ficou o PGR mesmo?')],
    missing_required_fields: [],
    quote_state: { status: 'SENT' },
    approved_quote: {
      amountCents: 180_000,
      conditions: null,
      expiresAt: inSevenDays(),
      item: fullPgr.toLowerCase(),
      quantity: '50 funcionários',
    },
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  } as ContextPack;
}

function quoteRequestDecision(item = fullPgr): SalesTurnDecision {
  return {
    reply_parts: [HANDOFF_CUSTOMER_MESSAGES.QUOTE],
    intent: 'PEDIDO_ORCAMENTO',
    commercial_stage: 'Aguardando orçamento',
    contact_stage: 'Aguardando orçamento',
    temperature: 'QUENTE',
    signals: ['cliente pediu o valor do PGR'],
    classification_reason: 'O cliente repetiu a pergunta do valor do PGR.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar a aprovação do orçamento.',
    proposed_action: 'REQUEST_QUOTE',
    handoff: {
      requested: true,
      reason: 'Orçamento de algo fora do catálogo',
      reason_code: 'UNCATALOGUED_QUOTE',
    },
    quote_request: {
      item,
      quantity: '1',
      measurements: null,
      photo_received: false,
      desired_date: null,
    },
    memory_updates: [],
    opportunity_updates: [],
  };
}

describe('quantidade escrita depois de "somos/temos/equipe de" não repete o valor (achado 3)', () => {
  it.each([
    'Agora somos 80 funcionários. Quanto fica o PGR?',
    'Agora temos 80 funcionários. Quanto fica o PGR?',
    'Agora a equipe de 80 funcionários. Quanto fica o PGR?',
    'Contamos com 80 funcionários agora. Quanto fica o PGR?',
    'O PGR agora é para oitenta funcionários. Quanto fica?',
  ])('abre pedido novo para "%s"', (text) => {
    // Evidência do revisor: o orçamento "PGR" foi aprovado para 50
    // funcionários e a IA repetiu o valor de 50 para um escopo de 80.
    const decision = validateSalesDecision(
      quoteRequestDecision(),
      context({ recent_messages: [inbound(text)] }),
    );

    expect(decision.proposed_action).toBe('REQUEST_QUOTE');
    expect(decision.reply_parts.join(' ')).not.toMatch(repeatedValue);
  });

  it('continua repetindo quando o cliente só confirma a mesma quantidade', () => {
    // O caso r5 segue valendo: a quantidade escrita é a do orçamento.
    const decision = validateSalesDecision(
      quoteRequestDecision(),
      context({
        recent_messages: [inbound('Só confirmando, o PGR para 50 funcionários ficou quanto?')],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedValue);
  });

  it('ignora dinheiro, data, horário, prazo, parcela e porcentagem', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision(),
      context({
        recent_messages: [
          inbound(
            'Só confirmando: o PGR para 50 funcionários ficou em R$ 1.800,00 mesmo? ' +
              'Preciso para o dia 20, às 14h, e posso pagar em 6x. Vi que tem 10% de desconto no Pix.',
          ),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedValue);
  });

  it('não confunde o código do item ("NR-35") com quantidade', () => {
    const decision = validateSalesDecision(
      quoteRequestDecision(),
      context({
        recent_messages: [inbound('Quanto ficou o PGR NR-35 para 50 funcionários?')],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.reply_parts.join(' ')).toMatch(repeatedValue);
  });
});

/** Handoff de remarcação que o modelo propõe depois da resposta do dono. */
function rescheduleHandoff(): SalesTurnDecision {
  return {
    reply_parts: [HANDOFF_CUSTOMER_MESSAGES.PERSON],
    intent: 'HUMAN_REVIEW',
    commercial_stage: 'HANDOFF',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: ['cliente confirmou a remarcação'],
    classification_reason: 'O cliente respondeu à remarcação combinada.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Responsável humano deve confirmar a remarcação.',
    proposed_action: 'HANDOFF',
    handoff: {
      requested: true,
      reason: 'Cliente quer remarcar ou cancelar depois do pagamento',
      reason_code: 'PAID_RESCHEDULE_OR_CANCEL',
    },
    memory_updates: [],
    opportunity_updates: [],
  };
}

const ownerAnswer = 'Podemos remarcar para segunda, 14/12 às 09:00. Fica bom para você?';

/** Handoff de comprovante que o modelo propõe ao ver a imagem. */
function paymentReceiptHandoff(): SalesTurnDecision {
  return {
    ...rescheduleHandoff(),
    reply_parts: [HANDOFF_CUSTOMER_MESSAGES.RECEIPT],
    intent: 'PAYMENT',
    commercial_stage: 'CLOSING',
    contact_stage: 'Comprovante enviado',
    knowledge_status: 'GAP',
    handoff: {
      requested: true,
      reason: 'Cliente enviou comprovante para conferir',
      reason_code: 'PAYMENT_RECEIPT',
    },
  };
}

describe('reconhecimento só fecha despedida de verdade (achado 4)', () => {
  it('comprovante sem orçamento nem reserva mantém a Pendência de conferência', () => {
    // Evidência do revisor: imagem de comprovante cuja legenda vira o corpo da
    // mensagem ("Obrigado!") e o Handoff de comprovante era cancelado — o
    // cliente recebia "Ótimo!" e nenhuma Pendência nascia.
    const receiptContext = context({
      quote_state: null,
      approved_quote: null,
      recent_messages: [receiptImage('Obrigado!')],
    });

    const decision = validateSalesDecision(paymentReceiptHandoff(), receiptContext);

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff.reason_code).toBe('PAYMENT_RECEIPT');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.RECEIPT]);
    expect(handoffPendencyForDecision(decision, job)).toMatchObject({
      kind: 'PAYMENT_VERIFICATION',
      reasonCode: 'Cliente enviou comprovante para conferir',
    });
  });

  it('imagem de comprovante sem legenda continua abrindo a conferência', () => {
    const receiptContext = context({
      quote_state: null,
      approved_quote: null,
      recent_messages: [
        inbound(null, {
          kind: 'IMAGE',
          filename: 'comprovante.jpg',
          transcript: null,
          observation: {
            visible_facts: ['Comprovante de Pix de R$ 150,00'],
            inferred_facts: [],
            uncertainty: [],
            needs_more_evidence: false,
            suggested_questions: [],
          },
          trust: 'CUSTOMER_MESSAGE_UNTRUSTED',
        }),
      ],
    });

    const decision = receiptVerificationDecision(receiptContext);

    expect(decision?.proposed_action).toBe('HANDOFF');
    expect(decision?.handoff.reason_code).toBe('PAYMENT_RECEIPT');
    expect(decision?.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.RECEIPT]);
  });

  it.each(['Sim', 'Ok, aguardo', 'Ok'])('não trata "%s" como reconhecimento', (text) => {
    // Evidência do revisor: "Sim" e "Ok, aguardo" cancelavam Handoffs.
    const decision = validateSalesDecision(
      rescheduleHandoff(),
      context({
        recent_messages: [
          inbound('Quero remarcar para outro dia'),
          outbound(ownerAnswer),
          inbound(text),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(handoffPendencyForDecision(decision, job)).toMatchObject({ kind: 'HUMAN_REQUEST' });
  });

  it('não trata agradecimento sem resposta anterior como reconhecimento', () => {
    const decision = validateSalesDecision(
      rescheduleHandoff(),
      context({ recent_messages: [inbound('Obrigado!')] }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
  });

  it('não trata agradecimento com outro pedido como reconhecimento', () => {
    const decision = validateSalesDecision(
      rescheduleHandoff(),
      context({
        recent_messages: [
          inbound('Quero remarcar para outro dia'),
          outbound(ownerAnswer),
          inbound('Obrigado! E o PGR NR-35, quanto fica?'),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
  });

  it('mantém o reconhecimento de "Fica sim, obrigado!" depois da resposta do dono', () => {
    const decision = validateSalesDecision(
      rescheduleHandoff(),
      context({
        recent_messages: [
          inbound('Quero remarcar para outro dia'),
          outbound(ownerAnswer),
          inbound('Fica sim, obrigado!'),
        ],
      }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(handoffPendencyForDecision(decision, job)).toBeNull();
  });
});
