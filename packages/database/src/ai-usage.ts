import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { ActorScope } from './principal.js';
import { readMembershipAccess, type TenantTransaction } from './tenant-transaction.js';

export type AiCallSource =
  | 'SALES'
  | 'SIMULATION'
  | 'CONFIGURATOR_TEXT'
  | 'CONFIGURATOR_AUDIO'
  | 'MEDIA_TRANSCRIPTION'
  | 'MEDIA_INTERPRETATION';
export type AiUsageMeasurement = {
  inputTokens: number | null;
  outputTokens: number | null;
  costMicroUsd: number | null;
  providerCalls: number | null;
};

const sources: readonly string[] = [
  'SALES',
  'SIMULATION',
  'CONFIGURATOR_TEXT',
  'CONFIGURATOR_AUDIO',
  'MEDIA_TRANSCRIPTION',
  'MEDIA_INTERPRETATION',
];
const activeCalls =
  "(status<>'CANCELLED' AND (status<>'RESERVED' OR lease_until>clock_timestamp()))";
const utcMonth = "date_trunc('month',transaction_timestamp() AT TIME ZONE 'UTC')::date";
const validNumber = (n: number | null) => n === null || (Number.isSafeInteger(n) && n >= 0);
const sum = (value: string | null) =>
  value === null || !Number.isSafeInteger(Number(value)) ? null : Number(value);

