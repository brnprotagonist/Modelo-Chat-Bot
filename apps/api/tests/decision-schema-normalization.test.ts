import { describe, expect, it, vi } from 'vitest';
import { salesTurnDecisionSchema } from '../src/sales/contracts.js';
import type { ContextPack } from '../src/sales/contracts.js';
import {
  contactStageForDecision,
  RejectedDecisionError,
  validateSalesDecision,
} from '../src/sales/decision.js';

/**
 * B3 da jornada de 09/12/2026: com um orçamento em espera, o modelo devolveu
 * uma decisão que o schema da Eve aceitava e o schema estrito recusava. O log
 * `sales_decision_rejected` só trazia "failed schema validation", sem caminho
 * nem código. O backend ajusta o que é seguro (formato de listas, `handoff` e
 * `quote_request`) e, no que resta, a recusa diz exatamente qual campo falhou.
 */

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'b1e55100-0000-4000-8000-00000000907b', name: 'Blessing Consultoria' },
    contact: { name: null, relationship: 'CLIENT', stage: 'Aguardando orçamento' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: 'Treinamento e PGR para empresas.' },
    contact_memory: [],
    approved_sources: [],
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [
      {
        direction: 'INBOUND',
        body: 'Enquanto isso: vocês fazem o treinamento também no sábado?',
        sent_at: new Date().toISOString(),
        interaction: null,
        media: null,
      },
    ],
    missing_required_fields: [],
    quote_state: { status: 'PENDING' },
    open_pendencies: [{ subject: 'orçamento', since: new Date().toISOString() }],
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

