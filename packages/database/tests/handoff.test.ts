import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordHumanHandoffAction, takeoverHandoff } from '../src/handoff.js';
import { createDatabase, migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = '99999999-9999-4999-8999-999999999991';
const tenantB = '99999999-9999-4999-8999-999999999992';
const contactA = '99999999-0000-4000-8000-000000000001';
const contactB = '99999999-0000-4000-8000-000000000002';
const conversationA = '99999999-0000-4000-8000-000000000011';
const conversationB = '99999999-0000-4000-8000-000000000012';

describeWithDatabase('handoff', () => {
  let admin: Pool;
  let rls: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ('auth-handoff-a', 'handoff-a@example.test'),
         ('auth-handoff-b', 'handoff-b@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'handoff-a', 'Handoff A'), ($2, 'handoff-b', 'Handoff B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
         ($1, 'auth-handoff-a', 'OWNER'), ($2, 'auth-handoff-b', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES
         ($1, 'phone-handoff-a'), ($2, 'phone-handoff-b')
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, $3, '551198880001', 'Contato A'), ($2, $4, '551198880002', 'Contato B')
       ON CONFLICT (id) DO NOTHING`,
      [contactA, contactB, tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id) VALUES
         ($1, $3, $5, 'phone-handoff-a'), ($2, $4, $6, 'phone-handoff-b')
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, conversationB, tenantA, tenantB, contactA, contactB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_handoff_rls') THEN
          CREATE ROLE pulso_handoff_rls LOGIN PASSWORD 'pulso-handoff-password' NOBYPASSRLS;
        END IF;
      END
    $$`,
      'GRANT USAGE ON SCHEMA public TO pulso_handoff_rls',
      'GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_handoff_rls',
      'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_handoff_rls',
    ]);

    const url = new URL(databaseUrl);
    url.username = 'pulso_handoff_rls';
    url.password = 'pulso-handoff-password';
    rls = new Pool({ connectionString: url.toString() });
    database = createDatabase(url.toString());
  });

  afterAll(async () => {
    if (database) await database.close();
    if (rls) await rls.end();
    if (admin) await admin.end();
  });

  async function openPendency(tenantId: string, conversationId: string, dedupeKey: string) {
    await admin.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'HUMAN_REQUEST', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT', 'HUMAN_REQUESTED')
       ON CONFLICT (tenant_id, kind, dedupe_key) WHERE status = 'OPEN' DO NOTHING`,
      [tenantId, dedupeKey, conversationId],
    );
  }

  async function controlState(conversationId: string) {
    const result = await admin.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE id = $1',
      [conversationId],
    );
    return result.rows[0]?.control_state;
  }

  it('keeps the AI active with an open Pendência and silences only the tenant with a takeover', async () => {
    await openPendency(tenantA, conversationA, 'handoff-a');

    // Pendência aberta não cala a IA (#459).
    await expect(database.conversationSilence(tenantA, conversationA)).resolves.toEqual({
      silent: false,
    });
    expect(await controlState(conversationA)).toBe('AI_ACTIVE');
    expect(await controlState(conversationB)).toBe('AI_ACTIVE');

    // Um tenant não consegue assumir a conversa de outro.
    await createTenantTransaction(rls).asWorker('sales', tenantB, (client) =>
      takeoverHandoff(client, {
        tenantId: tenantA,
        conversationId: conversationB,
        ownerAuthSubject: 'auth-handoff-b',
      }),
    );
    expect(await controlState(conversationB)).toBe('AI_ACTIVE');

    await createTenantTransaction(rls).asWorker('sales', tenantA, (client) =>
      takeoverHandoff(client, {
        tenantId: tenantA,
        conversationId: conversationA,
        ownerAuthSubject: 'auth-handoff-a',
      }),
    );
    await expect(database.conversationSilence(tenantA, conversationA)).resolves.toEqual({
      silent: true,
      reason: 'HUMAN_ACTIVE',
    });
    expect(await controlState(conversationA)).toBe('HUMAN_ACTIVE');

    // Uma mensagem humana não rebaixa o takeover explícito.
    await createTenantTransaction(rls).asWorker('sales', tenantA, (client) =>
      recordHumanHandoffAction(client, { tenantId: tenantA, conversationId: conversationA }),
    );
    expect(await controlState(conversationA)).toBe('HUMAN_ACTIVE');
    expect(await controlState(conversationB)).toBe('AI_ACTIVE');
  });

  it('resumes the human activity window even with an open Pendência and keeps a takeover', async () => {
    await admin.query(
      `INSERT INTO messages (tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at)
       VALUES ($1, $2, 'handoff-waiting-a', 'text', 'Ainda estou aqui', now())
       ON CONFLICT (tenant_id, external_message_id)
       DO UPDATE SET sent_at = now(), received_at = now()`,
      [tenantA, conversationA],
    );
    await openPendency(tenantA, conversationA, 'handoff-a');
    await admin.query(
      `UPDATE conversations
       SET control_state = 'AI_ACTIVE', control_mode = 'AI', human_owner_auth_subject = NULL
       WHERE id = $1`,
      [conversationA],
    );
    await createTenantTransaction(rls).asWorker('sales', tenantA, (client) =>
      recordHumanHandoffAction(client, { tenantId: tenantA, conversationId: conversationA }),
    );
    await admin.query(
      `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
       WHERE id = $1`,
      [conversationA],
    );

    // A Pendência continua aberta e a janela venceu: a IA volta mesmo assim.
    await expect(database.resumeResolvedHandoffs()).resolves.toBe(1);
    expect(await controlState(conversationA)).toBe('AI_ACTIVE');
    expect(await controlState(conversationB)).toBe('AI_ACTIVE');

    const job = await admin.query<{ latest_external_message_id: string }>(
      `SELECT latest_external_message_id FROM conversation_jobs
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantA, conversationA],
    );
    expect(job.rows[0]?.latest_external_message_id).toBe('handoff-waiting-a');

    // Assumir conversa explícito não volta sozinho: só Devolver para a IA.
    await createTenantTransaction(rls).asWorker('sales', tenantA, (client) =>
      takeoverHandoff(client, {
        tenantId: tenantA,
        conversationId: conversationA,
        ownerAuthSubject: 'auth-handoff-a',
      }),
    );
    await admin.query(
      `UPDATE conversations SET control_updated_at = now() - interval '16 minutes'
       WHERE id = $1`,
      [conversationA],
    );
    await expect(database.resumeResolvedHandoffs()).resolves.toBe(0);
    expect(await controlState(conversationA)).toBe('HUMAN_ACTIVE');
    const resumeAt = await database.nextHandoffResumeAt();
    expect(resumeAt).toBeNull();
  });

  it('resumes a Comprou conversation after Confirmar pagamento instead of keeping a legacy HUMAN_ACTIVE', async () => {
    await admin.query(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary, result, won_at
       ) VALUES ($1, $2, $3, 'WON', 'QUENTE', '[]', '[]', 'Pagamento confirmado',
                 'Nenhuma ação pendente', 'REPLY_ONLY', '{}', 'WON', now())`,
      [tenantA, conversationA, contactA],
    );
    await admin.query(`UPDATE contacts SET stage = 'Comprou' WHERE id = $1`, [contactA]);
    await admin.query(
      `UPDATE conversations
       SET control_state = 'HUMAN_ACTIVE', control_mode = 'HUMAN_ACTIVITY',
           human_owner_auth_subject = 'auth-handoff-a',
           control_updated_at = now() - interval '16 minutes'
       WHERE id = $1`,
      [conversationA],
    );

    // A Etapa Comprou não silencia a IA: o Handoff termina quando não resta
    // Pendência aberta e a janela de 15 minutos passou.
    await expect(database.resumeResolvedHandoffs()).resolves.toBe(1);
    expect(await controlState(conversationA)).toBe('AI_ACTIVE');
  });

  it('keeps control_state writes inside the handoff module', async () => {
    const roots = [
      fileURLToPath(new URL('../src/', import.meta.url)),
      fileURLToPath(new URL('../../../apps/api/src/', import.meta.url)),
    ];
    const offenders: string[] = [];
    for (const root of roots) {
      for (const entry of await readdir(root, { recursive: true })) {
        if (!entry.endsWith('.ts')) continue;
        const path = join(root, entry);
        if (path.endsWith(`${join('src', 'handoff.ts')}`)) continue;
        const source = await readFile(path, 'utf8');
        if (/SET\s+control_state/i.test(source)) {
          offenders.push(path);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
