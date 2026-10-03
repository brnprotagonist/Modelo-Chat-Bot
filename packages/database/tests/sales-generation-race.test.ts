import type { Pool, PoolClient, QueryResult } from 'pg';
import { describe, expect, it } from 'vitest';
import { createSalesStore, type ClaimedSalesJob } from '../src/sales.js';

type JobState = {
  generation: number;
  processingGeneration: number | null;
  decisionGeneration: number | null;
  claimToken: string | null;
  sendState: 'NONE' | 'SENDING' | 'SENT' | 'UNCERTAIN';
  controlState?: 'AI_ACTIVE' | 'HUMAN_ACTIVE';
  anonymizedAt?: Date | null;
  effectQueries?: number;
};

function result(rows: unknown[] = [], rowCount = rows.length): QueryResult {
  return { rows, rowCount } as QueryResult;
}

function fakePool(state: JobState): Pool {
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (
        sql.includes('opportunities') ||
        sql.includes('actionable_pendencies') ||
        sql.includes('quote_requests')
      ) {
        state.effectQueries = (state.effectQueries ?? 0) + 1;
      }
      if (
        sql === 'BEGIN' ||
        sql === 'COMMIT' ||
        sql === 'ROLLBACK' ||
        sql.includes("set_config('app.worker'") ||
        sql.includes("set_config('app.tenant_id'")
      ) {
        return result();
      }
      if (sql.includes('SELECT operational_status FROM tenants')) {
        return result([{ operational_status: 'ACTIVE' }]);
      }
      if (sql.includes('contacts.anonymized_at')) {
        return result([
          {
            control_state: state.controlState ?? 'AI_ACTIVE',
            anonymized_at: state.anonymizedAt ?? null,
          },
        ]);
      }
      if (sql.includes('SELECT control_state FROM conversations')) {
        return result([{ control_state: state.controlState ?? 'AI_ACTIVE' }]);
      }
      if (sql.includes('FROM conversation_jobs') && sql.includes('FOR UPDATE')) {
        return result([
          {
            generation: String(state.generation),
            processing_generation:
              state.processingGeneration === null ? null : String(state.processingGeneration),
            decision_generation:
              state.decisionGeneration === null ? null : String(state.decisionGeneration),
            claim_token: state.claimToken,
          },
        ]);
      }
      if (sql.includes('SET decision = $3::jsonb')) {
        const generation = Number(params[1]);
        const claimToken = String(params[3]);
        const currentGenerationRequired = sql.includes('AND generation = $2');
        const matches =
          state.processingGeneration === generation &&
          state.claimToken === claimToken &&
          (!currentGenerationRequired || state.generation === generation);
        if (matches) {
          state.decisionGeneration = generation;
          state.sendState = 'NONE';
        }
        return result([], matches ? 1 : 0);
      }
      if (sql.includes("SET send_state = 'SENDING'")) {
        const generation = Number(params[1]);
        const claimToken = String(params[2]);
        const currentGenerationRequired = sql.includes('AND generation = $2');
        const matches =
          state.processingGeneration === generation &&
          state.decisionGeneration === generation &&
          state.claimToken === claimToken &&
          state.sendState === 'NONE' &&
          (!currentGenerationRequired || state.generation === generation);
        if (matches) state.sendState = 'SENDING';
        return result([], matches ? 1 : 0);
      }
      if (sql.includes('SET processing_generation = NULL') && sql.includes('generation > $2')) {
        const generation = Number(params[1]);
        const claimToken = String(params[2]);
        const matches =
          state.generation > generation &&
          state.processingGeneration === generation &&
          state.claimToken === claimToken;
        if (matches) {
          state.processingGeneration = null;
          state.claimToken = null;
        }
        return result([], matches ? 1 : 0);
      }
      throw new Error(`Unexpected SQL in fake pool: ${sql}`);
    },
    release() {},
  } as unknown as PoolClient;
  return { connect: async () => client } as unknown as Pool;
}

function claimedJob(): ClaimedSalesJob {
  return {
    id: 'job-1',
    tenantId: '11111111-1111-4111-8111-111111111111',
    conversationId: '22222222-2222-4222-8222-222222222222',
    phoneNumberId: 'phone-1',
    latestExternalMessageId: 'wamid.old',
    generation: 1,
    claimToken: 'claim-1',
    decision: null,
    decisionGeneration: null,
    sendState: 'NONE',
    sentReplyParts: 0,
  };
}

