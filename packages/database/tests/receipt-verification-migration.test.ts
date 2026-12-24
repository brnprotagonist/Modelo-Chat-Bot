import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { describe, expect, it } from 'vitest';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));
const migrationVersion = '0081_receipt_verification_without_target.sql';

async function apply(client: PoolClient, filename: string) {
  await client.query(await readFile(join(migrationsDir, filename), 'utf8'));
}

/** Uma empresa com um comprovante que já esperava o dono na Pendência de texto. */
async function seedWaitingReceipt(client: PoolClient, slug: string, withSale: boolean) {
  const tenantId = randomUUID();
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const messageId = `wamid.${slug}`;
  await client.query('INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $2)', [tenantId, slug]);
  await client.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
     VALUES ($1, $2, $3, 'Cliente')`,
    [contactId, tenantId, `55119${slug}`],
  );
  await client.query('INSERT INTO conversations (id, tenant_id, contact_id) VALUES ($1, $2, $3)', [
    conversationId,
    tenantId,
    contactId,
  ]);
  await client.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'image', NULL, now() - interval '5 minutes'),
              ($1, $2, $3 || '.later', 'INBOUND', 'text', 'E aí?', now())`,
    [tenantId, conversationId, messageId],
  );
  if (withSale) {
    await client.query(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature, signals,
         signal_history, classification_reason, next_best_action, proposed_action, summary
       ) VALUES ($1, $2, $3, 'CLOSING', 'QUENTE', '[]', '[]', 'x', 'x', 'REPLY_ONLY', '{}')`,
      [tenantId, conversationId, contactId],
    );
  }
  const pendency = await client.query<{ id: string }>(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1, 'PAYMENT_VERIFICATION', $2, 'CONVERSATION', $3, $3,
       'APROVAR_PAGAMENTOS', 'Cliente enviou comprovante para conferir',
       now() - interval '4 minutes') RETURNING id`,
    [tenantId, `receipt-${slug}`, conversationId],
  );
  return { tenantId, conversationId, messageId, pendencyId: pendency.rows[0]!.id };
}

describeWithDatabase('migration 0081 receipt verification without target', () => {
  it('gives every company the confirm button on receipts that already wait', async () => {
    const name = `pulso_t81_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
    const admin = new Pool({ connectionString: databaseUrl, max: 1 });
    try {
      await admin.query(`CREATE DATABASE ${name}`);
      const scratchUrl = new URL(databaseUrl!);
      scratchUrl.pathname = `/${name}`;
      const scratch = new Pool({ connectionString: scratchUrl.toString(), max: 1 });
      try {
        const client = await scratch.connect();
        try {
          const files = (await readdir(migrationsDir))
            .filter((file) => file.endsWith('.sql'))
            .sort();
          for (const file of files) if (file < migrationVersion) await apply(client, file);
          const petshop = await seedWaitingReceipt(client, 'petshop', true);
          const clinic = await seedWaitingReceipt(client, 'clinica', true);
          const noSale = await seedWaitingReceipt(client, 'semvenda', false);

          await apply(client, migrationVersion);

          for (const { tenantId, conversationId, messageId, pendencyId } of [petshop, clinic]) {
            const verification = await client.query<{ id: string }>(
              `SELECT id, conversation_id, status, quote_request_id, calendar_reservation_id,
                      source_external_message_id
               FROM payment_verifications WHERE tenant_id = $1`,
              [tenantId],
            );
            expect(verification.rows).toEqual([
              {
                id: expect.any(String),
                conversation_id: conversationId,
                status: 'PENDING_VERIFICATION',
                quote_request_id: null,
                calendar_reservation_id: null,
                source_external_message_id: messageId,
              },
            ]);
            const pendency = await client.query(
              'SELECT status, target_type, target_id FROM actionable_pendencies WHERE id = $1',
              [pendencyId],
            );
            expect(pendency.rows).toEqual([
              {
                status: 'OPEN',
                target_type: 'PAYMENT_VERIFICATION',
                target_id: verification.rows[0]!.id,
              },
            ]);
          }
          const untouched = await client.query(
            'SELECT target_type FROM actionable_pendencies WHERE id = $1',
            [noSale.pendencyId],
          );
          expect(untouched.rows).toEqual([{ target_type: 'CONVERSATION' }]);

          // O isolamento entre empresas volta a valer para o dono das tabelas.
          const forced = await client.query<{ relname: string; relforcerowsecurity: boolean }>(
            `SELECT relname, relforcerowsecurity FROM pg_class
             WHERE relkind = 'r' AND relname IN
               ('payment_verifications', 'actionable_pendencies', 'opportunities', 'messages')`,
          );
          expect(forced.rows).toHaveLength(4);
          expect(forced.rows.every((row) => row.relforcerowsecurity)).toBe(true);
        } finally {
          client.release();
        }
      } finally {
        await scratch.end();
      }
    } finally {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    }
  });
});