export function createAiUsageStore(transactions: TenantTransaction) {
  async function lock(c: PoolClient, tenantId: string) {
    await c.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('ai_usage:' || $1::uuid::text,0))",
      [tenantId],
    );
  }

  async function initialize(c: PoolClient, tenantId: string) {
    await c.query('INSERT INTO ai_usage_policies(tenant_id) VALUES ($1) ON CONFLICT DO NOTHING', [
      tenantId,
    ]);
  }

  async function access(c: PoolClient, subject: string, tenantId: string, scope: ActorScope) {
    const membership = await readMembershipAccess(c, { authSubject: subject, tenantId, scope });
    if (!membership?.tenantActive) return null;
    return { canEdit: scope === 'TENANT' && membership.role === 'OWNER' };
  }

  type CallInput = { tenantId: string; source: AiCallSource; model: string };

  function validateCall(input: CallInput) {
    if (!sources.includes(input.source) || !input.model.trim() || input.model.length > 200)
      throw new Error('ai_usage_invalid');
  }

  /**
   * Under the tenant lock, one statement checks the tenant, creates the default
   * policy, expires stale reservations, checks the quota and reserves. The lock
   * runs first, in its own statement, so the quota count sees every call
   * committed while this transaction waited for it.
   */
  async function reserve(c: PoolClient, input: CallInput) {
    await lock(c, input.tenantId);
    const id = randomUUID();
    const result = await c.query<{ active: boolean; reserved: boolean }>(
      `WITH tenant AS (
         SELECT id FROM tenants WHERE id=$1 AND operational_status='ACTIVE'
       ), created_policy AS (
         INSERT INTO ai_usage_policies(tenant_id) SELECT id FROM tenant
         ON CONFLICT DO NOTHING
         RETURNING monthly_call_limit
       ), expired AS (
         UPDATE ai_usage_calls SET status='CANCELLED',finished_at=clock_timestamp()
         WHERE tenant_id=$1 AND status='RESERVED' AND lease_until<=clock_timestamp()
           AND EXISTS (SELECT 1 FROM tenant)
       ), quota AS (
         SELECT (SELECT monthly_call_limit FROM ai_usage_policies WHERE tenant_id=$1
                 UNION ALL SELECT monthly_call_limit FROM created_policy
                 LIMIT 1) AS monthly_call_limit,
                (SELECT count(*) FROM ai_usage_calls
                 WHERE tenant_id=$1 AND period_start=${utcMonth} AND ${activeCalls}) AS used
       ), reserved AS (
         INSERT INTO ai_usage_calls(id,tenant_id,period_start,source,model)
         SELECT $2,tenant.id,${utcMonth},$3,$4 FROM tenant, quota
         WHERE quota.monthly_call_limit IS NULL OR quota.used < quota.monthly_call_limit
         RETURNING id
       )
       SELECT EXISTS (SELECT 1 FROM tenant) AS active, EXISTS (SELECT 1 FROM reserved) AS reserved`,
      [input.tenantId, id, input.source, input.model],
    );
    const row = result.rows[0]!;
    if (!row.active) return { status: 'inactive' as const };
    if (!row.reserved) return { status: 'limit' as const };
    return { status: 'reserved' as const, id };
  }

  return {
    async reserveAiCall(input: CallInput) {
      validateCall(input);
      return transactions.asWorker('ai_usage', input.tenantId, (c) => reserve(c, input));
    },

    /**
     * Reserves and starts a consultation in one transaction. The reservation
     * already checked the quota under the tenant lock, so the start cannot
     * exceed it. A caller that never dispatches the consultation must call
     * `abandonAiCall`.
     */
    async beginAiCall(input: CallInput) {
      validateCall(input);
      return transactions.asWorker('ai_usage', input.tenantId, async (c) => {
        const reservation = await reserve(c, input);
        if (reservation.status !== 'reserved') return reservation;
        await c.query(
          `UPDATE ai_usage_calls SET status='STARTED',started_at=clock_timestamp()
          WHERE tenant_id=$1 AND id=$2`,
          [input.tenantId, reservation.id],
        );
        return { status: 'started' as const, id: reservation.id };
      });
    },

    /** Returns the capacity of a begun consultation that never reached the provider. */
    async abandonAiCall(tenantId: string, id: string) {
      return transactions.asWorker('ai_usage', tenantId, async (c) => {
        const r = await c.query(
          `UPDATE ai_usage_calls SET status='CANCELLED',started_at=NULL,finished_at=clock_timestamp()
          WHERE tenant_id=$1 AND id=$2 AND status='STARTED'`,
          [tenantId, id],
        );
        return r.rowCount === 1;
      });
    },

    async startAiCall(tenantId: string, id: string) {
      return transactions.asWorker('ai_usage', tenantId, async (c) => {
        await lock(c, tenantId);
        const r = await c.query(
          `UPDATE ai_usage_calls a SET status='STARTED',started_at=clock_timestamp()
          WHERE a.tenant_id=$1 AND a.id=$2 AND a.status='RESERVED' AND a.lease_until>clock_timestamp()
          AND EXISTS (SELECT 1 FROM tenants WHERE id=$1 AND operational_status='ACTIVE')
          AND EXISTS (SELECT 1 FROM ai_usage_policies p WHERE p.tenant_id=$1
            AND (p.monthly_call_limit IS NULL OR
              (SELECT count(*) FROM ai_usage_calls counted WHERE counted.tenant_id=$1
               AND counted.period_start=a.period_start AND counted.status IN ('STARTED','SUCCEEDED','FAILED'))
              < p.monthly_call_limit))`,
          [tenantId, id],
        );
        return r.rowCount === 1;
      });
    },

    async cancelAiCall(tenantId: string, id: string) {
      return transactions.asWorker('ai_usage', tenantId, async (c) => {
        const r = await c.query(
          "UPDATE ai_usage_calls SET status='CANCELLED',finished_at=clock_timestamp() WHERE tenant_id=$1 AND id=$2 AND status='RESERVED'",
          [tenantId, id],
        );
        return r.rowCount === 1;
      });
    },

    async finishAiCall(
      tenantId: string,
      id: string,
      outcome: 'SUCCEEDED' | 'FAILED',
      usage: AiUsageMeasurement | null,
    ) {
      const u = usage ?? {
        inputTokens: null,
        outputTokens: null,
        costMicroUsd: null,
        providerCalls: null,
      };
      if (
        !['SUCCEEDED', 'FAILED'].includes(outcome) ||
        !Object.values(u).every(validNumber) ||
        (u.providerCalls !== null && u.providerCalls > 1_000_000)
      )
        throw new Error('ai_usage_invalid');
      return transactions.asWorker('ai_usage', tenantId, async (c) => {
        const r = await c.query(
          `UPDATE ai_usage_calls SET status=$3,finished_at=clock_timestamp(),
          input_tokens=$4,output_tokens=$5,cost_micro_usd=$6,provider_calls=$7
          WHERE tenant_id=$1 AND id=$2 AND status='STARTED'`,
          [tenantId, id, outcome, u.inputTokens, u.outputTokens, u.costMicroUsd, u.providerCalls],
        );
        return r.rowCount === 1;
      });
    },

    async setAiUsageLimit(
      subject: string,
      tenantId: string,
      input: { monthlyCallLimit: number | null; revision: number },
      scope: ActorScope = 'TENANT',
    ) {
      if (
        (input.monthlyCallLimit !== null &&
          (!validNumber(input.monthlyCallLimit) || input.monthlyCallLimit > 1_000_000)) ||
        !validNumber(input.revision) ||
        input.revision === null ||
        input.revision > 2_147_483_646
      )
        return { status: 'invalid' as const };
      return transactions.asTenantActor({ authSubject: subject, tenantId, scope }, async (c) => {
        const allowed = await access(c, subject, tenantId, scope);
        if (!allowed?.canEdit) return { status: 'forbidden' as const };
        await lock(c, tenantId);
        await initialize(c, tenantId);
        const r = await c.query<{ revision: number }>(
          `UPDATE ai_usage_policies SET monthly_call_limit=$2,revision=revision+1,updated_at=clock_timestamp()
          WHERE tenant_id=$1 AND revision=$3 RETURNING revision`,
          [tenantId, input.monthlyCallLimit, input.revision],
        );
        if (!r.rows[0]) return { status: 'conflict' as const };
        await c.query(
          `INSERT INTO audit_events(tenant_id,actor_auth_subject,action,target_type,target_id)
          VALUES ($1,$2,'AI_USAGE_LIMIT_CHANGED','AI_USAGE_POLICY',$1)`,
          [tenantId, subject],
        );
        return { status: 'ok' as const, revision: r.rows[0].revision };
      });
    },

    async getAiUsage(subject: string, tenantId: string, scope: ActorScope = 'TENANT') {
      return transactions.asTenantActor({ authSubject: subject, tenantId, scope }, async (c) => {
        const allowed = await access(c, subject, tenantId, scope);
        if (!allowed) return null;
        const policy = await c.query<{
          monthly_call_limit: number | null;
          revision: number;
          period_start: string;
          period_end: string;
        }>(
          `SELECT
          (SELECT monthly_call_limit FROM ai_usage_policies WHERE tenant_id=$1) AS monthly_call_limit,
          COALESCE((SELECT revision FROM ai_usage_policies WHERE tenant_id=$1),0) AS revision,
          to_char(${utcMonth},'YYYY-MM-DD') AS period_start,
          to_char(${utcMonth}+interval '1 month','YYYY-MM-DD') AS period_end`,
          [tenantId],
        );
        type Row = {
          source: AiCallSource;
          used: string;
          reserved: string;
          started: string;
          succeeded: string;
          failed: string;
          input: string | null;
          output: string | null;
          cost: string | null;
          providers: string | null;
          unmeasured_cost: string;
          unmeasured_tokens: string;
        };
        const results = await c.query<Row>(
          `SELECT source,count(*) AS used,
          count(*) FILTER(WHERE status='RESERVED') AS reserved,
          count(*) FILTER(WHERE status='STARTED') AS started,
          count(*) FILTER(WHERE status='SUCCEEDED') AS succeeded,
          count(*) FILTER(WHERE status='FAILED') AS failed,
          sum(input_tokens)::text AS input,sum(output_tokens)::text AS output,
          sum(cost_micro_usd)::text AS cost,sum(provider_calls)::text AS providers,
          count(*) FILTER(WHERE cost_micro_usd IS NULL) AS unmeasured_cost,
          count(*) FILTER(WHERE input_tokens IS NULL OR output_tokens IS NULL) AS unmeasured_tokens
          FROM ai_usage_calls WHERE tenant_id=$1 AND period_start=${utcMonth} AND ${activeCalls} GROUP BY source ORDER BY source`,
          [tenantId],
        );
        const breakdown = results.rows.map((r) => ({
          source: r.source,
          usedCalls: Number(r.used),
          reservedCalls: Number(r.reserved),
          startedCalls: Number(r.started),
          succeededCalls: Number(r.succeeded),
          failedCalls: Number(r.failed),
          usage: {
            inputTokens: sum(r.input),
            outputTokens: sum(r.output),
            costMicroUsd: sum(r.cost),
            providerCalls: sum(r.providers),
            unmeasuredCostCalls: Number(r.unmeasured_cost),
            unmeasuredTokenCalls: Number(r.unmeasured_tokens),
          },
        }));
        const total = (
          key: 'usedCalls' | 'reservedCalls' | 'startedCalls' | 'succeededCalls' | 'failedCalls',
        ) => breakdown.reduce((n, r) => n + r[key], 0);
        const measured = (
          key: 'inputTokens' | 'outputTokens' | 'costMicroUsd' | 'providerCalls',
        ) => {
          const values = breakdown.map((r) => r.usage[key]).filter((n): n is number => n !== null);
          if (!values.length) return null;
          const n = values.reduce((a, b) => a + b, 0);
          return Number.isSafeInteger(n) ? n : null;
        };
        const p = policy.rows[0]!;
        return {
          canEdit: allowed.canEdit,
          monthlyCallLimit: p.monthly_call_limit,
          revision: p.revision,
          periodStart: p.period_start,
          periodEnd: p.period_end,
          usedCalls: total('usedCalls'),
          reservedCalls: total('reservedCalls'),
          startedCalls: total('startedCalls'),
          succeededCalls: total('succeededCalls'),
          failedCalls: total('failedCalls'),
          usage: {
            inputTokens: measured('inputTokens'),
            outputTokens: measured('outputTokens'),
            costMicroUsd: measured('costMicroUsd'),
            providerCalls: measured('providerCalls'),
            unmeasuredCostCalls: breakdown.reduce((n, r) => n + r.usage.unmeasuredCostCalls, 0),
            unmeasuredTokenCalls: breakdown.reduce((n, r) => n + r.usage.unmeasuredTokenCalls, 0),
          },
          breakdown,
        };
      });
    },
  };
}
