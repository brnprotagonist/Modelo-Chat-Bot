import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));
const migrationVersion = '0074_catalog_charged_by.sql';
const tenantId = '74000000-0000-4000-8000-000000000001';
const authSubject = 'auth-t1-charged-by-migration';

async function migrationFiles() {
  return (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
}

async function applyMigrationFile(client: PoolClient, filename: string) {
  await client.query(await readFile(join(migrationsDir, filename), 'utf8'));
}

async function dropScratchDatabase(admin: Pool, name: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await admin.query<{ open: number }>(
      `SELECT count(*)::int AS open FROM pg_stat_activity WHERE datname = $1`,
      [name],
    );
    if ((result.rows[0]?.open ?? 0) === 0) {
      await admin.query(`DROP DATABASE IF EXISTS ${name}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
}

const legacyEntry = (name: string, unit?: string) => ({
  kind: 'SERVICE',
  name,
  priceCents: 15000,
  ...(unit ? { unit } : {}),
});
const companyConfiguration = (entries: unknown[]) => ({
  businessSummary: 'Serviços.',
  pricingPolicy: 'FIXED',
  requiredCustomerData: 'Nome.',
  handoffRules: 'Humano nas exceções.',
  catalogEntries: entries,
});

async function seed(client: PoolClient) {
  await client.query(`INSERT INTO admin_identities (auth_subject, email) VALUES ($1, $2)`, [
    authSubject,
    'charged-by-migration@example.test',
  ]);
  await client.query(
    `INSERT INTO tenants (id, slug, name) VALUES ($1, 'tenant-t1-cb', 'Tenant T1')`,
    [tenantId],
  );
  await client.query(
    `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
     VALUES ($1, 1, $2::jsonb, $3)`,
    [
      tenantId,
      JSON.stringify([
        legacyEntry('Sessão', 'SESSION'),
        legacyEntry('Unidade', 'UNIT'),
        legacyEntry('Curso', 'COURSE'),
        legacyEntry('Sem base', 'UNSPECIFIED'),
        legacyEntry('Sem chave'),
      ]),
      authSubject,
    ],
  );
  await client.query(
    `INSERT INTO assistant_drafts
       (tenant_id, assistant_name, personality, objective_text, company_configuration,
        updated_by_auth_subject)
     VALUES ($1, 'Lia', 'FRIENDLY_CLOSE', 'Atender.', $2::jsonb, $3)`,
    [
      tenantId,
      JSON.stringify(
        companyConfiguration([legacyEntry('Rascunho sessão', 'SESSION'), legacyEntry('Rascunho')]),
      ),
      authSubject,
    ],
  );
  await client.query(
    `INSERT INTO assistant_profile_versions
       (tenant_id, version, draft_revision, assistant_name, personality, objective_text,
        company_configuration, published_by_auth_subject)
     VALUES ($1, 1, 1, 'Lia', 'FRIENDLY_CLOSE', 'Atender.', $2::jsonb, $3)`,
    [
      tenantId,
      JSON.stringify(
        companyConfiguration([
          legacyEntry('Publicado curso', 'COURSE'),
          legacyEntry('Publicado sem base', 'UNSPECIFIED'),
        ]),
      ),
      authSubject,
    ],
  );
  await client.query(
    `INSERT INTO assistant_configurator_sessions (tenant_id, session)
     VALUES ($1, $2::jsonb)`,
    [
      tenantId,
      JSON.stringify({
        configuration: {
          proposedCatalogEntries: [legacyEntry('Joy unidade', 'UNIT')],
        },
      }),
    ],
  );
}

describeWithDatabase('migration 0074 catalog chargedBy', () => {
  it('converts SESSION/UNIT/COURSE/UNSPECIFIED/missing in every persisted copy and removes unit', async () => {
    if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
    const name = `pulso_t1_migration_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const admin = new Pool({ connectionString: databaseUrl, max: 1 });
    try {
      await admin.query(`CREATE DATABASE ${name}`);
      const scratchUrl = new URL(databaseUrl);
      scratchUrl.pathname = `/${name}`;
      const scratch = new Pool({ connectionString: scratchUrl.toString(), max: 1 });
      try {
        const client = await scratch.connect();
        try {
          for (const filename of await migrationFiles()) {
            if (filename === migrationVersion) continue;
            await applyMigrationFile(client, filename);
          }
          await seed(client);
          await applyMigrationFile(client, migrationVersion);

          const catalog = await client.query<{ entries: Array<Record<string, unknown>> }>(
            `SELECT entries FROM assistant_catalog_versions WHERE tenant_id = $1 AND version = 1`,
            [tenantId],
          );
          expect(catalog.rows[0]?.entries.map((entry) => entry.chargedBy)).toEqual([
            'por sessão',
            'por unidade',
            'por curso completo',
            '',
            '',
          ]);

          const draft = await client.query<{
            companyConfiguration: { catalogEntries: Array<Record<string, unknown>> };
          }>(
            `SELECT company_configuration AS "companyConfiguration" FROM assistant_drafts
               WHERE tenant_id = $1`,
            [tenantId],
          );
          expect(
            draft.rows[0]?.companyConfiguration.catalogEntries.map((entry) => entry.chargedBy),
          ).toEqual(['por sessão', '']);

          const profile = await client.query<{
            companyConfiguration: { catalogEntries: Array<Record<string, unknown>> };
          }>(
            `SELECT company_configuration AS "companyConfiguration"
               FROM assistant_profile_versions WHERE tenant_id = $1 AND version = 1`,
            [tenantId],
          );
          expect(
            profile.rows[0]?.companyConfiguration.catalogEntries.map((entry) => entry.chargedBy),
          ).toEqual(['por curso completo', '']);

          const session = await client.query<{
            session: {
              configuration: { proposedCatalogEntries: Array<Record<string, unknown>> };
            };
          }>(`SELECT session FROM assistant_configurator_sessions WHERE tenant_id = $1`, [
            tenantId,
          ]);
          expect(
            session.rows[0]?.session.configuration.proposedCatalogEntries.map(
              (entry) => entry.chargedBy,
            ),
          ).toEqual(['por unidade']);

          const remaining = await client.query<{ count: number }>(
            `SELECT (
                 (SELECT count(*) FROM assistant_catalog_versions v,
                    jsonb_array_elements(v.entries) e
                  WHERE v.tenant_id = $1 AND e ? 'unit')
                 + (SELECT count(*) FROM assistant_drafts d,
                      jsonb_array_elements(d.company_configuration -> 'catalogEntries') e
                    WHERE d.tenant_id = $1 AND e ? 'unit')
                 + (SELECT count(*) FROM assistant_profile_versions p,
                      jsonb_array_elements(p.company_configuration -> 'catalogEntries') e
                    WHERE p.tenant_id = $1 AND e ? 'unit')
                 + (SELECT count(*) FROM assistant_configurator_sessions s,
                      jsonb_array_elements(
                        s.session -> 'configuration' -> 'proposedCatalogEntries') e
                    WHERE s.tenant_id = $1 AND e ? 'unit')
                 + (SELECT count(*) FROM assistant_catalog_versions v,
                      jsonb_array_elements(v.entries) e
                    WHERE v.tenant_id = $1 AND NOT (e ? 'chargedBy'))
               )::int AS count`,
            [tenantId],
          );
          expect(remaining.rows[0]?.count).toBe(0);
        } finally {
          client.release();
        }
      } finally {
        await scratch.end();
      }
    } finally {
      await dropScratchDatabase(admin, name);
      await admin.end();
    }
  }, 180_000);
});
