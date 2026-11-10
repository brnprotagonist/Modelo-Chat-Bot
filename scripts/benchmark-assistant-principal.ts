import { Pool } from 'pg';
import { setTenantPrincipal } from '../packages/database/src/principal.js';

// Read-only network benchmark; no tenant records, inference or messages are touched.
if (process.env.ASSISTANT_PRINCIPAL_BENCHMARK !== 'read-only' || !process.env.DATABASE_URL)
  throw new Error('Explicit read-only benchmark environment required');
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const samples: Record<'serial' | 'grouped', number[]> = { serial: [], grouped: [] };
try {
  const client = await pool.connect();
  try {
    for (let iteration = 0; iteration < 8; iteration++) {
      for (const mode of ['serial', 'grouped'] as const) {
        await client.query('BEGIN READ ONLY');
        try {
          const start = performance.now();
          if (mode === 'serial') {
            await client.query("SELECT set_config('app.auth_subject', $1, true)", ['benchmark']);
            await client.query("SELECT set_config('app.tenant_id', $1, true)", [
              '28000000-0000-4000-8000-000000000001',
            ]);
            await client.query("SELECT set_config('app.platform_support', 'false', true)");
            await client.query("SELECT set_config('app.platform_catalog', 'false', true)");
          } else {
            await setTenantPrincipal(client, 'benchmark', '28000000-0000-4000-8000-000000000001');
          }
          const elapsed = performance.now() - start;
          const check = await client.query(
            "SELECT current_setting('app.auth_subject') = 'benchmark' AND current_setting('app.tenant_id') = '28000000-0000-4000-8000-000000000001' AND current_setting('app.platform_support') = 'false' AND current_setting('app.platform_catalog') = 'false' AND current_setting('transaction_read_only') = 'on' AS valid",
          );
          if (!check.rows[0]?.valid) throw new Error('principal_mismatch');
          if (iteration) samples[mode].push(elapsed);
        } finally {
          await client.query('ROLLBACK');
        }
      }
    }
  } finally {
    client.release();
  }
  const summarize = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      samples: values.length,
      medianMs: Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(1)),
      minMs: Number(sorted[0]!.toFixed(1)),
      maxMs: Number(sorted.at(-1)!.toFixed(1)),
    };
  };
  console.log(
    JSON.stringify({
      scope: 'transaction_principal_only',
      serial: { queries: 4, ...summarize(samples.serial) },
      grouped: { queries: 1, ...summarize(samples.grouped) },
    }),
  );
} finally {
  await pool.end();
}
