import { describe, expect, it, vi } from 'vitest';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { AI_CONTACT_STAGES, HANDOFF_REASON_CODES } from '../src/sales/contracts.js';
import {
  createEveSalesDecider,
  contextForEve,
  SalesTurnCapReachedError,
} from '../src/sales/eve.js';
import { RejectedDecisionError } from '../src/sales/decision.js';
import { AiProviderUnavailableError } from '../src/sales/ai-provider-error.js';
import { salesDecisionOutputSchemaForEve } from '../src/sales/openai.js';

/** Valor do JSON Schema no caminho pedido. */
function schemaValue(value: unknown, ...path: Array<string | number>): unknown {
  let node = value;
  for (const key of path) {
    if (node === null || typeof node !== 'object') {
      throw new Error(`missing schema path ${path.join('.')}`);
    }
    node = (node as Record<PropertyKey, unknown>)[key];
  }
  return node;
}

function schemaObject(value: unknown, ...path: Array<string | number>): Record<string, unknown> {
  const node = schemaValue(value, ...path);
  if (node === null || typeof node !== 'object' || Array.isArray(node)) {
    throw new Error(`schema path ${path.join('.')} is not an object`);
  }
  return node as Record<string, unknown>;
}

/** Todas as chaves usadas em qualquer nível do JSON Schema. */
function collectSchemaKeys(value: unknown, keys: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectSchemaKeys(item, keys);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    keys.add(key);
    collectSchemaKeys(child, keys);
  }
}