describe('sales generation race guards', () => {
  it('rejects a generated decision when a newer inbound generation already exists', async () => {
    const state: JobState = {
      generation: 2,
      processingGeneration: 1,
      decisionGeneration: null,
      claimToken: 'claim-1',
      sendState: 'NONE',
    };
    const sales = createSalesStore(fakePool(state));

    expect(await sales.saveSalesDecision(claimedJob(), { reply_parts: ['stale'] })).toBe(false);
    expect(state.processingGeneration).toBeNull();
    expect(state.decisionGeneration).toBeNull();
  });

  it('blocks send when a newer inbound generation arrives after the decision was saved', async () => {
    const state: JobState = {
      generation: 2,
      processingGeneration: 1,
      decisionGeneration: 1,
      claimToken: 'claim-1',
      sendState: 'NONE',
    };
    const sales = createSalesStore(fakePool(state));

    expect(await sales.beginSalesSend(claimedJob())).toBe(false);
    expect(state.processingGeneration).toBeNull();
    expect(state.sendState).toBe('NONE');
  });

  it('does not apply opportunity, pendency, or quote effects after a newer generation wins', async () => {
    const state: JobState = {
      generation: 2,
      processingGeneration: 1,
      decisionGeneration: 1,
      claimToken: 'claim-1',
      sendState: 'NONE',
      effectQueries: 0,
    };
    const sales = createSalesStore(fakePool(state));

    const applied = await sales.applySalesDecisionEffects(claimedJob(), {
      qualification: {
        commercialStage: 'DISCOVERY',
        temperature: 'MORNO',
        signals: ['cliente pediu orçamento'],
        classificationReason: 'Teste de geração vencida',
        nextBestAction: 'Solicitar orçamento',
        proposedAction: 'REQUEST_QUOTE',
        objection: null,
        factsLearned: [{ key: 'item', value: 'sofá' }],
        memoryUpdates: [],
        opportunityUpdates: [],
      },
      pendency: {
        kind: 'CRITICAL_BLOCK',
        dedupeKey: 'knowledge:22222222-2222-4222-8222-222222222222',
        reasonCode: 'KNOWLEDGE_GAP',
      },
      createQuoteRequest: true,
    });

    expect(applied).toBe(false);
    expect(state.effectQueries).toBe(0);
    expect(state.processingGeneration).toBeNull();
    expect(state.claimToken).toBeNull();
  });

  it('does not apply commercial effects after takeover wins the interleaving', async () => {
    const state: JobState = {
      generation: 1,
      processingGeneration: 1,
      decisionGeneration: 1,
      claimToken: 'claim-1',
      sendState: 'NONE',
      controlState: 'HUMAN_ACTIVE',
      effectQueries: 0,
    };
    const sales = createSalesStore(fakePool(state));

    const applied = await sales.applySalesDecisionEffects(claimedJob(), {
      qualification: {
        commercialStage: 'HANDOFF',
        temperature: 'MORNO',
        signals: ['cliente pediu humano'],
        classificationReason: 'Teste de takeover',
        nextBestAction: 'Aguardar humano',
        proposedAction: 'HANDOFF',
        objection: null,
        factsLearned: [],
        memoryUpdates: [],
        opportunityUpdates: [],
      },
      pendency: {
        kind: 'HUMAN_REQUEST',
        dedupeKey: claimedJob().conversationId,
        reasonCode: 'HUMAN_REQUESTED',
      },
      createQuoteRequest: false,
    });

    expect(applied).toBe(false);
    expect(state.effectQueries).toBe(0);
  });

  it('does not apply commercial effects after privacy deletion wins the interleaving', async () => {
    const state: JobState = {
      generation: 1,
      processingGeneration: 1,
      decisionGeneration: 1,
      claimToken: 'claim-1',
      sendState: 'NONE',
      controlState: 'AI_ACTIVE',
      anonymizedAt: new Date(),
      effectQueries: 0,
    };
    const sales = createSalesStore(fakePool(state));

    const applied = await sales.applySalesDecisionEffects(claimedJob(), {
      qualification: {
        commercialStage: 'DISCOVERY',
        temperature: 'MORNO',
        signals: ['mensagem anterior'],
        classificationReason: 'Teste de exclusão',
        nextBestAction: 'Responder',
        proposedAction: 'REPLY_ONLY',
        objection: null,
        factsLearned: [],
        memoryUpdates: [],
        opportunityUpdates: [],
      },
      createQuoteRequest: false,
    });

    expect(applied).toBe(false);
    expect(state.effectQueries).toBe(0);
  });
});
