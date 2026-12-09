import { randomUUID } from 'node:crypto';
import { POLICY_EXCEPTION_REASON_CODE, type ClaimedSalesJob } from '@pulso/database';
import { describe, expect, it, vi } from 'vitest';
import { buildContextPack } from '../src/sales/context.js';
import { salesTurnDecisionSchema } from '../src/sales/contracts.js';
import {
  HANDOFF_CUSTOMER_MESSAGES,
  RejectedDecisionError,
  validateSalesDecision,
  waitingMessageForSubject,
} from '../src/sales/decision.js';
import { handoffPendencyForDecision } from '../src/sales/handoff.js';
import { salesDecisionOutputSchemaForEve } from '../src/sales/openai.js';

/**
 * Produção de 08/12/2026: um Handoff fechado sem `reply_parts` (e às vezes sem
 * `objection`) era descartado em silêncio pela Eve e o turno terminava sem
 * decisão. O schema relaxado deixou de exigir os dois campos e o backend
 * preenche só o texto fixo do motivo; qualquer outro turno sem resposta
 * continua recusado.
 */

const context = buildContextPack({
  tenant: { id: 'tenant-handoff-sem-reply', name: 'Empresa Teste' },
  contact: { name: 'Cliente' },
  playbookVersion: '1.0',
  playbookMarkdown: '# Playbook\n\n## Identidade\nAssistente virtual.',
  approvedSources: ['PLAYBOOK.md'],
  opportunitySummary: null,
  recentMessages: [
    { direction: 'INBOUND', body: 'Quero falar com uma pessoa', sentAt: new Date(0) },
  ],
});

const baseDecision = {
  reply_parts: ['Me conta um pouco mais sobre o que você precisa'],
  intent: 'DISCOVERY',
  commercial_stage: 'DISCOVERY',
  contact_stage: 'Em atendimento' as const,
  temperature: 'MORNO' as const,
  signals: [],
  classification_reason: 'Cliente iniciou a conversa.',
  owner_summary: 'Cliente iniciou a conversa.\nPróximo passo: entender a necessidade.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:1.0'],
  knowledge_status: 'SUFFICIENT' as const,
  missing_required_fields: [],
  next_best_action: 'Entender a necessidade.',
  proposed_action: 'REPLY_ONLY' as const,
  chasing_pending_subject: false,
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
};

const quoteRequest = {
  item: 'Reforma de sofá 3 lugares',
  quantity: '1',
  measurements: '2,10 m',
  photo_received: true,
  desired_date: null,
};

const job = {
  id: randomUUID(),
  tenantId: 'a6300000-0000-4000-8000-000000000781',
  conversationId: randomUUID(),
  phoneNumberId: 'w-sem-reply',
  latestExternalMessageId: 'wamid.sem-reply.1',
  generation: 1,
} as unknown as ClaimedSalesJob;

/** Cópia da decisão sem os campos que o modelo pode ter deixado de enviar. */
function withoutModelReply(): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(baseDecision).filter(([key]) => key !== 'reply_parts' && key !== 'objection'),
  );
}

/** Decisão crua do modelo, sem `reply_parts` e sem `objection`. */
function handoffWithoutReply(reasonCode: string) {
  return {
    ...withoutModelReply(),
    proposed_action: 'HANDOFF' as const,
    handoff: { requested: true, reason: 'motivo do dono', reason_code: reasonCode },
    ...(reasonCode === 'UNCATALOGUED_QUOTE' ? { quote_request: quoteRequest } : {}),
  };
}

