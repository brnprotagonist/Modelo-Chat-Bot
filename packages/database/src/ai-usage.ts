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
// O mês do teto é o calendário de Brasília: dia 1 ao último dia em
// America/Sao_Paulo, mesmo bucket que a página da plataforma lê.
const brtMonth =
  "date_trunc('month',transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";
const defaultCapKey = 'ai_default_cap_micro_usd';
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

  async function access(c: PoolClient, subject: string, tenantId: string, scope: ActorScope) {
    const membership = await readMembershipAccess(c, { authSubject: subject, tenantId, scope });
    if (!membership?.tenantActive) return null;
    // O teto é editável só pela plataforma; o painel do dono só lê.
    return { canEdit: false };
  }

  type CallInput = { tenantId: string; source: AiCallSource; model: string };

  function validateCall(input: CallInput) {
    if (!sources.includes(input.source) || !input.model.trim() || input.model.length > 200)
      throw new Error('ai_usage_invalid');
  }

  /**
   * Under the tenant lock, one statement checks the tenant, creates the policy
   * with the current default cap when missing, expires stale reservations,
   * checks the month's recorded spend against the cap and reserves. The lock
   * runs first, in its own statement, so the spend sum sees every call
   * committed while this transaction waited for it. Calls still in flight
   * have no recorded cost yet, so the spend can overshoot the cap by at most
   * those calls — accepted: there is no prior estimate to reserve against.
   */
  async function reserve(c: PoolClient, input: CallInput) {
    await lock(c, input.tenantId);
    const id = randomUUID();
    const result = await c.query<{ active: boolean; reserved: boolean }>(
      `WITH tenant AS (
         SELECT id FROM tenants WHERE id=$1 AND operational_status='ACTIVE'
       ), created_policy AS (
         INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd)
         SELECT tenant.id,
                COALESCE((SELECT value_micro_usd FROM platform_settings WHERE key='${defaultCapKey}'),10000000)
         FROM tenant
         ON CONFLICT DO NOTHING
         RETURNING monthly_cap_micro_usd
       ), expired AS (
         UPDATE ai_usage_calls SET status='CANCELLED',finished_at=clock_timestamp()
         WHERE tenant_id=$1 AND status='RESERVED' AND lease_until<=clock_timestamp()
           AND EXISTS (SELECT 1 FROM tenant)
       ), quota AS (
         SELECT (SELECT monthly_cap_micro_usd FROM ai_usage_policies WHERE tenant_id=$1
                 UNION ALL SELECT monthly_cap_micro_usd FROM created_policy
                 LIMIT 1) AS monthly_cap_micro_usd,
                COALESCE((SELECT sum(cost_micro_usd) FROM ai_usage_calls
                          WHERE tenant_id=$1 AND period_start=${brtMonth} AND status<>'CANCELLED'),0) AS spent
       ), reserved AS (
         INSERT INTO ai_usage_calls(id,tenant_id,period_start,source,model)
         SELECT $2,tenant.id,${brtMonth},$3,$4 FROM tenant, quota
         WHERE quota.monthly_cap_micro_usd IS NULL OR quota.spent < quota.monthly_cap_micro_usd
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
     * already checked the cap under the tenant lock, so the start cannot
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
            AND (p.monthly_cap_micro_usd IS NULL OR
              COALESCE((SELECT sum(cost_micro_usd) FROM ai_usage_calls counted
                        WHERE counted.tenant_id=$1
                        AND counted.period_start=a.period_start
                        AND counted.status IN ('STARTED','SUCCEEDED','FAILED')),0)
              < p.monthly_cap_micro_usd))`,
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

    async getAiUsage(subject: string, tenantId: string, scope: ActorScope = 'TENANT') {
      const result = await transactions.asTenantActor(
        { authSubject: subject, tenantId, scope },
        async (c) => {
          const allowed = await access(c, subject, tenantId, scope);
          if (!allowed) return null;
          const policy = await c.query<{
            monthly_cap_micro_usd: string | null;
            has_policy: boolean;
            revision: number;
            period_start: string;
            period_end: string;
            spent_micro_usd: string;
          }>(
            `SELECT
          (SELECT monthly_cap_micro_usd::text FROM ai_usage_policies WHERE tenant_id=$1) AS monthly_cap_micro_usd,
          EXISTS (SELECT 1 FROM ai_usage_policies WHERE tenant_id=$1) AS has_policy,
          COALESCE((SELECT revision FROM ai_usage_policies WHERE tenant_id=$1),0) AS revision,
          to_char(${brtMonth},'YYYY-MM-DD') AS period_start,
          to_char(${brtMonth}+interval '1 month','YYYY-MM-DD') AS period_end,
          COALESCE((SELECT sum(cost_micro_usd)::text FROM ai_usage_calls
                    WHERE tenant_id=$1 AND period_start=${brtMonth} AND status<>'CANCELLED'),'0') AS spent_micro_usd`,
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
          FROM ai_usage_calls WHERE tenant_id=$1 AND period_start=${brtMonth} AND ${activeCalls} GROUP BY source ORDER BY source`,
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
            const values = breakdown
              .map((r) => r.usage[key])
              .filter((n): n is number => n !== null);
            if (!values.length) return null;
            const n = values.reduce((a, b) => a + b, 0);
            return Number.isSafeInteger(n) ? n : null;
          };
          const p = policy.rows[0]!;
          const spent = Number(p.spent_micro_usd);
          return {
            hasPolicy: p.has_policy,
            data: {
              canEdit: allowed.canEdit,
              monthlyCapMicroUsd: sum(p.monthly_cap_micro_usd),
              spentMicroUsd: Number.isSafeInteger(spent) && spent >= 0 ? spent : 0,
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
                unmeasuredTokenCalls: breakdown.reduce(
                  (n, r) => n + r.usage.unmeasuredTokenCalls,
                  0,
                ),
              },
              breakdown,
            },
          };
        },
      );
      if (!result) return null;
      if (result.hasPolicy) return result.data;
      // Sem policy vale o teto padrão; `platform_settings` só é legível pelo
      // worker `ai_usage` (RLS), como na criação preguiçosa da policy.
      const defaultCap = await transactions.asWorker('ai_usage', tenantId, async (c) => {
        const row = await c.query<{ cap: string }>(
          `SELECT COALESCE((SELECT value_micro_usd::text FROM platform_settings WHERE key=$1),'10000000') AS cap`,
          [defaultCapKey],
        );
        return sum(row.rows[0]!.cap);
      });
      return { ...result.data, monthlyCapMicroUsd: defaultCap };
    },
  };
}
