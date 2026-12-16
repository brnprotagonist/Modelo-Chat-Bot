import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';
import { createDatabase, normalizeCatalogEntry } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));
const migrationVersion = '0075_catalog_charged_by.sql';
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

/** Mesma impressão digital do ensaio de release (`scripts/verify-audit-database.ts`). */
async function publishedFingerprints(client: PoolClient) {
  const value: Record<string, unknown> = {};
  for (const table of [
    'assistant_profile_active',
    'assistant_profile_versions',
    'assistant_catalog_active',
    'assistant_catalog_versions',
  ]) {
    value[table] = (
      await client.query(
        "SELECT count(*)::int AS count,md5(COALESCE(jsonb_agg(to_jsonb(x) ORDER BY to_jsonb(x)::text)::text,'[]')) AS fingerprint FROM public." +
          `"${table}" x`,
      )
    ).rows[0];
  }
  return value;
}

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
    `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
     VALUES ($1, $2, 'OWNER', true)`,
    [tenantId, authSubject],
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
        { kind: 'SERVICE', name: 'Com base', priceCents: 15000, chargedBy: 'por turma' },
      ]),
      authSubject,
    ],
  );
  await client.query(`INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)`, [
    tenantId,
  ]);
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
  await client.query(`INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)`, [
    tenantId,
  ]);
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

describe('migration numbers', () => {
  it('não repete número de migration novo (o migrador chaveia pelo nome inteiro)', async () => {
    // 0014/0015/0027 já existiam em duplicidade antes desta trava e foram
    // aplicados com a versão pelo nome cheio; número novo não pode colidir.
    const legacyDuplicates = new Set(['0014', '0015', '0027']);
    const byNumber = new Map<string, string[]>();
    for (const filename of await migrationFiles()) {
      const number = filename.slice(0, 4);
      byNumber.set(number, [...(byNumber.get(number) ?? []), filename]);
    }
    const collisions = [...byNumber.entries()]
      .filter(([number, files]) => files.length > 1 && !legacyDuplicates.has(number))
      .map(([number, files]) => `${number}: ${files.join(', ')}`);
    expect(collisions).toEqual([]);
    expect(await migrationFiles()).toContain(migrationVersion);
  });

  it('normaliza unit legado sem tocar em chargedBy existente', () => {
    expect(normalizeCatalogEntry(legacyEntry('Curso', 'COURSE'))).toEqual({
      kind: 'SERVICE',
      name: 'Curso',
      priceCents: 15000,
      chargedBy: 'por curso completo',
    });
    expect(normalizeCatalogEntry(legacyEntry('X', 'OTHER'))).toMatchObject({ chargedBy: '' });
    expect(
      normalizeCatalogEntry({
        kind: 'SERVICE',
        name: 'Y',
        priceCents: 1,
        chargedBy: 'por turma',
        unit: 'SESSION',
      }),
    ).toEqual({ kind: 'SERVICE', name: 'Y', priceCents: 1, chargedBy: 'por turma' });
  });
});

describeWithDatabase('migration 0075 catalog chargedBy', () => {
  it('converte só rascunho/sessão, mantém publicados idênticos e lê unit como chargedBy', async () => {
    if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
    const name = `pulso_t1_migration_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const admin = new Pool({ connectionString: databaseUrl, max: 1 });
    try {
      await admin.query(`CREATE DATABASE ${name}`);
      const scratchUrl = new URL(databaseUrl);
      scratchUrl.pathname = `/${name}`;
      const scratch = new Pool({ connectionString: scratchUrl.toString(), max: 1 });
      let database: ReturnType<typeof createDatabase> | null = null;
      try {
        const client = await scratch.connect();
        try {
          for (const filename of await migrationFiles()) {
            if (filename === migrationVersion) continue;
            await applyMigrationFile(client, filename);
          }
          await seed(client);
          const before = await publishedFingerprints(client);

          await applyMigrationFile(client, migrationVersion);

          // (b) publicados byte-idênticos: mesma impressão do script de auditoria.
          expect(await publishedFingerprints(client)).toEqual(before);

          // (a) rascunho e sessão da configuradora convertidos, sem `unit`.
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
          expect(
            draft.rows[0]?.companyConfiguration.catalogEntries.every((entry) => !('unit' in entry)),
          ).toBe(true);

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

          // Publicado continua cru no banco (unit presente, sem chargedBy).
          const rawCatalog = await client.query<{ entries: Array<Record<string, unknown>> }>(
            `SELECT entries FROM assistant_catalog_versions WHERE tenant_id = $1 AND version = 1`,
            [tenantId],
          );
          expect(rawCatalog.rows[0]?.entries[2]).toMatchObject({ unit: 'COURSE' });
          expect(rawCatalog.rows[0]?.entries[2]).not.toHaveProperty('chargedBy');

          // (c) leitura pela camada de dados: unit vira chargedBy, sem a chave antiga.
          database = createDatabase(scratchUrl.toString());
          const catalog = await database.getAssistantCatalog(authSubject, tenantId);
          expect(catalog.status).toBe('ok');
          if (catalog.status !== 'ok') throw new Error('catalog read failed');
          expect(catalog.entries.map((entry) => entry.chargedBy)).toEqual([
            'por sessão',
            'por unidade',
            'por curso completo',
            '',
            '',
            'por turma',
          ]);
          expect(catalog.entries.every((entry) => !('unit' in entry))).toBe(true);
          expect(catalog.entries[2]).toMatchObject({ chargedBy: 'por curso completo' });
          expect(catalog.history[0]?.entries[2]?.chargedBy).toBe('por curso completo');

          const published = await database.getPublishedAssistantProfile(authSubject, tenantId);
          expect(published.status).toBe('ok');
          if (published.status !== 'ok') throw new Error('published read failed');
          const profileEntries = published.profile?.companyConfiguration?.catalogEntries ?? [];
          expect(profileEntries.map((entry) => entry.chargedBy)).toEqual([
            'por curso completo',
            '',
          ]);
          expect(profileEntries.every((entry) => !('unit' in entry))).toBe(true);
        } finally {
          client.release();
          await database?.close();
          database = null;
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