describe('schema da Eve sem reply_parts e objection obrigatórios', () => {
  const eveSchema = salesDecisionOutputSchemaForEve({
    playbook: { version: '1.0' },
    approved_sources: [],
  });
  const required = eveSchema.required as string[];
  const properties = eveSchema.properties as Record<string, unknown>;

  it('não exige reply_parts nem objection, mas mantém os dois no formato', () => {
    expect(required).not.toContain('reply_parts');
    expect(required).not.toContain('objection');
    expect(required).toEqual(
      expect.arrayContaining([
        'intent',
        'contact_stage',
        'owner_summary',
        'proposed_action',
        'handoff',
      ]),
    );
    // `reply_parts` continua primeiro e as descrições continuam no formato.
    expect(Object.keys(properties)[0]).toBe('reply_parts');
    expect(properties).toHaveProperty('objection');
    expect(required[0]).toBe('intent');
  });

  it('o schema estrito do backend continua exigindo reply_parts e objection', () => {
    expect(salesTurnDecisionSchema.safeParse(baseDecision).success).toBe(true);
    expect(
      salesTurnDecisionSchema.safeParse({ ...baseDecision, reply_parts: undefined }).success,
    ).toBe(false);
    expect(
      salesTurnDecisionSchema.safeParse({ ...baseDecision, objection: undefined }).success,
    ).toBe(false);
  });
});

describe('Handoff fechado sem reply_parts recebe o texto fixo do motivo', () => {
  it.each([
    ['CUSTOMER_ASKED_PERSON', HANDOFF_CUSTOMER_MESSAGES.PERSON],
    ['UNANSWERED_QUESTION', HANDOFF_CUSTOMER_MESSAGES.QUESTION],
    ['UNCATALOGUED_QUOTE', HANDOFF_CUSTOMER_MESSAGES.QUOTE],
  ] as const)('%s é aceito com a mensagem fixa e objection nulo', (reasonCode, message) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const decision = validateSalesDecision(handoffWithoutReply(reasonCode), context);

      expect(decision.proposed_action).toBe('HANDOFF');
      expect(decision.reply_parts).toEqual([message]);
      expect(decision.objection).toBeNull();
      // Uma linha por preenchimento, só com o motivo; nenhum texto ao cliente.
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]?.[0]);
      expect(line).not.toContain('\n');
      expect(JSON.parse(line)).toEqual({
        event: 'sales_decision_handoff_reply_filled',
        reason_code: reasonCode,
      });
      expect(line).not.toContain(message);
    } finally {
      warn.mockRestore();
    }
  });

  it('preenche reply_parts vazio no mesmo Handoff, sem inventar texto', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const decision = validateSalesDecision(
        { ...handoffWithoutReply('CUSTOMER_ASKED_PERSON'), reply_parts: [] },
        context,
      );

      expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });

  // A fala fixa promete o dono ("Já deixei seu pedido com o responsável…").
  // Sem a ação e a Pendência, o cliente ouviria o aviso e o dono nunca saberia.
  it.each([
    [
      'CUSTOMER_ASKED_PERSON',
      HANDOFF_CUSTOMER_MESSAGES.PERSON,
      'HUMAN_REQUEST',
      'Cliente pediu para falar com uma pessoa',
    ],
    [
      'UNANSWERED_QUESTION',
      HANDOFF_CUSTOMER_MESSAGES.QUESTION,
      'UNANSWERED_QUESTION',
      'Pergunta sem resposta',
    ],
    [
      'COMMERCIAL_POLICY_EXCEPTION',
      HANDOFF_CUSTOMER_MESSAGES.CONDITION,
      'HUMAN_REQUEST',
      POLICY_EXCEPTION_REASON_CODE,
    ],
  ] as const)(
    'REPLY_ONLY com motivo %s vira Handoff e abre a Pendência do dono',
    (reasonCode, message, kind, reason) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const decision = validateSalesDecision(
          {
            ...withoutModelReply(),
            proposed_action: 'REPLY_ONLY',
            handoff: { requested: false, reason: null, reason_code: reasonCode },
          },
          context,
        );

        expect(decision.proposed_action).toBe('HANDOFF');
        expect(decision.handoff.requested).toBe(true);
        expect(decision.reply_parts).toEqual([message]);
        expect(handoffPendencyForDecision(decision, job)).toMatchObject({
          kind,
          reasonCode: reason,
        });
        expect(warn).toHaveBeenCalledTimes(1);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it.each([
    ['null', null],
    ['ausente', undefined],
    ['texto solto', 'quero um orçamento'],
    ['lista sem texto', [42]],
  ])('REQUEST_QUOTE com motivo fechado e reply_parts %s recebe o texto fixo', (_, replyParts) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const input: Record<string, unknown> = {
        ...baseDecision,
        proposed_action: 'REQUEST_QUOTE',
        handoff: {
          requested: false,
          reason: null,
          reason_code: 'UNCATALOGUED_QUOTE',
        },
        quote_request: quoteRequest,
      };
      if (replyParts === undefined) delete input.reply_parts;
      else input.reply_parts = replyParts;

      const decision = validateSalesDecision(input, context);

      expect(decision.proposed_action).toBe('REQUEST_QUOTE');
      expect(decision.handoff.requested).toBe(true);
      expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
      // O pedido de orçamento é a Pendência do dono; não há outra no turno.
      expect(
        handoffPendencyForDecision(decision, job, undefined, { quoteRequestOpened: true }),
      ).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(warn.mock.calls[0]?.[0]))).toEqual({
        event: 'sales_decision_handoff_reply_filled',
        reason_code: 'UNCATALOGUED_QUOTE',
      });
    } finally {
      warn.mockRestore();
    }
  });
});

