import pg from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { createTenantTransaction } from '../src/tenant-transaction.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;

describeWithDatabase('transação de worker', () => {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  afterAll(() => pool.end());

  /** Conta as idas ao banco de uma transação pelo cliente que o pool entrega. */
  async function countRoundTrips<T>(run: () => Promise<T>) {
    const statements: string[] = [];
    const connect = pool.connect.bind(pool);
    const spy = async () => {
      const client = await connect();
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      (client as unknown as { query: unknown }).query = (...args: unknown[]) => {
        statements.push(String(args[0]));
        return query(...args);
      };
      const release = client.release.bind(client);
      client.release = (error?: boolean | Error) => {
        (client as unknown as { query: unknown }).query = query;
        release(error);
      };
      return client;
    };
    (pool as unknown as { connect: unknown }).connect = spy;
    try {
      return { result: await run(), statements };
    } finally {
      (pool as unknown as { connect: unknown }).connect = connect;
    }
  }

  it('abre a transação e fixa o worker e o Tenant numa única ida', async () => {
    const transactions = createTenantTransaction(pool);
    const tenantId = '11111111-1111-4111-8111-111111111111';
    const { result, statements } = await countRoundTrips(() =>
      transactions.asWorker('sales', tenantId, async (client) => {
        const settings = await client.query<{ worker: string; tenant: string }>(
          `SELECT current_setting('app.worker') AS worker,
                  current_setting('app.tenant_id') AS tenant`,
        );
        return settings.rows[0];
      }),
    );

    // Cada ida ao Neon custa centenas de milissegundos em produção: abrir,
    // consultar e confirmar são três idas, não cinco.
    expect(statements).toHaveLength(3);
    expect(statements[0]).toMatch(/^BEGIN; SELECT set_config/);
    expect(statements[2]).toBe('COMMIT');
    // set_config local só sobrevive à instrução seguinte dentro da transação aberta.
    expect(result).toEqual({ worker: 'sales', tenant: tenantId });
  });

  it('não deixa a configuração vazar depois da transação', async () => {
    const transactions = createTenantTransaction(pool);
    await transactions.asWorker('sales', '11111111-1111-4111-8111-111111111111', async () => null);
    const client = await pool.connect();
    try {
      const after = await client.query<{ worker: string | null }>(
        `SELECT NULLIF(current_setting('app.worker', true), '') AS worker`,
      );
      expect(after.rows[0]?.worker ?? null).toBeNull();
    } finally {
      client.release();
    }
  });

  it('guarda valores com aspas e barras sem alterar nem injetar SQL', async () => {
    const transactions = createTenantTransaction(pool);
    const phoneNumberId = `num'ero\\"; SELECT 1; --`;
    const value = await transactions.asWebhookPhoneNumber(phoneNumberId, async (client) => {
      const setting = await client.query<{ value: string }>(
        `SELECT current_setting('app.phone_number_id') AS value`,
      );
      return setting.rows[0]?.value;
    });
    expect(value).toBe(phoneNumberId);
  });

  it('desfaz a transação quando o trabalho falha', async () => {
    const transactions = createTenantTransaction(pool);
    await expect(
      transactions.asWorker('sales', null, async (client) => {
        await client.query('SELECT 1/0');
      }),
    ).rejects.toThrow(/division by zero/);
    const check = await pool.query<{ one: number }>('SELECT 1 AS one');
    expect(check.rows[0]?.one).toBe(1);
  });
});
