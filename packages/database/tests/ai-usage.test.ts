import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const platformAdmin = 'auth-platform-admin';

withDatabase('AI monthly cap in micro-USD and ledger with RLS', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let restrictedUrl: string;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities(auth_subject,email,display_name)
       VALUES ($1,'platform@example.test','Pulso Platform') ON CONFLICT DO NOTHING`,
      [platformAdmin],
    );
    await admin.query(
      `INSERT INTO platform_admins(auth_subject,is_active) VALUES ($1,true) ON CONFLICT DO NOTHING`,
      [platformAdmin],
    );
    await runCatalogSetup(admin, [
      `DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pulso_ai_usage_test') THEN
        CREATE ROLE pulso_ai_usage_test LOGIN PASSWORD 'disposable-ai-usage-test' NOBYPASSRLS;
      END IF;
    END $$`,
      'GRANT USAGE ON SCHEMA public TO pulso_ai_usage_test',
      'GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_ai_usage_test',
    ]);
    const url = new URL(databaseUrl!);
    url.username = 'pulso_ai_usage_test';
    url.password = 'disposable-ai-usage-test';
    restrictedUrl = url.toString();
    database = createDatabase(restrictedUrl);
  });

  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  async function tenant() {
    const id = randomUUID();
    const owner = 'ai-owner-' + id;
    const member = 'ai-member-' + id;
    await admin.query(`INSERT INTO tenants(id,slug,name) VALUES ($1,$2,'Consumo isolado')`, [
      id,
      'ai-' + id,
    ]);
    await admin.query(
      `INSERT INTO admin_identities(auth_subject,email,display_name)
      VALUES ($1,$2,'Proprietário teste'),($3,$4,'Integrante teste')`,
      [owner, owner + '@example.test', member, member + '@example.test'],
    );
    await admin.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role)
      VALUES ($1,$2,'OWNER'),($1,$3,'MEMBER')`,
      [id, owner, member],
    );
    return { id, owner, member };
  }

  const call = (tenantId: string) =>
    database.reserveAiCall({
      tenantId,
      source: 'SALES',
      model: 'eve:test-model',
    });

  async function setCap(tenantId: string, capMicroUsd: number | null) {
    const current = await admin.query<{ revision: number }>(
      'SELECT revision FROM ai_usage_policies WHERE tenant_id=$1',
      [tenantId],
    );
    const revision = current.rows[0]?.revision ?? 0;
    const result = await database.setPlatformTenantAiCap(platformAdmin, tenantId, {
      capMicroUsd,
      revision,
    });
    if (result?.status !== 'ok') throw new Error(`cap fixture failed: ${JSON.stringify(result)}`);
    return result;
  }

  async function spend(tenantId: string, costMicroUsd: number) {
    const reserved = await call(tenantId);
    if (reserved.status !== 'reserved') throw new Error('spend reservation required');
    if (!(await database.startAiCall(tenantId, reserved.id)))
      throw new Error('spend start required');
    await database.finishAiCall(tenantId, reserved.id, 'SUCCEEDED', {
      inputTokens: 1,
      outputTokens: 1,
      costMicroUsd,
      providerCalls: 1,
    });
    return reserved.id;
  }

  it('applies the default cap to a new company and blocks once spend reaches it', async () => {
    const a = await tenant();
    const b = await tenant();
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      monthlyCapMicroUsd: 10_000_000,
      spentMicroUsd: 0,
      revision: 0,
      usedCalls: 0,
    });
    await spend(a.id, 100);
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      monthlyCapMicroUsd: 10_000_000,
      spentMicroUsd: 100,
      usedCalls: 1,
    });
    await setCap(a.id, 100);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    const blocked = await Promise.all(Array.from({ length: 10 }, () => call(a.id)));
    expect(blocked.every((result) => result.status === 'limit')).toBe(true);
    await setCap(a.id, 101);
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
    expect(await call(b.id)).toMatchObject({ status: 'reserved' });
    expect(await database.getAiUsage(b.owner, b.id)).toMatchObject({
      monthlyCapMicroUsd: 10_000_000,
      spentMicroUsd: 0,
    });
  });

  it('returns the platform default cap before the first call, when no policy exists', async () => {
    const a = await tenant();
    const previous = (
      await admin.query<{ value_micro_usd: string }>(
        "SELECT value_micro_usd::text AS value_micro_usd FROM platform_settings WHERE key='ai_default_cap_micro_usd'",
      )
    ).rows[0]!.value_micro_usd;
    try {
      await admin.query(
        "UPDATE platform_settings SET value_micro_usd=33000000 WHERE key='ai_default_cap_micro_usd'",
      );
      expect(
        await admin.query('SELECT count(*)::int AS n FROM ai_usage_policies WHERE tenant_id=$1', [
          a.id,
        ]),
      ).toMatchObject({ rows: [{ n: 0 }] });
      expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
        monthlyCapMicroUsd: 33_000_000,
        spentMicroUsd: 0,
        revision: 0,
      });
      // Com policy, o NULL dela continua sendo sem teto de verdade.
      await setCap(a.id, null);
      expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
        monthlyCapMicroUsd: null,
      });
    } finally {
      await admin.query(
        "UPDATE platform_settings SET value_micro_usd=$1 WHERE key='ai_default_cap_micro_usd'",
        [previous],
      );
    }
  });

  it('never blocks with a NULL cap and unblocks when the cap is raised or removed', async () => {
    const a = await tenant();
    await setCap(a.id, 50);
    await spend(a.id, 50);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    await setCap(a.id, 51);
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
    await setCap(a.id, null);
    await spend(a.id, 999_999_999);
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      monthlyCapMicroUsd: null,
      spentMicroUsd: 50 + 999_999_999,
    });
    await setCap(a.id, 0);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
  });

  it('edits the cap only as platform admin and rejects stale or invalid values', async () => {
    const a = await tenant();
    const b = await tenant();
    expect(
      await database.setPlatformTenantAiCap(a.owner, a.id, { capMicroUsd: 1, revision: 0 }),
    ).toBeNull();
    expect(
      await database.setPlatformTenantAiCap(a.member, a.id, { capMicroUsd: 1, revision: 0 }),
    ).toBeNull();
    expect(await database.getAiUsage(a.owner, b.id)).toBeNull();
    expect(await database.getAiUsage(a.member, a.id)).toMatchObject({ canEdit: false });
    for (const invalid of [-1, 1.5, Number.NaN]) {
      expect(
        await database.setPlatformTenantAiCap(platformAdmin, a.id, {
          capMicroUsd: invalid,
          revision: 0,
        }),
      ).toMatchObject({ status: 'invalid' });
    }
    expect(
      await database.setPlatformTenantAiCap(platformAdmin, a.id, {
        capMicroUsd: 100,
        revision: 7,
      }),
    ).toMatchObject({ status: 'conflict' });
    expect(
      await database.setPlatformTenantAiCap(platformAdmin, a.id, {
        capMicroUsd: 100,
        revision: 0,
      }),
    ).toMatchObject({ status: 'ok', capRevision: 1 });
    expect(
      await database.setPlatformTenantAiCap(platformAdmin, a.id, {
        capMicroUsd: 200,
        revision: 0,
      }),
    ).toMatchObject({ status: 'conflict' });
    expect(
      await database.setPlatformTenantAiCap(platformAdmin, randomUUID(), {
        capMicroUsd: 100,
        revision: 0,
      }),
    ).toMatchObject({ status: 'not_found' });
    expect(
      (
        await admin.query(
          "SELECT count(*)::int AS n FROM audit_events WHERE tenant_id=$1 AND action='tenant.ai_cap.changed'",
          [a.id],
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it('returns capacity only before dispatch and counts recorded cost, not attempts', async () => {
    const a = await tenant();
    await setCap(a.id, 100);
    const first = await call(a.id);
    expect(first.status).toBe('reserved');
    if (first.status !== 'reserved') throw new Error('reservation required');
    expect(await database.cancelAiCall(a.id, first.id)).toBe(true);
    expect(await database.startAiCall(a.id, first.id)).toBe(false);
    const second = await call(a.id);
    if (second.status !== 'reserved') throw new Error('capacity was not returned');
    expect(await database.startAiCall(a.id, second.id)).toBe(true);
    expect(await database.cancelAiCall(a.id, second.id)).toBe(false);
    expect(await database.finishAiCall(a.id, second.id, 'FAILED', null)).toBe(true);
    expect(
      await database.finishAiCall(a.id, second.id, 'SUCCEEDED', {
        inputTokens: 10,
        outputTokens: 5,
        costMicroUsd: 100,
        providerCalls: 1,
      }),
    ).toBe(false);
    // A falha sem custo medido não consome o teto: o gasto continua zero.
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 1,
      failedCalls: 1,
      spentMicroUsd: 0,
      usage: { inputTokens: null, outputTokens: null, costMicroUsd: null, unmeasuredCostCalls: 1 },
    });
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
    await spend(a.id, 100);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
  });

  it('reserves and starts in one transaction and refunds only a consultation never dispatched', async () => {
    const a = await tenant();
    await setCap(a.id, 100);
    const begun = await Promise.all(
      Array.from({ length: 3 }, () =>
        database.beginAiCall({ tenantId: a.id, source: 'SALES', model: 'eve:test-model' }),
      ),
    );
    expect(begun.every((result) => result.status === 'started')).toBe(true);
    const [dispatched, unused] = begun.flatMap((result) =>
      result.status === 'started' ? [result.id] : [],
    );
    if (!dispatched || !unused) throw new Error('started consultations required');
    expect(
      await database.finishAiCall(a.id, dispatched, 'SUCCEEDED', {
        inputTokens: 10,
        outputTokens: 5,
        costMicroUsd: 100,
        providerCalls: 1,
      }),
    ).toBe(true);
    expect(
      await database.beginAiCall({ tenantId: a.id, source: 'SALES', model: 'eve:test' }),
    ).toMatchObject({
      status: 'limit',
    });
    expect(await database.abandonAiCall(a.id, unused)).toBe(true);
    expect(await database.abandonAiCall(a.id, unused)).toBe(false);
    expect(await database.abandonAiCall(a.id, dispatched)).toBe(false);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });

    const suspended = await tenant();
    await admin.query("UPDATE tenants SET operational_status='SUSPENDED' WHERE id=$1", [
      suspended.id,
    ]);
    expect(
      await database.beginAiCall({ tenantId: suspended.id, source: 'SALES', model: 'eve:test' }),
    ).toEqual({ status: 'inactive' });
  });

  it('rechecks a lowered ceiling before dispatch while retaining consultations already started', async () => {
    const a = await tenant();
    await setCap(a.id, 1000);
    const first = await call(a.id);
    if (first.status !== 'reserved') throw new Error('reservation required');
    await setCap(a.id, 0);
    expect(await database.startAiCall(a.id, first.id)).toBe(false);
    expect(await database.cancelAiCall(a.id, first.id)).toBe(true);
    await setCap(a.id, 1000);
    const [startedId, waitingId] = await Promise.all([call(a.id), call(a.id)]).then((pair) =>
      pair.map((r) => {
        if (r.status !== 'reserved') throw new Error('reservation required');
        return r.id;
      }),
    );
    expect(await database.startAiCall(a.id, startedId!)).toBe(true);
    await database.finishAiCall(a.id, startedId!, 'SUCCEEDED', {
      inputTokens: 1,
      outputTokens: 1,
      costMicroUsd: 100,
      providerCalls: 1,
    });
    await setCap(a.id, 100);
    expect(await database.startAiCall(a.id, waitingId!)).toBe(false);
    expect(await database.cancelAiCall(a.id, waitingId!)).toBe(true);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    await setCap(a.id, 101);
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
  });

  it('expires only reservations that never started and preserves uncertain use across a new process', async () => {
    const a = await tenant();
    const first = await call(a.id);
    if (first.status !== 'reserved') throw new Error('reservation required');
    await admin.query(
      "UPDATE ai_usage_calls SET lease_until=now()-interval '1 second' WHERE id=$1",
      [first.id],
    );
    expect(await database.startAiCall(a.id, first.id)).toBe(false);
    const second = await call(a.id);
    if (second.status !== 'reserved') throw new Error('expired reservation was not released');
    expect(
      (await admin.query('SELECT status FROM ai_usage_calls WHERE id=$1', [first.id])).rows[0]
        .status,
    ).toBe('CANCELLED');
    expect(await database.startAiCall(a.id, second.id)).toBe(true);
    await admin.query("UPDATE ai_usage_calls SET lease_until=now()-interval '1 day' WHERE id=$1", [
      second.id,
    ]);
    const restarted = createDatabase(restrictedUrl);
    try {
      expect(await restarted.getAiUsage(a.owner, a.id)).toMatchObject({
        usedCalls: 1,
        startedCalls: 1,
        spentMicroUsd: 0,
        usage: { costMicroUsd: null, unmeasuredCostCalls: 1 },
      });
      expect(
        await restarted.finishAiCall(a.id, second.id, 'SUCCEEDED', {
          inputTokens: 0,
          outputTokens: 0,
          costMicroUsd: 0,
          providerCalls: 1,
        }),
      ).toBe(true);
      expect(await restarted.getAiUsage(a.owner, a.id)).toMatchObject({
        usedCalls: 1,
        succeededCalls: 1,
        spentMicroUsd: 0,
        usage: { costMicroUsd: 0, unmeasuredCostCalls: 0 },
      });
    } finally {
      await restarted.close();
    }
  });

  it('buckets the month in America/Sao_Paulo and starts a new allowance next month', async () => {
    const a = await tenant();
    await setCap(a.id, 100);
    const spentId = await spend(a.id, 100);
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    await admin.query(
      "UPDATE ai_usage_calls SET period_start=(date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo')-interval '1 month')::date WHERE id=$1",
      [spentId],
    );
    const expected = (
      await admin.query(
        "SELECT to_char(date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo'),'YYYY-MM-DD') AS start",
      )
    ).rows[0].start;
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      periodStart: expected,
      usedCalls: 0,
      spentMicroUsd: 0,
      usage: { costMicroUsd: null, unmeasuredCostCalls: 0 },
    });
    const next = await call(a.id);
    if (next.status !== 'reserved') throw new Error('new month reservation required');
    expect(
      (
        await admin.query(
          "SELECT to_char(period_start,'YYYY-MM-DD') AS start FROM ai_usage_calls WHERE id=$1",
          [next.id],
        )
      ).rows[0].start,
    ).toBe(expected);
    // O gasto antigo, movido de volta ao mês de Brasília, volta a bloquear.
    await admin.query(
      "UPDATE ai_usage_calls SET period_start=(date_trunc('month',now() AT TIME ZONE 'America/Sao_Paulo'))::date WHERE id=$1",
      [spentId],
    );
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
  });

  it('enforces row policies independently of the application membership checks', async () => {
    const a = await tenant();
    const b = await tenant();
    await call(a.id);
    await call(b.id);
    const restricted = new Pool({ connectionString: restrictedUrl });
    const c = await restricted.connect();
    try {
      const role = (
        await c.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user')
      ).rows[0];
      expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
      await c.query('BEGIN');
      await c.query(
        "SELECT set_config('app.auth_subject',$1,true),set_config('app.tenant_id',$2,true)",
        [a.member, a.id],
      );
      expect(
        (await c.query('SELECT tenant_id FROM ai_usage_calls')).rows.map((r) => r.tenant_id),
      ).toEqual([a.id]);
      expect(
        (await c.query('SELECT tenant_id FROM ai_usage_policies WHERE tenant_id=$1', [b.id])).rows,
      ).toEqual([]);
      expect(
        (
          await c.query('UPDATE ai_usage_policies SET monthly_cap_micro_usd=0 WHERE tenant_id=$1', [
            a.id,
          ])
        ).rowCount,
      ).toBe(0);
      await c.query('ROLLBACK');
      // Nem o dono escreve o próprio teto: só o catálogo da plataforma.
      await c.query('BEGIN');
      await c.query(
        "SELECT set_config('app.auth_subject',$1,true),set_config('app.tenant_id',$2,true)",
        [a.owner, a.id],
      );
      expect(
        (
          await c.query('UPDATE ai_usage_policies SET monthly_cap_micro_usd=0 WHERE tenant_id=$1', [
            a.id,
          ])
        ).rowCount,
      ).toBe(0);
      await c.query('ROLLBACK');
    } finally {
      c.release();
      await restricted.end();
    }
  });

  it('shares the same ceiling when concurrent callers vary UUID letter casing', async () => {
    const a = await tenant();
    await setCap(a.id, 0);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => call(i % 2 ? a.id.toUpperCase() : a.id)),
    );
    expect(results.filter((r) => r.status === 'reserved')).toHaveLength(0);
    expect(results.every((r) => r.status === 'limit')).toBe(true);
    await setCap(a.id, null);
    expect(await call(a.id.toUpperCase())).toMatchObject({ status: 'reserved' });
  });
});