describe('turno sem resposta fora de um Handoff fechado continua recusado', () => {
  it('REPLY_ONLY sem reply_parts vai para RejectedDecisionError', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(() => validateSalesDecision(withoutModelReply(), context)).toThrow(
        RejectedDecisionError,
      );
      expect(warn).toHaveBeenCalledTimes(1);
      const line = String(warn.mock.calls[0]?.[0]);
      expect(JSON.parse(line)).toEqual({
        event: 'sales_decision_schema_rejected',
        issues: [{ path: 'reply_parts', code: expect.any(String) }],
      });
    } finally {
      warn.mockRestore();
    }
  });

  it('HANDOFF sem motivo fechado e sem reply_parts continua recusado', () => {
    for (const reasonCode of [null, 'OUTRO_MOTIVO']) {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        expect(() =>
          validateSalesDecision(
            {
              ...withoutModelReply(),
              proposed_action: 'HANDOFF',
              handoff: {
                requested: true,
                reason: 'motivo sem código fechado',
                reason_code: reasonCode,
              },
            },
            context,
          ),
        ).toThrow(RejectedDecisionError);
        // Nenhuma linha de preenchimento: sem fala aprovada, nada é inventado.
        expect(
          warn.mock.calls.some((call) =>
            String(call[0]).includes('sales_decision_handoff_reply_filled'),
          ),
        ).toBe(false);
      } finally {
        warn.mockRestore();
      }
    }
  });

  it('HANDOFF com requested false e motivo fechado vira um Handoff completo', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const decision = validateSalesDecision(
        {
          ...withoutModelReply(),
          proposed_action: 'HANDOFF',
          handoff: {
            requested: false,
            reason: null,
            reason_code: 'CUSTOMER_ASKED_PERSON',
          },
        },
        context,
      );

      expect(decision.proposed_action).toBe('HANDOFF');
      expect(decision.handoff.requested).toBe(true);
      expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.PERSON]);
      expect(handoffPendencyForDecision(decision, job)).toMatchObject({ kind: 'HUMAN_REQUEST' });
    } finally {
      warn.mockRestore();
    }
  });
});

/**
 * `handoffFixedReply(null)` cairia na fala de pergunta, mas
 * `needsFixedHandoffReply` exige um motivo fechado. Um Handoff de pergunta sem
 * `reason_code` não recebe texto fixo nenhum e continua recusado quando o
 * modelo não respondeu.
 */
