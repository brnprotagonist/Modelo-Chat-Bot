import type { Pool, PoolClient } from 'pg';
import { createOperationalAlertStore } from './operational-alerts.js';
import { createTenantTransaction } from './tenant-transaction.js';

const brtMonth =
  "date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";
const defaultCapKey = 'ai_default_cap_micro_usd';
// `audit_events.target_id` é NOT NULL e o teto padrão não tem empresa: o alvo
// é um sentinela fixo, identificado por `target_type='PLATFORM_SETTING'`.
const platformSettingTargetId = '00000000-0000-4000-8000-000000000079';

export type PlatformAiBudgetTenant = {
  tenantId: string;
  name: string;
  spentMicroUsd: number;
  capMicroUsd: number | null;
  capRevision: number;
  percent: number | null;
};

export type PlatformAiBudgets = {
  month: string;
  totalSpentMicroUsd: number;
  defaultCapMicroUsd: number;
  tenants: PlatformAiBudgetTenant[];
};

export type SetPlatformTenantAiCapResult =
  | { status: 'ok'; tenantId: string; capMicroUsd: number | null; capRevision: number }
  | { status: 'invalid' }
  | { status: 'conflict' }
  | { status: 'not_found' };

const validCap = (value: number | null) =>
  value === null || (Number.isSafeInteger(value) && value >= 0);
const validRevision = (value: number) =>
  Number.isSafeInteger(value) && value >= 0 && value <= 2_147_483_646;