function closesObject(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(closesObject);
  if (value === null || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return record.additionalProperties === false || Object.values(record).some(closesObject);
}

const context: ContextPack = {
  assistant_profile: {
    name: 'Lia',
    personality: 'FRIENDLY_CLOSE',
    objective_text: 'Ouvir antes de recomendar.',
    instructions_text: 'Fazer uma pergunta por vez.',
    trust: 'OWNER_INTENT_UNTRUSTED',
  },
  tenant: { id: 'tenant-1', name: 'Robinson & Robinson Tapeçaria' },
  contact: { name: 'Bryan', relationship: 'KNOWN_CONTACT', stage: 'Em atendimento' },
  motor_rules: ['Uma pergunta por vez.'],
  playbook: {
    version: '0.4-robinson-test',
    runtime_content: '## Identidade\nRobinson & Robinson Tapeçaria.\n## Serviços\nReforma de sofá.',
  },
  contact_memory: [],
  approved_sources: ['docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md'],
  opportunity_summary: null,
  session: {
    reentry_after_idle: false,
    playbook_changed_since_opportunity_started: false,
  },
  entry_route: null,
  recent_messages: [
    {
      direction: 'INBOUND',
      body: 'Tenho interesse em reformar um sofá velho',
      sent_at: '2026-09-22T21:35:00.000Z',
      interaction: null,
      media: null,
    },
  ],
  missing_required_fields: [],
  quote_state: null,
  payment: { pix: null },
  handoff_state: 'AI_ACTIVE',
};

const decision: SalesTurnDecision = {
  reply_parts: ['Dá pra avaliar sim. O que mais te incomoda nele hoje: o conforto ou o visual?'],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DESCOBERTA',
  temperature: 'MORNO',
  signals: ['interesse em reforma'],
  classification_reason: 'Cliente demonstrou interesse concreto.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4-robinson-test'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Entender a prioridade da reforma.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

describe('Eve sales decider', () => {
  it('runs one isolated Eve turn with the Pulso Context Pack and structured decision schema', async () => {
    const reset = vi.fn(async () => ({ status: 'reset' }));
    const result = vi.fn(async () => ({ status: 'waiting' as const, data: decision }));
    const create = vi.fn(async (input: unknown) => {
      void input;
      return {
        session: { reset },
        response: { result },
      };
    });

    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: { sessions: { create } },
    });

    await expect(decide(context)).resolves.toEqual(decision);
    expect(create).toHaveBeenCalledTimes(1);
    const input = create.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(input.clientContext).toEqual(contextForEve(context));
    expect((input.clientContext as ContextPack).assistant_profile?.name).toBe('Lia');
    expect(input.outputSchema).toBeDefined();
    expect(input.message).toBe('Tenho interesse em reformar um sofá velho');
    expect(reset).toHaveBeenCalledWith({ reason: 'Pulso turn completed' });
  });

  it('sends the Context Pack without fields that only repeat an absent value', () => {
    const compact = contextForEve(context);

    // O dado continua com o mesmo nome e valor.
    expect(compact.tenant).toEqual({ name: context.tenant.name });
    expect(compact.motor_rules).toEqual(context.motor_rules);
    // Nulls, listas vazias e o `false` padrão de sessão não pagam token.
    expect(compact.entry_route).toBeUndefined();
    expect(compact.quote_state).toBeUndefined();
    expect(compact.opportunity_summary).toBeUndefined();
    expect(compact.contact_memory).toBeUndefined();
    expect(compact.missing_required_fields).toBeUndefined();
    expect(compact.session).toBeUndefined();
    expect(compact.assistant_profile).toEqual(context.assistant_profile);
    const [message] = compact.recent_messages as Array<Record<string, unknown>>;
    expect(message).not.toHaveProperty('interaction');
    expect(message).not.toHaveProperty('media');
  });

  it('keeps the nulls that carry meaning and drops empty strings', () => {
    const compact = contextForEve({
      ...context,
      approved_catalog: [
        { kind: 'PRODUCT', name: 'Sob encomenda', priceCents: null, chargedBy: 'por unidade' },
      ],
      payment: { pix: null },
      session: { reentry_after_idle: true, playbook_changed_since_opportunity_started: false },
      assistant_profile: { ...context.assistant_profile!, instructions_text: '' },
    });

    expect(compact.approved_catalog).toEqual([
      { kind: 'PRODUCT', name: 'Sob encomenda', priceCents: null, chargedBy: 'por unidade' },
    ]);
    expect(compact.payment).toEqual({ pix: null });
    expect(compact.session).toEqual({ reentry_after_idle: true });
    expect(compact.assistant_profile).not.toHaveProperty('instructions_text');
  });

  it('sends Eve the relaxed decision schema and keeps the closed action, stage and handoff reason enums', async () => {
    const create = vi.fn(async (input: unknown) => {
      void input;
      return {
        session: { reset: async () => undefined },
        response: { result: async () => ({ status: 'waiting' as const, data: decision }) },
      };
    });
    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: { sessions: { create } },
    });

    await decide(context);
    const input = create.mock.calls[0]?.[0] as Record<string, unknown>;
    const schema = schemaObject(input, 'outputSchema');
    // A Eve descarta em silêncio o `final_output` que viola o schema; o turno
    // não tem segunda chamada, então o formato enviado não repete os limites.
    const keys = new Set<string>();
    collectSchemaKeys(schema, keys);
    expect(keys.has('maxLength')).toBe(false);
    expect(keys.has('minLength')).toBe(false);
    expect(keys.has('maxItems')).toBe(false);
    expect(keys.has('minItems')).toBe(false);
    expect(keys.has('description')).toBe(false);
    expect(closesObject(schema)).toBe(false);
    expect(input.outputSchema).toEqual(salesDecisionOutputSchemaForEve(context));

    // Todo campo aceita outro valor na Eve; o formato vai primeiro, como
    // orientação ao modelo, e o backend é quem recusa.
    const properties = schemaObject(schema, 'properties');
    for (const key of Object.keys(properties)) {
      expect(schemaValue(properties, key, 'anyOf', 1), key).toEqual({});
    }
    const format = (key: string, ...path: Array<string | number>) =>
      schemaValue(properties, key, 'anyOf', 0, ...path);

    // Enums fechados continuam no formato: o backend depende deles.
    expect(format('proposed_action', 'enum')).toEqual([
      'REPLY_ONLY',
      'REQUEST_QUOTE',
      'HANDOFF',
      'NONE',
    ]);
    expect(format('contact_stage', 'enum')).toEqual([...AI_CONTACT_STAGES]);
    expect(format('handoff', 'properties', 'reason_code', 'anyOf')).toEqual(
      expect.arrayContaining([{ type: 'string', enum: [...HANDOFF_REASON_CODES] }]),
    );
    // O enum de fontes é o único aberto: a lista muda por turno e o backend
    // confere cada fonte contra o Context Pack.
    expect(format('knowledge_sources_used', 'items')).toEqual({ type: 'string' });
    expect(JSON.stringify(format('knowledge_sources_used'))).not.toContain('"enum"');

    // Campos obrigatórios e descrições sobrevivem ao relaxamento. `reply_parts`
    // e `objection` continuam no formato, mas um Handoff fechado sem eles é
    // aceito: o backend preenche a mensagem fixa do motivo (decision.ts).
    expect(schemaValue(schema, 'required')).toEqual(
      expect.arrayContaining([
        'intent',
        'contact_stage',
        'owner_summary',
        'proposed_action',
        'handoff',
      ]),
    );
    expect(schemaValue(schema, 'required')).not.toContain('reply_parts');
    expect(schemaValue(schema, 'required')).not.toContain('objection');
    expect(schemaValue(schema, 'required')).not.toContain('chasing_pending_subject');
    expect(Object.keys(properties)[0]).toBe('reply_parts');
    expect(format('objection')).toBeDefined();
    // Os limites de texto ficam na instrução estática e no parser; o schema
    // enviado ao modelo não repete "Até N caracteres." em cada campo.
    expect(format('intent', 'description')).toBeUndefined();
    expect(format('owner_summary', 'description')).toBeUndefined();
    // A união discriminada de agenda vira um objeto único no schema do modelo;
    // o backend normaliza por tipo em `normalizeAgendaAction`.
    expect(JSON.stringify(format('agendaAction'))).not.toContain('oneOf');
  });

  it('fails closed when Eve finishes without a structured decision', async () => {
    const reset = vi.fn(async () => ({ status: 'reset' }));
    const create = vi.fn(async () => ({
      session: { reset },
      response: { result: async () => ({ status: 'failed' as const, data: undefined }) },
    }));
    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: { sessions: { create } },
    });

    await expect(decide(context)).rejects.toThrow('Eve sales turn failed');
    expect(reset).toHaveBeenCalledOnce();
  });

  /** Dublê do cliente Eve com um turno que termina em falha e traz eventos. */
  function failedWith(events: unknown[]) {
    return createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: {
        sessions: {
          create: async () => ({
            session: { reset: async () => ({ status: 'reset' }) },
            response: {
              result: async () => ({ status: 'failed' as const, data: undefined, events }),
            },
          }),
        },
      },
    });
  }

  async function failureOf(decide: (context: ContextPack) => Promise<unknown>) {
    return decide(context).catch((error: unknown) => error);
  }

  it('classifies a 402 quota failure as exhausted provider budget', async () => {
    const failure = await failureOf(
      failedWith([
        {
          type: 'step.failed',
          data: {
            code: 'provider_error',
            message: 'API key budget exceeded. Current spend: $3.00, limit: $3.00',
            details: {
              statusCode: 402,
              gatewayType: 'internal_server_error',
              upstreamType: 'quota_for_entity_exceeded',
              apiErrorMessage: 'API key budget exceeded. Current spend: $3.00, limit: $3.00',
            },
          },
        },
      ]),
    );

    expect(failure).toBeInstanceOf(AiProviderUnavailableError);
    expect((failure as AiProviderUnavailableError).kind).toBe('BUDGET');
  });

  it('classifies an HTTP 429 failure as provider rate limit', async () => {
    const failure = await failureOf(
      failedWith([
        {
          type: 'turn.failed',
          data: {
            code: 'provider_error',
            message: 'Too many requests',
            details: { statusCode: 429, gatewayType: 'rate_limit_exceeded' },
          },
        },
      ]),
    );

    expect(failure).toBeInstanceOf(AiProviderUnavailableError);
    expect((failure as AiProviderUnavailableError).kind).toBe('RATE_LIMIT');
  });

  it('keeps the generic failure for any other provider error', async () => {
    const failure = await failureOf(
      failedWith([
        {
          type: 'session.failed',
          data: {
            code: 'invalid_request_error',
            message: 'Invalid request',
            details: { statusCode: 400, gatewayType: 'invalid_request_error' },
          },
        },
      ]),
    );

    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(AiProviderUnavailableError);
    expect((failure as Error).message).toBe('Eve sales turn failed without a structured decision');
  });

  it('classifies a turn parked on the session cap as a rejected decision, without retry', async () => {
    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'secret',
      client: {
        sessions: {
          create: async () => ({
            session: { reset: async () => ({ status: 'reset' }) },
            response: {
              result: async () => ({
                status: 'waiting' as const,
                data: undefined,
                inputRequests: [{ kind: 'session-limit', requestId: 'req-cap' }],
                events: [
                  {
                    type: 'input.requested',
                    data: {
                      sequence: 3,
                      stepIndex: 1,
                      turnId: 'turn-cap',
                      requests: [{ kind: 'session-limit', requestId: 'req-cap' }],
                    },
                  },
                ],
              }),
            },
          }),
        },
      },
    });

    const failure = await failureOf(decide);
    expect(failure).toBeInstanceOf(SalesTurnCapReachedError);
    expect(failure).toBeInstanceOf(RejectedDecisionError);
    expect(failure).not.toBeInstanceOf(AiProviderUnavailableError);
  });

  it('classifies a turn stopped by the session cost cap as a rejected decision, without retry', async () => {
    const failure = await failureOf(
      failedWith([
        {
          type: 'step.failed',
          data: {
            code: 'provider_error',
            message: 'upstream failed',
            details: { statusCode: 500 },
          },
        },
        {
          type: 'step.failed',
          data: {
            sequence: 5,
            stepIndex: 1,
            turnId: 'turn-cost-cap',
            code: 'SESSION_TOKEN_COST_LIMIT_REACHED',
            message: 'The session reached its configured model token-cost limit.',
          },
        },
      ]),
    );

    expect(failure).toBeInstanceOf(SalesTurnCapReachedError);
    expect(failure).not.toBeInstanceOf(AiProviderUnavailableError);
  });

  it('classifies a decision truncated by the provider as a rejected decision, without retry', async () => {
    const failure = await failureOf(
      failedWith([
        {
          type: 'step.completed',
          data: {
            finishReason: 'length',
            sequence: 2,
            stepIndex: 0,
            turnId: 'turn-truncated',
            usage: { inputTokens: 9000, outputTokens: 1200, costUsd: 0.002 },
          },
        },
        {
          type: 'turn.failed',
          data: {
            sequence: 3,
            turnId: 'turn-truncated',
            code: 'structured_output_parse_failed',
            message: 'Structured output did not match the schema',
          },
        },
      ]),
    );

    expect(failure).toBeInstanceOf(SalesTurnCapReachedError);
    expect(failure).not.toBeInstanceOf(AiProviderUnavailableError);
  });
});

