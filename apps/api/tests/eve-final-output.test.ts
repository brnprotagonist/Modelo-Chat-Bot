import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ContextPack } from '../src/sales/contracts.js';
import { RejectedDecisionError, validateSalesDecision } from '../src/sales/decision.js';
import { createEveSalesDecider, SalesTurnCapReachedError } from '../src/sales/eve.js';
import { salesDecisionOutputSchemaForEve } from '../src/sales/openai.js';

/**
 * Bateria do pet shop de 22/12/2026: 2 de 360 turnos do deepseek-v4.1-flash-1214
 * terminaram com "Eve turn parked on the session token or cost cap", com 845 e
 * 976 tokens de saída, enquanto uma decisão de 4.652 tokens foi entregue. A Eve
 * valida o `final_output` com `z.fromJSONSchema` (eve/dist/src/tools/schema.js) e,
 * na recusa, pede uma segunda chamada que a sessão nega.
 */
const REPLY = 'Eu que agradeço, Fernanda!';

const context: ContextPack = {
  tenant: { id: 'tenant-petshop', name: 'Patinhas Pet Shop' },
  contact: { name: 'Fernanda', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
  motor_rules: [],
  playbook: { version: '1.0', runtime_content: 'Banho e tosa.' },
  contact_memory: [],
  approved_sources: [],
  opportunity_summary: null,
  session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
  entry_route: null,
  recent_messages: [
    {
      direction: 'INBOUND',
      body: 'ótimo, obrigada!!',
      sent_at: '2026-12-22T21:35:00.000Z',
      interaction: null,
      media: null,
    },
  ],
  missing_required_fields: [],
  quote_state: null,
  payment: { pix: null },
  handoff_state: 'AI_ACTIVE',
};

const eveSchema = z.fromJSONSchema(salesDecisionOutputSchemaForEve(context) as never) as z.ZodType;

function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    reply_parts: [REPLY],
    intent: 'ATENDIMENTO',
    commercial_stage: 'Em atendimento',
    contact_stage: 'Em atendimento',
    temperature: 'MORNO',
    signals: [],
    classification_reason: 'Cliente agradeceu.',
    owner_summary: 'Cliente agradeceu.',
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Aguardar o cliente.',
    proposed_action: 'REPLY_ONLY',
    chasing_pending_subject: false,
    out_of_scope: false,
    quote_request: null,
    handoff: { requested: false, reason: null, reason_code: null },
    agendaAction: null,
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

function without(key: string): Record<string, unknown> {
  const decision = raw();
  delete decision[key];
  return decision;
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('um campo fora do formato não estaciona o turno na Eve', () => {
  it.each<[string, Record<string, unknown>]>([
    ['decisão no formato', raw()],
    ['sem chasing_pending_subject', without('chasing_pending_subject')],
    ['contact_stage nulo', raw({ contact_stage: null })],
    ['temperatura fora da lista', raw({ temperature: 'MORNA' })],
    ['temperatura nula', raw({ temperature: null })],
    [
      'motivo de Handoff fora da lista',
      raw({ handoff: { requested: false, reason: null, reason_code: 'NONE' } }),
    ],
    ['Handoff sem motivo', raw({ handoff: { requested: false } })],
    ['Handoff nulo', raw({ handoff: null })],
    ['fatos como texto', raw({ facts_learned: ['cliente Fernanda'] })],
    ['memória com número', raw({ memory_updates: [{ key: 'pets', value: 2 }] })],
    ['lista nula', raw({ signals: null })],
    ['próxima ação nula', raw({ next_best_action: null })],
    ['resumo nulo', raw({ owner_summary: null })],
    ['pedido de orçamento vazio', raw({ quote_request: {} })],
  ])('%s', (_, decision) => {
    expect(eveSchema.safeParse(decision).success).toBe(true);
    expect(validateSalesDecision(decision, context).reply_parts).toEqual([REPLY]);
  });

  it.each([
    ['proposed_action', 'ANSWER'],
    ['knowledge_status', 'UNKNOWN'],
    ['contact_stage', 'Comprou'],
  ])('%s fora da lista passa na Eve e o backend recusa com o campo no motivo', (key, value) => {
    const decision = raw({ [key]: value });
    expect(eveSchema.safeParse(decision).success).toBe(true);
    expect(() => validateSalesDecision(decision, context)).toThrow(RejectedDecisionError);
    expect(() => validateSalesDecision(decision, context)).toThrow(`${key}:invalid_value`);
  });
});

describe('motivo de um turno estacionado', () => {
  const limitRequest = { kind: 'session-limit', requestId: 'limit:input:6659' };

  async function failure(events: unknown[]): Promise<Error> {
    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: {
        sessions: {
          create: async () => ({
            session: { reset: async () => undefined },
            response: {
              result: async () => ({
                status: 'waiting' as const,
                data: undefined,
                inputRequests: [limitRequest],
                events,
              }),
            },
          }),
        },
      },
    });
    return decide(context).then(
      () => new Error('o turno devolveu uma decisão'),
      (error: Error) => error,
    );
  }

  it('diz que o final_output era inválido quando o modelo já o tinha chamado', async () => {
    const error = await failure([
      {
        type: 'step.completed',
        data: {
          turnId: 'turn_0',
          stepIndex: 0,
          finishReason: 'tool-calls',
          usage: { inputTokens: 6659, outputTokens: 976, costUsd: 0.00126 },
        },
      },
      { type: 'step.started', data: { turnId: 'turn_0', stepIndex: 1 } },
      { type: 'input.requested', data: { turnId: 'turn_0', requests: [limitRequest] } },
    ]);
    expect(error).toBeInstanceOf(SalesTurnCapReachedError);
    expect(error.message).toBe(
      'Eve discarded an invalid final_output and parked before a second model call',
    );
  });

  it('mantém o motivo do teto quando nenhuma chamada terminou', async () => {
    const error = await failure([
      { type: 'input.requested', data: { turnId: 'turn_0', requests: [limitRequest] } },
    ]);
    expect(error).toBeInstanceOf(SalesTurnCapReachedError);
    expect(error.message).toBe('Eve turn parked on the session token or cost cap');
  });
});
