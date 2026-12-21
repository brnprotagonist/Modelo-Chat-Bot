import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { AiUsageLimitError, runMeteredAiCall } from '../src/ai-usage.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;

withDatabase('metering at the external consultation boundary', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl!);
  });
  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  async function tenant(capMicroUsd: number | null = null) {
    const tenantId = randomUUID(),
      owner = 'meter-' + tenantId;
    await admin.query("INSERT INTO tenants(id,slug,name) VALUES ($1,$2,'Medição teste')", [
      tenantId,
      owner,
    ]);
    await admin.query('INSERT INTO admin_identities(auth_subject,email) VALUES ($1,$2)', [
      owner,
      owner + '@example.test',
    ]);
    await admin.query(
      "INSERT INTO memberships(tenant_id,auth_subject,role) VALUES ($1,$2,'OWNER')",
      [tenantId, owner],
    );
    if (capMicroUsd !== null)
      await admin.query(
        'INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd) VALUES ($1,$2) ON CONFLICT (tenant_id) DO UPDATE SET monthly_cap_micro_usd=EXCLUDED.monthly_cap_micro_usd',
        [tenantId, capMicroUsd],
      );
    return { tenantId, owner };
  }

  it('never reaches the provider when capacity is denied', async () => {
    const a = await tenant(0);
    let externalCalls = 0;
    await expect(
      runMeteredAiCall({
        database,
        tenantId: a.tenantId,
        source: 'SALES',
        model: 'eve:test',
        run: async () => {
          externalCalls++;
          return 'must not run';
        },
      }),
    ).rejects.toBeInstanceOf(AiUsageLimitError);
    expect(externalCalls).toBe(0);
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({ usedCalls: 0 });
  });

  it('blocks the next consultation once recorded spend reaches the cap', async () => {
    const a = await tenant(100);
    let externalCalls = 0;
    const consult = () =>
      runMeteredAiCall({
        database,
        tenantId: a.tenantId,
        source: 'SIMULATION',
        model: 'direct:test',
        run: async (report) => {
          externalCalls++;
          report({ inputTokens: 0, outputTokens: 0, costMicroUsd: 100, providerCalls: 1 });
          return 'valid reply';
        },
      });
    await expect(consult()).resolves.toBe('valid reply');
    await expect(consult()).rejects.toBeInstanceOf(AiUsageLimitError);
    expect(externalCalls).toBe(1);
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({
      usedCalls: 1,
      succeededCalls: 1,
      spentMicroUsd: 100,
      usage: { costMicroUsd: 100, unmeasuredCostCalls: 0 },
    });
  });

  it('retains failed or timed out consultations as consumed and does not retry the provider', async () => {
    const a = await tenant();
    let externalCalls = 0;
    await expect(
      runMeteredAiCall({
        database,
        tenantId: a.tenantId,
        source: 'CONFIGURATOR_TEXT',
        model: 'config:test',
        run: async () => {
          externalCalls++;
          throw new Error('provider timed out after acceptance');
        },
      }),
    ).rejects.toThrow('provider timed out after acceptance');
    expect(externalCalls).toBe(1);
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({
      usedCalls: 1,
      failedCalls: 1,
      usage: { inputTokens: null, outputTokens: null, costMicroUsd: null, unmeasuredCostCalls: 1 },
    });
  });

  it('returns only a reservation aborted before dispatch', async () => {
    const a = await tenant();
    const abort = new AbortController();
    let externalCalls = 0;
    const abortAfterReservation = {
      ...database,
      reserveAiCall: async (input: Parameters<typeof database.reserveAiCall>[0]) => {
        const reserved = await database.reserveAiCall(input);
        abort.abort();
        return reserved;
      },
    };
    await expect(
      runMeteredAiCall({
        database: abortAfterReservation,
        tenantId: a.tenantId,
        source: 'CONFIGURATOR_AUDIO',
        model: 'audio:test',
        signal: abort.signal,
        run: async () => {
          externalCalls++;
          return 'must not run';
        },
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(externalCalls).toBe(0);
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({ usedCalls: 0 });
  });

  it('does not dispatch a reservation whose lease expired before start', async () => {
    const a = await tenant();
    let externalCalls = 0;
    const expireAfterReservation = {
      ...database,
      reserveAiCall: async (input: Parameters<typeof database.reserveAiCall>[0]) => {
        const reserved = await database.reserveAiCall(input);
        if (reserved.status === 'reserved')
          await admin.query(
            "UPDATE ai_usage_calls SET lease_until=now()-interval '1 second' WHERE id=$1",
            [reserved.id],
          );
        return reserved;
      },
    };
    await expect(
      runMeteredAiCall({
        database: expireAfterReservation,
        tenantId: a.tenantId,
        source: 'MEDIA_INTERPRETATION',
        model: 'vision:test',
        run: async () => {
          externalCalls++;
          return 'must not run';
        },
      }),
    ).rejects.toBeInstanceOf(AiUsageLimitError);
    expect(externalCalls).toBe(0);
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({ usedCalls: 0 });
  });

  it('fails closed before the provider if the ledger is unavailable', async () => {
    const a = await tenant();
    let externalCalls = 0;
    const unavailable = {
      ...database,
      reserveAiCall: async () => {
        throw new Error('storage unavailable');
      },
    };
    await expect(
      runMeteredAiCall({
        database: unavailable,
        tenantId: a.tenantId,
        source: 'SALES',
        model: 'eve:test',
        run: async () => {
          externalCalls++;
          return 'must not run';
        },
      }),
    ).rejects.toThrow('storage unavailable');
    expect(externalCalls).toBe(0);
  });

  it('keeps an unrecorded consultation started and unmeasured when recording its result fails', async () => {
    const a = await tenant(10);
    let externalCalls = 0;
    const unavailable = {
      ...database,
      finishAiCall: async () => {
        throw new Error('recording unavailable');
      },
    };
    await expect(
      runMeteredAiCall({
        database: unavailable,
        tenantId: a.tenantId,
        source: 'MEDIA_TRANSCRIPTION',
        model: 'audio:test',
        run: async (report) => {
          externalCalls++;
          report({ inputTokens: 4, outputTokens: 2, costMicroUsd: 10, providerCalls: 1 });
          return 'transcript';
        },
      }),
    ).rejects.toThrow('recording unavailable');
    expect(externalCalls).toBe(1);
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({
      usedCalls: 1,
      startedCalls: 1,
      spentMicroUsd: 0,
      usage: { costMicroUsd: null, unmeasuredCostCalls: 1 },
    });
    // Sem custo gravado, o gasto registrado continua zero: o desvio de uma
    // chamada em andamento é aceito pelo desenho do teto em US$.
    expect(
      await database.reserveAiCall({ tenantId: a.tenantId, source: 'SALES', model: 'eve:test' }),
    ).toMatchObject({ status: 'reserved' });
  });

  it('treats invalid measurements as unknown instead of inventing zero', async () => {
    const a = await tenant();
    await expect(
      runMeteredAiCall({
        database,
        tenantId: a.tenantId,
        source: 'SALES',
        model: 'eve:test',
        run: async (report) => {
          report({
            inputTokens: Number.NaN,
            outputTokens: -1,
            costMicroUsd: Number.POSITIVE_INFINITY,
            providerCalls: 1,
          });
          return 'valid reply with unusable metrics';
        },
      }),
    ).resolves.toBe('valid reply with unusable metrics');
    expect(await database.getAiUsage(a.owner, a.tenantId)).toMatchObject({
      usedCalls: 1,
      succeededCalls: 1,
      usage: {
        inputTokens: null,
        outputTokens: null,
        costMicroUsd: null,
        providerCalls: 1,
        unmeasuredCostCalls: 1,
      },
    });
  });
});
