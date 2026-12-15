import Fastify from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { processSalesJob } from '../src/sales/worker.js';
import { registerSetupAssistantRoutes } from '../src/setup-assistant-routes.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const ownerSubject = 'auth-setup-owner';
const memberSubject = 'auth-setup-member';
const ownerCookie = fakeNeonSessionCookie(ownerSubject);
const memberCookie = fakeNeonSessionCookie(memberSubject);

describe('company creation by email verification state', () => {
  function setup(identity: {
    id: string;
    name: string | null;
    email: string;
    emailVerification: 'verified' | 'unverified' | 'unknown';
  }) {
    const app = Fastify();
    const calls: string[] = [];
    registerSetupAssistantRoutes(app, {
      database: {
        isPlatformAdmin: async () => {
          calls.push('isPlatformAdmin');
          return false;
        },
        syncAdminIdentity: async () => {
          calls.push('syncAdminIdentity');
        },
        createCompanyForIdentity: async () => {
          calls.push('createCompanyForIdentity');
          return { status: 'created' as const, tenantId: 'tenant-self-service' };
        },
        resolveTenantForAuthSubject: async () => {
          calls.push('resolveTenantForAuthSubject');
          return {
            id: 'tenant-self-service',
            slug: 'padaria-aurora',
            name: 'Padaria Aurora',
            role: 'OWNER' as const,
            operationalStatus: 'ACTIVE' as const,
          };
        },
      } as never,
      resolveActor: async () => null,
      authenticate: async () => identity,
    });
    return { app, calls };
  }

  const identityBase = {
    id: 'auth-setup-state',
    name: 'Dona Estado',
    email: 'estado@example.test',
  };

  it('answers 503 email_verification_unavailable when the state is unknown', async () => {
    const { app, calls } = setup({ ...identityBase, emailVerification: 'unknown' });

    const response = await app.inject({
      method: 'POST',
      url: '/api/companies',
      payload: { name: 'Padaria Aurora' },
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'email_verification_unavailable' });
    expect(calls).toEqual([]);
    await app.close();
  });

  it('keeps answering 403 email_not_verified for an unverified e-mail', async () => {
    const { app, calls } = setup({ ...identityBase, emailVerification: 'unverified' });

    const response = await app.inject({
      method: 'POST',
      url: '/api/companies',
      payload: { name: 'Padaria Aurora' },
    });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'email_not_verified' });
    expect(calls).toEqual([]);
    await app.close();
  });

  it('creates the company when the e-mail is verified', async () => {
    const { app, calls } = setup({ ...identityBase, emailVerification: 'verified' });

    const response = await app.inject({
      method: 'POST',
      url: '/api/companies',
      payload: { name: 'Padaria Aurora' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      status: 'created',
      tenant: { id: 'tenant-self-service', role: 'OWNER' },
    });
    expect(calls).toContain('createCompanyForIdentity');
    await app.close();
  });
});

