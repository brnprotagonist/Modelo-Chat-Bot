import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = 'a9595959-5959-4959-8959-595959595959';
const otherTenantId = 'b9696969-6969-4969-8969-696969696969';
const contactId = 'a1000000-0000-4000-8000-000000005901';
const conversationId = 'a2000000-0000-4000-8000-000000005901';
const opportunityId = 'a3000000-0000-4000-8000-000000005901';
const messageId = 'a4000000-0000-4000-8000-000000005901';
const mediaId = 'a5000000-0000-4000-8000-000000005901';
const quoteRequestId = 'a6000000-0000-4000-8000-000000005901';
const pendingQuoteRequestId = 'a6000000-0000-4000-8000-000000005902';
const pendingMessageId = 'a4000000-0000-4000-8000-000000005904';
const pendingPendencyId = 'a8000000-0000-4000-8000-000000005901';
const paymentId = 'a7000000-0000-4000-8000-000000005901';
const otherContactId = 'b1000000-0000-4000-8000-000000005901';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';

type TestApp = Awaited<ReturnType<typeof buildApp>>;

const waitFor = createWaitFor(5_000, 25);

async function signIn(app: TestApp, email: string) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
    payload: { email, password: 'segredo-teste' },
  });
  expect(response.statusCode).toBe(200);
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw : [raw])
    .filter(Boolean)
    .map((value) => String(value).split(';')[0])
    .join('; ');
}

function appOptions(authBaseUrl: string) {
  return {
    databaseUrl: databaseUrl!,
    neonAuthBaseUrl: authBaseUrl,
    authCookieSecret: cookieSecret,
    webOrigin: 'http://127.0.0.1:5173',
    metaAppSecret: 'privacy-app-secret',
    metaWebhookVerifyToken: 'privacy-verify-token',
  };
}

describe('technical logging contract', () => {
  it('keeps correlation IDs without logging query strings or request content', async () => {
    const logs: string[] = [];
    const app = await buildApp({
      databaseUrl: 'postgresql://127.0.0.1:1/unused',
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'privacy-app-secret',
      metaWebhookVerifyToken: 'verify-secret-ticket59',
      logger: { write: (message) => logs.push(message) },
    });

    const verified = await app.inject({
      method: 'GET',
      url: '/webhooks/meta/whatsapp?hub.mode=subscribe&hub.verify_token=verify-secret-ticket59&hub.challenge=ok',
      headers: { 'x-correlation-id': 'corr-ticket59-log-get' },
    });
    expect(verified.statusCode).toBe(200);
    const rejected = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256': 'sha256=invalid',
        'x-correlation-id': 'corr-ticket59-log-post',
      },
      payload: { receipt: 'pix-sensitive-ticket59' },
    });
    expect(rejected.statusCode).toBe(401);
    await app.close();

    const output = logs.join('');
    expect(output).toContain('corr-ticket59-log-get');
    expect(output).toContain('corr-ticket59-log-post');
    expect(output).toContain('/webhooks/meta/whatsapp');
    expect(output).not.toContain('verify-secret-ticket59');
    expect(output).not.toContain('hub.verify_token');
    expect(output).not.toContain('pix-sensitive-ticket59');
    expect(output).not.toContain('x-hub-signature-256');
  });
});

