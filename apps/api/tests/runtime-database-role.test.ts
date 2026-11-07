import { createHmac, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const url = process.env.TEST_DATABASE_URL;
const withDatabase = url ? describe.sequential : describe.skip;
const tenant = 'a3400000-0000-4000-8000-000000000001';
const other = 'b3400000-0000-4000-8000-000000000001';
const conversation = 'a3400000-0000-4000-8000-000000000003';

withDatabase('restricted runtime role matches tenant isolation tested by the API', () => {
  let admin: Pool, runtime: Pool, runtimeUrl: string, elevatedRole: string, role: string;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  const apps: Array<Awaited<ReturnType<typeof buildApp>>> = [];
  function options(databaseUrl: string) {
    return {
      databaseUrl,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'runtime-role-test-cookie-secret-longer-than-32',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'synthetic',
      metaWebhookVerifyToken: 'synthetic',
      requireRestrictedDatabaseRole: true,
    };
  }
  async function start(databaseUrl: string) {
    const app = await buildApp(options(databaseUrl));
    apps.push(app);
    return app;
  }
  beforeAll(async () => {
    await migrate(url!);
    admin = new Pool({ connectionString: url });
    const schema = (await admin.query('SELECT current_schema() AS schema')).rows[0]
      .schema as string;
    expect(schema).toMatch(/^[a-z0-9_]+$/);
    role = 'audit_runtime_' + randomUUID().replaceAll('-', '');
    elevatedRole = 'audit_elevated_' + randomUUID().replaceAll('-', '');
    await admin.query(
      `CREATE ROLE "${role}" LOGIN PASSWORD 'runtime-audit-test-password' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    await admin.query(`CREATE ROLE "${elevatedRole}" NOLOGIN CREATEROLE`);
    await admin.query(`GRANT USAGE ON SCHEMA "${schema}" TO "${role}"`);
    await admin.query(
      `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA "${schema}" TO "${role}"`,
    );
    await admin.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA "${schema}" TO "${role}"`);
    const parsed = new URL(url!);
    parsed.username = role;
    parsed.password = 'runtime-audit-test-password';
    runtimeUrl = parsed.toString();
    runtime = new Pool({ connectionString: runtimeUrl });
    await admin.query(
      "INSERT INTO admin_identities(auth_subject,email) VALUES ('auth-team-owner','team-owner@example.test'),('auth-team-cross','team-cross@example.test')",
    );
    await admin.query(
      "INSERT INTO tenants(id,slug,name) VALUES($1,'runtime-own','Own'),($2,'runtime-other','Other')",
      [tenant, other],
    );
    await admin.query(
      "INSERT INTO memberships(tenant_id,auth_subject,role) VALUES($1,'auth-team-owner','OWNER'),($2,'auth-team-cross','OWNER')",
      [tenant, other],
    );
    await admin.query(
      "INSERT INTO contacts(id,tenant_id,whatsapp_user_id) VALUES('a3400000-0000-4000-8000-000000000002',$1,'5511990000001'),('b3400000-0000-4000-8000-000000000002',$2,'5511990000002')",
      [tenant, other],
    );
    await admin.query(
      "INSERT INTO conversations(id,tenant_id,contact_id) VALUES($1,$2,'a3400000-0000-4000-8000-000000000002'),('b3400000-0000-4000-8000-000000000003',$3,'b3400000-0000-4000-8000-000000000002')",
      [conversation, tenant, other],
    );
    auth = await startFakeNeonAuth();
  });
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });
  afterAll(async () => {
    await auth?.close();
    await runtime?.end();
    await admin?.end();
  });

  it('rejects an API configured with the privileged migration identity', async () => {
    const result = await start(url!).then(
      () => 'started',
      (error: Error) => error.message,
    );
    expect(result).toMatch(/runtime database role/i);
  });

  it('rejects a runtime identity that can assume a privileged parent role', async () => {
    await admin.query(`GRANT "${elevatedRole}" TO "${role}"`);
    try {
      const result = await start(runtimeUrl).then(
        () => 'started',
        (error: Error) => error.message,
      );
      expect(result).toMatch(/runtime database role/i);
    } finally {
      await admin.query(`REVOKE "${elevatedRole}" FROM "${role}"`);
    }
  });

  it('serves the member company with restricted credentials and hides the other company', async () => {
    const app = await start(runtimeUrl);
    const response = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie: fakeNeonSessionCookie('auth-team-owner') },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().map((row: { id: string }) => row.id)).toEqual([conversation]);
    const denied = await app.inject({
      method: 'GET',
      url: '/api/conversations/b3400000-0000-4000-8000-000000000003',
      headers: { cookie: fakeNeonSessionCookie('auth-team-owner') },
    });
    expect(denied.statusCode).toBe(404);
    const contact = await app.inject({
      method: 'GET',
      url: '/api/clients/a3400000-0000-4000-8000-000000000002',
      headers: { cookie: fakeNeonSessionCookie('auth-team-owner') },
    });
    expect(contact.statusCode).toBe(200);
    expect(contact.json().id).toBe('a3400000-0000-4000-8000-000000000002');
    const otherContact = await app.inject({
      method: 'GET',
      url: '/api/clients/b3400000-0000-4000-8000-000000000002',
      headers: { cookie: fakeNeonSessionCookie('auth-team-owner') },
    });
    expect(otherContact.statusCode).toBe(404);
  });

  it('ingests and sends a synthetic WhatsApp reply with the restricted runtime role', async () => {
    await admin.query(
      "INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES($1,'runtime-phone')",
      [tenant],
    );
    const book = await admin.query(
      "INSERT INTO playbook_versions(tenant_id,version,content_markdown,content_sha256,source_refs,published_by) VALUES($1,'runtime-test','# Empresa sintética','synthetic','[]','test') RETURNING id",
      [tenant],
    );
    await admin.query('INSERT INTO active_playbooks(tenant_id,playbook_version_id) VALUES($1,$2)', [
      tenant,
      book.rows[0].id,
    ]);
    const app = await buildApp({
      ...options(runtimeUrl),
      salesAdapters: {
        async decide(context) {
          return {
            reply_parts: ['Oi! Como posso ajudar?'],
            intent: 'ATENDIMENTO',
            commercial_stage: 'DISCOVERY',
            temperature: 'MORNO',
            signals: [],
            classification_reason: 'Saudação sintética',
            objection: null,
            facts_learned: [],
            media_observations: [],
            knowledge_sources_used: ['playbook:' + context.playbook.version],
            knowledge_status: 'SUFFICIENT',
            missing_required_fields: [],
            next_best_action: 'Aguardar necessidade',
            proposed_action: 'REPLY_ONLY',
            handoff: { requested: false, reason: null },
            memory_updates: [],
            opportunity_updates: [],
          };
        },
        async sendWhatsAppText() {
          return { messageId: 'wamid.runtime-role.outbound' };
        },
      },
    });
    apps.push(app);
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { phone_number_id: 'runtime-phone' },
                messages: [
                  {
                    from: '5511990000001',
                    id: 'wamid.runtime-role.inbound',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: 'Oi' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-hub-signature-256':
          'sha256=' + createHmac('sha256', 'synthetic').update(body).digest('hex'),
      },
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    await expect
      .poll(
        async () => {
          const result = await admin.query(
            "SELECT text_body FROM messages WHERE tenant_id=$1 AND external_message_id='wamid.runtime-role.outbound'",
            [tenant],
          );
          const job = await admin.query(
            'SELECT generation,processed_generation,send_state,last_error FROM conversation_jobs WHERE tenant_id=$1',
            [tenant],
          );
          return JSON.stringify({
            body: result.rows[0]?.text_body ?? null,
            job: job.rows[0] ?? null,
          });
        },
        { timeout: 10000 },
      )
      .toContain('Oi! Como posso ajudar?')
      .catch(async () => {
        const state = await admin.query(
          'SELECT generation,processed_generation,send_state,last_error FROM conversation_jobs WHERE tenant_id=$1',
          [tenant],
        );
        throw new Error('Synthetic runtime job state: ' + JSON.stringify(state.rows));
      });
    const settings = await app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { cookie: fakeNeonSessionCookie('auth-team-owner') },
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().team).toMatchObject([{ authSubject: 'auth-team-owner', role: 'OWNER' }]);
  });

  it('retains an uncertain send while expiring a later tenant with restricted credentials', async () => {
    await admin.query(
      "INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES($1,'runtime-phone') ON CONFLICT DO NOTHING",
      [tenant],
    );
    const job = await admin.query(
      "INSERT INTO conversation_jobs(tenant_id,conversation_id,phone_number_id,latest_external_message_id,generation,processed_generation,send_state) VALUES($1,$2,'runtime-phone','wamid.runtime-role.retention',1,1,'SENDING') ON CONFLICT(tenant_id,conversation_id) DO UPDATE SET send_state='SENDING' RETURNING id",
      [tenant, conversation],
    );
    await admin.query(
      "UPDATE contacts SET updated_at=now()-interval '20 years' WHERE tenant_id=$1",
      [tenant],
    );
    await admin.query(
      "UPDATE messages SET received_at=now()-interval '20 years',sent_at=now()-interval '20 years' WHERE tenant_id=$1",
      [tenant],
    );
    await admin.query(
      "UPDATE contacts SET updated_at=now()-interval '19 years' WHERE tenant_id=$1",
      [other],
    );
    const database = createDatabase(runtimeUrl);
    try {
      expect((await database.runDataLifecycle(1)).commercialMemoryExpired).toBe(1);
      const rows = await admin.query(
        'SELECT tenant_id,anonymized_at FROM contacts WHERE tenant_id=ANY($1::uuid[]) ORDER BY tenant_id',
        [[tenant, other]],
      );
      expect(rows.rows[0].anonymized_at).toBeNull();
      expect(rows.rows[1].anonymized_at).not.toBeNull();
    } finally {
      await admin.query("UPDATE conversation_jobs SET send_state='SENT' WHERE id=$1", [
        job.rows[0].id,
      ]);
      await admin.query('UPDATE contacts SET updated_at=now() WHERE tenant_id=$1', [tenant]);
      await database.close();
    }
  });

  it('scrubs pending CRM and AI payloads through the owner API with RLS enforced', async () => {
    await admin.query(
      "INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES($1,'runtime-phone') ON CONFLICT DO NOTHING",
      [tenant],
    );
    const job = await admin.query(
      "INSERT INTO conversation_jobs(tenant_id,conversation_id,phone_number_id,latest_external_message_id,generation,processed_generation,send_state) VALUES($1,$2,'runtime-phone','wamid.runtime-role.private',1,1,'SENT') ON CONFLICT(tenant_id,conversation_id) DO UPDATE SET send_state='SENT' RETURNING id,generation",
      [tenant, conversation],
    );
    expect(job.rows).toHaveLength(1);
    const jobId = job.rows[0].id as string;
    const generation = job.rows[0].generation as string;
    await admin.query('UPDATE conversation_jobs SET decision=$2::jsonb WHERE id=$1', [
      jobId,
      JSON.stringify({ facts_learned: [{ key: 'address', value: 'Endereço sintético privado' }] }),
    ]);
    await admin.query(
      "INSERT INTO crm_automation_events(tenant_id,contact_id,job_id,generation,event_key,decision,payload) VALUES($1,'a3400000-0000-4000-8000-000000000002',$2,$3,$4,$5::jsonb,'{}')",
      [
        tenant,
        jobId,
        generation,
        jobId + ':' + generation,
        JSON.stringify({
          facts_learned: [{ key: 'address', value: 'Endereço sintético privado' }],
        }),
      ],
    );
    const app = await start(runtimeUrl);
    const headers = {
      cookie: fakeNeonSessionCookie('auth-team-owner'),
      'content-type': 'application/json',
    };
    const created = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests',
      headers,
      payload: { contactId: 'a3400000-0000-4000-8000-000000000002', type: 'DELETION' },
    });
    expect(created.statusCode).toBe(201);
    const resolved = await app.inject({
      method: 'POST',
      url: '/api/privacy-requests/' + created.json().id + '/resolve',
      headers,
      payload: { resolutionSummary: 'Exclusão dos dados sintéticos autorizada.' },
    });
    expect(resolved.statusCode).toBe(200);
    const saved = await admin.query('SELECT decision FROM conversation_jobs WHERE id=$1', [jobId]);
    expect(saved.rows[0]?.decision).toBeNull();
    const events = await admin.query(
      'SELECT decision,status FROM crm_automation_events WHERE tenant_id=$1 AND job_id=$2',
      [tenant, jobId],
    );
    expect(events.rows).toEqual([{ decision: null, status: 'SKIPPED' }]);
  });

  it('keeps row security active without a tenant context', async () => {
    const companies = await runtime.query('SELECT id FROM tenants');
    expect(companies.rows).toEqual([]);
    const rows = await runtime.query('SELECT id FROM contacts');
    expect(rows.rows).toEqual([]);
    const active = await runtime.query(
      "SELECT row_security_active('contacts'::regclass) AS contacts,row_security_active('messages'::regclass) AS messages",
    );
    expect(active.rows[0]).toEqual({ contacts: true, messages: true });
  });
});
