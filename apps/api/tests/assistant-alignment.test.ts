import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { createDatabase, migrate, type ClaimedSalesJob } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { buildContextPack } from '../src/sales/context.js';
import { companyConfigurationSchema } from '../src/assistant-company.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const url = process.env.TEST_DATABASE_URL;
const withDatabase = url ? describe.sequential : describe.skip;
const tenant = 'a2800000-0000-4000-8000-000000000001';
const contact = 'a2800000-0000-4000-8000-000000000002';
const conversation = 'a2800000-0000-4000-8000-000000000003';
const owner = 'alignment-owner';
const endpoint = '/api/settings/assistant';
const company = companyConfigurationSchema.parse({
  businessSummary: 'Empresa de segurança do trabalho.',
  pricingPolicy: 'FIXED',
  requiredCustomerData: 'Nome e serviço desejado.',
  handoffRules: 'Encaminhar exceções para humano. Nunca confirmar pagamento sem verificação.',
  catalogEntries: [
    {
      kind: 'SERVICE',
      name: 'Consultoria',
      priceCents: 15000,
      currency: 'BRL',
      chargedBy: 'por unidade',
    },
    {
      kind: 'SERVICE',
      name: 'Treinamento empresarial',
      priceCents: 55000,
      currency: 'BRL',
      chargedBy: 'por curso completo',
      durationDays: 3,
      scope: 'Curso completo para funcionários da empresa.',
    },
  ],
  commercialPolicy: {
    discount: { offered: true, maxPercentPix: 5 },
    installments: { offered: true, maxInstallments: 3, withInterest: false },
    deposit: { required: false, percent: null },
  },
});
const profile = {
  assistantName: 'Blessing',
  personality: 'PROFESSIONAL_DIRECT',
  objectiveText: 'Informar preços fixos e avançar a venda.',
  instructionsText: 'Seja objetiva e não repita perguntas.',
};
const decision: SalesTurnDecision = {
  reply_parts: ['Treinamento empresarial custa R$ 550,00 por curso completo de 3 dias'],
  intent: 'PRICE',
  commercial_stage: 'OFFER',
  temperature: 'QUENTE',
  signals: [],
  classification_reason: 'Pediu valor.',
  objection: null,
  facts_learned: [],
  media_observations: [],
  knowledge_sources_used: ['playbook:alignment-v1'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Avançar venda.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

withDatabase('saved configuration aligns isolated test and WhatsApp worker', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let captured: ContextPack | null = null;
  let calls = 0;
  let revision = 0;
  const headers = { cookie: fakeNeonSessionCookie(owner) };
  const job: ClaimedSalesJob = {
    id: 'a2800000-0000-4000-8000-000000000004',
    tenantId: tenant,
    conversationId: conversation,
    phoneNumberId: 'synthetic-alignment',
    latestExternalMessageId: 'wamid.synthetic.alignment',
    generation: 1,
    claimToken: 'a2800000-0000-4000-8000-000000000005',
    decision: null,
    decisionGeneration: null,
    sendState: 'NONE',
    sentReplyParts: 0,
  };
  beforeAll(async () => {
    await migrate(url!);
    pool = new Pool({ connectionString: url });
    database = createDatabase(url!);
    await pool.query(
      `INSERT INTO admin_identities(auth_subject,email) VALUES ($1,'alignment-owner@example.test'),('alignment-member','alignment-member@example.test') ON CONFLICT DO NOTHING`,
      [owner],
    );
    await pool.query(
      `INSERT INTO tenants(id,slug,name) VALUES ($1,'alignment-280','Segurança sintética') ON CONFLICT DO NOTHING`,
      [tenant],
    );
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES ($1,$2,'OWNER'),($1,'alignment-member','MEMBER') ON CONFLICT DO NOTHING`,
      [tenant, owner],
    );
    for (const table of [
      'assistant_profile_active',
      'assistant_profile_versions',
      'assistant_catalog_active',
      'assistant_catalog_versions',
      'assistant_drafts',
      'assistant_simulation_usage',
    ])
      await pool.query(`DELETE FROM ${table} WHERE tenant_id=$1`, [tenant]);
    await pool.query(
      `INSERT INTO playbook_versions(tenant_id,version,content_markdown,content_sha256,source_refs,published_by) VALUES ($1,'alignment-v1','# Regras base aprovadas','alignment-v1','[]','test') ON CONFLICT DO NOTHING`,
      [tenant],
    );
    await pool.query(
      `INSERT INTO active_playbooks(tenant_id,playbook_version_id) SELECT tenant_id,id FROM playbook_versions WHERE tenant_id=$1 AND version='alignment-v1' ON CONFLICT DO NOTHING`,
      [tenant],
    );
    await pool.query(
      `INSERT INTO contacts(id,tenant_id,whatsapp_user_id) VALUES ($1,$2,'5513000000280') ON CONFLICT DO NOTHING`,
      [contact, tenant],
    );
    await pool.query(
      `INSERT INTO conversations(id,tenant_id,contact_id,control_state) VALUES ($1,$2,$3,'AI_ACTIVE') ON CONFLICT DO NOTHING`,
      [conversation, tenant, contact],
    );
    await pool.query(
      `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at,received_at) VALUES ($1,$2,$3,'INBOUND','text','Quanto custa o treinamento?',now(),now()) ON CONFLICT DO NOTHING`,
      [tenant, conversation, job.latestExternalMessageId],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: url!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      assistantDraftEnabled: true,
      assistantCatalogEnabled: true,
      assistantSimulationEnabled: true,
      assistantSimulationDecider: {
        model: 'fixture-only',
        decide: async (context) => {
          captured = context;
          calls++;
          return decision;
        },
      },
    });
  });
  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await database?.close();
    await pool?.end();
  });
  const settings = async () => (await app.inject({ url: endpoint, headers })).json();
  const publish = (version: number, draftRevision = revision) =>
    app.inject({
      method: 'POST',
      url: endpoint + '/publish',
      headers,
      payload: { expectedVersion: version, draftRevision, confirmed: true },
    });

  it('tests saved prices before publication without changing live commercial data', async () => {
    const saved = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: { ...profile, companyConfiguration: company, revision: 0 },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    revision = saved.json().draft.revision;
    const before = await database.loadSalesContextData(job);
    expect(before.profile).toBeNull();
    expect(before.catalog).toBeNull();
    const tested = await app.inject({
      method: 'POST',
      url: endpoint + '/simulations',
      headers,
      payload: {
        revision,
        messages: [{ role: 'user', content: 'Quanto custa o treinamento empresarial?' }],
      },
    });
    expect(tested.statusCode, tested.body).toBe(200);
    expect(calls).toBe(1);
    expect(captured?.approved_catalog).toEqual([]);
    expect(captured?.simulation?.draft_catalog).toEqual(company.catalogEntries);
    expect((await database.loadSalesContextData(job)).profile).toBeNull();
    expect((await settings()).publishedVersion).toBe(0);
  });
  it('publishes the exact saved snapshot and reads it through the WhatsApp worker context', async () => {
    expect((await publish(0)).statusCode).toBe(200);
    const live = await database.loadSalesContextData(job);
    expect(live.profile?.companyConfiguration).toEqual(company);
    expect(live.catalog?.entries).toEqual(company.catalogEntries);
    const context = buildContextPack({
      tenant: live.tenant,
      contact: live.contact,
      playbookVersion: live.playbook.version,
      playbookMarkdown: live.playbook.contentMarkdown,
      approvedSources: live.playbook.sourceRefs,
      assistantProfile: live.profile ?? undefined,
      companyConfiguration: live.profile?.companyConfiguration,
      approvedCatalog: live.catalog?.entries ?? [],
      opportunitySummary: live.opportunitySummary,
      recentMessages: live.recentMessages,
    });
    expect(context.simulation).toBeUndefined();
    expect(context.company_configuration?.businessSummary).toBe(
      captured?.company_configuration?.businessSummary,
    );
    expect(context.approved_catalog).toEqual(captured?.simulation?.draft_catalog);
    const legacyCatalogWrite = await app.inject({
      method: 'PUT',
      url: endpoint + '/catalog',
      headers,
      payload: { expectedVersion: 1, entries: [], confirmed: true },
    });
    expect(legacyCatalogWrite.statusCode).toBe(409);
  });
  it('rejects missing authority and stale revisions without changing the active pair', async () => {
    expect(
      (
        await app.inject({
          method: 'PUT',
          url: endpoint,
          headers: { cookie: fakeNeonSessionCookie('alignment-member') },
          payload: { ...profile, companyConfiguration: company, revision },
        })
      ).statusCode,
    ).toBe(403);
    expect((await publish(0)).statusCode).toBe(409);
    expect((await database.getAssistantDraft('alignment-member', tenant)).canEdit).toBe(false);
    expect((await settings()).publishedVersion).toBe(1);
  });
  it('restores profile, prices and scope together as a new immutable version', async () => {
    const updated = {
      ...company,
      businessSummary: 'Descrição revisada.',
      catalogEntries: company.catalogEntries.map((item) => ({ ...item, priceCents: 65000 })),
    };
    const saved = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: { ...profile, companyConfiguration: updated, revision },
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const stale = revision;
    revision = saved.json().draft.revision;
    expect((await publish(1, stale)).statusCode).toBe(409);
    expect((await publish(1)).statusCode).toBe(200);
    expect((await database.loadSalesContextData(job)).profile?.companyConfiguration).toEqual(
      updated,
    );
    const restored = await app.inject({
      method: 'POST',
      url: endpoint + '/rollback',
      headers,
      payload: { expectedVersion: 2, restoreVersion: 1, confirmed: true },
    });
    expect(restored.statusCode, restored.body).toBe(200);
    const live = await database.loadSalesContextData(job);
    expect(live.profile?.companyConfiguration).toEqual(company);
    expect(live.catalog?.entries).toEqual(company.catalogEntries);
  });
  it('rolls back the entire publication if the catalog insert fails', async () => {
    const failed = {
      ...company,
      catalogEntries: [{ ...company.catalogEntries[0], name: 'ForceFailure' }],
    };
    const saved = await app.inject({
      method: 'PUT',
      url: endpoint,
      headers,
      payload: { ...profile, companyConfiguration: failed, revision },
    });
    expect(saved.statusCode).toBe(200);
    revision = saved.json().draft.revision;
    await pool.query(
      `ALTER TABLE assistant_catalog_versions ADD CONSTRAINT alignment_test_abort CHECK (NOT entries @> '[{"name":"ForceFailure"}]'::jsonb)`,
    );
    try {
      expect((await publish(3)).statusCode).toBe(500);
      expect((await settings()).publishedVersion).toBe(3);
      expect(
        (
          await pool.query(
            'SELECT count(*)::int AS n FROM assistant_profile_versions WHERE tenant_id=$1',
            [tenant],
          )
        ).rows[0].n,
      ).toBe(3);
      expect((await database.loadSalesContextData(job)).catalog?.entries).toEqual(
        company.catalogEntries,
      );
    } finally {
      await pool.query(
        'ALTER TABLE assistant_catalog_versions DROP CONSTRAINT alignment_test_abort',
      );
    }
  });
});
