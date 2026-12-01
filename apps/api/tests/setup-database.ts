import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeEach } from 'vitest';
import { seedCompleteAssistant } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;

function fixturePool() {
  return new Pool({ connectionString: process.env.TEST_DATABASE_URL });
}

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

  // Portão do Meu Assistente (#460): empresa com a IA ligada precisa das
  // perguntas obrigatórias respondidas para o worker responder. Os fixtures
  // que só querem exercitar o atendimento recebem um perfil completo por
  // padrão; cenários que testam o portão criam o próprio perfil em aberto.
  beforeEach(async () => {
    const pool = fixturePool();
    try {
      const ready = await pool.query<{ ready: boolean }>(
        `SELECT to_regclass('tenants') IS NOT NULL
            AND to_regclass('assistant_profile_active') IS NOT NULL AS ready`,
      );
      if (!ready.rows[0]?.ready) return;
      const tenants = await pool.query<{ id: string }>(
        `SELECT t.id FROM tenants t
         WHERE t.ai_enabled
           AND t.slug NOT LIKE 'assistant-publication%'
           AND NOT EXISTS (SELECT 1 FROM assistant_profile_active a WHERE a.tenant_id = t.id)`,
      );
      for (const tenant of tenants.rows) await seedCompleteAssistant(pool, tenant.id);
    } finally {
      await pool.end();
    }
  });

  afterAll(async () => {
    try {
      await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await admin.end();
      process.env.TEST_DATABASE_URL = databaseUrl;
    }
  });
}