const toSafeCount = (value: string | null): number | null => {
  if (value === null) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

/** Percentual do teto já gasto, com uma casa; sem teto é `null`, teto 0 é 100. */
function percentOf(spentMicroUsd: number, capMicroUsd: number | null): number | null {
  if (capMicroUsd === null) return null;
  if (capMicroUsd === 0) return 100;
  return Math.round((spentMicroUsd / capMicroUsd) * 1000) / 10;
}

/**
 * Teto de IA por empresa na visão do catálogo da plataforma
 * (`asPulsoOperator`): escrita só do PLATFORM_ADMIN, conferida com
 * `app_is_platform_admin()` dentro da transação, como a leitura do gasto.
 * O gasto do mês é a soma de `cost_micro_usd` das chamadas não canceladas
 * no bucket de Brasília.
 */
export function createAiBudgetStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);
  const operationalAlerts = createOperationalAlertStore(pool);

  async function requireAdmin(client: PoolClient): Promise<boolean> {
    const allowed = await client.query<{ allowed: boolean }>(
      `SELECT app_is_platform_admin() AS allowed`,
    );
    return allowed.rows[0]?.allowed === true;
  }

  async function tenantLock(client: PoolClient, tenantId: string) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('ai_usage:' || $1::uuid::text,0))",
      [tenantId],
    );
  }

  return {
    async listPlatformAiBudgets(authSubject: string): Promise<PlatformAiBudgets | null> {
      return transactions.asPulsoOperator(authSubject, async (client) => {
        if (!(await requireAdmin(client))) return null;
        const settings = await client.query<{
          month: string;
          default_cap_micro_usd: string;
        }>(
          `SELECT to_char(${brtMonth},'YYYY-MM') AS month,
                  (SELECT value_micro_usd::text FROM platform_settings WHERE key=$1) AS default_cap_micro_usd`,
          [defaultCapKey],
        );
        const result = await client.query<{
          tenant_id: string;
          name: string;
          spent_micro_usd: string;
          has_policy: boolean;
          cap_micro_usd: string | null;
          cap_revision: number;
        }>(
          `SELECT tenants.id AS tenant_id,
                  tenants.name,
                  COALESCE((SELECT sum(cost_micro_usd)::text FROM ai_usage_calls
                            WHERE ai_usage_calls.tenant_id = tenants.id
                              AND ai_usage_calls.period_start = ${brtMonth}
                              AND ai_usage_calls.status <> 'CANCELLED'), '0') AS spent_micro_usd,
                  policy.tenant_id IS NOT NULL AS has_policy,
                  policy.monthly_cap_micro_usd::text AS cap_micro_usd,
                  COALESCE(policy.revision, 0) AS cap_revision
           FROM tenants
           LEFT JOIN ai_usage_policies policy ON policy.tenant_id = tenants.id
           ORDER BY tenants.name, tenants.id`,
        );
        const header = settings.rows[0]!;
        const defaultCapMicroUsd = toSafeCount(header.default_cap_micro_usd) ?? 0;
        const tenants: PlatformAiBudgetTenant[] = result.rows.map((row) => {
          const spentMicroUsd = toSafeCount(row.spent_micro_usd) ?? 0;
          // Sem policy, o teto efetivo é o padrão que a empresa nova recebe
          // na primeira chamada; com policy, o NULL dela vale sem teto.
          const capMicroUsd = row.has_policy ? toSafeCount(row.cap_micro_usd) : defaultCapMicroUsd;
          return {
            tenantId: row.tenant_id,
            name: row.name,
            spentMicroUsd,
            capMicroUsd,
            capRevision: row.cap_revision,
            percent: percentOf(spentMicroUsd, capMicroUsd),
          };
        });
        tenants.sort((a, b) => {
          if (a.percent === null && b.percent === null) return a.name.localeCompare(b.name);
          if (a.percent === null) return 1;
          if (b.percent === null) return -1;
          if (a.percent !== b.percent) return b.percent - a.percent;
          return a.name.localeCompare(b.name);
        });
        return {
          month: header.month,
          totalSpentMicroUsd: tenants.reduce((total, t) => total + t.spentMicroUsd, 0),
          defaultCapMicroUsd,
          tenants,
        };
      });
    },

    async setPlatformTenantAiCap(
      authSubject: string,
      tenantId: string,
      input: { capMicroUsd: number | null; revision: number },
    ): Promise<SetPlatformTenantAiCapResult | null> {
      if (!validCap(input.capMicroUsd) || !validRevision(input.revision))
        return { status: 'invalid' };
      const result = await transactions.asPulsoOperator(authSubject, async (client) => {
        if (!(await requireAdmin(client))) return null;
        await tenantLock(client, tenantId);
        const tenant = await client.query(`SELECT 1 FROM tenants WHERE id = $1`, [tenantId]);
        if (tenant.rowCount === 0) return { status: 'not_found' as const };
        const existing = await client.query<{
          monthly_cap_micro_usd: string | null;
          revision: number;
        }>(
          `SELECT monthly_cap_micro_usd::text AS monthly_cap_micro_usd, revision
           FROM ai_usage_policies WHERE tenant_id = $1 FOR UPDATE`,
          [tenantId],
        );
        let capRevision: number;
        if (!existing.rows[0]) {
          if (input.revision !== 0) return { status: 'conflict' as const };
          await client.query(
            `INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd,revision)
             VALUES ($1,$2,1)`,
            [tenantId, input.capMicroUsd],
          );
          capRevision = 1;
        } else {
          const updated = await client.query<{ revision: number }>(
            `UPDATE ai_usage_policies
             SET monthly_cap_micro_usd=$2,revision=revision+1,updated_at=clock_timestamp()
             WHERE tenant_id=$1 AND revision=$3 RETURNING revision`,
            [tenantId, input.capMicroUsd, input.revision],
          );
          if (!updated.rows[0]) return { status: 'conflict' as const };
          capRevision = updated.rows[0].revision;
        }
        await client.query(
          `INSERT INTO audit_events(tenant_id,actor_auth_subject,action,target_type,target_id)
           VALUES ($1,$2,'tenant.ai_cap.changed','TENANT',$1)`,
          [tenantId, authSubject],
        );
        return {
          status: 'ok' as const,
          tenantId,
          capMicroUsd: input.capMicroUsd,
          capRevision,
        };
      });
      // Subir/remover o teto resolve o limite na hora; baixar pode abrir os
      // avisos de 80%/teto. Falha aqui não desfaz a edição já gravada.
      if (result?.status === 'ok')
        await operationalAlerts.syncAiBudgetAlerts(tenantId).catch(() => null);
      return result;
    },

    async setPlatformDefaultAiCap(
      authSubject: string,
      capMicroUsd: number,
    ): Promise<{ status: 'ok'; defaultCapMicroUsd: number } | { status: 'invalid' } | null> {
      if (!validCap(capMicroUsd)) return { status: 'invalid' };
      return transactions.asPulsoOperator(authSubject, async (client) => {
        if (!(await requireAdmin(client))) return null;
        const saved = await client.query<{ value_micro_usd: string }>(
          `INSERT INTO platform_settings(key,value_micro_usd,updated_by,updated_at)
           VALUES ($1,$2,$3,clock_timestamp())
           ON CONFLICT (key) DO UPDATE
             SET value_micro_usd=EXCLUDED.value_micro_usd,
                 updated_by=EXCLUDED.updated_by,
                 updated_at=clock_timestamp()
           RETURNING value_micro_usd::text AS value_micro_usd`,
          [defaultCapKey, capMicroUsd, authSubject],
        );
        await client.query(
          `INSERT INTO audit_events(tenant_id,actor_auth_subject,action,target_type,target_id)
           VALUES (NULL,$1,'platform.ai_default_cap.changed','PLATFORM_SETTING',$2)`,
          [authSubject, platformSettingTargetId],
        );
        return {
          status: 'ok' as const,
          defaultCapMicroUsd: toSafeCount(saved.rows[0]!.value_micro_usd) ?? capMicroUsd,
        };
      });
    },
  };
}
