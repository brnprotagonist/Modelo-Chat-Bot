import type { Pool, PoolClient, QueryResult } from 'pg';
import { describe, expect, it } from 'vitest';
import { createSalesStore, type ClaimedSalesJob } from '../src/sales.js';

type JobState = {
  generation: number;
  processingGeneration: number | null;
  decisionGeneration: number | null;
  claimToken: string | null;
  sendState: 'NONE' | 'SENDING' | 'SENT' | 'UNCERTAIN';
};

function result(rows: unknown[] = [], rowCount = rows.length): QueryResult {
  return { rows, rowCount } as QueryResult;
}

function fakePool(state: JobState): Pool {
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (
        sql === 'BEGIN' ||
        sql === 'COMMIT' ||
        sql === 'ROLLBACK' ||
        sql.includes("set_config('app.worker'") ||
        sql.includes("set_config('app.tenant_id'")
      ) {
        return result();
      }
      if (sql.includes('control_state') && sql.includes('app_reply_paused')) {
        return result([
          { operational_status: 'ACTIVE', control_state: 'AI_ACTIVE', app_reply_paused: false },
        ]);
      }
      if (sql.includes('SELECT operational_status FROM tenants')) {
        return result([{ operational_status: 'ACTIVE' }]);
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
});