describe('Handoff de pergunta sem motivo fechado não ganha a fala fixa', () => {
  function questionHandoffWithoutReason(reasonCode: string | null | undefined) {
    return {
      ...withoutModelReply(),
      proposed_action: 'HANDOFF' as const,
      knowledge_status: 'GAP' as const,
      handoff:
        reasonCode === undefined
          ? { requested: true, reason: 'pergunta que a IA não sabe responder' }
          : {
              requested: true,
              reason: 'pergunta que a IA não sabe responder',
              reason_code: reasonCode,
            },
    };
  }

  it.each([
    ['null', null],
    ['ausente', undefined],
    ['vazio', ''],
    ['fora da lista', 'PERGUNTA_SEM_CODIGO'],
  ])('motivo %s sem reply_parts continua recusado, sem preencher texto', (_, reasonCode) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(() =>
        validateSalesDecision(questionHandoffWithoutReason(reasonCode), context),
      ).toThrow(RejectedDecisionError);

      const lines = warn.mock.calls.map((call) => String(call[0]));
      // Sem motivo fechado não existe fala aprovada: nada é inventado, nem a
      // mensagem de pergunta usada como fallback de `handoffFixedReply`.
      expect(lines.some((line) => line.includes('sales_decision_handoff_reply_filled'))).toBe(
        false,
      );
      expect(lines.some((line) => line.includes(HANDOFF_CUSTOMER_MESSAGES.QUESTION))).toBe(false);
      expect(JSON.parse(lines[0]!)).toMatchObject({
        event: 'sales_decision_schema_rejected',
        issues: [{ path: 'reply_parts' }],
      });
    } finally {
      warn.mockRestore();
    }
  });

  it('com texto do modelo, o reparo usa a fala de pergunta e não registra preenchimento', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const decision = validateSalesDecision(
        {
          ...questionHandoffWithoutReason(null),
          reply_parts: ['Deixa eu confirmar essa informação.'],
        },
        context,
      );

      // O texto vem de `repairStyleDeterministically` (GAP), nunca do
      // preenchimento de motivo fechado.
      expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUESTION]);
      expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([]);
      expect(handoffPendencyForDecision(decision, job)).toMatchObject({
        kind: 'CRITICAL_BLOCK',
        reasonCode: 'KNOWLEDGE_GAP',
      });
    } finally {
      warn.mockRestore();
    }
  });
});

/**
 * Orçamento já em espera: o preenchimento da fala fixa termina em `HANDOFF`,
 * que o worker traduz no mesmo pedido do dono. Nenhuma segunda Pendência nasce
 * do Handoff e nenhum segundo pedido é aberto para o mesmo escopo.
 */
describe('Orçamento já pendente não abre outra fala nem outra Pendência', () => {
  const pendingQuoteContext = {
    ...context,
    quote_state: { status: 'PENDING' as const },
    open_pendencies: [{ subject: 'orçamento' as const, since: new Date().toISOString() }],
  };

  it('preenche a fala do orçamento e deixa o pedido como a única Pendência', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const decision = validateSalesDecision(
        handoffWithoutReply('UNCATALOGUED_QUOTE'),
        pendingQuoteContext,
      );

      // O orçamento em espera não repete o aviso do orçamento: a fala fixa é
      // preenchida e o turno vira HANDOFF, que o worker traduz no mesmo pedido
      // do dono em vez de abrir outro.
      expect(decision.proposed_action).toBe('HANDOFF');
      expect(decision.handoff.requested).toBe(true);
      expect(decision.reply_parts).toEqual([waitingMessageForSubject('orçamento')]);
      expect(
        handoffPendencyForDecision(decision, job, undefined, { quoteRequestOpened: true }),
      ).toBe(null);

      const lines = warn.mock.calls.map((call) => String(call[0]));
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]!)).toEqual({
        event: 'sales_decision_handoff_reply_filled',
        reason_code: 'UNCATALOGUED_QUOTE',
      });
    } finally {
      warn.mockRestore();
    }
  });

  it('com reply_parts do modelo, o orçamento pendente recebe a espera fixa', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const decision = validateSalesDecision(
        {
          ...baseDecision,
          proposed_action: 'HANDOFF',
          handoff: {
            requested: true,
            reason: 'Orçamento de algo fora do catálogo',
            reason_code: 'UNCATALOGUED_QUOTE',
          },
          quote_request: quoteRequest,
        },
        pendingQuoteContext,
      );

      expect(decision.reply_parts).toEqual([waitingMessageForSubject('orçamento')]);
      // O worker mantém o pedido pendente do mesmo escopo e não abre outra Pendência.
      expect(
        handoffPendencyForDecision(decision, job, undefined, { quoteRequestOpened: true }),
      ).toBeNull();
      expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});
