import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { Pool } from 'pg';
import { createOnboardingStore } from '../packages/database/src/onboarding.js';
import { createCoexistenceStore } from '../packages/database/src/coexistence.js';
import { createDatabase } from '../packages/database/src/index.js';
import { createSalesStore, type ClaimedSalesJob } from '../packages/database/src/sales.js';

// This drill migrates an EMPTY, disposable local database. Never accept the pilot URL.
const value = process.env.ONBOARDING_DRILL_DATABASE_URL;
assert(value, 'ONBOARDING_DRILL_DATABASE_URL is required');
const target = new URL(value);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname), 'loopback required');
assert(/^\/pulso_onboarding_[a-z0-9_]+$/.test(target.pathname), 'dedicated database required');
assert(!target.search, 'connection options are not accepted');
const admin = new Pool({ connectionString: value, max: 3 });
const suffix = randomUUID().replaceAll('-', '');
const role = `onboarding_drill_${suffix}`;
const password = randomUUID();
let runtime: Pool | undefined;
let roleCreated = false;
try {
  const tables = await admin.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' LIMIT 1`,
  );
  assert.equal(tables.rowCount, 0, 'database must be empty');
  const directory = new URL('../packages/database/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
    await admin.query(await readFile(new URL(file, directory), 'utf8'));
  }
  await admin.query(
    `CREATE ROLE ${role} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS PASSWORD '${password}'`,
  );
  roleCreated = true;
  await admin.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await admin.query(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`,
  );
  const connection = new URL(value);
  connection.username = role;
  connection.password = password;
  runtime = new Pool({
    connectionString: connection.href,
    max: 12,
    application_name: role,
    statement_timeout: 15_000,
  });
  const privileges = await runtime.query(
    `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
  );
  assert.deepEqual(privileges.rows[0], { rolsuper: false, rolbypassrls: false });
  const onboarding = createOnboardingStore(runtime);
  const coexistence = createCoexistenceStore(runtime);
  const sales = createSalesStore(runtime);
  const owner = { id: 'concurrency-owner', email: 'concurrency@example.test' };
  await admin.query(`INSERT INTO admin_identities (auth_subject, email) VALUES ($1, $2)`, [
    owner.id,
    owner.email,
  ]);
  const provisions = await Promise.all(
    Array.from({ length: 10 }, () => onboarding.provisionCompany(owner, 'Empresa concorrente')),
  );
  assert.equal(provisions.filter((result) => result.status === 'created').length, 1);
  assert(provisions.every((result) => 'tenantId' in result));
  const tenantIds = new Set(
    provisions.map((result) => ('tenantId' in result ? result.tenantId : '')),
  );
  assert.equal(tenantIds.size, 1);
  const tenantId = [...tenantIds][0]!;
  console.log('PASS: 10 simultaneous provisions create exactly one company under RLS');

  assert(await onboarding.beginCompanyConnection(owner.id, tenantId, 'cancel-me'));
  const cancellations = await Promise.all(
    Array.from({ length: 10 }, () =>
      onboarding.cancelCompanyConnection(owner.id, tenantId, 'cancel-me'),
    ),
  );
  assert.equal(cancellations.filter(Boolean).length, 1);
  assert.equal(
    await onboarding.consumeCompanyConnectionNonce(owner.id, tenantId, 'cancel-me'),
    false,
  );
  console.log(
    'PASS: 10 simultaneous cancellations release only the pending nonce and allow immediate retry',
  );

  const nonces = await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      onboarding.beginCompanyConnection(owner.id, tenantId, `nonce-${index}`),
    ),
  );
  assert.equal(nonces.filter(Boolean).length, 1);
  const nonce = `nonce-${nonces.findIndex(Boolean)}`;
  const consumptions = await Promise.all(
    Array.from({ length: 10 }, () =>
      onboarding.consumeCompanyConnectionNonce(owner.id, tenantId, nonce),
    ),
  );
  assert.equal(consumptions.filter(Boolean).length, 1);
  assert.equal(await onboarding.cancelCompanyConnection(owner.id, tenantId, nonce), false);
  assert(
    await onboarding.saveCompanyConnection(owner.id, tenantId, {
      phoneNumberId: '2670001',
      wabaId: '267',
      displayPhoneNumber: '+5511999999999',
      credentialCiphertext: 'test-only',
    }),
  );
  const claims = await Promise.all(
    Array.from({ length: 10 }, () =>
      coexistence.claimCompanyDataSync(owner.id, tenantId, 'HISTORY'),
    ),
  );
  assert.equal(claims.filter(Boolean).length, 1);
  const claim = claims.find(Boolean)!;
  const event = {
    kind: 'HISTORY' as const,
    wabaId: '267',
    phoneNumberId: '2670001',
    digest: 'a'.repeat(64),
    progress: 100,
    phase: 2,
    chunkOrder: 1,
    errorCode: null,
  };
  await Promise.all(Array.from({ length: 10 }, () => coexistence.recordCoexistenceEvent(event)));
  await coexistence.completeCompanyDataSync(owner.id, tenantId, {
    kind: 'HISTORY',
    generation: claim.generation,
    outcome: 'ACCEPTED',
    requestId: 'drill-history',
  });
  const receipts = await admin.query(
    `SELECT count(*)::int AS count FROM coexistence_sync_events WHERE tenant_id = $1`,
    [tenantId],
  );
  assert.equal(receipts.rows[0].count, 1);
  console.log(
    'PASS: concurrent nonce claims/consumption and sync claims each have one winner; duplicate receipts stored once',
  );

  // Seed a ready job; the drill checks the final send gate, without calling Meta.
  await admin.query(`UPDATE tenants SET onboarding_ai_enabled = true WHERE id = $1`, [tenantId]);
  const contact = await admin.query(
    `INSERT INTO contacts (tenant_id, whatsapp_user_id) VALUES ($1, '5511888888888') RETURNING id`,
    [tenantId],
  );
  const conversation = await admin.query(
    `INSERT INTO conversations (tenant_id, contact_id, phone_number_id) VALUES ($1, $2, '2670001') RETURNING id`,
    [tenantId, contact.rows[0].id],
  );
  const conversationId = conversation.rows[0].id;
  const restricted = await runtime.connect();
  try {
    await restricted.query('BEGIN');
    await restricted.query(`SELECT set_config('app.worker', 'sales', true)`);
    await restricted.query(`SELECT set_config('app.tenant_id', $1, true)`, [randomUUID()]);
    assert.equal(
      (
        await restricted.query(`SELECT id FROM conversations WHERE id = $1 FOR UPDATE`, [
          conversationId,
        ])
      ).rowCount,
      0,
    );
    assert.equal(
      (
        await restricted.query(`UPDATE conversations SET updated_at = now() WHERE id = $1`, [
          conversationId,
        ])
      ).rowCount,
      0,
    );
  } finally {
    await restricted.query('ROLLBACK');
    restricted.release();
  }
  console.log('PASS: sales worker cannot lock or update a different company conversation');
  await admin.query(
    `INSERT INTO messages (tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at) VALUES ($1, $2, 'drill-inbound', 'INBOUND', 'text', 'Olá', now())`,
    [tenantId, conversationId],
  );
  const claimToken = randomUUID();
  const jobRow = await admin.query(
    `INSERT INTO conversation_jobs (tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation, processing_generation, decision_generation, claim_token) VALUES ($1, $2, '2670001', 'drill-inbound', 1, 1, 1, $3) RETURNING id`,
    [tenantId, conversationId, claimToken],
  );
  const job: ClaimedSalesJob = {
    id: jobRow.rows[0].id,
    tenantId,
    conversationId,
    phoneNumberId: '2670001',
    latestExternalMessageId: 'drill-inbound',
    generation: 1,
    claimToken,
    decision: null,
    decisionGeneration: 1,
    sendState: 'NONE',
    sentReplyParts: 0,
  };
  assert.equal(
    await sales.beginSalesSend(job),
    true,
    'ready AI conversation must pass the send gate under RLS',
  );
  await admin.query(`UPDATE conversation_jobs SET send_state = 'NONE' WHERE id = $1`, [job.id]);
  const blocker = await admin.connect();
  const pending: Promise<unknown>[] = [];
  async function waitForBlocked(fragment: string) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const waiting = await admin.query(
        `SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock' AND query LIKE $2`,
        [role, `%${fragment}%`],
      );
      if (waiting.rowCount) return;
      await delay(20);
    }
    throw new Error(`query did not wait on controlled lock: ${fragment}`);
  }
  try {
    await blocker.query('BEGIN');
    await blocker.query(`SELECT id FROM conversations WHERE id = $1 FOR UPDATE`, [conversationId]);
    const echo = onboarding.ingestWhatsAppAppEcho({
      phoneNumberId: '2670001',
      externalMessageId: 'drill-app-echo',
      to: '5511888888888',
      messageType: 'text',
      textBody: 'Já estou atendendo',
      sentAt: new Date(),
    });
    pending.push(echo);
    await waitForBlocked('INSERT INTO conversations');
    const send = sales.beginSalesSend(job);
    pending.push(send);
    await waitForBlocked('SELECT control_state FROM conversations');
    await blocker.query('COMMIT');
    assert.equal(await echo, true);
    assert.equal(await send, false);
    const state = await admin.query(
      `SELECT control_state, app_takeover_active FROM conversations WHERE id = $1`,
      [conversationId],
    );
    assert.deepEqual(state.rows[0], { control_state: 'HUMAN_ACTIVE', app_takeover_active: true });
    console.log(
      'PASS: app echo wins controlled row-lock race and prevents an already prepared AI send',
    );
  } finally {
    await blocker.query('ROLLBACK');
    blocker.release();
    await Promise.allSettled(pending);
  }
  const lifecycle = createDatabase(connection.href);
  try {
    assert.equal(await lifecycle.autoReturnInactiveHumanConversations(), 0);
    await admin.query(
      `UPDATE conversations SET control_updated_at = now() - interval '16 minutes' WHERE id = $1`,
      [conversationId],
    );
    assert.equal(await lifecycle.autoReturnInactiveHumanConversations(), 1);
    const resumed = await admin.query(
      `SELECT control_state, app_takeover_active FROM conversations WHERE id = $1`,
      [conversationId],
    );
    assert.deepEqual(resumed.rows[0], { control_state: 'AI_ACTIVE', app_takeover_active: false });
    console.log(
      'PASS: lifecycle preserves recent human control and resumes the app takeover after 15 minutes',
    );
  } finally {
    await lifecycle.close();
  }
  console.log(
    'PASS: PostgreSQL multi-connection drill completed; no Meta calls or production access',
  );
} finally {
  await runtime?.end();
  if (roleCreated) {
    await admin.query(`DROP OWNED BY ${role}`);
    await admin.query(`DROP ROLE ${role}`);
  }
  await admin.end();
}
