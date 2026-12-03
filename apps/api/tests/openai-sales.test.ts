import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { buildContextPack } from '../src/sales/context.js';
import { AiProviderUnavailableError } from '../src/sales/ai-provider-error.js';
import {
  createOpenAISalesDecider,
  salesDecisionSchemaForContext,
  salesInstructions,
} from '../src/sales/openai.js';

const baseDecision = {
  reply_parts: ['Me conta um pouco mais sobre o que você precisa'],
  intent: 'DISCOVERY',
  commercial_stage: 'DISCOVERY',
  contact_stage: 'Em atendimento' as const,
  temperature: 'MORNO' as const,
  signals: [],
  classification_reason: 'Cliente iniciou a conversa.',
  owner_summary:
    'Cliente iniciou a conversa.\nAinda não contou o que precisa.\nPróximo passo: entender a necessidade.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_status: 'SUFFICIENT' as const,
  missing_required_fields: [],
  next_best_action: 'Entender a necessidade.',
  proposed_action: 'REPLY_ONLY' as const,
  chasing_pending_subject: false,
  handoff: { requested: false, reason: null, reason_code: null },
  memory_updates: [],
  opportunity_updates: [],
};

describe('OpenAI sales decision schema', () => {
  it('does not retry a failed provider request', async () => {
    let calls = 0;
    const server = createServer((_request, response) => {
      calls++;
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'synthetic failure' } }));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing_test_port');
    try {
      const decide = createOpenAISalesDecider({
        apiKey: 'test-only',
        baseURL: `http://127.0.0.1:${address.port}/v1`,
        model: 'test-only',
      });
      await expect(
        decide(
          buildContextPack({
            tenant: { id: 'test', name: 'Test' },
            contact: { name: null },
            playbookVersion: 'test',
            playbookMarkdown: '# Test',
            approvedSources: [],
            opportunitySummary: null,
            recentMessages: [],
          }),
        ),
      ).rejects.toThrow();
      expect(calls).toBe(1);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });

  it('classifies provider budget and rate limit responses without retrying', async () => {
    const context = buildContextPack({
      tenant: { id: 'test', name: 'Test' },
      contact: { name: null },
      playbookVersion: 'test',
      playbookMarkdown: '# Test',
      approvedSources: [],
      opportunitySummary: null,
      recentMessages: [],
    });
    for (const [statusCode, kind] of [
      [402, 'BUDGET'],
      [429, 'RATE_LIMIT'],
    ] as const) {
      let calls = 0;
      const server = createServer((_request, response) => {
        calls++;
        response.writeHead(statusCode, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            error: {
              message:
                statusCode === 402
                  ? 'API key budget exceeded. Current spend: $3.00, limit: $3.00'
                  : 'Rate limit reached',
            },
          }),
        );
      });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('missing_test_port');
      try {
        const decide = createOpenAISalesDecider({
          apiKey: 'test-only',
          baseURL: `http://127.0.0.1:${address.port}/v1`,
          model: 'test-only',
        });
        const failure = await decide(context).catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(AiProviderUnavailableError);
        expect((failure as AiProviderUnavailableError).kind).toBe(kind);
        expect(calls).toBe(1);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        );
      }
    }
  });

  it('keeps the current human WhatsApp behavior in the direct one-call prompt', () => {
    expect(salesInstructions).toContain('prefira uma pergunta aberta');
    expect(salesInstructions).toContain('0 ou 1 emoji');
    expect(salesInstructions).toContain('saudação simples e calorosa');
    expect(salesInstructions).toContain('não force emoji em cancelamento');
    expect(salesInstructions).toContain('owner_summary');
    expect(salesInstructions).toContain('280 caracteres');
  });

  it('keeps a bounded structural reply schema while runtime enforces style', () => {
    const schema = salesDecisionSchemaForContext({
      playbook: { version: '0.1-demo' },
      approved_sources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
    });

    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['um', 'dois', 'três'],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['x'.repeat(161)],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['x'.repeat(601)],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: undefined,
        reply: 'Uma resposta longa em uma única string.',
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...baseDecision,
        reply_parts: ['   '],
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(false);
  });

  it('requires a bounded owner summary in the model output', () => {
    const schema = salesDecisionSchemaForContext({
      playbook: { version: '0.1-demo' },
      approved_sources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
    });

    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['playbook:0.1-demo'],
        owner_summary: 'a'.repeat(280),
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['playbook:0.1-demo'],
        owner_summary: 'a'.repeat(281),
      }).success,
    ).toBe(false);
    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['playbook:0.1-demo'],
        owner_summary: undefined,
      }).success,
    ).toBe(false);
  });

  it('only accepts knowledge source identifiers present in the current Context Pack', () => {
    const schema = salesDecisionSchemaForContext({
      playbook: { version: '0.1-demo' },
      approved_sources: ['docs/clients/pulso-demo/PLAYBOOK.md'],
    });

    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['playbook:0.1-demo'],
      }).success,
    ).toBe(true);
    expect(
      schema.safeParse({
        ...baseDecision,
        knowledge_sources_used: ['PLAYBOOK.md'],
      }).success,
    ).toBe(false);
  });
});

describe('direct usage belongs to the calling consultation', () => {
  it('keeps concurrent callbacks separate and preserves the existing evaluation usage hook', async () => {
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk) => {
        body += chunk;
      });
      request.on('end', () => {
        const input = JSON.parse(body);
        const context = JSON.parse(input.input[1].content);
        const first = context.tenant.id === 'one';
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            id: 'response-' + context.tenant.id,
            object: 'response',
            created_at: 1,
            status: 'completed',
            model: 'test-only',
            output: [
              {
                id: 'message-test',
                type: 'message',
                role: 'assistant',
                status: 'completed',
                content: [
                  {
                    type: 'output_text',
                    text: JSON.stringify({
                      ...baseDecision,
                      knowledge_sources_used: ['playbook:test'],
                    }),
                    annotations: [],
                  },
                ],
              },
            ],
            usage: {
              input_tokens: first ? 11 : 22,
              output_tokens: first ? 1 : 2,
              total_tokens: first ? 12 : 24,
            },
          }),
        );
      });
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('missing_test_port');
    const context = (id: string) =>
      buildContextPack({
        tenant: { id, name: 'Test' },
        contact: { name: null },
        playbookVersion: 'test',
        playbookMarkdown: '# Test',
        approvedSources: [],
        opportunitySummary: null,
        recentMessages: [],
      });
    const legacy: unknown[] = [],
      one: unknown[] = [],
      two: unknown[] = [];
    try {
      const decide = createOpenAISalesDecider({
        apiKey: 'test-only',
        baseURL: `http://127.0.0.1:${address.port}/v1`,
        model: 'test-only',
        onUsage: (usage) => legacy.push(usage),
      });
      const replies = await Promise.all([
        decide(context('one'), { onUsage: (usage) => one.push(usage) }),
        decide(context('two'), { onUsage: (usage) => two.push(usage) }),
      ]);
      expect(replies).toHaveLength(2);
      expect(one).toEqual([
        { inputTokens: 11, outputTokens: 1, costMicroUsd: null, providerCalls: 1 },
      ]);
      expect(two).toEqual([
        { inputTokens: 22, outputTokens: 2, costMicroUsd: null, providerCalls: 1 },
      ]);
      expect(legacy).toEqual(
        expect.arrayContaining([
          { inputTokens: 11, outputTokens: 1, totalTokens: 12 },
          { inputTokens: 22, outputTokens: 2, totalTokens: 24 },
        ]),
      );
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
    }
  });
});