describeWithDatabase('public signup and setup assistant', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let tenantId = '';

  async function removeSignupCompany() {
    const own = `(SELECT id FROM tenants WHERE created_by_auth_subject = $1)`;
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id IN ${own}`, [ownerSubject]);
    await pool.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ${own}`, [ownerSubject]);
    await pool.query(`DELETE FROM tenants WHERE created_by_auth_subject = $1`, [ownerSubject]);
    await pool.query(`DELETE FROM memberships WHERE auth_subject IN ($1, $2)`, [
      ownerSubject,
      memberSubject,
    ]);
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await removeSignupCompany();
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await removeSignupCompany();
    await app.close();
    await authServer.close();
    await database.close();
    await pool.end();
  });

  function createCompany(cookie: string | null, body: unknown) {
    return app.inject({
      method: 'POST',
      url: '/api/companies',
      headers: cookie ? { cookie } : {},
      payload: body as object,
    });
  }

  function enableAi(cookie: string) {
    return app.inject({
      method: 'POST',
      url: '/api/setup-assistant/enable-ai',
      headers: { cookie },
    });
  }

  async function progress() {
    const response = await app.inject({
      method: 'GET',
      url: '/api/setup-assistant',
      headers: { cookie: ownerCookie },
    });
    expect(response.statusCode).toBe(200);
    return response.json() as {
      selfService: boolean;
      step: string;
      facts: Record<string, unknown>;
      billingEnabled: boolean;
      missingAssistantQuestions: string[];
    };
  }

  it('creates one company per identity with only its name, even on repeat and double click', async () => {
    expect((await createCompany(null, { name: 'Padaria Aurora' })).statusCode).toBe(401);
    const before = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: ownerCookie },
    });
    expect(before.statusCode).toBe(403);
    expect(before.json()).toEqual({ error: 'no_membership' });

    const unverified = await createCompany(fakeNeonSessionCookie('auth-setup-unverified'), {
      name: 'Padaria Sem Confirmar',
    });
    expect(unverified.statusCode).toBe(403);
    expect(unverified.json()).toEqual({ error: 'email_not_verified' });
    const unverifiedCompanies = await pool.query(
      `SELECT 1 FROM tenants WHERE created_by_auth_subject = 'auth-setup-unverified'`,
    );
    expect(unverifiedCompanies.rowCount).toBe(0);

    expect((await createCompany(ownerCookie, { name: 'P' })).statusCode).toBe(400);
    expect(
      (await createCompany(ownerCookie, { name: 'Padaria Aurora', role: 'OWNER' })).statusCode,
    ).toBe(400);

    const [first, second] = await Promise.all([
      createCompany(ownerCookie, { name: 'Padaria Aurora' }),
      createCompany(ownerCookie, { name: 'Padaria Aurora' }),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 201]);
    const repeat = await createCompany(ownerCookie, { name: 'Outra Padaria' });
    expect(repeat.statusCode).toBe(200);
    tenantId = first.json().tenant.id;
    expect(second.json().tenant.id).toBe(tenantId);
    expect(repeat.json().tenant).toMatchObject({
      id: tenantId,
      name: 'Padaria Aurora',
      role: 'OWNER',
    });

    const companies = await pool.query(
      `SELECT ai_enabled FROM tenants WHERE created_by_auth_subject = $1`,
      [ownerSubject],
    );
    expect(companies.rows).toEqual([{ ai_enabled: false }]);
    const me = await app.inject({
      method: 'GET',
      url: '/api/me',
      headers: { cookie: ownerCookie },
    });
    expect(me.json()).toMatchObject({ scope: 'TENANT', tenant: { id: tenantId, role: 'OWNER' } });
  });

  it('derives the first unfinished step and refuses to turn the AI on until every fact holds', async () => {
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'setup-member@example.test', 'Membro Cadastro')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [memberSubject],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, $2, 'MEMBER', true)`,
      [tenantId, memberSubject],
    );
    const memberAttempt = await enableAi(memberCookie);
    expect(memberAttempt.statusCode).toBe(403);
    expect(memberAttempt.json()).toEqual({ error: 'owner_required' });
    const memberProgress = await app.inject({
      method: 'GET',
      url: '/api/setup-assistant',
      headers: { cookie: memberCookie },
    });
    expect(memberProgress.statusCode).toBe(403);

    expect(await progress()).toMatchObject({ selfService: true, step: 'explain' });
    expect((await enableAi(ownerCookie)).json()).toEqual({ error: 'assistant_not_published' });

    const completeConfiguration = {
      businessSummary: 'Padaria de bairro.',
      pricingPolicy: 'QUOTE_REQUIRED',
      requiredCustomerData: 'Nome e telefone.',
      handoffRules: 'Chamar uma pessoa para condições especiais.',
      catalogEntries: [],
      commercialPolicy: {
        discount: { offered: true, maxPercentPix: 5 },
        installments: { offered: true, maxInstallments: 3, withInterest: false },
        deposit: { required: false, percent: null },
      },
    };
    const missingWhenIncomplete = [
      'business',
      'pricing',
      'customerData',
      'handoff',
      'discount',
      'installments',
      'deposit',
    ];

    // Perfil publicado incompleto não conclui a Etapa 1: sem company_configuration
    // faltam sete perguntas obrigatórias. Pela API um perfil novo nem publica
    // assim — este estado só surge por SQL direto ou restauração de versão antiga.
    await pool.query(
      `INSERT INTO assistant_profile_versions (
         tenant_id, version, draft_revision, assistant_name, personality, objective_text,
         published_by_auth_subject
       ) VALUES ($1, 1, 1, 'Aurora', 'FRIENDLY_CLOSE', 'Vender pães', $2)`,
      [tenantId, ownerSubject],
    );
    await pool.query(`INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)`, [
      tenantId,
    ]);
    expect((await progress()).step).toBe('explain');
    expect((await progress()).facts).toMatchObject({ assistantExplained: false });
    expect((await progress()).missingAssistantQuestions).toEqual(missingWhenIncomplete);

    // Publicado completo, sem rascunho, conta como Etapa 1 concluída (fallback).
    await pool.query(
      `UPDATE assistant_profile_versions SET company_configuration = $2::jsonb
       WHERE tenant_id = $1 AND version = 1`,
      [tenantId, JSON.stringify(completeConfiguration)],
    );
    expect((await progress()).step).toBe('test');
    expect((await progress()).facts).toMatchObject({ assistantExplained: true });
    expect((await progress()).missingAssistantQuestions).toEqual([]);
    expect((await enableAi(ownerCookie)).json()).toEqual({ error: 'assistant_not_tested' });

    await pool.query(
      `INSERT INTO assistant_simulation_usage (tenant_id, attempts, last_outcome)
       VALUES ($1, 1, 'SUCCESS')`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
       SELECT $1, $2, 'ASSISTANT_SIMULATION_SUCCESS', 'ASSISTANT_DRAFT', gen_random_uuid()
       FROM generate_series(1, 3)`,
      [tenantId, ownerSubject],
    );
    await pool.query(
      `UPDATE assistant_simulation_usage SET last_outcome = 'FAILED' WHERE tenant_id = $1`,
      [tenantId],
    );
    expect((await progress()).step).toBe('subscribe_connect');
    expect((await progress()).facts).toMatchObject({
      trial: { startedAt: null, endsAt: null, active: false, expired: false },
    });
    expect((await enableAi(ownerCookie)).json()).toEqual({ error: 'whatsapp_not_connected' });

    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end
       ) VALUES ($1, 'pix', 'active', 'plano-mensal', 9700, $2, now() + interval '20 days')`,
      [tenantId, `provider-setup-${tenantId}`],
    );
    expect(await progress()).toMatchObject({
      step: 'subscribe_connect',
      facts: { subscriptionActive: true, whatsappConnected: false, subscriptionAllowsAi: true },
    });
    const refused = await enableAi(ownerCookie);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: 'whatsapp_not_connected' });
    const stillOff = await pool.query(`SELECT ai_enabled FROM tenants WHERE id = $1`, [tenantId]);
    expect(stillOff.rows[0].ai_enabled).toBe(false);

    await pool.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
      [`setup-phone-${tenantId}`, tenantId],
    );
    expect((await progress()).step).toBe('enable_ai');

    // O portão de ativação vale para fatos incompletos: uma versão publicada
    // incompleta (antiga/restaurada) volta a barrar a Etapa 1 e a ativação.
    await pool.query(
      `UPDATE assistant_profile_versions SET company_configuration = NULL
       WHERE tenant_id = $1 AND version = 1`,
      [tenantId],
    );
    expect((await progress()).step).toBe('explain');
    const incomplete = await enableAi(ownerCookie);
    expect(incomplete.statusCode).toBe(409);
    expect(incomplete.json()).toMatchObject({ error: 'assistant_incomplete' });
    expect(incomplete.json().missing).toEqual(missingWhenIncomplete);
    expect((await progress()).missingAssistantQuestions).toEqual(incomplete.json().missing);

    // Respondidas as perguntas obrigatórias, a ativação é aceita.
    await pool.query(
      `UPDATE assistant_profile_versions SET company_configuration = $2::jsonb
       WHERE tenant_id = $1 AND version = 1`,
      [tenantId, JSON.stringify(completeConfiguration)],
    );
    expect((await progress()).missingAssistantQuestions).toEqual([]);
    expect((await enableAi(ownerCookie)).statusCode).toBe(200);
    // O próximo teste liga a IA de novo e espera que a hora seja registrada nele.
    await pool.query(`UPDATE tenants SET ai_enabled = false, ai_enabled_at = NULL WHERE id = $1`, [
      tenantId,
    ]);
  });

  it('answers only messages received after the AI was turned on', async () => {
    const contact = await pool.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id) VALUES ($1, '5513997004701')
       RETURNING id`,
      [tenantId],
    );
    const conversation = await pool.query<{ id: string }>(
      `INSERT INTO conversations (tenant_id, contact_id) VALUES ($1, $2) RETURNING id`,
      [tenantId, contact.rows[0]!.id],
    );
    const conversationId = conversation.rows[0]!.id;
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, 'wamid.setup.before', 'INBOUND', 'text', 'Oi, tem pão?', now())`,
      [tenantId, conversationId],
    );

    const enabled = await enableAi(ownerCookie);
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toEqual({ aiEnabled: true });
    const stamp = await pool.query<{ ai_enabled: boolean; ai_enabled_at: Date }>(
      `SELECT ai_enabled, ai_enabled_at FROM tenants WHERE id = $1`,
      [tenantId],
    );
    expect(stamp.rows[0]!.ai_enabled).toBe(true);
    const started = await pool.query<{ trial_started_at: Date | null }>(
      `SELECT trial_started_at FROM tenants WHERE id = $1`,
      [tenantId],
    );
    expect(started.rows[0]!.trial_started_at).not.toBeNull();
    expect(await progress()).toMatchObject({
      billingEnabled: false,
      facts: { trial: { active: true, expired: false } },
    });
    expect((await enableAi(ownerCookie)).statusCode).toBe(200);
    const again = await pool.query<{ ai_enabled_at: Date; trial_started_at: Date }>(
      `SELECT ai_enabled_at, trial_started_at FROM tenants WHERE id = $1`,
      [tenantId],
    );
    expect(again.rows[0]!.ai_enabled_at).toEqual(stamp.rows[0]!.ai_enabled_at);
    expect(again.rows[0]!.trial_started_at).toEqual(started.rows[0]!.trial_started_at);
    expect((await progress()).step).toBe('done');

    expect(
      await database.conversationHasMessageSinceAiEnabled(
        tenantId,
        conversationId,
        'wamid.setup.before',
      ),
    ).toBe(false);
    expect(await database.conversationHasMessageSinceAiEnabled(tenantId, conversationId)).toBe(
      false,
    );

    let decideCalls = 0;
    const settlements: unknown[] = [];
    await processSalesJob({
      job: {
        id: 'job-setup-gate',
        tenantId,
        conversationId,
        latestExternalMessageId: 'wamid.setup.before',
        generation: 1,
        claimToken: 'claim-setup-gate',
        decision: null,
        decisionGeneration: null,
        sendState: 'NONE',
        sentReplyParts: 0,
      },
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return {};
        },
        sendWhatsAppText: async () => ({ messageId: 'never' }),
      },
      database: {
        tenantAiEnabled: database.tenantAiEnabled,
        subscriptionAllowsAi: database.subscriptionAllowsAi,
        conversationHasMessageSinceAiEnabled: database.conversationHasMessageSinceAiEnabled,
        settleSalesJob: async (_job: unknown, settlement: unknown) => {
          settlements.push(settlement);
        },
        syncHandoffFromOpenPendencies: async () => undefined,
      },
    } as never);
    expect(decideCalls).toBe(0);
    expect(settlements).toEqual([
      { outcome: 'without_send', reason: 'Messages arrived before the AI was turned on' },
    ]);

    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, 'wamid.setup.after', 'INBOUND', 'text', 'Ainda tem?', now())`,
      [tenantId, conversationId],
    );
    expect(
      await database.conversationHasMessageSinceAiEnabled(
        tenantId,
        conversationId,
        'wamid.setup.after',
      ),
    ).toBe(true);
    expect(
      await database.conversationHasMessageSinceAiEnabled(
        tenantId,
        conversationId,
        'wamid.setup.before',
      ),
    ).toBe(false);
    expect(await database.conversationHasMessageSinceAiEnabled(tenantId, conversationId)).toBe(
      true,
    );
  });
});
