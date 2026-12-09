import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;

withDatabase('AI consultation quota and ledger with RLS', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let restrictedUrl: string;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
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

  it('allows exactly the remaining slots under simultaneous requests and isolates another tenant', async () => {
    const a = await tenant();
    const b = await tenant();
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      monthlyCallLimit: null,
      revision: 0,
      usedCalls: 0,
    });
    expect(
      await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 2, revision: 0 }),
    ).toMatchObject({ status: 'ok', revision: 1 });
    const results = await Promise.all(Array.from({ length: 10 }, () => call(a.id)));
    expect(results.filter((result) => result.status === 'reserved')).toHaveLength(2);
    expect(results.filter((result) => result.status === 'limit')).toHaveLength(8);
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 2,
      monthlyCallLimit: 2,
    });
    expect(await call(b.id)).toMatchObject({ status: 'reserved' });
    expect(await database.getAiUsage(b.owner, b.id)).toMatchObject({
      usedCalls: 1,
      monthlyCallLimit: null,
    });
  });

  it('denies member and cross-tenant edits and rejects stale or invalid limits', async () => {
    const a = await tenant();
    const b = await tenant();
    expect(
      await database.setAiUsageLimit(a.member, a.id, { monthlyCallLimit: 1, revision: 0 }),
    ).toMatchObject({ status: 'forbidden' });
    expect(
      await database.setAiUsageLimit(a.owner, b.id, { monthlyCallLimit: 1, revision: 0 }),
    ).toMatchObject({ status: 'forbidden' });
    expect(await database.getAiUsage(a.owner, b.id)).toBeNull();
    expect(await database.getAiUsage(a.member, a.id)).toMatchObject({ canEdit: false });
    expect(
      await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 0, revision: 0 }),
    ).toMatchObject({ status: 'ok', revision: 1 });
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    expect(
      await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: null, revision: 0 }),
    ).toMatchObject({ status: 'conflict' });
    for (const invalid of [-1, 1.5, 1_000_001, Number.NaN]) {
      expect(
        await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: invalid, revision: 1 }),
      ).toMatchObject({ status: 'invalid' });
    }
    expect(
      await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: null, revision: 1 }),
    ).toMatchObject({ status: 'ok', revision: 2 });
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
  });

  it('returns capacity only before dispatch and never refunds a started or failed consultation', async () => {
    const a = await tenant();
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 1, revision: 0 });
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
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 1,
      failedCalls: 1,
      usage: { inputTokens: null, outputTokens: null, costMicroUsd: null, unmeasuredCostCalls: 1 },
    });
  });

  it('reserves and starts in one transaction and refunds only a consultation never dispatched', async () => {
    const a = await tenant();
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 2, revision: 0 });
    const begun = await Promise.all(
      Array.from({ length: 5 }, () =>
        database.beginAiCall({ tenantId: a.id, source: 'SALES', model: 'eve:test-model' }),
      ),
    );
    expect(begun.filter((result) => result.status === 'limit')).toHaveLength(3);
    const [dispatched, unused] = begun.flatMap((result) =>
      result.status === 'started' ? [result.id] : [],
    );
    if (!dispatched || !unused) throw new Error('two started consultations required');
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 2,
      startedCalls: 2,
    });
    expect(await call(a.id)).toMatchObject({ status: 'limit' });

    expect(await database.abandonAiCall(a.id, unused)).toBe(true);
    expect(await database.abandonAiCall(a.id, unused)).toBe(false);
    expect(
      await database.finishAiCall(a.id, dispatched, 'SUCCEEDED', {
        inputTokens: 10,
        outputTokens: 5,
        costMicroUsd: 100,
        providerCalls: 1,
      }),
    ).toBe(true);
    expect(await database.abandonAiCall(a.id, dispatched)).toBe(false);
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 1,
      succeededCalls: 1,
      startedCalls: 0,
    });
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });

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
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 2, revision: 0 });
    const first = await call(a.id);
    if (first.status !== 'reserved') throw new Error('reservation required');
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 0, revision: 1 });
    expect(await database.startAiCall(a.id, first.id)).toBe(false);
    expect(await database.cancelAiCall(a.id, first.id)).toBe(true);
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 2, revision: 2 });
    const reservations = await Promise.all([call(a.id), call(a.id)]);
    const ids = reservations.map((r) => {
      if (r.status !== 'reserved') throw new Error('reservation required');
      return r.id;
    });
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 1, revision: 3 });
    const started = await Promise.all(ids.map((id) => database.startAiCall(a.id, id)));
    expect(started.filter(Boolean)).toHaveLength(1);
    for (let i = 0; i < ids.length; i++) {
      if (started[i]) expect(await database.cancelAiCall(a.id, ids[i]!)).toBe(false);
      else expect(await database.cancelAiCall(a.id, ids[i]!)).toBe(true);
    }
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 1,
      startedCalls: 1,
    });
  });

  it('expires only reservations that never started and preserves uncertain use across a new process', async () => {
    const a = await tenant();
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 1, revision: 0 });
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
      expect(
        await restarted.reserveAiCall({
          tenantId: a.id,
          source: 'SIMULATION',
          model: 'direct:test',
        }),
      ).toMatchObject({ status: 'limit' });
      expect(await restarted.getAiUsage(a.owner, a.id)).toMatchObject({
        usedCalls: 1,
        startedCalls: 1,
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
        usage: { costMicroUsd: 0, unmeasuredCostCalls: 0 },
      });
    } finally {
      await restarted.close();
    }
  });

  it('starts a new UTC monthly allowance without moving an old consultation into it', async () => {
    const a = await tenant();
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 1, revision: 0 });
    const old = await call(a.id);
    if (old.status !== 'reserved') throw new Error('reservation required');
    await database.startAiCall(a.id, old.id);
    await database.finishAiCall(a.id, old.id, 'SUCCEEDED', {
      inputTokens: 12,
      outputTokens: 3,
      costMicroUsd: 100,
      providerCalls: 1,
    });
    await admin.query(
      "UPDATE ai_usage_calls SET period_start=(date_trunc('month',now() AT TIME ZONE 'UTC')-interval '1 month')::date WHERE id=$1",
      [old.id],
    );
    const expected = (
      await admin.query(
        "SELECT to_char(date_trunc('month',now() AT TIME ZONE 'UTC'),'YYYY-MM-DD') AS start",
      )
    ).rows[0].start;
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      periodStart: expected,
      usedCalls: 0,
      usage: { costMicroUsd: null, unmeasuredCostCalls: 0 },
    });
    expect(await call(a.id)).toMatchObject({ status: 'reserved' });
    expect(await call(a.id)).toMatchObject({ status: 'limit' });
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({
      usedCalls: 1,
      usage: { inputTokens: null, costMicroUsd: null },
    });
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
          await c.query('UPDATE ai_usage_policies SET monthly_call_limit=0 WHERE tenant_id=$1', [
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
    await database.setAiUsageLimit(a.owner, a.id, { monthlyCallLimit: 1, revision: 0 });
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) => call(i % 2 ? a.id.toUpperCase() : a.id)),
    );
    expect(results.filter((r) => r.status === 'reserved')).toHaveLength(1);
    expect(await database.getAiUsage(a.owner, a.id)).toMatchObject({ usedCalls: 1 });
  });
});
