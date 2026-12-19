import { randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import type { KapsoClient } from '../src/kapso/client.js';
import { processSalesJob } from '../src/sales/worker.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const webOrigin = 'http://127.0.0.1:5173';
const keyEncryptionKey = randomBytes(32).toString('base64');
const encryptionKey = parseEncryptionKey(keyEncryptionKey);
const kapsoWebhookUrl = 'https://api.pulso.example.test/webhooks/kapso/project';
const prefix = `Teste Grátis ${Date.now()}`;

function sessionCookie(header: string | string[] | undefined): string {
  const values = (Array.isArray(header) ? header : [header]).filter(Boolean) as string[];
  return values
    .map((value) => String(value).split(';')[0] ?? '')
    .filter((value) => value.includes('session_token='))
    .join('; ');
}

const kapsoClient = {
  async findCustomerByExternalId() {
    return null;
  },
  async createCustomer(_apiKey: string, input: { externalCustomerId: string }) {
    return { id: `customer-${input.externalCustomerId}` };
  },
  async createSetupLink(_apiKey: string, customerId: string) {
    return { id: `link-${customerId}`, url: `https://app.kapso.ai/whatsapp/setup/${customerId}` };
  },
} as unknown as KapsoClient;

describeWithDatabase('free trial for the signup company', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;

  async function removeCompanies() {
    const own = `(SELECT id FROM tenants WHERE name LIKE '${prefix}%')`;
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id IN ${own}`);
    await pool.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ${own}`);
    await pool.query(`DELETE FROM kapso_accounts WHERE tenant_id IN ${own}`);
    await pool.query(`DELETE FROM memberships WHERE tenant_id IN ${own}`);
    await pool.query(`DELETE FROM tenants WHERE name LIKE '${prefix}%'`);
  }

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ('auth-platform-admin', 'platform@example.test', 'Plataforma Pulso')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    database = createDatabase(databaseUrl);
    await removeCompanies();
    authServer = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin,
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      kapsoClient,
      kapsoKeyEncryptionKey: keyEncryptionKey,
      kapsoWebhookUrl,
      billingEnabled: false,
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await removeCompanies();
    await app.close();
    await authServer.close();
    await database.close();
    await pool.end();
  });

  async function createCompany(label: string) {
    const email = `trial-${label}-${randomUUID()}@example.test`;
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: {
        email,
        password: 'segredo-teste',
        name: `Dona ${label}`,
      },
    });
    expect(signup.statusCode).toBe(200);
    const cookie = sessionCookie(signup.headers['set-cookie']);
    const code = authServer.verificationCode(email);
    if (!code) throw new Error('signup code missing');
    const verification = await app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/verify-email',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { email, otp: code },
    });
    expect(verification.statusCode).toBe(200);
    const company = await app.inject({
      method: 'POST',
      url: '/api/companies',
      headers: { cookie },
      payload: { name: `${prefix} ${label}` },
    });
    expect(company.statusCode).toBe(201);
    const tenantId = (company.json() as { tenant: { id: string } }).tenant.id;
    await pool.query(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, status, created_by_auth_subject
       ) VALUES ($1, $2, 'key1', $3, $4, 'available', 'auth-platform-admin')`,
      [
        `Conta ${label}`,
        encryptSecret(randomBytes(32).toString('hex'), encryptionKey),
        encryptSecret(randomBytes(32).toString('hex'), encryptionKey),
        `project-${tenantId}`,
      ],
    );
    return { cookie, tenantId };
  }

  async function seedAssistantFacts(tenantId: string, subject: string) {
    await pool.query(
      `INSERT INTO assistant_profile_versions (
         tenant_id, version, draft_revision, assistant_name, personality, objective_text,
         company_configuration, published_by_auth_subject
       ) VALUES ($1, 1, 1, 'Aurora', 'FRIENDLY_CLOSE', 'Vender pães', $3::jsonb, $2)`,
      [
        tenantId,
        subject,
        JSON.stringify({
          businessSummary: 'Padaria de bairro.',
          pricingPolicy: 'QUOTE_REQUIRED',
          requiredCustomerData: 'Nome e telefone.',
          handoffRules: 'Chamar uma pessoa para condições especiais.',
          catalogEntries: [],
          commercialPolicy: {
            discount: { offered: false, maxPercentPix: null },
            installments: { offered: false, maxInstallments: null, withInterest: null },
            deposit: { required: false, percent: null },
          },
        }),
      ],
    );
    await pool.query(`INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)`, [
      tenantId,
    ]);
    await pool.query(
      `INSERT INTO assistant_simulation_usage (tenant_id, attempts, last_outcome)
       VALUES ($1, 1, 'SUCCESS')`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
       SELECT $1, $2, 'ASSISTANT_SIMULATION_SUCCESS', 'ASSISTANT_DRAFT', gen_random_uuid()
       FROM generate_series(1, 3)`,
      [tenantId, subject],
    );
  }

  function progress(cookie: string) {
    return app.inject({ method: 'GET', url: '/api/setup-assistant', headers: { cookie } });
  }

  it('connects WhatsApp and enables the AI without a subscription, then pauses after day 7', async () => {
    const { cookie, tenantId } = await createCompany('ativa');
    const subject = (
      await pool.query<{ created_by_auth_subject: string }>(
        `SELECT created_by_auth_subject FROM tenants WHERE id = $1`,
        [tenantId],
      )
    ).rows[0]!.created_by_auth_subject;
    await seedAssistantFacts(tenantId, subject);

    const before = await progress(cookie);
    expect(before.statusCode).toBe(200);
    expect(before.json()).toMatchObject({
      selfService: true,
      billingEnabled: false,
      step: 'subscribe_connect',
      facts: {
        subscriptionActive: false,
        subscriptionAllowsAi: true,
        trial: { startedAt: null, endsAt: null, active: false, expired: false },
      },
    });

    const connection = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie },
    });
    expect(connection.statusCode).toBe(200);
    await pool.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
      [`trial-phone-${tenantId}`, tenantId],
    );

    const billing = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie },
    });
    expect(billing.statusCode).toBe(200);
    expect(billing.json()).toMatchObject({
      subscription: null,
      billingEnabled: false,
      cardCheckoutAvailable: false,
      trial: { startedAt: null, endsAt: null, active: false, expired: false },
    });

    const enabled = await app.inject({
      method: 'POST',
      url: '/api/setup-assistant/enable-ai',
      headers: { cookie },
    });
    expect(enabled.statusCode).toBe(200);
    const stored = await pool.query<{ trial_started_at: Date; trial_eligible: boolean }>(
      `SELECT trial_started_at, trial_eligible FROM tenants WHERE id = $1`,
      [tenantId],
    );
    expect(stored.rows[0]!.trial_started_at).not.toBeNull();
    // O cadastro público grava a elegibilidade que sustenta o teste de 7 dias.
    expect(stored.rows[0]!.trial_eligible).toBe(true);
    const during = await progress(cookie);
    expect(during.json()).toMatchObject({
      step: 'first_conversation',
      facts: { trial: { active: true, expired: false } },
    });

    // Relógio controlado no portão do worker: dia 6 passa, dia 8 bloqueia.
    const trialStart = new Date();
    const gate = (now: Date) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(now);
    };
    const databaseStub = {
      tenantAiEnabled: async () => true,
      subscriptionAllowsAi: (tenant: string, now: Date) =>
        database.subscriptionAllowsAi(tenant, now),
      conversationHasMessageSinceAiEnabled: async () => false,
      settleSalesJob: async () => undefined,
      syncHandoffFromOpenPendencies: async () => undefined,
    };
    const job = {
      id: 'trial-job',
      tenantId,
      conversationId: randomUUID(),
      generation: 1,
      decisionGeneration: 0,
      sendState: 'NONE',
    } as never;
    try {
      await pool.query(`UPDATE tenants SET trial_started_at = $2 WHERE id = $1`, [
        tenantId,
        trialStart,
      ]);
      gate(new Date(trialStart.getTime() + 6 * 24 * 60 * 60 * 1000));
      const day6 = await processSalesJob({
        database: databaseStub as never,
        adapters: {
          model: 'test',
          decide: async () => ({}),
          sendWhatsAppText: async () => ({ messageId: 'never' }),
        },
        job,
      });
      expect(day6).toEqual({
        outcome: 'without_send',
        reason: 'Messages arrived before the AI was turned on',
      });

      gate(new Date(trialStart.getTime() + 8 * 24 * 60 * 60 * 1000));
      const day8 = await processSalesJob({
        database: databaseStub as never,
        adapters: {
          model: 'test',
          decide: async () => ({}),
          sendWhatsAppText: async () => ({ messageId: 'never' }),
        },
        job,
      });
      expect(day8).toEqual({
        outcome: 'without_send',
        reason: 'Subscription does not allow AI replies',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses the connection and the AI after an expired trial without a subscription', async () => {
    const { cookie, tenantId } = await createCompany('expirada');
    const subject = (
      await pool.query<{ created_by_auth_subject: string }>(
        `SELECT created_by_auth_subject FROM tenants WHERE id = $1`,
        [tenantId],
      )
    ).rows[0]!.created_by_auth_subject;
    await seedAssistantFacts(tenantId, subject);
    await pool.query(
      `UPDATE tenants SET trial_started_at = now() - interval '8 days' WHERE id = $1`,
      [tenantId],
    );

    const expired = await progress(cookie);
    expect(expired.json()).toMatchObject({
      step: 'subscribe_connect',
      facts: {
        subscriptionAllowsAi: false,
        trial: { active: false, expired: true },
      },
    });

    const connection = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie },
    });
    expect(connection.statusCode).toBe(402);
    expect(connection.json()).toEqual({ error: 'subscription_required' });

    const refused = await app.inject({
      method: 'POST',
      url: '/api/setup-assistant/enable-ai',
      headers: { cookie },
    });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: 'subscription_required' });

    const billing = await app.inject({
      method: 'GET',
      url: '/api/billing/subscription',
      headers: { cookie },
    });
    expect(billing.json()).toMatchObject({
      billingEnabled: false,
      trial: { active: false, expired: true },
    });
  });

  it('does not start a new trial for a company outside the signup', async () => {
    const tenantId = randomUUID();
    const subject = `auth-trial-legacy-${randomUUID()}`;
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, $2, 'Legado')`,
      [subject, `${subject}@example.test`],
    );
    await pool.query(`INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)`, [
      tenantId,
      `trial-legacy-${tenantId}`,
      `${prefix} legado`,
    ]);
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, $2, 'OWNER', true)`,
      [tenantId, subject],
    );
    await pool.query(
      `UPDATE tenants SET trial_started_at = now() - interval '30 days' WHERE id = $1`,
      [tenantId],
    );

    const stale = new Date();
    const progressResult = await database.getSetupProgress(subject, tenantId, 'TENANT', stale);
    expect(progressResult).toMatchObject({
      status: 'ok',
      progress: {
        selfService: false,
        facts: { trial: { active: false, expired: true } },
      },
    });
    // Fora do cadastro, a ausência de assinatura continua liberando o worker.
    await expect(database.subscriptionAllowsAi(tenantId, stale)).resolves.toBe(true);
  });
});
