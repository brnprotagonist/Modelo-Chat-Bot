import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import {
  createDatabase,
  migrate,
  emptyCrmConfiguration,
  type ClaimedSalesJob,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';
const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe.sequential : describe.skip;
const tenant = 'c3000000-0000-4000-8000-000000000001',
  other = 'c3000000-0000-4000-8000-000000000002';
const tag = 'c3000000-0000-4000-8000-000000000003',
  field = 'c3000000-0000-4000-8000-000000000004',
  pipeline = 'c3000000-0000-4000-8000-000000000005',
  stage = 'c3000000-0000-4000-8000-000000000006';
suite('CRM tenant boundaries and persistent actions', () => {
  let admin: Pool,
    db: ReturnType<typeof createDatabase>,
    auth: Awaited<ReturnType<typeof startFakeNeonAuth>>,
    app: Awaited<ReturnType<typeof buildApp>>;
  let contact = '',
    configuration = structuredClone(emptyCrmConfiguration);
  const headers = (user = 'crm-owner') => ({ cookie: fakeNeonSessionCookie(user) });
  beforeAll(async () => {
    await migrate(url!);
    admin = new Pool({ connectionString: url });
    await admin.query(
      `DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pulso_crm_test_runtime') THEN CREATE ROLE pulso_crm_test_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$`,
    );
    const schema = (await admin.query('SELECT quote_ident(current_schema()) AS name')).rows[0]
      .name as string;
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO pulso_crm_test_runtime`);
    await admin.query(
      `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO pulso_crm_test_runtime`,
    );
    await admin.query(
      `GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO pulso_crm_test_runtime`,
    );
    for (const [subject, email] of [
      ['crm-owner', 'crm-owner@example.test'],
      ['crm-member', 'crm-member@example.test'],
      ['crm-other', 'crm-other@example.test'],
    ])
      await admin.query(
        'INSERT INTO admin_identities(auth_subject,email) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [subject, email],
      );
    await admin.query(
      `INSERT INTO tenants(id,slug,name) VALUES($1,'crm-test','CRM'),($2,'crm-other','Other') ON CONFLICT DO NOTHING`,
      [tenant, other],
    );
    await admin.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES($1,'crm-owner','OWNER'),($1,'crm-member','MEMBER'),($2,'crm-other','OWNER') ON CONFLICT DO NOTHING`,
      [tenant, other],
    );
    const runtime = new URL(url!);
    runtime.searchParams.set(
      'options',
      (runtime.searchParams.get('options') ?? '') + ' -c role=pulso_crm_test_runtime',
    );
    db = createDatabase(runtime.toString());
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: runtime.toString(),
      crmEnabled: true,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'crm-test-cookie-secret-at-least-32-characters',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      dataLifecycleWorker: false,
    });
  });
  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await db?.close();
    await admin?.end();
  });
  it('starts with disabled actions and rejects unauthenticated access', async () => {
    expect((await app.inject({ url: '/api/crm' })).statusCode).toBe(401);
    const response = await app.inject({ url: '/api/crm', headers: headers() });
    expect(response.statusCode).toBe(200);
    expect(response.json().configuration.automation.fields).toBe(false);
  });
  it('lets only the owner save configuration and detects conflicting revisions', async () => {
    configuration = {
      ...configuration,
      tags: [{ id: tag, name: 'Quente', color: '#ff0000', archived: false }],
      fields: [
        {
          id: field,
          key: 'employees',
          name: 'Funcionários',
          type: 'NUMBER',
          aiEnabled: true,
          archived: false,
        },
      ],
      pipelines: [
        {
          id: pipeline,
          name: 'Vendas',
          archived: false,
          stages: [{ id: stage, name: 'Proposta', commercialStage: 'OFFER', archived: false }],
        },
      ],
      automation: {
        ...configuration.automation,
        tags: true,
        fields: true,
        stages: true,
        assignment: true,
        pipelineId: pipeline,
        tagRules: [{ tagId: tag, temperature: 'QUENTE', commercialStage: null }],
        assignmentMode: 'DEFAULT',
        defaultAssignee: 'crm-owner',
      },
    };
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/crm/configuration',
          headers: headers('crm-member'),
          payload: configuration,
        })
      ).statusCode,
    ).toBe(403);
    const response = await app.inject({
      method: 'PUT',
      url: '/api/crm/configuration',
      headers: headers(),
      payload: configuration,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/crm/configuration',
          headers: headers(),
          payload: configuration,
        })
      ).statusCode,
    ).toBe(409);
    configuration = response.json().configuration;
  });
  it('creates one contact without WhatsApp and preserves typed values and revisions', async () => {
    const payload = { name: 'Cliente sintético', phone: '+5511999990031' };
    const first = await app.inject({
      method: 'POST',
      url: '/api/crm/contacts',
      headers: headers(),
      payload,
    });
    expect(first.statusCode, first.body).toBe(200);
    contact = first.json().id;
    expect(
      (
        await app.inject({ method: 'POST', url: '/api/crm/contacts', headers: headers(), payload })
      ).json().id,
    ).toBe(contact);
    const body = { revision: 0, name: 'Cliente escolhido', tags: [tag], fields: { [field]: 20 } };
    const response = await app.inject({
      method: 'PUT',
      url: '/api/crm/contacts/' + contact,
      headers: headers(),
      payload: body,
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/crm/contacts/' + contact,
          headers: headers(),
          payload: body,
        })
      ).statusCode,
    ).toBe(409);
    const list = await app.inject({ url: '/api/crm/contacts?q=Cliente', headers: headers() });
    expect(list.json().items[0].fields[field]).toBe(20);
    for (const query of ['Cliente escolhido', '+55 (11) 99999-0031', 'Quente']) {
      const found = await app.inject({
        url: '/api/crm/contacts?q=' + encodeURIComponent(query),
        headers: headers(),
      });
      expect(found.statusCode).toBe(200);
      expect(found.json().items).toContainEqual(
        expect.objectContaining({ id: contact, name: body.name, tags: [tag] }),
      );
    }
    const persisted = await admin.query(
      'SELECT display_name_edited FROM contacts WHERE tenant_id=$1 AND id=$2',
      [tenant, contact],
    );
    expect(persisted.rows[0].display_name_edited).toBe(true);
  });
  it('allows the lifecycle worker to scrub CRM personal data but rejects retaining values under RLS', async () => {
    const id = crypto.randomUUID();
    await admin.query(`INSERT INTO contacts(id,tenant_id,whatsapp_user_id) VALUES($1,$2,$3)`, [
      id,
      tenant,
      'privacy-test-' + id,
    ]);
    await admin.query(
      `INSERT INTO crm_contact_profiles(tenant_id,contact_id,revision,field_values)
       VALUES($1,$2,1,'{"address":"private"}')`,
      [tenant, id],
    );
    const connection = new URL(url!);
    connection.searchParams.set(
      'options',
      (connection.searchParams.get('options') ?? '') + ' -c role=pulso_crm_test_runtime',
    );
    const runtime = new Pool({ connectionString: connection.toString(), max: 1 });
    const client = await runtime.connect();
    try {
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.worker','lifecycle',true)");
      await expect(
        client.query(
          `UPDATE crm_contact_profiles SET field_values='{"address":"retained"}' WHERE tenant_id=$1 AND contact_id=$2`,
          [tenant, id],
        ),
      ).rejects.toMatchObject({ code: '42501' });
      await client.query('ROLLBACK');
      await client.query('BEGIN');
      await client.query("SELECT set_config('app.worker','lifecycle',true)");
      const cleared = await client.query(
        `UPDATE crm_contact_profiles SET tags='{}',field_values='{}',manual_tags='{}',manual_fields='{}'
         WHERE tenant_id=$1 AND contact_id=$2 RETURNING tags,field_values`,
        [tenant, id],
      );
      expect(cleared.rows).toEqual([{ tags: [], field_values: {} }]);
      await client.query('COMMIT');
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await runtime.end();
      await admin.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, id]);
    }
  });

  it('rejects cross-tenant contacts and unauthorized member writes under RLS', async () => {
    expect(
      (await app.inject({ url: '/api/crm/contacts', headers: headers('crm-other') })).json().items,
    ).toEqual([]);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/crm/contacts/' + contact,
          headers: headers('crm-other'),
          payload: { revision: 1, tags: [], fields: {} },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/crm/contacts/' + contact,
          headers: headers('crm-member'),
          payload: { revision: 1, tags: [], fields: {} },
        })
      ).statusCode,
    ).toBe(403);
    await expect(db.getCrm('crm-other', tenant)).rejects.toThrow();
  });
  it('does not reinterpret field types after data is saved', async () => {
    const payload = {
      ...configuration,
      fields: configuration.fields.map((f) => ({ ...f, type: 'TEXT' })),
    };
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: '/api/crm/configuration',
          headers: headers(),
          payload,
        })
      ).statusCode,
    ).toBe(400);
  });
  it('applies an accepted generation once and preserves the manual field correction', async () => {
    const conversation = 'c3000000-0000-4000-8000-000000000010',
      opportunity = 'c3000000-0000-4000-8000-000000000011',
      jobId = 'c3000000-0000-4000-8000-000000000012';
    await admin.query(
      `INSERT INTO whatsapp_integrations(tenant_id,phone_number_id) VALUES($1,'crm-phone') ON CONFLICT DO NOTHING`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO conversations(id,tenant_id,contact_id,phone_number_id) VALUES($1,$2,$3,'crm-phone')`,
      [conversation, tenant, contact],
    );
    await admin.query(
      `INSERT INTO messages(tenant_id,conversation_id,external_message_id,message_type,text_body,sent_at) VALUES($1,$2,'crm-msg','text','20 funcionários',now())`,
      [tenant, conversation],
    );
    await admin.query(
      `INSERT INTO opportunities(id,tenant_id,conversation_id,contact_id,commercial_stage,temperature,signals,signal_history,classification_reason,next_best_action,proposed_action,summary) VALUES($1,$2,$3,$4,'OFFER','QUENTE','[]','[]','Teste','Proposta','REPLY_ONLY','{}')`,
      [opportunity, tenant, conversation, contact],
    );
    await admin.query(
      `INSERT INTO conversation_jobs(id,tenant_id,conversation_id,phone_number_id,latest_external_message_id,generation) VALUES($1,$2,$3,'crm-phone','crm-msg',1)`,
      [jobId, tenant, conversation],
    );
    const job: ClaimedSalesJob = {
      id: jobId,
      tenantId: tenant,
      conversationId: conversation,
      phoneNumberId: 'crm-phone',
      latestExternalMessageId: 'crm-msg',
      generation: 1,
      claimToken: 'c3000000-0000-4000-8000-000000000013',
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
    const decision = {
      commercial_stage: 'OFFER',
      temperature: 'QUENTE',
      facts_learned: [{ key: 'employees', value: '99' }],
    };
    await admin.query(
      'UPDATE conversation_jobs SET processing_generation=1,claim_token=$2 WHERE id=$1',
      [jobId, job.claimToken],
    );
    expect(await db.saveSalesDecision(job, decision, true)).toBe(true);
    expect((await db.getCrm('crm-owner', tenant)).pendingAutomation).toBe(1);
    // A storage failure must roll back every CRM change but retain the accepted work.
    await admin.query(`REVOKE INSERT ON crm_opportunity_state FROM pulso_crm_test_runtime`);
    await expect(db.applyCrmAutomation(job)).rejects.toThrow();
    expect((await db.getCrm('crm-owner', tenant)).pendingAutomation).toBe(1);
    expect(
      (
        await admin.query(
          'SELECT revision FROM crm_contact_profiles WHERE tenant_id=$1 AND contact_id=$2',
          [tenant, contact],
        )
      ).rows[0].revision,
    ).toBe(1);
    await admin.query(`GRANT INSERT ON crm_opportunity_state TO pulso_crm_test_runtime`);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/crm/automation/retry',
          headers: headers('crm-member'),
        })
      ).statusCode,
    ).toBe(403);
    const recovered = await app.inject({
      method: 'POST',
      url: '/api/crm/automation/retry',
      headers: headers(),
    });
    expect(recovered.statusCode, recovered.body).toBe(200);
    expect(recovered.json().pending).toBe(0);
    expect(await db.applyCrmAutomation(job)).toBe(false);
    const data = await db.listCrmContacts('crm-owner', tenant, '', null);
    expect(data.items[0].fields[field]).toBe(20);
    const board = await db.getCrmBoard('crm-owner', tenant, pipeline);
    expect(board.items[0].stageId).toBe(stage);
    expect(board.items[0].assignee).toBe('crm-owner');
    expect(board.items[0].result).toBeNull();
    const event = await admin.query(
      'SELECT count(*)::int AS n FROM crm_automation_events WHERE tenant_id=$1',
      [tenant],
    );
    expect(event.rows[0].n).toBe(1);
    const completed = await admin.query(
      'SELECT decision,payload,status FROM crm_automation_events WHERE tenant_id=$1',
      [tenant],
    );
    expect(completed.rows[0].decision).toBeNull();
    expect(completed.rows[0].payload).not.toHaveProperty('plan');
    expect(completed.rows[0].status).toBe('COMPLETE');
    await admin.query(
      `UPDATE conversations SET control_state='HUMAN_ACTIVE' WHERE tenant_id=$1 AND id=$2`,
      [tenant, conversation],
    );
    await admin.query('UPDATE conversation_jobs SET generation=2 WHERE id=$1', [jobId]);
    expect(await db.applyCrmAutomation({ ...job, generation: 2 })).toBe(false);
  });
  it('counts the whole filtered board without leaking proposals or using the current page as totals', async () => {
    const response = await app.inject({
      url: '/api/crm/board?pipelineId=' + pipeline + '&cursor=c3000000-0000-4000-8000-000000000011',
      headers: headers(),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().items).toEqual([]);
    expect(response.json().summary).toMatchObject({
      open: 1,
      assigned: 1,
      withSentProposal: 0,
      stageCounts: { [stage]: 1 },
    });
    const member = await app.inject({ url: '/api/crm/board', headers: headers('crm-member') });
    expect(member.json().summary.withSentProposal).toBeNull();
    const isolated = await app.inject({ url: '/api/crm/board', headers: headers('crm-other') });
    expect(isolated.json().summary.open).toBe(0);
    const filtered = await app.inject({
      url: '/api/crm/board?q=nao-existe-no-crm',
      headers: headers(),
    });
    expect(filtered.statusCode, filtered.body).toBe(200);
    expect(filtered.json().summary.open).toBe(0);
  });
  it('counts only confirmed proposal sends and never duplicates an opportunity for multiple versions', async () => {
    const request = (
      await admin.query(
        `INSERT INTO quote_requests(tenant_id,contact_id,conversation_id,opportunity_id,source_external_message_id,scope_snapshot,scope_fingerprint)
      VALUES($1,$2,'c3000000-0000-4000-8000-000000000010','c3000000-0000-4000-8000-000000000011','crm-msg','{}','crm-scope') RETURNING id`,
        [tenant, contact],
      )
    ).rows[0].id;
    await admin.query(
      `INSERT INTO quote_versions(tenant_id,quote_request_id,version,value_type,amount_cents,approved_by_auth_subject,send_state) VALUES($1,$2,1,'FINAL',55000,'crm-owner','UNCERTAIN')`,
      [tenant, request],
    );
    expect((await db.getCrmBoard('crm-owner', tenant, pipeline)).summary.withSentProposal).toBe(0);
    await admin.query(
      "UPDATE quote_versions SET send_state='SENT' WHERE tenant_id=$1 AND quote_request_id=$2",
      [tenant, request],
    );
    await admin.query(
      `INSERT INTO quote_versions(tenant_id,quote_request_id,version,value_type,amount_cents,approved_by_auth_subject,send_state) VALUES($1,$2,2,'FINAL',55000,'crm-owner','SENT')`,
      [tenant, request],
    );
    expect((await db.getCrmBoard('crm-owner', tenant, pipeline)).summary.withSentProposal).toBe(1);
    expect(
      (await db.getCrmBoard('crm-member', tenant, pipeline)).summary.withSentProposal,
    ).toBeNull();
  });
  it('skips corrupt or outdated work without blocking the recovery batch', async () => {
    const jobId = 'c3000000-0000-4000-8000-000000000012';
    await admin.query("UPDATE conversations SET control_state='AI_ACTIVE' WHERE tenant_id=$1", [
      tenant,
    ]);
    await admin.query('UPDATE conversation_jobs SET generation=8 WHERE id=$1', [jobId]);
    await admin.query(
      `INSERT INTO crm_automation_events(tenant_id,contact_id,job_id,generation,event_key,decision,payload)
      VALUES($1,$2,$3::uuid,7,$3::uuid::text||':7',NULL,'{}'),($1,$2,$3::uuid,8,$3::uuid::text||':8',$4::jsonb,'{"configurationRevision":0}')`,
      [
        tenant,
        contact,
        jobId,
        JSON.stringify({ commercial_stage: 'OFFER', temperature: 'QUENTE', facts_learned: [] }),
      ],
    );
    expect((await db.recoverCrmAutomation('crm-owner', tenant)).pending).toBe(0);
    const events = await admin.query(
      'SELECT status,payload FROM crm_automation_events WHERE tenant_id=$1 AND generation IN(7,8) ORDER BY generation',
      [tenant],
    );
    expect(events.rows).toEqual([
      { status: 'SKIPPED', payload: { reason: 'invalid_saved_decision' } },
      { status: 'SKIPPED', payload: { reason: 'configuration_changed' } },
    ]);
  });
  it('enforces a tenant-consistent job foreign key for automation events', async () => {
    const otherContact = (
      await admin.query(
        `INSERT INTO contacts(tenant_id,whatsapp_user_id) VALUES($1,'5511999990033') RETURNING id`,
        [other],
      )
    ).rows[0].id;
    const jobId = 'c3000000-0000-4000-8000-000000000012';
    await expect(
      admin.query(
        `INSERT INTO crm_automation_events(tenant_id,contact_id,job_id,generation,event_key,payload) VALUES($1,$2,$3::uuid,3,$3::uuid::text||':3','{}')`,
        [other, otherContact, jobId],
      ),
    ).rejects.toThrow(/foreign key/i);
  });
  it('cascades automation records when a contact is erased', async () => {
    const id = (
      await admin.query(
        `INSERT INTO contacts(tenant_id,whatsapp_user_id) VALUES($1,'5511999990032') RETURNING id`,
        [tenant],
      )
    ).rows[0].id;
    const jobId = 'c3000000-0000-4000-8000-000000000012';
    await admin.query(
      `INSERT INTO crm_automation_events(tenant_id,contact_id,job_id,generation,event_key,decision,payload) VALUES($1,$2,$3::uuid,99,$3::uuid::text||':99','{}','{}')`,
      [tenant, id, jobId],
    );
    await admin.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, id]);
    expect(
      (
        await admin.query(
          'SELECT count(*)::int AS n FROM crm_automation_events WHERE generation=99',
        )
      ).rows[0].n,
    ).toBe(0);
  });
  it('initializes a ready board once without replacing custom pipelines', async () => {
    const denied = await app.inject({
      method: 'POST',
      url: '/api/crm/initialize',
      headers: headers('crm-member'),
    });
    expect(denied.statusCode).toBe(403);
    const preserved = await app.inject({
      method: 'POST',
      url: '/api/crm/initialize',
      headers: headers(),
    });
    expect(preserved.json().configuration.pipelines[0].id).toBe(pipeline);
    const results = await Promise.all(
      [0, 1].map(() =>
        app.inject({ method: 'POST', url: '/api/crm/initialize', headers: headers('crm-other') }),
      ),
    );
    for (const response of results) {
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().configuration.revision).toBe(1);
      expect(response.json().configuration.pipelines[0].stages).toHaveLength(5);
      expect(response.json().configuration.automation.stages).toBe(true);
      expect(response.json().configuration.automation.assignment).toBe(false);
    }
  });
  it('isolates persistent demo cards from customers, AI jobs, messages and business metrics', async () => {
    const snapshot = async () =>
      (
        await admin.query(
          `SELECT (SELECT count(*)::int FROM contacts) AS contacts,(SELECT count(*)::int FROM conversations) AS conversations,(SELECT count(*)::int FROM messages) AS messages,(SELECT count(*)::int FROM conversation_jobs) AS jobs`,
        )
      ).rows[0];
    const before = await snapshot();
    const summaries = (await db.getCrmBoard('crm-other', other, null)).summary;
    const config = (await db.getCrm('crm-other', other)).configuration;
    const selectedPipeline = {
      ...config.pipelines[0]!,
      id: 'c3000000-0000-4000-8000-000000000030',
      name: 'Segundo funil',
      stages: config.pipelines[0]!.stages.map((s, i) => ({
        ...s,
        id: `c3000000-0000-4000-8000-${String(31 + i).padStart(12, '0')}`,
      })),
    };
    await db.saveCrmConfiguration('crm-other', other, {
      ...config,
      pipelines: [...config.pipelines, selectedPipeline],
    });
    const demoInput = { pipelineId: selectedPipeline.id };
    for (let i = 0; i < 2; i++)
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/crm/demo-cards',
            headers: headers('crm-other'),
            payload: demoInput,
          })
        ).statusCode,
      ).toBe(200);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/crm/demo-cards',
          headers: headers('crm-member'),
          payload: demoInput,
        })
      ).statusCode,
    ).toBe(403);
    const board = await db.getCrmBoard('crm-other', other, null);
    expect(board.demoItems).toHaveLength(5);
    expect(board.demoItems.every((c) => c.pipelineId === selectedPipeline.id)).toBe(true);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/crm/demo-cards',
          headers: headers('crm-other'),
          payload: { pipelineId: config.pipelines[0]!.id },
        })
      ).statusCode,
    ).toBe(409);
    expect(board.demoCount).toBe(5);
    const filtered = await db.getCrmBoard('crm-other', other, null, null, { q: 'does-not-exist' });
    expect(filtered.demoItems).toEqual([]);
    expect(filtered.demoCount).toBe(5);
    expect(board.summary).toEqual(summaries);
    expect((await db.getCrmBoard('crm-owner', tenant, null)).demoItems).toEqual([]);
    const card = board.demoItems[0];
    const target = selectedPipeline.stages[2]!;
    const payload = {
      revision: card.revision,
      pipelineId: selectedPipeline.id,
      stageId: target.id,
    };
    const path = '/api/crm/demo-cards/' + card.id;
    expect(
      (await app.inject({ method: 'PUT', url: path, headers: headers(), payload })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: 'PUT', url: path, headers: headers('crm-member'), payload }))
        .statusCode,
    ).toBe(403);
    expect(
      (await app.inject({ method: 'PUT', url: path, headers: headers('crm-other'), payload }))
        .statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: 'PUT', url: path, headers: headers('crm-other'), payload }))
        .statusCode,
    ).toBe(409);
    const refreshed = await db.getCrmBoard('crm-other', other, null);
    expect(refreshed.demoItems.find((c) => c.id === card.id).stageId).toBe(target.id);
    expect(await snapshot()).toEqual(before);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/crm/demo-cards',
          headers: headers('crm-other'),
        })
      ).statusCode,
    ).toBe(200);
    expect((await db.getCrmBoard('crm-other', other, null)).demoItems).toEqual([]);
  });
});
