import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { setTenantPrincipal, type ActorScope } from './principal.js';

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

export function createAiUsageStore(pool: Pool) {
  async function transaction<T>(
    tenantId: string,
    principal: { subject: string; scope: ActorScope } | null,
    run: (c: PoolClient) => Promise<T>,
  ) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      if (principal) await setTenantPrincipal(c, principal.subject, tenantId, principal.scope);
      else
        await c.query(
          "SELECT set_config('app.worker','ai_usage',true),set_config('app.tenant_id',$1,true)",
          [tenantId],
        );
      const result = await run(c);
      await c.query('COMMIT');
      return result;
    } catch (cause) {
      await c.query('ROLLBACK');
      throw cause;
    } finally {
      c.release();
    }
  }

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
    const membership = await c.query<{ role: string }>(
      `SELECT m.role FROM memberships m JOIN tenants t ON t.id=m.tenant_id
      WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.is_active AND t.operational_status='ACTIVE'`,
      [tenantId, subject],
    );
    if (membership.rows[0])
      return { canEdit: scope === 'TENANT' && membership.rows[0].role === 'OWNER' };
    if (scope === 'PLATFORM_SUPPORT') {
      const supported = await c.query(
        "SELECT 1 FROM tenants WHERE id=$1 AND operational_status='ACTIVE' AND app_platform_supports_tenant(id)",
        [tenantId],
      );
      if (supported.rowCount) return { canEdit: false };
    }
    return null;
  }

  return {
    async reserveAiCall(input: { tenantId: string; source: AiCallSource; model: string }) {
      if (!sources.includes(input.source) || !input.model.trim() || input.model.length > 200)
        throw new Error('ai_usage_invalid');
      return transaction(input.tenantId, null, async (c) => {
        await lock(c, input.tenantId);
        const active = await c.query(
          "SELECT 1 FROM tenants WHERE id=$1 AND operational_status='ACTIVE'",
          [input.tenantId],
        );
        if (!active.rowCount) return { status: 'inactive' as const };
        await initialize(c, input.tenantId);
        await c.query(
          "UPDATE ai_usage_calls SET status='CANCELLED',finished_at=clock_timestamp() WHERE tenant_id=$1 AND status='RESERVED' AND lease_until<=clock_timestamp()",
          [input.tenantId],
        );
        const quota = await c.query<{ monthly_call_limit: number | null; used: string }>(
          `SELECT p.monthly_call_limit,
          (SELECT count(*) FROM ai_usage_calls WHERE tenant_id=$1 AND period_start=${utcMonth} AND ${activeCalls}) AS used
          FROM ai_usage_policies p WHERE tenant_id=$1`,
          [input.tenantId],
        );
        const policy = quota.rows[0]!;
        if (policy.monthly_call_limit !== null && Number(policy.used) >= policy.monthly_call_limit)
          return { status: 'limit' as const };
        const id = randomUUID();
        await c.query(
          `INSERT INTO ai_usage_calls(id,tenant_id,period_start,source,model)
          VALUES ($1,$2,${utcMonth},$3,$4)`,
          [id, input.tenantId, input.source, input.model],
        );
        return { status: 'reserved' as const, id };
      });
    },

    async startAiCall(tenantId: string, id: string) {
      return transaction(tenantId, null, async (c) => {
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
      return transaction(tenantId, null, async (c) => {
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
      return transaction(tenantId, null, async (c) => {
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
      return transaction(tenantId, { subject, scope }, async (c) => {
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
      return transaction(tenantId, { subject, scope }, async (c) => {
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
