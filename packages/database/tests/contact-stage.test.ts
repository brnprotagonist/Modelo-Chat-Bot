import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ContactStageNotFoundError,
  ContactStagePermissionError,
  ContactStageValidationError,
  createContactStageStore,
} from '../src/contact-stage.js';
import { migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));
const migrationVersion = '0036_contact_stage.sql';
const migrationTenantId = '66666666-6666-4666-8666-666666666661';
const migrationOtherTenantId = '66666666-6666-4666-8666-666666666662';
const contactId = (index: number) => `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
const conversationId = (index: number) =>
  `20000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

async function migrationFiles() {
  return (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort();
}

async function applyMigrationFile(client: PoolClient, filename: string) {
  await client.query(await readFile(join(migrationsDir, filename), 'utf8'));
}

// pool.end() resolves once the client starts closing its socket, so the server
// can still list the connection for a moment. DROP DATABASE ... WITH (FORCE)
// would then terminate it, and pg reports that FATAL as an uncaught error in
// the worker after the tests already passed.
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

/**
 * Applies the schema before the Etapa migration, seeds the legacy shape and
 * then runs the versioned migration exactly as release:migrate-and-check does.
 */
async function withLegacyDatabase(
  seed: (client: PoolClient) => Promise<void>,
  assert: (client: PoolClient) => Promise<void>,
) {
  if (!databaseUrl) throw new Error('TEST_DATABASE_URL is required');
  const name = `pulso_test_336_migration_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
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
        await assert(client);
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
}

describeWithDatabase('contato tem uma Etapa do funil', () => {
  // Cria o próprio banco e aplica as migrations antes da 0036; sob a carga da
  // suíte completa as 30 s padrão não bastam.
  it('converts WON, LOST, open and several Oportunidades per contato', async () => {
    await withLegacyDatabase(
      async (client) => {
        await client.query(
          `INSERT INTO admin_identities (auth_subject, email)
           VALUES ('auth-336-migration', 'migration-336@example.test')`,
        );
        await client.query(
          `INSERT INTO tenants (id, slug, name)
           VALUES ($1, 'tenant-336-migration', 'Tenant Migration'),
                  ($2, 'tenant-336-other', 'Tenant Other')`,
          [migrationTenantId, migrationOtherTenantId],
        );
        for (let index = 1; index <= 11; index += 1) {
          await client.query(
            `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
             VALUES ($1, $2, $3, $4)`,
            [
              contactId(index),
              migrationTenantId,
              `55119600000${String(index).padStart(2, '0')}`,
              `Contato ${index}`,
            ],
          );
          await client.query(
            `INSERT INTO conversations (id, tenant_id, contact_id, control_state)
             VALUES ($1, $2, $3, $4)`,
            [
              conversationId(index),
              migrationTenantId,
              contactId(index),
              index === 1 ? 'HUMAN_ACTIVE' : 'AI_ACTIVE',
            ],
          );
        }
        await client.query(
          `UPDATE conversations SET human_owner_auth_subject = 'auth-336-migration'
           WHERE id = $1`,
          [conversationId(1)],
        );
        const opportunity = async (
          index: number,
          commercialStage: string,
          createdAt: string,
          result: 'WON' | 'LOST' | null = null,
        ) => {
          const lost = result === 'LOST';
          await client.query(
            `INSERT INTO opportunities (
               tenant_id, conversation_id, contact_id, commercial_stage, temperature,
               signals, signal_history, classification_reason, next_best_action,
               proposed_action, summary, created_at, result,
               lost_reason, lost_at, lost_by_auth_subject
             ) VALUES ($1,$2,$3,$4,'MORNO','[]','[]','legado','legado','NONE','{}',
               $5,$6,$7,$8,$9)`,
            [
              migrationTenantId,
              conversationId(index),
              contactId(index),
              commercialStage,
              createdAt,
              result,
              lost ? 'PRICE' : null,
              lost ? createdAt : null,
              lost ? 'auth-336-migration' : null,
            ],
          );
        };
        // 1: a Oportunidade mais recente encerrada vale (WON depois de LOST).
        await opportunity(1, 'DISCOVERY', '2026-01-01T10:00:00Z', 'LOST');
        await opportunity(1, 'CLOSING', '2026-02-01T10:00:00Z', 'WON');
        // 2: LOST mais recente vence.
        await opportunity(2, 'OFFER', '2026-01-01T10:00:00Z', 'WON');
        await opportunity(2, 'DISCOVERY', '2026-02-01T10:00:00Z', 'LOST');
        // 3-5: Oportunidade aberta segue o commercial_stage equivalente.
        await opportunity(3, 'OFFER', '2026-01-01T10:00:00Z');
        await opportunity(4, 'CLOSING', '2026-01-01T10:00:00Z');
        await opportunity(5, 'DISCOVERY', '2026-01-01T10:00:00Z');
        // 6: sem Oportunidade, o contato nunca foi atendido.
        // 7: aberta mais recente vence um WON anterior.
        await opportunity(7, 'OFFER', '2026-01-01T10:00:00Z', 'WON');
        await opportunity(7, 'PROPOSTA', '2026-02-01T10:00:00Z');
        // 8-10: demais equivalências e texto livre do modelo.
        await opportunity(8, 'PAYMENT_PENDING_VERIFICATION', '2026-01-01T10:00:00Z');
        await opportunity(9, 'orçamento enviado', '2026-01-01T10:00:00Z');
        await opportunity(10, 'negociando condições', '2026-01-01T10:00:00Z');
      },
      async (client) => {
        const stages = await client.query<{ id: string; stage: string }>(
          'SELECT id, stage FROM contacts WHERE tenant_id = $1 ORDER BY id',
          [migrationTenantId],
        );
        expect(Object.fromEntries(stages.rows.map((row) => [row.id, row.stage]))).toEqual({
          [contactId(1)]: 'Comprou',
          [contactId(2)]: 'Sem interesse',
          [contactId(3)]: 'Aguardando orçamento',
          [contactId(4)]: 'Aguardando pagamento',
          [contactId(5)]: 'Em atendimento',
          [contactId(6)]: 'Novo',
          [contactId(7)]: 'Aguardando orçamento',
          [contactId(8)]: 'Comprovante enviado',
          [contactId(9)]: 'Orçamento enviado',
          [contactId(10)]: 'Em atendimento',
          [contactId(11)]: 'Novo',
        });

        const conversations = await client.query<{ control_state: string; human_owner: string }>(
          `SELECT control_state, human_owner_auth_subject AS human_owner
           FROM conversations WHERE tenant_id = $1 ORDER BY id`,
          [migrationTenantId],
        );
        expect(conversations.rows.every((row) => row.control_state === 'AI_ACTIVE')).toBe(true);
        expect(conversations.rows.every((row) => row.human_owner === null)).toBe(true);
        const human = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM conversations
           WHERE tenant_id = $1 AND control_state = 'HUMAN_ACTIVE'`,
          [migrationTenantId],
        );
        expect(human.rows[0]?.n).toBe(0);

        await expect(
          client.query('UPDATE contacts SET stage = $1 WHERE id = $2', ['Perdido', contactId(1)]),
        ).rejects.toThrow();
        await expect(
          client.query(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id) VALUES ($1, '5511960009999')`,
            [migrationTenantId],
          ),
        ).resolves.toBeDefined();
        const defaulted = await client.query<{ stage: string }>(
          `SELECT stage FROM contacts WHERE whatsapp_user_id = '5511960009999'`,
        );
        expect(defaulted.rows[0]?.stage).toBe('Novo');
      },
    );
  }, 120_000);
});

describeWithDatabase('contact stage store', () => {
  const tenantA = '77777777-7777-4777-8777-777777777771';
  const tenantB = '77777777-7777-4777-8777-777777777772';
  const storeContactA = '88888888-8888-4888-8888-888888888881';
  const storeContactB = '88888888-8888-4888-8888-888888888882';
  let admin: Pool;
  let rlsPool: Pool;
  let store: ReturnType<typeof createContactStageStore>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email)
       VALUES ('auth-336-owner-a', 'owner-a-336@example.test'),
              ('auth-336-owner-b', 'owner-b-336@example.test'),
              ('auth-336-member', 'member-336@example.test')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'tenant-336-a', 'Tenant 336 A'), ($2, 'tenant-336-b', 'Tenant 336 B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, 'auth-336-owner-a', 'OWNER'), ($2, 'auth-336-owner-b', 'OWNER'),
              ($1, 'auth-336-member', 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission)
       VALUES ($1, 'auth-336-member', 'ASSUMIR_CHAT')
       ON CONFLICT DO NOTHING`,
      [tenantA],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $3, '5511950000001', 'Contato A'),
              ($2, $4, '5511950000002', 'Contato B')
       ON CONFLICT (id) DO NOTHING`,
      [storeContactA, storeContactB, tenantA, tenantB],
    );
    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_rls_test') THEN
          CREATE ROLE pulso_rls_test LOGIN PASSWORD 'pulso-rls-test-password' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_rls_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_rls_test';
    url.password = 'pulso-rls-test-password';
    rlsPool = new Pool({ connectionString: url.toString() });
    store = createContactStageStore(createTenantTransaction(rlsPool));
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  it('starts every contact at Novo', async () => {
    await expect(store.getContactStage('auth-336-owner-a', tenantA, storeContactA)).resolves.toBe(
      'Novo',
    );
    await expect(store.getContactStage('auth-336-owner-b', tenantB, storeContactB)).resolves.toBe(
      'Novo',
    );
  });

  it('moves the Etapa and keeps tenants isolated', async () => {
    await expect(
      store.moveContactStage('auth-336-owner-a', tenantA, storeContactA, 'Em atendimento'),
    ).resolves.toBe('Em atendimento');
    await expect(store.getContactStage('auth-336-owner-b', tenantB, storeContactA)).resolves.toBe(
      null,
    );
    await expect(
      store.moveContactStage('auth-336-owner-b', tenantB, storeContactA, 'Sem interesse'),
    ).rejects.toBeInstanceOf(ContactStageNotFoundError);
    await expect(store.getContactStage('auth-336-owner-a', tenantA, storeContactA)).resolves.toBe(
      'Em atendimento',
    );
    await expect(store.getContactStage('auth-336-owner-b', tenantB, storeContactB)).resolves.toBe(
      'Novo',
    );
  });

  it('separates panel moves from the AI and from purchase confirmation', async () => {
    await expect(
      store.moveContactStage('auth-336-owner-a', tenantA, storeContactA, 'Aguardando orçamento'),
    ).resolves.toBe('Aguardando orçamento');
    await expect(
      store.moveContactStageForAI(tenantA, storeContactA, 'Orçamento enviado'),
    ).resolves.toBe('Orçamento enviado');
    await expect(
      store.moveContactStageForAI(tenantA, storeContactA, 'Comprou'),
    ).rejects.toBeInstanceOf(ContactStageValidationError);
    await expect(
      store.moveContactStage('auth-336-owner-a', tenantA, storeContactA, 'Comprou'),
    ).rejects.toBeInstanceOf(ContactStageValidationError);
    await expect(
      store.confirmContactPurchase('auth-336-member', tenantA, storeContactA),
    ).rejects.toBeInstanceOf(ContactStagePermissionError);
    await expect(store.moveContactStageForAI(tenantA, storeContactA, 'Comprou')).rejects.toThrow();
    await expect(store.getContactStage('auth-336-owner-a', tenantA, storeContactA)).resolves.toBe(
      'Orçamento enviado',
    );
    await expect(
      store.confirmContactPurchase('auth-336-owner-a', tenantA, storeContactA),
    ).resolves.toBe('Comprou');
  });

  it('blocks Comprou for the AI at the row policy', async () => {
    await expect(
      createTenantTransaction(rlsPool).asWorker('sales', tenantA, (client) =>
        client.query('UPDATE contacts SET stage = $1 WHERE tenant_id = $2 AND id = $3', [
          'Comprou',
          tenantA,
          storeContactA,
        ]),
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(store.getContactStage('auth-336-owner-a', tenantA, storeContactA)).resolves.toBe(
      'Comprou',
    );
  });
});
