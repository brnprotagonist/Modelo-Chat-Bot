import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

describeWithDatabase('privacy deletion during human sends with RLS', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    await migrate(databaseUrl!);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_privacy_send_test') THEN
        CREATE ROLE pulso_privacy_send_test LOGIN PASSWORD 'privacy-test-only' NOSUPERUSER NOBYPASSRLS;
      END IF;
    END $$`);
    await admin.query('GRANT USAGE ON SCHEMA public TO pulso_privacy_send_test');
    await admin.query(
      'GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_privacy_send_test',
    );
    await admin.query(
      'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_privacy_send_test',
    );
    const url = new URL(databaseUrl!);
    url.username = 'pulso_privacy_send_test';
    url.password = 'privacy-test-only';
    database = createDatabase(url.toString());
  });

  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  async function fixture() {
    const tenantId = randomUUID();
    const contactId = randomUUID();
    const conversationId = randomUUID();
    const owner = `privacy-send-${tenantId}`;
    const phone = `phone-${tenantId}`;
    await admin.query('INSERT INTO admin_identities(auth_subject,email) VALUES ($1,$2)', [
      owner,
      `${owner}@example.test`,
    ]);
    await admin.query("INSERT INTO tenants(id,slug,name) VALUES ($1,$2,'Privacy send test')", [
      tenantId,
      owner,
    ]);
    await admin.query(
      "INSERT INTO memberships(tenant_id,auth_subject,role) VALUES ($1,$2,'OWNER')",
      [tenantId, owner],
    );
    await admin.query(
      'INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES ($1,$2)',
      [tenantId, phone],
    );
    await admin.query('INSERT INTO contacts(id,tenant_id,whatsapp_user_id) VALUES ($1,$2,$3)', [
      contactId,
      tenantId,
      `contact-${tenantId}`,
    ]);
    await admin.query(
      `INSERT INTO conversations(id,tenant_id,contact_id,phone_number_id,control_state,human_owner_auth_subject)
      VALUES ($1,$2,$3,$4,'HUMAN_ACTIVE',$5)`,
      [conversationId, tenantId, contactId, phone, owner],
    );
    const request = await database.createPrivacyRequest(
      owner,
      tenantId,
      contactId,
      'DELETION',
      'privacy-send-test',
    );
    if (request.status !== 'created') throw new Error('Privacy fixture request was not created');
    return {
      tenantId,
      contactId,
      conversationId,
      owner,
      resolve: () =>
        database.resolvePrivacyRequest(
          owner,
          tenantId,
          request.request.id,
          { resolutionSummary: 'Deletion requested by contact', correction: null },
          'privacy-send-test',
        ),
    };
  }

  it('keeps deletion pending until an in-flight human send is recorded, then scrubs its text', async () => {
    const f = await fixture();
    const key = randomUUID();
    const body = 'Synthetic private content';
    expect(
      await database.prepareHumanMessage(f.owner, f.tenantId, f.conversationId, key, body),
    ).toMatchObject({ status: 'ok' });
    expect(await f.resolve()).toMatchObject({ status: 'conflict' });
    await database.recordHumanMessage(
      f.owner,
      f.tenantId,
      f.conversationId,
      key,
      `external-${key}`,
      body,
    );
    expect(await f.resolve()).toMatchObject({ status: 'resolved' });
    const messages = await admin.query(
      'SELECT text_body, content_expired_at FROM messages WHERE tenant_id=$1 AND conversation_id=$2',
      [f.tenantId, f.conversationId],
    );
    expect(messages.rows).toEqual([{ text_body: null, content_expired_at: expect.any(Date) }]);
  });

  it('allows deletion after an uncertain outcome and prevents new sends even after takeover', async () => {
    const f = await fixture();
    const key = randomUUID();
    await database.prepareHumanMessage(
      f.owner,
      f.tenantId,
      f.conversationId,
      key,
      'Original message',
    );
    await database.markHumanMessageAttemptUncertain(
      f.owner,
      f.tenantId,
      f.conversationId,
      key,
      'Transport result unknown',
    );
    expect(await f.resolve()).toMatchObject({ status: 'resolved' });
    await database.takeoverConversation(f.owner, f.tenantId, f.conversationId, 'privacy-send-test');
    expect(
      await database.prepareHumanMessage(
        f.owner,
        f.tenantId,
        f.conversationId,
        randomUUID(),
        'Different content',
      ),
    ).toMatchObject({ status: 'conflict' });
    await expect(
      database.recordHumanMessage(
        f.owner,
        f.tenantId,
        f.conversationId,
        key,
        `external-${key}`,
        'Original message',
      ),
    ).rejects.toThrow('not sendable');
  });

  it('does not restore text when a late confirmation follows an earlier anonymization', async () => {
    const f = await fixture();
    const key = randomUUID();
    const body = 'Content that must stay erased';
    await database.prepareHumanMessage(f.owner, f.tenantId, f.conversationId, key, body);
    // Model an anonymization completed by an older release while the transport was active.
    await admin.query('UPDATE contacts SET anonymized_at=now() WHERE tenant_id=$1 AND id=$2', [
      f.tenantId,
      f.contactId,
    ]);
    await database.recordHumanMessage(
      f.owner,
      f.tenantId,
      f.conversationId,
      key,
      `external-${key}`,
      body,
    );
    const message = await admin.query(
      'SELECT text_body,content_expired_at FROM messages WHERE tenant_id=$1 AND conversation_id=$2',
      [f.tenantId, f.conversationId],
    );
    expect(message.rows).toEqual([{ text_body: null, content_expired_at: expect.any(Date) }]);
    const attempt = await admin.query(
      'SELECT status FROM human_message_attempts WHERE tenant_id=$1 AND idempotency_key=$2',
      [f.tenantId, key],
    );
    expect(attempt.rows[0].status).toBe('SENT');
  });

  it('does not let another tenant send or let its active sends block this deletion', async () => {
    const f = await fixture();
    const other = await fixture();
    await database.prepareHumanMessage(
      other.owner,
      other.tenantId,
      other.conversationId,
      randomUUID(),
      'Other tenant message',
    );
    expect(
      await database.prepareHumanMessage(
        other.owner,
        f.tenantId,
        f.conversationId,
        randomUUID(),
        'Forbidden',
      ),
    ).toMatchObject({ status: 'forbidden' });
    expect(await f.resolve()).toMatchObject({ status: 'resolved' });
    const otherContact = await admin.query('SELECT anonymized_at FROM contacts WHERE id=$1', [
      other.contactId,
    ]);
    expect(otherContact.rows[0].anonymized_at).toBeNull();
  });
});
