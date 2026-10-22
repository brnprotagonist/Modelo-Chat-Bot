import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll } from 'vitest';

const databaseUrl = process.env.TEST_DATABASE_URL;

if (databaseUrl) {
  // Workers claim jobs across tenants. Each test file needs its own schema so
  // pending jobs from another suite cannot be sent through this suite's mocks.
  const schema = `api_test_${randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString: databaseUrl });
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const scopedUrl = new URL(databaseUrl);
  scopedUrl.searchParams.set(
    'options',
    `${scopedUrl.searchParams.get('options') ?? ''} -c search_path=${schema}`.trim(),
  );
  process.env.TEST_DATABASE_URL = scopedUrl.toString();

  afterAll(async () => {
    try {
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await admin.end();
      process.env.TEST_DATABASE_URL = databaseUrl;
    }
  });
}