describeWithDatabase('privacy request tracer', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
       ('auth-privacy-owner', 'privacy-owner@example.test', 'Owner Privacidade'),
       ('auth-privacy-member', 'privacy-member@example.test', 'Membro Privacidade'),
       ('auth-privacy-other', 'privacy-other@example.test', 'Owner Outro Privacidade')
       ON CONFLICT (auth_subject) DO UPDATE
       SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-59-privacy', 'Tenant Privacidade'),
       ($2, 'ticket-59-privacy-other', 'Outro Tenant Privacidade')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
       ($1, 'auth-privacy-owner', 'OWNER', true),
       ($1, 'auth-privacy-member', 'MEMBER', true),
       ($2, 'auth-privacy-other', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId, otherTenantId],
    );
    authServer = await startFakeNeonAuth();
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, relationship, stage, updated_at)
       VALUES ($1, $2, '5513995900001', 'Maria Privacidade', 'CUSTOMER', 'Orçamento enviado', now())
       ON CONFLICT (id) DO UPDATE
       SET whatsapp_user_id = '5513995900001', display_name = 'Maria Privacidade',
           relationship = 'CUSTOMER', stage = 'Orçamento enviado', updated_at = now(),
           anonymized_at = NULL`,
      [contactId, tenantId],
    );
    await pool.query(
      `INSERT INTO crm_contact_profiles(tenant_id,contact_id,revision,tags,field_values)
       VALUES($1,$2,1,ARRAY['11111111-1111-4111-8111-111111111111']::uuid[],
         '{"22222222-2222-4222-8222-222222222222":"Endereço privado da ficha"}')
       ON CONFLICT(tenant_id,contact_id) DO UPDATE SET tags=EXCLUDED.tags,field_values=EXCLUDED.field_values`,
      [tenantId, contactId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, control_state, updated_at)
       VALUES ($1, $2, $3, 'HUMAN_ACTIVE', now())
       ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id, updated_at = now()`,
      [conversationId, tenantId, contactId],
    );
    await pool.query(
      `INSERT INTO messages (
         id, tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at, received_at
       ) VALUES ($1, $2, $3, 'wamid.ticket59.private', 'INBOUND', 'image',
                 'Meu endereço é Rua Exemplo 10 e quero reformar o sofá.', now(), now())
       ON CONFLICT (id) DO UPDATE
       SET text_body = EXCLUDED.text_body, sent_at = now(), received_at = now(),
           content_expired_at = NULL`,
      [messageId, tenantId, conversationId],
    );
    await pool.query(
      `INSERT INTO messages (
         id, tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at, received_at
       ) VALUES ($1, $2, $3, 'wamid.ticket59.pending', 'INBOUND', 'text',
                 'Mensagem vinculada à pendência que deve ser encerrada.',
                 now() + interval '1 second', now() + interval '1 second')
       ON CONFLICT (id) DO UPDATE
       SET text_body = EXCLUDED.text_body, sent_at = EXCLUDED.sent_at, received_at = EXCLUDED.received_at,
           content_expired_at = NULL`,
      [pendingMessageId, tenantId, conversationId],
    );
    await pool.query(
      `INSERT INTO message_media (
         id, tenant_id, message_id, external_media_id, kind, mime_type, filename, caption,
         source_sha256, storage_key, storage_status, processing_status, transcript, observation,
         stored_at, processed_at, raw_deleted_at
       ) VALUES (
         $1, $2, $3, 'media-ticket59-private', 'IMAGE', 'image/jpeg', 'maria-sofa.jpg',
         'Foto da sala da Maria', 'sha-ticket59', 'ticket59/private.jpg', 'STORED', 'PROCESSED',
         'Transcrição privada', '{"visibleFacts":["sofá azul"],"inferredFacts":[],"uncertainty":[],"needsMoreEvidence":false,"suggestedQuestions":[]}'::jsonb,
         now(), now(), NULL
       )
       ON CONFLICT (id) DO UPDATE
       SET filename = EXCLUDED.filename, caption = EXCLUDED.caption, source_sha256 = EXCLUDED.source_sha256,
           storage_status = 'STORED', transcript = EXCLUDED.transcript, observation = EXCLUDED.observation,
           raw_deleted_at = NULL, raw_delete_requested_at = NULL, content_expired_at = NULL`,
      [mediaId, tenantId, messageId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action, proposed_action, summary,
         result, won_at, won_by_auth_subject, started_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, 'WON', 'QUENTE', '["pagou"]'::jsonb, '["pagou"]'::jsonb,
         'Cliente fechou a reforma do sofá.', 'Aguardar pós-venda humano.', 'NONE',
         '{"facts":[{"key":"interest","value":"reforma de sofá azul"}],"updates":[],"objection":null}'::jsonb,
         'WON', now(), 'auth-privacy-owner', now() - interval '2 days', now() - interval '2 days', now()
       )
       ON CONFLICT (id) DO UPDATE
       SET signals = EXCLUDED.signals, signal_history = EXCLUDED.signal_history,
           classification_reason = EXCLUDED.classification_reason, next_best_action = EXCLUDED.next_best_action,
           summary = EXCLUDED.summary, result = 'WON', won_at = now(), updated_at = now(),
           memory_expired_at = NULL`,
      [opportunityId, tenantId, conversationId, contactId],
    );
    await pool.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, 'wamid.ticket59.private',
         '{"facts":[{"key":"address","value":"Rua Exemplo 10"}],"updates":[]}'::jsonb,
         'ticket59-fingerprint', 'SENT', now(), now()
       )
       ON CONFLICT (id) DO UPDATE
       SET scope_snapshot = EXCLUDED.scope_snapshot, scope_fingerprint = EXCLUDED.scope_fingerprint,
           status = 'SENT', updated_at = now()`,
      [quoteRequestId, tenantId, contactId, conversationId, opportunityId],
    );
    await pool.query(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, 'wamid.ticket59.pending',
         '{"facts":[{"key":"item","value":"pendência privada"}],"updates":[]}'::jsonb,
         'ticket59-pending-fingerprint', 'PENDING', now(), now()
       )
       ON CONFLICT (id) DO UPDATE SET status = 'PENDING', updated_at = now()`,
      [pendingQuoteRequestId, tenantId, contactId, conversationId, opportunityId],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies (
         id, tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, status, opened_at, next_notification_at, updated_at
       ) VALUES (
         $1, $2, 'QUOTE_REQUEST', 'privacy-pending-quote', 'QUOTE_REQUEST', $3, $4,
         'APROVAR_REJEITAR_ORCAMENTOS', 'OPEN', now(), now(), now()
       )
       ON CONFLICT (id) DO UPDATE
       SET status = 'OPEN', closed_at = NULL, next_notification_at = now(), updated_at = now()`,
      [pendingPendencyId, tenantId, pendingQuoteRequestId, conversationId],
    );
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
         approved_by_auth_subject, approved_at, send_state, external_message_id, presented_at, expires_at
       ) VALUES ($1, $2, 1, 'FINAL', 250000, '50% de entrada. Entrega na Rua Exemplo 10.',
                 'auth-privacy-owner', now(), 'SENT', 'wamid.ticket59.quote', now(), now() + interval '7 days')
       ON CONFLICT (tenant_id, quote_request_id, version) DO UPDATE
       SET amount_cents = 250000, conditions = EXCLUDED.conditions, send_state = 'SENT'`,
      [tenantId, quoteRequestId],
    );
    await pool.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id, quote_version,
         source_external_message_id, expected_amount_cents, status, confirmed_amount_cents,
         verified_by_auth_subject, verified_at, decision_note, receipt_received_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, $4, $5, $6, 1, 'wamid.ticket59.private', 250000, 'CONFIRMED', 250000,
         'auth-privacy-owner', now(), 'PIX da Maria localizado.', now(), now(), now()
       )
       ON CONFLICT (id) DO UPDATE
       SET status = 'CONFIRMED', confirmed_amount_cents = 250000,
           decision_note = 'PIX da Maria localizado.', updated_at = now()`,
      [paymentId, tenantId, contactId, conversationId, opportunityId, quoteRequestId],
    );
    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
       VALUES ($1, $2, '5513995999999', 'Outro Cliente Privado', 'Comprou')
       ON CONFLICT (id) DO UPDATE SET display_name = 'Outro Cliente Privado', stage = 'Comprou'`,
      [otherContactId, otherTenantId],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  async function seedPrivateDecisions() {
    await pool.query(
      "INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES($1,'privacy-job-phone') ON CONFLICT(phone_number_id) DO NOTHING",
      [tenantId],
    );
    const job = await pool.query<{ id: string }>(
      `INSERT INTO conversation_jobs(tenant_id,conversation_id,phone_number_id,latest_external_message_id,generation,processed_generation,decision,decision_generation,send_state)
       VALUES($1,$2,'privacy-job-phone','wamid.ticket59.private',1,1,
        '{"reply_parts":["Rua Exemplo 10"],"facts_learned":[{"key":"address","value":"Rua Exemplo 10"}]}',1,'SENT')
       ON CONFLICT(tenant_id,conversation_id) DO UPDATE SET decision=EXCLUDED.decision,
        decision_generation=1,send_state='SENT',generation=1,processed_generation=1,
        processing_generation=NULL,claim_token=NULL,lease_until=NULL RETURNING id`,
      [tenantId, conversationId],
    );
    await pool.query(
      `INSERT INTO crm_automation_events(tenant_id,contact_id,job_id,generation,event_key,decision,payload)
       VALUES($1,$2,$3,1,$3::uuid::text||':1','{"facts_learned":[{"key":"address","value":"Rua Exemplo 10"}]}','{"configurationRevision":1}')
       ON CONFLICT(tenant_id,event_key) DO UPDATE SET decision=EXCLUDED.decision,payload=EXCLUDED.payload,status='PENDING'`,
      [tenantId, contactId, job.rows[0]!.id],
    );
    return job.rows[0]!.id;
  }

  async function approveDeletion(app: TestApp, cookie: string) {
    const request = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { contactId, type: 'DELETION' },
    });
    expect(request.statusCode).toBe(201);
    const response = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests/' + request.json().id + '/resolve',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { resolutionSummary: 'Exclusão autorizada dos dados sintéticos.' },
    });
    expect(response.statusCode).toBe(200);
  }

  async function expectDecisionsScrubbed(jobId: string, reason: string) {
    const job = await pool.query(
      'SELECT decision,decision_generation FROM conversation_jobs WHERE id=$1',
      [jobId],
    );
    expect(job.rows[0]).toEqual({ decision: null, decision_generation: null });
    const event = await pool.query(
      'SELECT status,decision,payload FROM crm_automation_events WHERE tenant_id=$1 AND job_id=$2',
      [tenantId, jobId],
    );
    expect(event.rows[0]).toEqual({ status: 'SKIPPED', decision: null, payload: { reason } });
  }

  it('scrubs saved AI and pending CRM decisions on approved privacy deletion', async () => {
    const jobId = await seedPrivateDecisions();
    const app = await buildApp(appOptions(authServer.baseUrl));
    try {
      await approveDeletion(app, await signIn(app, 'privacy-owner@example.test'));
      await expectDecisionsScrubbed(jobId, 'privacy_deletion');
      const other = await pool.query(
        'SELECT display_name FROM contacts WHERE tenant_id=$1 AND id=$2',
        [otherTenantId, otherContactId],
      );
      expect(other.rows[0]?.display_name).toBe('Outro Cliente Privado');
    } finally {
      await app.close();
    }
  });

  it('fecha as Pendências na exclusão aprovada sem registrar ação humana de 15 minutos', async () => {
    // A conversa estava com a IA e tem assuntos abertos: a exclusão aprovada
    // encerra todos.
    await pool.query(
      `UPDATE conversations SET control_state = 'AI_ACTIVE', control_mode = 'AI',
         human_owner_auth_subject = NULL
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'HUMAN_REQUEST', 'privacy-deletion-human-window', 'CONVERSATION',
                 $2, $2, 'ASSUMIR_CHAT', 'Cliente pediu para falar com uma pessoa')`,
      [tenantId, conversationId],
    );

    // Cada escrita em `conversations` dentro da transação da exclusão é
    // observada. A exclusão toma a conversa para uma pessoa (takeover) para
    // nenhum turno em voo falar depois da anonimização; fechar as Pendências
    // não pode somar uma segunda escrita — a janela de 15 minutos.
    await pool.query('DROP TRIGGER IF EXISTS conversation_update_probe ON conversations');
    await pool.query('DROP FUNCTION IF EXISTS conversation_update_probe_fn()');
    await pool.query('DROP TABLE IF EXISTS conversation_update_probe');
    await pool.query('CREATE TABLE conversation_update_probe (id uuid NOT NULL)');
    await pool.query(`
      CREATE OR REPLACE FUNCTION conversation_update_probe_fn() RETURNS trigger AS $$
      BEGIN
        INSERT INTO conversation_update_probe (id) VALUES (NEW.id);
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql
    `);
    await pool.query(`
      CREATE TRIGGER conversation_update_probe
      AFTER UPDATE ON conversations
      FOR EACH ROW EXECUTE FUNCTION conversation_update_probe_fn()
    `);

    const app = await buildApp(appOptions(authServer.baseUrl));
    try {
      await approveDeletion(app, await signIn(app, 'privacy-owner@example.test'));
      const counted = await pool.query<{ total: string }>(
        'SELECT count(*)::text AS total FROM conversation_update_probe',
      );
      expect(counted.rows[0]!.total).toBe('1');
    } finally {
      await app.close();
      await pool.query('DROP TRIGGER IF EXISTS conversation_update_probe ON conversations');
      await pool.query('DROP FUNCTION IF EXISTS conversation_update_probe_fn()');
      await pool.query('DROP TABLE IF EXISTS conversation_update_probe');
    }
    // O takeover da exclusão é permanente (`HUMAN_TAKEOVER`), não a janela de
    // 15 minutos (`HUMAN_ACTIVITY`): o fechamento do sistema não inicia silêncio.
    const control = await pool.query<{ control_state: string; control_mode: string }>(
      'SELECT control_state, control_mode FROM conversations WHERE tenant_id = $1 AND id = $2',
      [tenantId, conversationId],
    );
    expect(control.rows[0]).toEqual({
      control_state: 'HUMAN_ACTIVE',
      control_mode: 'HUMAN_TAKEOVER',
    });
    const pendencies = await pool.query<{
      kind: string;
      reason_code: string | null;
      status: string;
    }>(
      `SELECT kind, reason_code, status FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2
       ORDER BY kind, reason_code`,
      [tenantId, conversationId],
    );
    expect(pendencies.rows).toEqual([
      {
        kind: 'HUMAN_REQUEST',
        reason_code: 'Cliente pediu para falar com uma pessoa',
        status: 'RESOLVED',
      },
      { kind: 'QUOTE_REQUEST', reason_code: null, status: 'RESOLVED' },
    ]);
  });

  it('denies raw media immediately after approved deletion while storage cleanup is pending', async () => {
    const app = await buildApp(appOptions(authServer.baseUrl));
    try {
      const cookie = await signIn(app, 'privacy-owner@example.test');
      await approveDeletion(app, cookie);
      const stored = await pool.query(
        'SELECT storage_status,raw_delete_requested_at FROM message_media WHERE id=$1',
        [mediaId],
      );
      expect(stored.rows[0]?.storage_status).toBe('STORED');
      expect(stored.rows[0]?.raw_delete_requested_at).toBeInstanceOf(Date);
      const response = await app.inject({
        method: 'GET',
        url: '/api/conversations/' + conversationId + '/media/' + mediaId,
        headers: { cookie },
      });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'media_not_found' });
    } finally {
      await app.close();
    }
  });

  it('expires derived AI and CRM decisions with inactive commercial memory', async () => {
    const jobId = await seedPrivateDecisions();
    await pool.query("UPDATE contacts SET updated_at=now()-interval '13 months' WHERE id=$1", [
      contactId,
    ]);
    await pool.query(
      "UPDATE messages SET received_at=now()-interval '13 months',sent_at=now()-interval '13 months' WHERE tenant_id=$1 AND conversation_id=$2",
      [tenantId, conversationId],
    );
    for (const table of ['opportunities', 'quote_requests', 'payment_verifications']) {
      await pool.query(
        'UPDATE ' +
          table +
          " SET updated_at=now()-interval '13 months' WHERE tenant_id=$1 AND contact_id=$2",
        [tenantId, contactId],
      );
    }
    const database = createDatabase(databaseUrl!);
    try {
      expect((await database.runDataLifecycle()).commercialMemoryExpired).toBeGreaterThanOrEqual(1);
      await expectDecisionsScrubbed(jobId, 'retention_expired');
    } finally {
      await database.close();
    }
  });

  it('defers commercial retention while an external send has an uncertain completion', async () => {
    const jobId = await seedPrivateDecisions();
    await pool.query("UPDATE contacts SET updated_at=now()-interval '13 months' WHERE id=$1", [
      contactId,
    ]);
    await pool.query(
      "UPDATE messages SET received_at=now()-interval '13 months',sent_at=now()-interval '13 months' WHERE tenant_id=$1 AND conversation_id=$2",
      [tenantId, conversationId],
    );
    for (const table of ['opportunities', 'quote_requests', 'payment_verifications']) {
      await pool.query(
        'UPDATE ' +
          table +
          " SET updated_at=now()-interval '13 months' WHERE tenant_id=$1 AND contact_id=$2",
        [tenantId, contactId],
      );
    }
    await pool.query("UPDATE conversation_jobs SET send_state='SENDING' WHERE id=$1", [jobId]);
    const database = createDatabase(databaseUrl!);
    try {
      expect((await database.runDataLifecycle()).commercialMemoryExpired).toBe(0);
      const contact = await pool.query('SELECT anonymized_at FROM contacts WHERE id=$1', [
        contactId,
      ]);
      expect(contact.rows[0]?.anonymized_at).toBeNull();
    } finally {
      await pool.query("UPDATE conversation_jobs SET send_state='SENT' WHERE id=$1", [jobId]);
      await database.close();
    }
  });

  it('advances a size-one retention batch past an older uncertain send', async () => {
    const jobId = await seedPrivateDecisions();
    await pool.query("UPDATE contacts SET updated_at=now()-interval '20 years' WHERE id=$1", [
      contactId,
    ]);
    await pool.query(
      "UPDATE messages SET received_at=now()-interval '20 years',sent_at=now()-interval '20 years' WHERE tenant_id=$1 AND conversation_id=$2",
      [tenantId, conversationId],
    );
    for (const table of ['opportunities', 'quote_requests', 'payment_verifications']) {
      await pool.query(
        'UPDATE ' +
          table +
          " SET updated_at=now()-interval '20 years' WHERE tenant_id=$1 AND contact_id=$2",
        [tenantId, contactId],
      );
    }
    await pool.query("UPDATE conversation_jobs SET send_state='SENDING' WHERE id=$1", [jobId]);
    const later = await pool.query(
      "INSERT INTO contacts(tenant_id,whatsapp_user_id,updated_at) VALUES($1,'retention-later',now()-interval '19 years') RETURNING id",
      [tenantId],
    );
    const database = createDatabase(databaseUrl!);
    try {
      expect((await database.runDataLifecycle(1)).commercialMemoryExpired).toBe(1);
      const saved = await pool.query('SELECT anonymized_at FROM contacts WHERE id=$1', [
        later.rows[0].id,
      ]);
      expect(saved.rows[0].anonymized_at).not.toBeNull();
      const sending = await pool.query('SELECT anonymized_at FROM contacts WHERE id=$1', [
        contactId,
      ]);
      expect(sending.rows[0].anonymized_at).toBeNull();
    } finally {
      await pool.query("UPDATE conversation_jobs SET send_state='SENT' WHERE id=$1", [jobId]);
      await pool.query('DELETE FROM contacts WHERE id=$1', [later.rows[0].id]);
      await database.close();
    }
  });

  it('records an owner-authorized ACCESS request with correlation and never crosses tenants', async () => {
    const app = await buildApp(appOptions(authServer.baseUrl));
    const owner = await signIn(app, 'privacy-owner@example.test');
    const member = await signIn(app, 'privacy-member@example.test');
    const otherOwner = await signIn(app, 'privacy-other@example.test');

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers: { cookie: member, 'content-type': 'application/json' },
      payload: { contactId, type: 'ACCESS' },
    });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toEqual({ error: 'missing_permission' });

    const created = await app.inject({
      method: 'POST',
      url: `/api/privacy-requests?tenant_id=${otherTenantId}`,
      headers: {
        cookie: owner,
        'content-type': 'application/json',
        'x-correlation-id': 'corr-ticket59-access',
      },
      payload: { contactId, type: 'ACCESS' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.headers['x-correlation-id']).toBe('corr-ticket59-access');
    expect(created.json()).toMatchObject({ contactId, type: 'ACCESS', status: 'PENDING' });
    const requestId = created.json().id as string;

    const crossTenant = await app.inject({
      method: 'GET',
      url: `/api/privacy-requests/${requestId}?tenant_id=${tenantId}`,
      headers: { cookie: otherOwner },
    });
    expect(crossTenant.statusCode).toBe(404);

    const detail = await app.inject({
      method: 'GET',
      url: `/api/privacy-requests/${requestId}`,
      headers: { cookie: owner },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({
      id: requestId,
      contactId,
      type: 'ACCESS',
      data: {
        contact: {
          id: contactId,
          displayName: 'Maria Privacidade',
          whatsappUserId: '5513995900001',
          relationship: 'CUSTOMER',
          stage: 'Orçamento enviado',
        },
      },
    });
    expect(detail.json().data.contact.stage).toBe('Orçamento enviado');
    expect(JSON.stringify(detail.json())).toContain('Rua Exemplo 10');
    expect(JSON.stringify(detail.json().data.contact.crmProfile)).toContain(
      'Endereço privado da ficha',
    );
    expect(JSON.stringify(detail.json())).not.toContain('Outro Cliente Privado');
    expect(JSON.stringify(detail.json().data)).not.toContain('Comprou');

    const audit = await pool.query<{ action: string; correlation_id: string | null }>(
      `SELECT action, correlation_id FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'PRIVACY_REQUEST' AND target_id = $2
       ORDER BY created_at`,
      [tenantId, requestId],
    );
    expect(audit.rows).toEqual([
      { action: 'PRIVACY_REQUEST_CREATED', correlation_id: 'corr-ticket59-access' },
    ]);
    await app.close();
  });

  it('applies human correction and deletion without breaking commercial or audit integrity', async () => {
    const app = await buildApp(appOptions(authServer.baseUrl));
    const owner = await signIn(app, 'privacy-owner@example.test');
    const member = await signIn(app, 'privacy-member@example.test');

    const correction = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers: { cookie: owner, 'content-type': 'application/json' },
      payload: { contactId, type: 'CORRECTION' },
    });
    expect(correction.statusCode).toBe(201);
    const correctionId = correction.json().id as string;

    const blocked = await app.inject({
      method: 'POST',
      url: `/api/privacy-requests/${correctionId}/resolve`,
      headers: { cookie: member, 'content-type': 'application/json' },
      payload: {
        resolutionSummary: 'Titular pediu correção do nome.',
        correction: { displayName: 'Maria Corrigida' },
      },
    });
    expect(blocked.statusCode).toBe(403);

    const corrected = await app.inject({
      method: 'POST',
      url: `/api/privacy-requests/${correctionId}/resolve`,
      headers: {
        cookie: owner,
        'content-type': 'application/json',
        'x-correlation-id': 'corr-ticket59-correction',
      },
      payload: {
        resolutionSummary: 'Nome corrigido conforme pedido confirmado pela titular.',
        correction: { displayName: 'Maria Corrigida' },
      },
    });
    expect(corrected.statusCode).toBe(200);
    expect(corrected.json()).toMatchObject({ status: 'RESOLVED', type: 'CORRECTION' });

    const correctionDetail = await app.inject({
      method: 'GET',
      url: `/api/privacy-requests/${correctionId}`,
      headers: { cookie: owner },
    });
    expect(correctionDetail.json().data.contact.displayName).toBe('Maria Corrigida');

    const deletion = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers: { cookie: owner, 'content-type': 'application/json' },
      payload: { contactId, type: 'DELETION' },
    });
    const deletionId = deletion.json().id as string;
    const deleted = await app.inject({
      method: 'POST',
      url: `/api/privacy-requests/${deletionId}/resolve`,
      headers: {
        cookie: owner,
        'content-type': 'application/json',
        'x-correlation-id': 'corr-ticket59-deletion',
      },
      payload: {
        resolutionSummary: 'Exclusão aprovada pelo controlador para os dados do contato.',
      },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toMatchObject({ status: 'RESOLVED', type: 'DELETION' });

    const conversation = await app.inject({
      method: 'GET',
      url: `/api/conversations/${conversationId}`,
      headers: { cookie: owner },
    });
    expect(conversation.statusCode).toBe(200);
    expect(conversation.json().contact.name).toBeNull();
    const profile = await pool.query(
      'SELECT tags,field_values,manual_tags,manual_fields FROM crm_contact_profiles WHERE tenant_id=$1 AND contact_id=$2',
      [tenantId, contactId],
    );
    expect(profile.rows[0]).toEqual({
      tags: [],
      field_values: {},
      manual_tags: [],
      manual_fields: [],
    });

    expect(conversation.json().contact.whatsappUserId).toMatch(/^anonymized:/);
    const deletedStage = await pool.query(
      'SELECT stage FROM contacts WHERE tenant_id=$1 AND id=$2',
      [tenantId, contactId],
    );
    expect(deletedStage.rows[0]?.stage).toBe('Novo');
    const otherStage = await pool.query('SELECT stage FROM contacts WHERE tenant_id=$1 AND id=$2', [
      otherTenantId,
      otherContactId,
    ]);
    expect(otherStage.rows[0]?.stage).toBe('Comprou');
    expect(conversation.json().messages[0]).toMatchObject({
      body: null,
      media: { filename: null, transcript: null, observation: null },
    });

    const retained = await pool.query<{
      amount_cents: string;
      conditions: string | null;
      payment_status: string;
      decision_note: string | null;
      raw_delete_requested_at: Date | null;
      pending_quote_status: string;
      pendency_status: string;
    }>(
      `SELECT quote_versions.amount_cents::text, quote_versions.conditions,
              payment_verifications.status AS payment_status, payment_verifications.decision_note,
              message_media.raw_delete_requested_at,
              pending_quote.status AS pending_quote_status,
              pendency.status AS pendency_status
       FROM quote_versions
       JOIN quote_requests
         ON quote_requests.tenant_id = quote_versions.tenant_id
        AND quote_requests.id = quote_versions.quote_request_id
       JOIN payment_verifications
         ON payment_verifications.tenant_id = quote_requests.tenant_id
        AND payment_verifications.quote_request_id = quote_requests.id
       JOIN message_media ON message_media.tenant_id = quote_requests.tenant_id
       JOIN quote_requests AS pending_quote
         ON pending_quote.tenant_id = quote_requests.tenant_id AND pending_quote.id = $3
       JOIN actionable_pendencies AS pendency
         ON pendency.tenant_id = quote_requests.tenant_id AND pendency.id = $4
       WHERE quote_requests.tenant_id = $1 AND quote_requests.id = $2`,
      [tenantId, quoteRequestId, pendingQuoteRequestId, pendingPendencyId],
    );
    expect(retained.rows[0]).toMatchObject({
      amount_cents: '250000',
      conditions: null,
      payment_status: 'CONFIRMED',
      decision_note: null,
      pending_quote_status: 'CANCELLED',
      pendency_status: 'RESOLVED',
    });
    expect(retained.rows[0]?.raw_delete_requested_at).toBeInstanceOf(Date);

    const audit = await pool.query<{ action: string; correlation_id: string | null }>(
      `SELECT action, correlation_id FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'PRIVACY_REQUEST'
         AND target_id = ANY($2::uuid[])
       ORDER BY created_at`,
      [tenantId, [correctionId, deletionId]],
    );
    expect(audit.rows).toEqual(
      expect.arrayContaining([
        { action: 'PRIVACY_CORRECTION_RESOLVED', correlation_id: 'corr-ticket59-correction' },
        { action: 'PRIVACY_DELETION_RESOLVED', correlation_id: 'corr-ticket59-deletion' },
      ]),
    );
    await app.close();
  });

  it('expires 90-day conversation content and 12-month commercial memory/audit idempotently', async () => {
    const contentContactId = 'a1000000-0000-4000-8000-000000005902';
    const contentConversationId = 'a2000000-0000-4000-8000-000000005902';
    const contentOpportunityId = 'a3000000-0000-4000-8000-000000005902';
    const contentMessageId = 'a4000000-0000-4000-8000-000000005902';
    const contentMediaId = 'a5000000-0000-4000-8000-000000005902';
    const staleContactId = 'a1000000-0000-4000-8000-000000005903';
    const staleConversationId = 'a2000000-0000-4000-8000-000000005903';
    const staleOpportunityId = 'a3000000-0000-4000-8000-000000005903';
    const staleMessageId = 'a4000000-0000-4000-8000-000000005903';

    await pool.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage, updated_at)
       VALUES
         ($1, $3, '5513995900002', 'Conteúdo 90 dias', 'Orçamento enviado', now()),
         ($2, $3, '5513995900003', 'Memória 12 meses', 'Comprou', now() - interval '13 months')
       ON CONFLICT (id) DO UPDATE
       SET whatsapp_user_id = EXCLUDED.whatsapp_user_id,
           display_name = EXCLUDED.display_name,
           stage = EXCLUDED.stage,
           updated_at = EXCLUDED.updated_at,
           anonymized_at = NULL`,
      [contentContactId, staleContactId, tenantId],
    );
    await pool.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, control_state, updated_at)
       VALUES
         ($1, $5, $2, 'HUMAN_ACTIVE', now()),
         ($3, $5, $4, 'HUMAN_ACTIVE', now() - interval '13 months')
       ON CONFLICT (id) DO UPDATE
       SET contact_id = EXCLUDED.contact_id, control_state = EXCLUDED.control_state,
           updated_at = EXCLUDED.updated_at`,
      [contentConversationId, contentContactId, staleConversationId, staleContactId, tenantId],
    );
    await pool.query(
      `INSERT INTO messages (
         id, tenant_id, conversation_id, external_message_id, direction, message_type,
         text_body, sent_at, received_at, content_expired_at
       ) VALUES
         ($1, $5, $2, 'wamid.ticket59.content-90', 'INBOUND', 'audio',
          'Conteúdo bruto com 100 dias.', now() - interval '100 days', now() - interval '100 days', NULL),
         ($3, $5, $4, 'wamid.ticket59.memory-12', 'INBOUND', 'text',
          'Conteúdo antigo da memória.', now() - interval '13 months', now() - interval '13 months', NULL)
       ON CONFLICT (id) DO UPDATE
       SET text_body = EXCLUDED.text_body, sent_at = EXCLUDED.sent_at,
           received_at = EXCLUDED.received_at, content_expired_at = NULL`,
      [contentMessageId, contentConversationId, staleMessageId, staleConversationId, tenantId],
    );
    await pool.query(
      `INSERT INTO message_media (
         id, tenant_id, message_id, external_media_id, kind, mime_type, filename,
         storage_key, storage_status, processing_status, transcript, stored_at, processed_at,
         raw_deleted_at, raw_delete_requested_at, content_expired_at
       ) VALUES (
         $1, $2, $3, 'media-ticket59-content-90', 'AUDIO', 'audio/ogg', 'cliente.ogg',
         'ticket59/content-90.ogg', 'DELETED', 'PROCESSED', 'Transcrição com 100 dias.',
         now() - interval '100 days', now() - interval '100 days', now() - interval '70 days', NULL, NULL
       )
       ON CONFLICT (id) DO UPDATE
       SET filename = EXCLUDED.filename, transcript = EXCLUDED.transcript,
           storage_status = 'DELETED', processing_status = 'PROCESSED',
           raw_deleted_at = EXCLUDED.raw_deleted_at, raw_delete_requested_at = NULL,
           content_expired_at = NULL`,
      [contentMediaId, tenantId, contentMessageId],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action, proposed_action, summary,
         result, won_at, won_by_auth_subject, started_at, created_at, updated_at, memory_expired_at
       ) VALUES
         ($1, $7, $2, $3, 'WON', 'QUENTE', '["fechou"]'::jsonb, '["fechou"]'::jsonb,
          'Memória ainda dentro de 12 meses.', 'Pós-venda humano.', 'NONE',
          '{"facts":[{"key":"interest","value":"sofá recente"}],"updates":[],"objection":null}'::jsonb,
          'WON', now() - interval '100 days', 'auth-privacy-owner', now() - interval '120 days',
          now() - interval '120 days', now() - interval '100 days', NULL),
         ($4, $7, $5, $6, 'WON', 'QUENTE', '["fechou antigo"]'::jsonb, '["fechou antigo"]'::jsonb,
          'Memória antiga identificável.', 'Ação antiga identificável.', 'NONE',
          '{"facts":[{"key":"interest","value":"sofá muito antigo"}],"updates":[],"objection":"texto antigo"}'::jsonb,
          'WON', now() - interval '13 months', 'auth-privacy-owner', now() - interval '14 months',
          now() - interval '14 months', now() - interval '13 months', NULL)
       ON CONFLICT (id) DO UPDATE
       SET signals = EXCLUDED.signals, signal_history = EXCLUDED.signal_history,
           classification_reason = EXCLUDED.classification_reason,
           next_best_action = EXCLUDED.next_best_action, summary = EXCLUDED.summary,
           result = 'WON', won_at = EXCLUDED.won_at, started_at = EXCLUDED.started_at,
           updated_at = EXCLUDED.updated_at, memory_expired_at = NULL`,
      [
        contentOpportunityId,
        contentConversationId,
        contentContactId,
        staleOpportunityId,
        staleConversationId,
        staleContactId,
        tenantId,
      ],
    );
    const oldAudit = await pool.query<{ id: string }>(
      `INSERT INTO audit_events (
         tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id, created_at
       ) VALUES ($1, 'auth-privacy-owner', 'CONVERSATION_TAKEOVER', 'CONVERSATION', $2,
                 'corr-ticket59-old-audit', now() - interval '13 months')
       RETURNING id`,
      [tenantId, staleConversationId],
    );
    const recentAudit = await pool.query<{ id: string }>(
      `INSERT INTO audit_events (
         tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id, created_at
       ) VALUES ($1, 'auth-privacy-owner', 'CONVERSATION_TAKEOVER', 'CONVERSATION', $2,
                 'corr-ticket59-recent-audit', now())
       RETURNING id`,
      [tenantId, contentConversationId],
    );

    const app = await buildApp({ ...appOptions(authServer.baseUrl), dataLifecycleWorker: true });
    const owner = await signIn(app, 'privacy-owner@example.test');

    await waitFor(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/conversations/${contentConversationId}`,
        headers: { cookie: owner },
      });
      return response.statusCode === 200 && response.json().messages[0]?.body === null;
    });

    const contentDetail = await app.inject({
      method: 'GET',
      url: `/api/conversations/${contentConversationId}`,
      headers: { cookie: owner },
    });
    expect(contentDetail.statusCode).toBe(200);
    expect(contentDetail.json()).toMatchObject({
      contact: { name: 'Conteúdo 90 dias', whatsappUserId: '5513995900002' },
      messages: [
        {
          body: null,
          media: { filename: null, transcript: null, observation: null, storageStatus: 'DELETED' },
        },
      ],
    });

    await waitFor(async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/conversations/${staleConversationId}`,
        headers: { cookie: owner },
      });
      return (
        response.statusCode === 200 && /^anonymized:/.test(response.json().contact.whatsappUserId)
      );
    });
    const staleDetail = await app.inject({
      method: 'GET',
      url: `/api/conversations/${staleConversationId}`,
      headers: { cookie: owner },
    });
    expect(staleDetail.statusCode).toBe(200);
    expect(staleDetail.json().contact).toMatchObject({ name: null });
    expect(staleDetail.json().contact.whatsappUserId).toMatch(/^anonymized:/);
    expect(staleDetail.json().messages[0].body).toBeNull();

    const retainedStages = await pool.query<{ id: string; stage: string }>(
      'SELECT id, stage FROM contacts WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[contentContactId, staleContactId]],
    );
    expect(retainedStages.rows).toEqual([
      { id: contentContactId, stage: 'Orçamento enviado' },
      { id: staleContactId, stage: 'Novo' },
    ]);

    const firstState = await pool.query<{
      content_expired_at: Date;
      memory_expired_at: Date;
      stale_summary: unknown;
      stale_result: string;
      old_audit_action: string;
      old_audit_actor: string | null;
      old_audit_correlation: string | null;
      old_audit_expired_at: Date;
      recent_audit_action: string;
      recent_audit_actor: string | null;
      recent_audit_correlation: string | null;
      recent_audit_expired_at: Date | null;
    }>(
      `SELECT content_message.content_expired_at,
              stale_opportunity.memory_expired_at,
              stale_opportunity.summary AS stale_summary,
              stale_opportunity.result AS stale_result,
              old_audit.action AS old_audit_action,
              old_audit.actor_auth_subject AS old_audit_actor,
              old_audit.correlation_id AS old_audit_correlation,
              old_audit.expired_at AS old_audit_expired_at,
              recent_audit.action AS recent_audit_action,
              recent_audit.actor_auth_subject AS recent_audit_actor,
              recent_audit.correlation_id AS recent_audit_correlation,
              recent_audit.expired_at AS recent_audit_expired_at
       FROM messages AS content_message
       CROSS JOIN opportunities AS stale_opportunity
       CROSS JOIN audit_events AS old_audit
       CROSS JOIN audit_events AS recent_audit
       WHERE content_message.tenant_id = $1 AND content_message.id = $2
         AND stale_opportunity.tenant_id = $1 AND stale_opportunity.id = $3
         AND old_audit.id = $4 AND recent_audit.id = $5`,
      [
        tenantId,
        contentMessageId,
        staleOpportunityId,
        oldAudit.rows[0]!.id,
        recentAudit.rows[0]!.id,
      ],
    );
    expect(firstState.rows[0]).toMatchObject({
      stale_summary: { facts: [], updates: [], objection: null },
      stale_result: 'WON',
      old_audit_action: 'AUDIT_EXPIRED',
      old_audit_actor: null,
      old_audit_correlation: null,
      recent_audit_action: 'CONVERSATION_TAKEOVER',
      recent_audit_actor: 'auth-privacy-owner',
      recent_audit_correlation: 'corr-ticket59-recent-audit',
      recent_audit_expired_at: null,
    });
    expect(firstState.rows[0]?.content_expired_at).toBeInstanceOf(Date);
    expect(firstState.rows[0]?.memory_expired_at).toBeInstanceOf(Date);
    expect(firstState.rows[0]?.old_audit_expired_at).toBeInstanceOf(Date);
    await app.close();

    const secondApp = await buildApp({
      ...appOptions(authServer.baseUrl),
      dataLifecycleWorker: true,
    });
    await secondApp.close();
    const secondState = await pool.query<{
      content_expired_at: Date;
      memory_expired_at: Date;
      old_audit_expired_at: Date;
    }>(
      `SELECT content_message.content_expired_at, stale_opportunity.memory_expired_at,
              old_audit.expired_at AS old_audit_expired_at
       FROM messages AS content_message
       CROSS JOIN opportunities AS stale_opportunity
       CROSS JOIN audit_events AS old_audit
       WHERE content_message.tenant_id = $1 AND content_message.id = $2
         AND stale_opportunity.tenant_id = $1 AND stale_opportunity.id = $3
         AND old_audit.id = $4`,
      [tenantId, contentMessageId, staleOpportunityId, oldAudit.rows[0]!.id],
    );
    expect(secondState.rows[0]?.content_expired_at.toISOString()).toBe(
      firstState.rows[0]?.content_expired_at.toISOString(),
    );
    expect(secondState.rows[0]?.memory_expired_at.toISOString()).toBe(
      firstState.rows[0]?.memory_expired_at.toISOString(),
    );
    expect(secondState.rows[0]?.old_audit_expired_at.toISOString()).toBe(
      firstState.rows[0]?.old_audit_expired_at.toISOString(),
    );
  }, 15_000);
});
