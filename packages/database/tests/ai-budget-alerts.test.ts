import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AI_BUDGET_LIMIT_MESSAGE, createDatabase, migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const schema = `ai_budget_alerts_${randomUUID().replaceAll('-', '')}`;
const platformAdmin = 'auth-ai-budget-alerts-platform';
const password = 'ai-budget-alerts-test';
const brtMonth =
  "date_trunc('month', transaction_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date";

describeWithDatabase('alertas do teto de IA por empresa sob RLS', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let workerPool: Pool;
  let transactions: ReturnType<typeof createTenantTransaction>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    const root = new Pool({ connectionString: databaseUrl });
    await root.query(`CREATE SCHEMA "${schema}"`);
    await root.end();
    const scopedUrl = new URL(databaseUrl);
    scopedUrl.searchParams.set(
      'options',
      `${scopedUrl.searchParams.get('options') ?? ''} -c search_path=${schema}`.trim(),
    );
    await migrate(scopedUrl.toString());
    admin = new Pool({ connectionString: scopedUrl.toString() });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'ai-budget-alerts-platform@example.test', 'Pulso')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin],
    );
    await admin.query(
      `INSERT INTO platform_admins (auth_subject, is_active) VALUES ($1, true)
       ON CONFLICT (auth_subject) DO UPDATE SET is_active = true`,
      [platformAdmin],
    );
    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_ai_budget_alerts_test') THEN
          CREATE ROLE pulso_ai_budget_alerts_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA "${schema}" TO pulso_ai_budget_alerts_test`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schema}" TO pulso_ai_budget_alerts_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO pulso_ai_budget_alerts_test`,
    ]);

    const runtimeUrl = new URL(databaseUrl);
    runtimeUrl.searchParams.set('options', `-c search_path=${schema}`);
    runtimeUrl.username = 'pulso_ai_budget_alerts_test';
    runtimeUrl.password = password;
    database = createDatabase(runtimeUrl.toString());
    workerPool = new Pool({ connectionString: runtimeUrl.toString() });
    transactions = createTenantTransaction(workerPool);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await workerPool?.end();
    await database?.close();
    if (admin) {
      await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await admin.end();
    }
  });

  async function makeTenant(name: string, capMicroUsd: number) {
    const tenantId = randomUUID();
    const owner = `auth-ai-budget-alerts-${tenantId}`;
    await admin.query(`INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)`, [
      tenantId,
      `budget-alerts-${tenantId}`,
      name,
    ]);
    await admin.query(`INSERT INTO admin_identities (auth_subject, email) VALUES ($1, $2)`, [
      owner,
      `${owner}@example.test`,
    ]);
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, $2, 'OWNER')`,
      [tenantId, owner],
    );
    await admin.query(
      `INSERT INTO ai_usage_policies (tenant_id, monthly_cap_micro_usd) VALUES ($1, $2)`,
      [tenantId, capMicroUsd],
    );
    return { tenantId, owner };
  }

  async function seedSpend(tenantId: string, costMicroUsd: number, periodStartSql = brtMonth) {
    await admin.query(
      `INSERT INTO ai_usage_calls (
         id, tenant_id, period_start, source, model, status,
         started_at, finished_at, cost_micro_usd
       ) VALUES (gen_random_uuid(), $1, ${periodStartSql}, 'SALES', 'eve-budget-alerts-test',
                 'SUCCEEDED', now(), now(), $2)`,
      [tenantId, costMicroUsd],
    );
  }

  async function currentPeriod(): Promise<string> {
    const result = await admin.query<{ period: string }>(
      `SELECT to_char(${brtMonth}, 'YYYY-MM') AS period`,
    );
    return result.rows[0]!.period;
  }

  async function setCap(tenantId: string, capMicroUsd: number) {
    const current = await admin.query<{ revision: number }>(
      'SELECT revision FROM ai_usage_policies WHERE tenant_id = $1',
      [tenantId],
    );
    const result = await database.setPlatformTenantAiCap(platformAdmin, tenantId, {
      capMicroUsd,
      revision: current.rows[0]?.revision ?? 0,
    });
    if (result?.status !== 'ok') throw new Error(`cap fixture failed: ${JSON.stringify(result)}`);
    return result;
  }

  it('80%: um ai_budget_warn80 por empresa e mês, fora da lista do dono', async () => {
    const a = await makeTenant('Empresa Oitenta', 10_000_000);
    await seedSpend(a.tenantId, 8_000_000);
    await database.syncAiBudgetAlerts(a.tenantId);
    await database.syncAiBudgetAlerts(a.tenantId);

    const rows = await admin.query<{ period: string; message: string; emailed_at: Date | null }>(
      `SELECT period, message, emailed_at FROM operational_alerts
        WHERE tenant_id = $1 AND kind = 'ai_budget_warn80'`,
      [a.tenantId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]).toMatchObject({ period: await currentPeriod(), emailed_at: null });
    expect(rows.rows[0]!.message).toContain('US$ 8.00');
    expect(rows.rows[0]!.message).toContain('US$ 10.00');
    expect(await database.listTenantAlerts(a.owner, a.tenantId)).toEqual([]);

    const pending = (await database.listPendingAlerts()).filter(
      (alert) => alert.tenantId === a.tenantId,
    );
    expect(pending.map((alert) => alert.kind)).toEqual(['ai_budget_warn80']);

    const limit = await admin.query(
      `SELECT 1 FROM operational_alerts WHERE tenant_id = $1 AND kind = 'ai_budget_limit'`,
      [a.tenantId],
    );
    expect(limit.rowCount).toBe(0);
    const pendencies = await admin.query(
      `SELECT 1 FROM actionable_pendencies WHERE tenant_id = $1`,
      [a.tenantId],
    );
    expect(pendencies.rowCount).toBe(0);
  });

  it('crédito do provedor: alerta sem empresa, só para a plataforma, reaberto sem duplicar', async () => {
    const a = await makeTenant('Empresa Sem Culpa', 10_000_000);
    const first = await database.openPlatformAiAlert('ai_budget_limit', 'IA parada');
    const again = await database.openPlatformAiAlert('ai_budget_limit', 'IA ainda parada');
    expect([first.created, again.created]).toEqual([true, false]);
    expect(again.alert).toMatchObject({ id: first.alert.id, tenantId: null, scope: 'platform' });

    expect(await database.listPlatformAlerts(platformAdmin)).toEqual([
      expect.objectContaining({ kind: 'ai_budget_limit', message: 'IA ainda parada' }),
    ]);
    expect(await database.listPlatformAlerts(a.owner)).toBeNull();
    expect(await database.listTenantAlerts(a.owner, a.tenantId)).toEqual([]);
    expect((await database.listPendingAlerts()).map((alert) => alert.id)).toContain(first.alert.id);

    // O ciclo do teto por empresa não encerra o alerta da plataforma.
    await database.syncAiBudgetAlerts(a.tenantId);
    expect(await database.listPlatformAlerts(platformAdmin)).toHaveLength(1);
    await database.resolvePlatformAiAlert('ai_budget_limit');
    expect(await database.listPlatformAlerts(platformAdmin)).toEqual([]);
    expect((await database.listPendingAlerts()).map((alert) => alert.id)).not.toContain(
      first.alert.id,
    );
  });

  it('teto: faixa exata ao dono, push único sem WhatsApp nem lembrete, e subir o teto resolve', async () => {
    const a = await makeTenant('Empresa Teto', 10_000_000);
    await seedSpend(a.tenantId, 10_000_000);
    await database.subscribePush(a.owner, a.tenantId, {
      endpoint: `https://push.test/${a.tenantId}`,
      p256dh: 'p256dh-test',
      auth: 'auth-test',
      userAgent: 'vitest',
    });
    await database.syncAiBudgetAlerts(a.tenantId);
    await database.syncAiBudgetAlerts(a.tenantId);

    const period = await currentPeriod();
    const alerts = await database.listTenantAlerts(a.owner, a.tenantId);
    expect(alerts).toEqual([
      expect.objectContaining({
        kind: 'ai_budget_limit',
        tenantId: a.tenantId,
        period,
        message: AI_BUDGET_LIMIT_MESSAGE,
        resolvedAt: null,
      }),
    ]);
    expect(AI_BUDGET_LIMIT_MESSAGE).toBe(
      'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.',
    );
    // O aviso de 80% também nasceu neste cruzamento, mas nunca é faixa do dono.
    expect(alerts?.some((alert) => alert.kind === 'ai_budget_warn80')).toBe(false);

    const pendency = await admin.query<{
      id: string;
      kind: string;
      dedupe_key: string;
      reason_code: string;
      target_id: string;
      conversation_id: string | null;
      status: string;
    }>(
      `SELECT id, kind, dedupe_key, reason_code, target_id, conversation_id, status
         FROM actionable_pendencies WHERE tenant_id = $1`,
      [a.tenantId],
    );
    expect(pendency.rows).toHaveLength(1);
    expect(pendency.rows[0]).toMatchObject({
      kind: 'CRITICAL_BLOCK',
      dedupe_key: `ai-budget-limit:${period}`,
      reason_code: 'AI_BUDGET_LIMIT',
      target_id: a.tenantId,
      conversation_id: null,
      status: 'OPEN',
    });
    const pendencyId = pendency.rows[0]!.id;

    // Nada de WhatsApp da Meta para esta Pendência.
    const whatsapp = await database.claimNotificationDispatches();
    expect(whatsapp.map((dispatch) => dispatch.pendencyId)).not.toContain(pendencyId);

    // Um push só, ao dono; depois, nada — nem na hora, nem como lembrete.
    const pushes = await database.claimPushDispatches({ tenantId: a.tenantId });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      pendencyId,
      tenantId: a.tenantId,
      kind: 'CRITICAL_BLOCK',
      reasonCode: 'AI_BUDGET_LIMIT',
      sequence: 0,
      conversationId: null,
    });
    expect(pushes[0]!.recipients.map((recipient) => recipient.endpoint)).toEqual([
      `https://push.test/${a.tenantId}`,
    ]);
    // Sem lembrete de 15 min: o relógio do push foi a infinito no primeiro aviso.
    const schedule = await admin.query<{ is_infinite: boolean; push_sequence: number }>(
      `SELECT next_push_at = 'infinity'::timestamptz AS is_infinite, push_sequence
         FROM actionable_pendencies WHERE id = $1`,
      [pendencyId],
    );
    expect(schedule.rows[0]).toEqual({ is_infinite: true, push_sequence: 1 });
    expect(await database.claimPushDispatches({ tenantId: a.tenantId })).toEqual([]);

    // Subir o teto resolve o limite na hora, pela própria edição do catálogo.
    await setCap(a.tenantId, 20_000_000);
    expect(await database.listTenantAlerts(a.owner, a.tenantId)).toEqual([]);
    const resolved = await admin.query<{ resolved_at: Date | null }>(
      `SELECT resolved_at FROM operational_alerts
        WHERE tenant_id = $1 AND kind = 'ai_budget_limit'`,
      [a.tenantId],
    );
    expect(resolved.rows[0]?.resolved_at).not.toBeNull();
    const closedPendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies WHERE id = $1`,
      [pendencyId],
    );
    expect(closedPendency.rows[0]?.status).toBe('RESOLVED');
  });

  it('virada de mês resolve o ai_budget_limit do mês anterior', async () => {
    const a = await makeTenant('Empresa Virada', 100_000);
    await seedSpend(a.tenantId, 100_000, `'2026-11-01'::date`);
    await database.syncAiBudgetAlerts(a.tenantId, new Date('2026-11-15T12:00:00-03:00'));
    expect(
      await database.listTenantAlerts(
        a.owner,
        a.tenantId,
        'TENANT',
        new Date('2026-11-20T12:00:00-03:00'),
      ),
    ).toEqual([expect.objectContaining({ kind: 'ai_budget_limit', period: '2026-11' })]);

    await database.syncAiBudgetAlerts(a.tenantId, new Date('2026-12-05T12:00:00-03:00'));
    expect(
      await database.listTenantAlerts(
        a.owner,
        a.tenantId,
        'TENANT',
        new Date('2026-12-05T12:00:00-03:00'),
      ),
    ).toEqual([]);
    const rows = await admin.query<{ period: string; resolved_at: Date | null }>(
      `SELECT period, resolved_at FROM operational_alerts
        WHERE tenant_id = $1 AND kind = 'ai_budget_limit'`,
      [a.tenantId],
    );
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.period).toBe('2026-11');
    expect(rows.rows[0]?.resolved_at).not.toBeNull();
    const pendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies WHERE tenant_id = $1`,
      [a.tenantId],
    );
    expect(pendency.rows).toEqual([{ status: 'RESOLVED' }]);
  });

  it('o gasto de uma empresa não vaza para o sync nem para a leitura da outra', async () => {
    const a = await makeTenant('Empresa Dona do Gasto', 10_000_000);
    const b = await makeTenant('Empresa Sem Gasto', 10_000_000);
    await seedSpend(a.tenantId, 10_000_000);

    // Sob o worker `alerts` fixado em B, o gasto de A nem aparece.
    const foreign = await transactions.asWorker('alerts', b.tenantId, async (client) => {
      const calls = await client.query<{ tenant_id: string }>(
        `SELECT tenant_id FROM ai_usage_calls ORDER BY tenant_id`,
      );
      const policies = await client.query<{ tenant_id: string }>(
        `SELECT tenant_id FROM ai_usage_policies ORDER BY tenant_id`,
      );
      return { calls: calls.rows, policies: policies.rows };
    });
    expect(foreign.calls).toEqual([]);
    expect(foreign.policies).toEqual([{ tenant_id: b.tenantId }]);

    await database.syncAiBudgetAlerts(b.tenantId);
    expect(await database.listTenantAlerts(b.owner, b.tenantId)).toEqual([]);
    const bAlerts = await admin.query(`SELECT 1 FROM operational_alerts WHERE tenant_id = $1`, [
      b.tenantId,
    ]);
    expect(bAlerts.rowCount).toBe(0);

    await database.syncAiBudgetAlerts(a.tenantId);
    const aAlerts = await database.listTenantAlerts(a.owner, a.tenantId);
    expect(aAlerts?.map((alert) => alert.kind)).toEqual(['ai_budget_limit']);
    expect(await database.listTenantAlerts(b.owner, b.tenantId)).toEqual([]);
  });

  it('virada de mês: faixa do dono some da lista antes de qualquer chamada e a varredura resolve', async () => {
    const a = await makeTenant('Empresa Faixa Velha', 100_000);
    await seedSpend(a.tenantId, 100_000, `'2026-11-01'::date`);
    await database.syncAiBudgetAlerts(a.tenantId, new Date('2026-11-15T12:00:00-03:00'));
    expect(
      await database.listTenantAlerts(
        a.owner,
        a.tenantId,
        'TENANT',
        new Date('2026-11-20T12:00:00-03:00'),
      ),
    ).toEqual([expect.objectContaining({ kind: 'ai_budget_limit', period: '2026-11' })]);

    // Dezembro chegou e nenhuma chamada nova rodou: a lista já não mostra a
    // faixa de novembro, mas a linha continua aberta no banco até a varredura.
    const december = new Date('2026-12-05T12:00:00-03:00');
    expect(await database.listTenantAlerts(a.owner, a.tenantId, 'TENANT', december)).toEqual([]);
    const stillOpen = await admin.query<{ resolved_at: Date | null }>(
      `SELECT resolved_at FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'ai_budget_limit'`,
      [a.tenantId],
    );
    expect(stillOpen.rows[0]?.resolved_at).toBeNull();

    await database.resolveStaleAiBudgetLimitAlerts(december);
    const resolved = await admin.query<{ resolved_at: Date | null }>(
      `SELECT resolved_at FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'ai_budget_limit'`,
      [a.tenantId],
    );
    expect(resolved.rows[0]?.resolved_at).not.toBeNull();
    const pendency = await admin.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies WHERE tenant_id = $1`,
      [a.tenantId],
    );
    expect(pendency.rows).toEqual([{ status: 'RESOLVED' }]);
  });

  it('bater no teto de novo no mesmo mês não manda segundo push; no mês seguinte manda', async () => {
    const a = await makeTenant('Empresa Push Unico', 10_000_000);
    await database.subscribePush(a.owner, a.tenantId, {
      endpoint: `https://push.test/${a.tenantId}-unico`,
      p256dh: 'p256dh-test',
      auth: 'auth-test',
      userAgent: 'vitest',
    });
    await seedSpend(a.tenantId, 10_000_000);
    await database.syncAiBudgetAlerts(a.tenantId);
    expect(await database.claimPushDispatches({ tenantId: a.tenantId })).toHaveLength(1);

    // Teto sobe (resolve faixa e Pendência), o gasto bate nele de novo no
    // mesmo mês: a faixa volta, mas push novo não.
    await setCap(a.tenantId, 20_000_000);
    await seedSpend(a.tenantId, 10_000_000);
    await database.syncAiBudgetAlerts(a.tenantId);
    const period = await currentPeriod();
    const alerts = await database.listTenantAlerts(a.owner, a.tenantId);
    expect(alerts).toEqual([
      expect.objectContaining({ kind: 'ai_budget_limit', period, resolvedAt: null }),
    ]);
    const pendencies = await admin.query<{ status: string; dedupe_key: string }>(
      `SELECT status, dedupe_key FROM actionable_pendencies WHERE tenant_id = $1`,
      [a.tenantId],
    );
    expect(pendencies.rows).toEqual([
      { status: 'RESOLVED', dedupe_key: `ai-budget-limit:${period}` },
    ]);
    expect(await database.claimPushDispatches({ tenantId: a.tenantId })).toEqual([]);

    // Mês seguinte: um push novo, da Pendência do mês novo.
    const [yearText, monthText] = period.split('-');
    const nextMonth = Number(monthText) === 12 ? 1 : Number(monthText) + 1;
    const nextYear = Number(monthText) === 12 ? Number(yearText) + 1 : Number(yearText);
    const nextPeriod = `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
    await seedSpend(a.tenantId, 20_000_000, `'${nextPeriod}-01'::date`);
    await database.syncAiBudgetAlerts(a.tenantId, new Date(`${nextPeriod}-15T15:00:00.000Z`));
    const all = await admin.query<{ status: string; dedupe_key: string }>(
      `SELECT status, dedupe_key FROM actionable_pendencies
       WHERE tenant_id = $1 ORDER BY dedupe_key`,
      [a.tenantId],
    );
    expect(all.rows).toEqual([
      { status: 'RESOLVED', dedupe_key: `ai-budget-limit:${period}` },
      { status: 'OPEN', dedupe_key: `ai-budget-limit:${nextPeriod}` },
    ]);
    const pushes = await database.claimPushDispatches({ tenantId: a.tenantId });
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ tenantId: a.tenantId, reasonCode: 'AI_BUDGET_LIMIT' });
  });
});