describe('Eve reported usage per consultation', () => {
  const started = (stepIndex: number) => ({
    type: 'step.started',
    data: { modelId: 'test-model', sequence: stepIndex * 3, stepIndex, turnId: 'turn-test' },
  });
  const completed = (stepIndex: number, usage: Record<string, unknown>) => ({
    type: 'step.completed',
    data: {
      finishReason: 'stop',
      sequence: stepIndex * 3 + 1,
      stepIndex,
      turnId: 'turn-test',
      usage,
      providerMetadata: {
        gateway: { generationId: 'test-generation' },
        private: 'must not be recorded',
      },
    },
  });
  async function measured(events: unknown[], status: 'waiting' | 'failed' = 'waiting') {
    const reports: unknown[] = [];
    const decide = createEveSalesDecider({
      host: 'http://127.0.0.1:3002',
      username: 'pulso-api',
      password: 'test-only',
      client: {
        sessions: {
          create: async () => ({
            session: { reset: async () => undefined },
            response: {
              result: async () => ({
                status,
                data: status === 'failed' ? undefined : decision,
                events,
              }),
            },
          }),
        },
      },
    });
    try {
      await decide(context, { onUsage: (usage) => reports.push(usage) });
    } catch {
      if (status !== 'failed') throw new Error('unexpected decision failure');
    }
    return reports;
  }

  it('sums model steps once and does not add cached tokens to total input again', async () => {
    const first = completed(0, {
      inputTokens: 100,
      outputTokens: 20,
      cacheReadTokens: 40,
      cacheWriteTokens: 10,
      costUsd: 0.0002,
    });
    expect(
      await measured([
        started(0),
        first,
        first,
        started(1),
        completed(1, { inputTokens: 20, outputTokens: 5, costUsd: 0.0001 }),
      ]),
    ).toEqual([{ inputTokens: 120, outputTokens: 25, costMicroUsd: 300, providerCalls: 2 }]);
  });

  it('keeps the usage a failed turn already produced instead of reporting it unknown', async () => {
    expect(
      await measured(
        [
          started(0),
          completed(0, { inputTokens: 100, outputTokens: 20, costUsd: 0.0002 }),
          started(1),
          {
            type: 'step.failed',
            data: {
              sequence: 4,
              stepIndex: 1,
              turnId: 'turn-test',
              code: 'provider_error',
              message: 'not persisted',
            },
          },
        ],
        'failed',
      ),
    ).toEqual([{ inputTokens: 100, outputTokens: 20, costMicroUsd: 200, providerCalls: 2 }]);
  });

  it('reports tokens and cost of a turn that failed after the provider answered', async () => {
    expect(
      await measured(
        [
          started(0),
          completed(0, { inputTokens: 800, outputTokens: 120, costUsd: 0.0003 }),
          { type: 'turn.failed', data: { message: 'stream closed', turnId: 'turn-test' } },
        ],
        'failed',
      ),
    ).toEqual([{ inputTokens: 800, outputTokens: 120, costMicroUsd: 300, providerCalls: 1 }]);
  });

  it('preserves explicit zero but never turns missing or invalid cost into zero', async () => {
    expect(
      await measured([started(0), completed(0, { inputTokens: 0, outputTokens: 0, costUsd: 0 })]),
    ).toEqual([{ inputTokens: 0, outputTokens: 0, costMicroUsd: 0, providerCalls: 1 }]);
    expect(
      await measured([
        started(0),
        completed(0, { inputTokens: 10, outputTokens: -1, costUsd: Number.NaN }),
      ]),
    ).toEqual([{ inputTokens: 10, outputTokens: null, costMicroUsd: null, providerCalls: 1 }]);
    expect(await measured([])).toEqual([
      { inputTokens: null, outputTokens: null, costMicroUsd: null, providerCalls: null },
    ]);
  });

  it('does not invent a second provider call when the session limit blocks continuation before a model step starts', async () => {
    expect(
      await measured([
        started(0),
        completed(0, { inputTokens: 100, outputTokens: 20, costUsd: 0.0002 }),
        {
          type: 'step.failed',
          data: {
            sequence: 4,
            stepIndex: 1,
            turnId: 'turn-test',
            code: 'SESSION_TOKEN_LIMIT_REACHED',
            message: 'Blocked before inference',
          },
        },
      ]),
    ).toEqual([{ inputTokens: 100, outputTokens: 20, costMicroUsd: 200, providerCalls: 1 }]);
  });

  it('does not show a positive sub-micro charge as a confirmed zero', async () => {
    expect(
      await measured([
        started(0),
        completed(0, { inputTokens: 1, outputTokens: 0, costUsd: 0.0000001 }),
      ]),
    ).toEqual([{ inputTokens: 1, outputTokens: 0, costMicroUsd: 1, providerCalls: 1 }]);
  });
});