/** Decisão bruta como o modelo devolve, pronta para receber um defeito de formato. */
function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    reply_parts: ['Fazemos sim o treinamento! Sobre o sábado, ainda não tenho essa confirmação.'],
    intent: 'DUVIDA',
    commercial_stage: 'ORCAMENTO',
    contact_stage: 'Aguardando orçamento',
    temperature: 'MORNO',
    signals: ['cliente perguntou sobre o treinamento no sábado'],
    classification_reason: 'Pergunta lateral com orçamento pendente.',
    owner_summary: 'Cliente quer saber sobre o treinamento no sábado.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:1.0'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Responder ao cliente.',
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    quote_request: null,
    handoff: { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

describe('formato tolerado antes do schema estrito', () => {
  it('transforma texto vazio do quote_request em null e preserva a fala do modelo', () => {
    const decision = validateSalesDecision(
      raw({
        quote_request: {
          item: 'PGR',
          quantity: '',
          measurements: '   ',
          photo_received: false,
          desired_date: '',
        },
      }),
      context(),
    );

    expect(decision.reply_parts).toEqual([
      'Fazemos sim o treinamento! Sobre o sábado, ainda não tenho essa confirmação.',
    ]);
    expect(decision.quote_request).toEqual({
      item: 'PGR',
      quantity: null,
      measurements: null,
      photo_received: false,
      desired_date: null,
    });
  });

  it('aceita número no campo de quantidade e corta o excesso de texto', () => {
    const decision = validateSalesDecision(
      raw({
        quote_request: {
          item: 'PGR',
          quantity: 30,
          measurements: 'x'.repeat(200),
          photo_received: false,
          desired_date: null,
        },
      }),
      context(),
    );

    expect(decision.quote_request?.quantity).toBe('30');
    expect(decision.quote_request?.measurements?.length).toBeLessThanOrEqual(80);
  });

  it('descarta o quote_request sem item, porque não há assunto a orçar', () => {
    const decision = validateSalesDecision(
      raw({
        quote_request: {
          item: '   ',
          quantity: null,
          measurements: null,
          photo_received: false,
          desired_date: null,
        },
      }),
      context(),
    );

    expect(decision.quote_request).toBeUndefined();
  });

  it('normaliza listas auxiliares e fatos sem chave em vez de recusar o turno', () => {
    const decision = validateSalesDecision(
      raw({
        signals: ['cliente perguntou do sábado', { texto: 'objeto' }, null],
        facts_learned: [
          { key: '  ', value: 'sem chave' },
          'texto solto',
          { key: 'filial', value: 'São Paulo', extra: true },
        ],
        memory_updates: [{ key: 'time', value: 12 }],
        opportunity_updates: 'não é lista',
        media_observations: undefined,
      }),
      context(),
    );

    expect(decision.signals).toEqual(['cliente perguntou do sábado']);
    expect(decision.facts_learned).toEqual([{ key: 'filial', value: 'São Paulo' }]);
    expect(decision.memory_updates).toEqual([{ key: 'time', value: '12' }]);
    expect(decision.opportunity_updates).toEqual([]);
    expect(decision.media_observations).toEqual([]);
  });

  it('completa o objeto handoff ausente ou com tipo errado', () => {
    const semHandoff = validateSalesDecision(raw({ handoff: undefined }), context());
    expect(semHandoff.handoff).toEqual({
      requested: false,
      reason: null,
      reason_code: null,
    });

    const comTipoErrado = validateSalesDecision(
      raw({ handoff: { requested: 'não', reason: 42, reason_code: 7 } }),
      context(),
    );
    expect(comTipoErrado.handoff).toEqual({
      requested: false,
      reason: null,
      reason_code: null,
    });
  });

  it('preenche rótulos internos vazios sem tocar na fala ao cliente', () => {
    const decision = validateSalesDecision(
      raw({
        intent: '',
        commercial_stage: '   ',
        classification_reason: '',
        next_best_action: '',
      }),
      context(),
    );

    expect(decision.intent).toBe('ATENDIMENTO');
    expect(decision.commercial_stage).toBe('Em atendimento');
    expect(decision.classification_reason).toBe('Decisão do modelo sem justificativa.');
    expect(decision.next_best_action).toBe('Seguir a venda com o cliente.');
    expect(decision.reply_parts[0]).toContain('treinamento');
  });

  it('canoniza acento e caixa de uma Etapa permitida', () => {
    const decision = validateSalesDecision(raw({ contact_stage: 'orcamento enviado' }), context());

    expect(decision.contact_stage).toBe('Orçamento enviado');
    expect(contactStageForDecision(decision)).toBe('Orçamento enviado');
  });

  it('remove chasing_pending_subject que não é booleano e owner_summary de outro tipo', () => {
    const decision = validateSalesDecision(
      raw({ chasing_pending_subject: 'false', owner_summary: 42 }),
      context(),
    );

    expect(decision).not.toHaveProperty('chasing_pending_subject');
    expect(decision.owner_summary).toBeUndefined();
  });

  it('continua recusando a Etapa Comprou, que só o botão de pagamento grava', () => {
    expect(() => validateSalesDecision(raw({ contact_stage: 'Comprou' }), context())).toThrow(
      RejectedDecisionError,
    );
  });
});

describe('recusa do schema com caminho e código no log do worker', () => {
  it('leva os caminhos e códigos para a mensagem de sales_decision_rejected', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      let message = '';
      try {
        validateSalesDecision(raw({ proposed_action: 'COMPRAR' }), context());
      } catch (error) {
        if (!(error instanceof RejectedDecisionError)) throw error;
        message = error.message;
      }

      expect(message).toMatch(/SalesTurnDecision failed schema validation/);
      expect(message).toContain('proposed_action:');
      expect(message).not.toContain('COMPRAR');

      const line = String(warn.mock.calls[0]?.[0]);
      const logged = JSON.parse(line) as {
        event: string;
        issues: Array<{ path: string; code: string }>;
      };
      expect(logged.event).toBe('sales_decision_schema_rejected');
      expect(logged.issues).toContainEqual({
        path: 'proposed_action',
        code: expect.any(String),
      });
      expect(line).not.toContain('COMPRAR');
    } finally {
      warn.mockRestore();
    }
  });

  it('aponta reply_parts ausente quando a decisão não tem fala componível', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(() => validateSalesDecision(raw({ reply_parts: null }), context())).toThrow(
        /reply_parts:invalid_type/,
      );
      expect(warn.mock.calls.map((call) => String(call[0])).join('\n')).toContain(
        '"path":"reply_parts"',
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('mantém o schema estrito como fonte da verdade para campos obrigatórios', () => {
    const parsed = salesTurnDecisionSchema.safeParse(raw({ temperature: undefined }));
    expect(parsed.success).toBe(false);
  });
});
