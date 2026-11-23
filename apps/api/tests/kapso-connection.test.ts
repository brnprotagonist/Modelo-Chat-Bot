import { createHmac, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { OperationalAlertEmail } from '../src/alerts/messages.js';
import {
  KapsoApiError,
  type KapsoClient,
  type KapsoCustomerInput,
  type KapsoPhoneHealth,
  type KapsoPhoneHealthCheck,
  type KapsoPhoneNumber,
  type KapsoPhoneNumberWebhookInput,
  type KapsoProjectWebhookInput,
  type KapsoSetupLinkInput,
} from '../src/kapso/client.js';
import { decryptSecret, encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import type { HealthProbeLimiter } from '../src/kapso/health.js';
import { PULSO_THEME_CONFIG } from '../src/onboarding/connection.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'c5000000-0000-4000-8000-000000000001';
const tenantB = 'c5000000-0000-4000-8000-000000000002';
const ownerCookie = fakeNeonSessionCookie('auth-platform-owner-a');
const ownerBCookie = fakeNeonSessionCookie('auth-platform-owner-b');
const memberCookie = fakeNeonSessionCookie('auth-member-ticket50');
const keyEncryptionKey = randomBytes(32).toString('base64');
const encryptionKey = parseEncryptionKey(keyEncryptionKey);
const panelPublicUrl = 'https://painel.pulso.example.test';
const kapsoWebhookUrl = 'https://api.pulso.example.test/webhooks/kapso/project';
const whatsappWebhookUrl = 'https://api.pulso.example.test/webhooks/meta/whatsapp';

type PhoneNumber = KapsoPhoneNumber;

const numberA: PhoneNumber = {
  phoneNumberId: 'phone-kapso-a',
  name: 'Linha A',
  status: 'CONNECTED',
  metaAppId: 'meta-app-a',
  businessAccountId: 'waba-a',
  displayPhoneNumber: '+55 11 99999 0001',
};
const numberB: PhoneNumber = {
  phoneNumberId: 'phone-kapso-b',
  name: 'Linha B',
  status: 'CONNECTED',
  metaAppId: 'meta-app-b',
  businessAccountId: 'waba-b',
  displayPhoneNumber: '+55 11 99999 0002',
};
const numberC: PhoneNumber = {
  phoneNumberId: 'phone-kapso-c',
  name: 'Linha C',
  status: 'CONNECTED',
  metaAppId: 'meta-app-c',
  businessAccountId: 'waba-c',
  displayPhoneNumber: '+55 11 99999 0003',
};

class FakeKapsoClient implements KapsoClient {
  numbers = new Map<string, PhoneNumber[]>();
  projects = new Map<string, string>();
  customers: Array<{ apiKey: string; input: KapsoCustomerInput }> = [];
  customerLookups: Array<{ apiKey: string; externalCustomerId: string }> = [];
  /** Clientes que já existem na Kapso, por `external_customer_id`. */
  existingCustomers = new Map<string, string>();
  deleted: Array<{ apiKey: string; phoneNumberId: string }> = [];
  deleteError: KapsoApiError | null = null;
  setupLinks: Array<{ apiKey: string; customerId: string; input: KapsoSetupLinkInput }> = [];
  webhookCalls: Array<{ apiKey: string; input: KapsoProjectWebhookInput }> = [];
  numberWebhooks: Array<{
    apiKey: string;
    phoneNumberId: string;
    input: KapsoPhoneNumberWebhookInput;
  }> = [];
  healthCalls: Array<{ apiKey: string; phoneNumberId: string }> = [];
  /** Resposta da sonda; um `Error` simula falha da própria sonda. */
  health: KapsoPhoneHealth | Error = new Error('health not configured');
  /** Atraso na criação de cliente para duas requisições se sobreporem. */
  customerDelayMs = 0;
  /** Segura a criação do cliente de uma empresa até o teste liberar. */
  customerBlock: {
    tenantId: string;
    started: () => void;
    wait: Promise<void>;
  } | null = null;
  private sequence = 0;

  seedNumber(apiKey: string, number: PhoneNumber) {
    this.numbers.set(apiKey, [...(this.numbers.get(apiKey) ?? []), number]);
  }

  reset() {
    this.numbers.clear();
    this.projects.clear();
    this.customers = [];
    this.customerLookups = [];
    this.existingCustomers.clear();
    this.deleted = [];
    this.deleteError = null;
    this.setupLinks = [];
    this.webhookCalls = [];
    this.numberWebhooks = [];
    this.healthCalls = [];
    this.health = new Error('health not configured');
    this.customerDelayMs = 0;
    this.customerBlock = null;
    this.sequence = 0;
  }

  async listPhoneNumbers(apiKey: string) {
    return this.numbers.get(apiKey) ?? [];
  }

  async getPhoneNumber(apiKey: string, phoneNumberId: string) {
    return (
      this.numbers.get(apiKey)?.find((number) => number.phoneNumberId === phoneNumberId) ?? null
    );
  }

  async createCustomer(apiKey: string, input: KapsoCustomerInput) {
    this.customers.push({ apiKey, input });
    const customerId = `customer-${this.customers.length}`;
    const block = this.customerBlock;
    if (block?.tenantId === input.externalCustomerId) {
      block.started();
      await block.wait;
    }
    if (this.customerDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.customerDelayMs));
    }
    return { id: customerId };
  }

  async findCustomerByExternalId(apiKey: string, externalCustomerId: string) {
    this.customerLookups.push({ apiKey, externalCustomerId });
    const id = this.existingCustomers.get(externalCustomerId);
    return id ? { id } : null;
  }

  async createSetupLink(apiKey: string, customerId: string, input: KapsoSetupLinkInput) {
    this.setupLinks.push({ apiKey, customerId, input });
    this.sequence += 1;
    return {
      id: `setup-link-${this.sequence}`,
      url: `https://app.kapso.ai/whatsapp/setup/link-${this.sequence}`,
    };
  }

  async createProjectWebhook(apiKey: string, input: KapsoProjectWebhookInput) {
    this.webhookCalls.push({ apiKey, input });
    const projectId = `project-${this.projects.size + 1}`;
    this.projects.set(apiKey, projectId);
    return { id: `project-webhook-${this.webhookCalls.length}`, projectId };
  }

  async createPhoneNumberWebhook(
    apiKey: string,
    phoneNumberId: string,
    input: KapsoPhoneNumberWebhookInput,
  ) {
    this.numberWebhooks.push({ apiKey, phoneNumberId, input });
    return { id: `number-webhook-${this.numberWebhooks.length}` };
  }

  async deletePhoneNumber(apiKey: string, phoneNumberId: string) {
    if (this.deleteError) throw this.deleteError;
    this.deleted.push({ apiKey, phoneNumberId });
  }

  async getPhoneNumberHealth(apiKey: string, phoneNumberId: string): Promise<KapsoPhoneHealth> {
    this.healthCalls.push({ apiKey, phoneNumberId });
    if (this.health instanceof Error) throw this.health;
    return this.health;
  }
}

describeWithDatabase('Kapso WhatsApp connection', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const kapso = new FakeKapsoClient();
  /** Sondas agendadas por evento, à espera de `flushProbes`. */
  const queuedProbes: Array<() => void> = [];
  const pendingProbes: Array<Promise<void>> = [];
  const probeBackoffs: Array<{ projectKey: string; retryAfterSeconds: number }> = [];
  const emails: OperationalAlertEmail[] = [];

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ('auth-platform-owner-a', 'owner-a@example.test', 'Dono A'),
         ('auth-platform-owner-b', 'owner-b@example.test', 'Dono B'),
         ('auth-member-ticket50', 'member@example.test', 'Integrante A')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'kapso-connection-a', 'Empresa Conexão A'),
         ($2, 'kapso-connection-b', 'Empresa Conexão B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, 'auth-platform-owner-a', 'OWNER', true),
         ($1, 'auth-member-ticket50', 'MEMBER', true),
         ($2, 'auth-platform-owner-b', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantA, tenantB],
    );
    authServer = await startFakeNeonAuth();
    const limiter: HealthProbeLimiter = {
      schedule<T>(_projectKey: string, task: () => Promise<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
          queuedProbes.push(() => {
            task().then(resolve, reject);
          });
        });
      },
      backoff(projectKey, retryAfterSeconds) {
        probeBackoffs.push({ projectKey, retryAfterSeconds });
      },
    };
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: 'test-cookie-secret-that-is-longer-than-32-bytes',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'test-meta-app-secret',
      metaWebhookVerifyToken: 'test-meta-verify-token',
      kapsoClient: kapso,
      kapsoKeyEncryptionKey: keyEncryptionKey,
      kapsoWebhookUrl,
      panelPublicUrl,
      operationalAlerts: {
        panelPublicUrl,
        platformAlertEmail: 'plataforma@example.test',
        monthlyMessageLimit: 2000,
        emailSender: async (email) => {
          emails.push(email);
        },
        autoStart: false,
      },
      kapsoHealthProbeLimiter: limiter,
      onKapsoEventProbe: (task) => {
        pendingProbes.push(task);
      },
    });
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    kapso.reset();
    queuedProbes.length = 0;
    pendingProbes.length = 0;
    probeBackoffs.length = 0;
    emails.length = 0;
    await pool.query(`DELETE FROM kapso_project_webhook_events`);
    await pool.query(`DELETE FROM conversations WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await pool.query(`DELETE FROM contacts WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await pool.query(`DELETE FROM whatsapp_integrations`);
    await pool.query(`DELETE FROM kapso_accounts`);
    await pool.query(`DELETE FROM billing_subscriptions`);
    await pool.query(`DELETE FROM operational_alerts WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await pool.query(`DELETE FROM audit_events WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await pool.query(`UPDATE tenants SET ai_enabled = false WHERE id = $1`, [tenantA]);
    await pool.query(`UPDATE tenants SET ai_enabled = true WHERE id = $1`, [tenantB]);
  });

  afterEach(async () => {
    if (!databaseUrl) return;
    // Sondas disparadas pelo teste terminam aqui, sem vazar para o próximo.
    await flushProbes();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await authServer.close();
    await database.close();
    await pool.end();
  });

  function secret(value: string) {
    return encryptSecret(value, encryptionKey);
  }

  async function createAccount(input: {
    apiKey: string;
    projectId: string;
    tenantId?: string | null;
    status?: 'available' | 'in_use';
    customerId?: string | null;
  }) {
    const status = input.status ?? 'available';
    const tenantId = status === 'in_use' ? (input.tenantId ?? tenantA) : null;
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, kapso_webhook_id, status, tenant_id, reserved_at,
         kapso_customer_id, created_by_auth_subject
       ) VALUES ($1, $2, 'key1', $3, $4, 'project-webhook', $5, $6,
         CASE WHEN $5 = 'in_use' THEN now() ELSE NULL END, $7, 'auth-platform-owner-a')
       RETURNING id`,
      [
        `Conta ${input.projectId}`,
        secret(input.apiKey),
        secret(`project-secret-${input.projectId}`),
        input.projectId,
        status,
        tenantId,
        input.customerId ?? null,
      ],
    );
    return inserted.rows[0]!.id;
  }

  async function activeSubscription(tenantId: string) {
    await pool.query(
      `INSERT INTO billing_subscriptions (
         tenant_id, method, status, plan_id, amount_cents, provider_identifier,
         current_period_end
       ) VALUES ($1, 'pix', 'active', 'plano-mensal', 9700, $2,
         now() + interval '20 days')`,
      [tenantId, `provider-${tenantId}`],
    );
  }

  function connect(cookie = ownerCookie) {
    return app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie },
    });
  }

  function disconnect(cookie = ownerCookie) {
    return app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/disconnect',
      headers: { cookie },
    });
  }

  async function sendProjectEvent(input: {
    body: string;
    secret: string;
    event?: string;
    idempotencyKey?: string;
    signature?: string;
  }) {
    return app.inject({
      method: 'POST',
      url: '/webhooks/kapso/project',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature':
          input.signature ?? createHmac('sha256', input.secret).update(input.body).digest('hex'),
        'x-webhook-event': input.event ?? 'whatsapp.phone_number.created',
        'x-idempotency-key': input.idempotencyKey ?? 'event-1',
      },
      payload: input.body,
    });
  }

  function healthCheck(input: Partial<KapsoPhoneHealthCheck> = {}): KapsoPhoneHealthCheck {
    return {
      passed: input.passed ?? null,
      overallStatus: input.overallStatus ?? null,
      details: input.details ?? null,
      error: input.error ?? null,
    };
  }

  function phoneHealth(
    input: {
      status?: KapsoPhoneHealth['status'];
      checks?: Record<string, KapsoPhoneHealthCheck>;
    } = {},
  ): KapsoPhoneHealth {
    return {
      status: input.status ?? 'healthy',
      timestamp: '2026-11-22T10:00:00Z',
      retryAfter: null,
      error: null,
      checks: input.checks ?? {},
    };
  }

  /** Roda as sondas que os eventos agendaram e espera cada uma terminar. */
  async function flushProbes() {
    const pending = pendingProbes.splice(0);
    const deadline = Date.now() + 5_000;
    for (;;) {
      while (queuedProbes.length > 0) {
        queuedProbes.shift()!();
      }
      const settled = await Promise.race([
        Promise.all(pending).then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5)),
      ]);
      if (settled) return;
      if (Date.now() > deadline) throw new Error('probe flush timeout');
    }
  }

  async function readIntegration(phoneNumberId: string) {
    const result = await pool.query<{
      tenant_id: string;
      kapso_account_id: string | null;
      disconnected_at: Date | null;
      health_status: string | null;
      health_reason_code: string | null;
      health_source_event: string | null;
      last_app_echo_at: Date | null;
    }>(
      `SELECT tenant_id, kapso_account_id, disconnected_at, health_status, health_reason_code,
              health_source_event, last_app_echo_at
       FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [phoneNumberId],
    );
    return result.rows[0] ?? null;
  }

  async function readKapsoAccount(accountId: string) {
    const result = await pool.query<{
      status: string;
      tenant_id: string | null;
      phone_number_id: string | null;
      kapso_customer_id: string | null;
    }>(
      `SELECT status, tenant_id, phone_number_id, kapso_customer_id
       FROM kapso_accounts WHERE id = $1`,
      [accountId],
    );
    return result.rows[0] ?? null;
  }

  async function auditActions(tenantId = tenantA) {
    const result = await pool.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id = $1 ORDER BY created_at, action`,
      [tenantId],
    );
    return result.rows;
  }

  it('returns a coexistence-only setup link and reuses account and customer', async () => {
    await activeSubscription(tenantA);
    const accountId = await createAccount({ apiKey: 'api-key-a', projectId: 'project-a' });

    const first = await connect();
    expect(first.statusCode).toBe(200);
    const firstBody = first.json() as Record<string, unknown>;
    expect(Object.keys(firstBody)).toEqual(['url']);
    expect(firstBody.url).toBe('https://app.kapso.ai/whatsapp/setup/link-1');

    expect(kapso.customers).toHaveLength(1);
    expect(kapso.customers[0]).toEqual({
      apiKey: 'api-key-a',
      input: { name: 'Empresa Conexão A', externalCustomerId: tenantA },
    });
    expect(kapso.setupLinks.at(-1)).toEqual({
      apiKey: 'api-key-a',
      customerId: 'customer-1',
      input: {
        allowedConnectionTypes: ['coexistence'],
        successRedirectUrl: `${panelPublicUrl}/conectar/retorno?status=success`,
        failureRedirectUrl: `${panelPublicUrl}/conectar/retorno?status=failure`,
        language: 'pt',
        themeConfig: PULSO_THEME_CONFIG,
        metaBillingMode: 'customer_managed',
      },
    });

    const stored = await pool.query<{
      status: string;
      tenant_id: string;
      kapso_customer_id: string;
    }>(`SELECT status, tenant_id, kapso_customer_id FROM kapso_accounts WHERE id = $1`, [
      accountId,
    ]);
    expect(stored.rows[0]).toEqual({
      status: 'in_use',
      tenant_id: tenantA,
      kapso_customer_id: 'customer-1',
    });

    const second = await connect();
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({
      url: 'https://app.kapso.ai/whatsapp/setup/link-2',
    });
    expect(kapso.customers).toHaveLength(1);
    expect(kapso.setupLinks).toHaveLength(2);
    expect(kapso.setupLinks[1]?.customerId).toBe('customer-1');
  });

  it('creates one Kapso customer and links both simultaneous first connections to it', async () => {
    await activeSubscription(tenantA);
    await createAccount({ apiKey: 'api-key-a', projectId: 'project-a' });
    // A primeira criação segura a segunda conexão o bastante para as duas
    // requisições se sobreporem antes de qualquer vínculo gravado.
    kapso.customerDelayMs = 100;

    const [first, second] = await Promise.all([connect(), connect()]);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);

    expect(kapso.customers).toHaveLength(1);
    expect(kapso.customers[0]).toEqual({
      apiKey: 'api-key-a',
      input: { name: 'Empresa Conexão A', externalCustomerId: tenantA },
    });
    expect(kapso.setupLinks).toHaveLength(2);
    expect(kapso.setupLinks.map((link) => link.customerId)).toEqual(['customer-1', 'customer-1']);
    for (const response of [first, second]) {
      expect(response.json()).toMatchObject({
        url: expect.stringMatching(/^https:\/\/app\.kapso\.ai\/whatsapp\/setup\/link-\d+$/),
      });
    }

    const stored = await pool.query<{
      status: string;
      tenant_id: string;
      kapso_customer_id: string;
    }>(`SELECT status, tenant_id, kapso_customer_id FROM kapso_accounts`);
    expect(stored.rows).toEqual([
      { status: 'in_use', tenant_id: tenantA, kapso_customer_id: 'customer-1' },
    ]);
  });

  it('does not block another company while a first connection creates its customer', async () => {
    await activeSubscription(tenantA);
    await activeSubscription(tenantB);
    await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
      tenantId: tenantA,
    });
    await createAccount({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      status: 'in_use',
      tenantId: tenantB,
    });

    let started: () => void = () => undefined;
    const startedA = new Promise<void>((resolve) => {
      started = resolve;
    });
    let release: () => void = () => undefined;
    const blockedA = new Promise<void>((resolve) => {
      release = resolve;
    });
    kapso.customerBlock = { tenantId: tenantA, started, wait: blockedA };

    const connectA = connect();
    await startedA;
    const raced = await Promise.race([
      connect(ownerBCookie).then((response) => ({ kind: 'response' as const, response })),
      new Promise<{ kind: 'blocked' }>((resolve) =>
        setTimeout(() => resolve({ kind: 'blocked' }), 5_000),
      ),
    ]);
    release();
    const firstA = await connectA;
    const responseB = raced.kind === 'response' ? raced.response : await connect(ownerBCookie);

    expect(raced.kind).toBe('response');
    expect(firstA.statusCode).toBe(200);
    expect(responseB.statusCode).toBe(200);
    expect(kapso.customers).toHaveLength(2);
    expect(kapso.customers.map((call) => call.input.externalCustomerId).sort()).toEqual([
      tenantA,
      tenantB,
    ]);
    expect(kapso.setupLinks.map((link) => link.customerId).sort()).toEqual([
      'customer-1',
      'customer-2',
    ]);

    const stored = await pool.query<{
      tenant_id: string;
      kapso_customer_id: string;
    }>(`SELECT tenant_id, kapso_customer_id FROM kapso_accounts ORDER BY tenant_id`);
    expect(stored.rows).toEqual([
      { tenant_id: tenantA, kapso_customer_id: 'customer-1' },
      { tenant_id: tenantB, kapso_customer_id: 'customer-2' },
    ]);
  });

  it('requires an active subscription and a non-empty reserve before reserving', async () => {
    await createAccount({ apiKey: 'api-key-a', projectId: 'project-a' });

    const noSubscription = await connect();
    expect(noSubscription.statusCode).toBe(402);
    expect(noSubscription.json()).toEqual({ error: 'subscription_required' });
    expect(kapso.customers).toHaveLength(0);
    const available = await pool.query<{ status: string }>(`SELECT status FROM kapso_accounts`);
    expect(available.rows[0]!.status).toBe('available');

    await activeSubscription(tenantA);
    await pool.query(`DELETE FROM kapso_accounts`);
    const empty = await connect();
    expect(empty.statusCode).toBe(503);
    expect(empty.json()).toEqual({ error: 'reserve_empty' });
    expect(kapso.customers).toHaveLength(0);

    const member = await connect(memberCookie);
    expect(member.statusCode).toBe(403);
    expect(member.json()).toEqual({ error: 'owner_required' });
  });

  it('rejects an invalid project webhook signature without changing anything', async () => {
    const accountId = await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
    });
    kapso.seedNumber('api-key-a', numberA);
    const body = JSON.stringify({
      phone_number_id: numberA.phoneNumberId,
      project: { id: 'project-a' },
      customer: { id: 'customer-1' },
    });

    const response = await sendProjectEvent({
      body,
      secret: 'project-secret-project-a',
      signature: '0'.repeat(64),
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ status: 'invalid_signature' });
    expect(kapso.numberWebhooks).toHaveLength(0);
    const integrations = await pool.query(`SELECT 1 FROM whatsapp_integrations`);
    expect(integrations.rowCount).toBe(0);
    const events = await pool.query(`SELECT 1 FROM kapso_project_webhook_events`);
    expect(events.rowCount).toBe(0);
    const account = await pool.query<{ phone_number_id: string | null }>(
      `SELECT phone_number_id FROM kapso_accounts WHERE id = $1`,
      [accountId],
    );
    expect(account.rows[0]!.phone_number_id).toBeNull();
  });

  it('records the integration and creates the meta number webhook exactly once', async () => {
    const accountId = await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
    });
    kapso.seedNumber('api-key-a', numberA);
    const body = JSON.stringify({
      phone_number_id: numberA.phoneNumberId,
      project: { id: 'project-a' },
      customer: { id: 'customer-1' },
    });

    const first = await sendProjectEvent({
      body,
      secret: 'project-secret-project-a',
      idempotencyKey: 'wa-event-created-1',
    });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ status: 'processed' });

    expect(kapso.numberWebhooks).toHaveLength(1);
    const webhook = kapso.numberWebhooks[0]!;
    expect(webhook).toMatchObject({
      apiKey: 'api-key-a',
      phoneNumberId: numberA.phoneNumberId,
      input: { url: whatsappWebhookUrl, kind: 'meta' },
    });
    expect(webhook.input.secret).toHaveLength(64);

    const integration = await pool.query<{
      tenant_id: string;
      business_account_id: string;
      display_phone_number: string;
      provider: string;
      kapso_account_id: string;
      webhook_secret_ciphertext: string;
      connected_at: Date;
    }>(
      `SELECT tenant_id, business_account_id, display_phone_number, provider,
              kapso_account_id, webhook_secret_ciphertext, connected_at
       FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [numberA.phoneNumberId],
    );
    expect(integration.rows[0]).toMatchObject({
      tenant_id: tenantA,
      business_account_id: 'waba-a',
      display_phone_number: '+55 11 99999 0001',
      provider: 'kapso',
      kapso_account_id: accountId,
    });
    expect(decryptSecret(integration.rows[0]!.webhook_secret_ciphertext, encryptionKey)).toBe(
      webhook.input.secret,
    );

    const account = await pool.query<{ phone_number_id: string }>(
      `SELECT phone_number_id FROM kapso_accounts WHERE id = $1`,
      [accountId],
    );
    expect(account.rows[0]!.phone_number_id).toBe(numberA.phoneNumberId);

    const ai = await pool.query<{ ai_enabled: boolean }>(
      `SELECT ai_enabled FROM tenants WHERE id = $1`,
      [tenantA],
    );
    expect(ai.rows[0]!.ai_enabled).toBe(false);

    const replay = await sendProjectEvent({
      body,
      secret: 'project-secret-project-a',
      idempotencyKey: 'wa-event-created-1',
    });
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ status: 'duplicate' });
    expect(kapso.numberWebhooks).toHaveLength(1);
    const afterReplay = await pool.query<{ webhook_secret_ciphertext: string }>(
      `SELECT webhook_secret_ciphertext FROM whatsapp_integrations
       WHERE phone_number_id = $1`,
      [numberA.phoneNumberId],
    );
    expect(afterReplay.rows[0]!.webhook_secret_ciphertext).toBe(
      integration.rows[0]!.webhook_secret_ciphertext,
    );
  });

  it('ignores unknown events with a valid signature', async () => {
    await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
    });
    const body = JSON.stringify({
      phone_number_id: numberA.phoneNumberId,
      project: { id: 'project-a' },
    });
    const response = await sendProjectEvent({
      body,
      secret: 'project-secret-project-a',
      event: 'whatsapp.phone_number.deleted',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(kapso.numberWebhooks).toHaveLength(0);
    const integrations = await pool.query(`SELECT 1 FROM whatsapp_integrations`);
    expect(integrations.rowCount).toBe(0);
  });

  it('never touches another company through its Kapso account', async () => {
    await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
      tenantId: tenantA,
    });
    await createAccount({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      status: 'in_use',
      tenantId: tenantB,
    });
    kapso.seedNumber('api-key-a', numberA);
    kapso.seedNumber('api-key-b', numberA);

    const firstBody = JSON.stringify({
      phone_number_id: numberA.phoneNumberId,
      project: { id: 'project-a' },
      customer: { id: 'customer-a' },
    });
    const first = await sendProjectEvent({
      body: firstBody,
      secret: 'project-secret-project-a',
      idempotencyKey: 'event-a',
    });
    expect(first.json()).toEqual({ status: 'processed' });
    const before = await pool.query<{ webhook_secret_ciphertext: string; tenant_id: string }>(
      `SELECT tenant_id, webhook_secret_ciphertext FROM whatsapp_integrations
       WHERE phone_number_id = $1`,
      [numberA.phoneNumberId],
    );

    const intruderBody = JSON.stringify({
      phone_number_id: numberA.phoneNumberId,
      project: { id: 'project-b' },
      customer: { id: 'customer-b' },
    });
    const intruder = await sendProjectEvent({
      body: intruderBody,
      secret: 'project-secret-project-b',
      idempotencyKey: 'event-b',
    });
    expect(intruder.statusCode).toBe(200);
    expect(intruder.json()).toEqual({ status: 'conflict' });
    expect(kapso.numberWebhooks).toHaveLength(1);

    const after = await pool.query<{ webhook_secret_ciphertext: string; tenant_id: string }>(
      `SELECT tenant_id, webhook_secret_ciphertext FROM whatsapp_integrations
       WHERE phone_number_id = $1`,
      [numberA.phoneNumberId],
    );
    expect(after.rows[0]).toEqual(before.rows[0]);
    const tenantBIntegration = await pool.query(
      `SELECT 1 FROM whatsapp_integrations WHERE tenant_id = $1`,
      [tenantB],
    );
    expect(tenantBIntegration.rowCount).toBe(0);
    const tenantBRows = await pool.query<{ ai_enabled: boolean }>(
      `SELECT ai_enabled FROM tenants WHERE id = $1`,
      [tenantB],
    );
    expect(tenantBRows.rows[0]!.ai_enabled).toBe(true);
  });

  it('frees the released account for the next company and keeps the old history', async () => {
    const database = createDatabase(databaseUrl!);
    try {
      const accountId = await createAccount({
        apiKey: 'api-key-a',
        projectId: 'project-a',
        status: 'in_use',
        tenantId: tenantA,
      });
      kapso.seedNumber('api-key-a', numberA);
      const createdA = await sendProjectEvent({
        body: JSON.stringify({
          phone_number_id: numberA.phoneNumberId,
          project: { id: 'project-a' },
          customer: { id: 'customer-a' },
        }),
        secret: 'project-secret-project-a',
        idempotencyKey: 'release-created-a',
      });
      expect(createdA.json()).toEqual({ status: 'processed' });

      const contactId = 'c5000000-0000-4000-8000-000000000101';
      const conversationId = 'c5000000-0000-4000-8000-000000000102';
      await pool.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
         VALUES ($1, $2, '5511900000101', 'Cliente da Empresa A')`,
        [contactId, tenantA],
      );
      await pool.query(
        `INSERT INTO conversations (id, tenant_id, contact_id) VALUES ($1, $2, $3)`,
        [conversationId, tenantA, contactId],
      );
      await pool.query(
        `INSERT INTO messages (tenant_id, conversation_id, external_message_id, message_type, sent_at)
         VALUES ($1, $2, 'release-history-a', 'text', now())`,
        [tenantA, conversationId],
      );

      await expect(
        database.releaseKapsoAccountForTenant(
          'auth-platform-owner-a',
          tenantA,
          numberA.phoneNumberId,
        ),
      ).resolves.toBe('released');

      const released = await pool.query<{
        tenant_id: string;
        kapso_account_id: string | null;
        disconnected_at: Date | null;
      }>(
        `SELECT tenant_id, kapso_account_id, disconnected_at
         FROM whatsapp_integrations WHERE phone_number_id = $1`,
        [numberA.phoneNumberId],
      );
      expect(released.rows[0]!.tenant_id).toBe(tenantA);
      expect(released.rows[0]!.kapso_account_id).toBeNull();
      expect(released.rows[0]!.disconnected_at).not.toBeNull();
      const oldChannel = await database.getWhatsAppChannelByPhoneNumber(numberA.phoneNumberId);
      expect(oldChannel?.kapsoApiKeyCiphertext).toBeNull();

      const history = await pool.query<{
        contacts: string;
        conversations: string;
        messages: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM contacts WHERE tenant_id = $1) AS contacts,
           (SELECT count(*)::text FROM conversations WHERE tenant_id = $1) AS conversations,
           (SELECT count(*)::text FROM messages WHERE tenant_id = $1) AS messages`,
        [tenantA],
      );
      expect(history.rows[0]).toEqual({
        contacts: '1',
        conversations: '1',
        messages: '1',
      });

      await activeSubscription(tenantB);
      const connectB = await connect(ownerBCookie);
      expect(connectB.statusCode).toBe(200);
      const reservedB = await pool.query<{ status: string; tenant_id: string | null }>(
        `SELECT status, tenant_id FROM kapso_accounts WHERE id = $1`,
        [accountId],
      );
      expect(reservedB.rows[0]).toEqual({ status: 'in_use', tenant_id: tenantB });

      kapso.seedNumber('api-key-a', numberB);
      const createdB = await sendProjectEvent({
        body: JSON.stringify({
          phone_number_id: numberB.phoneNumberId,
          project: { id: 'project-a' },
          customer: { id: 'customer-b' },
        }),
        secret: 'project-secret-project-a',
        idempotencyKey: 'release-created-b',
      });
      expect(createdB.statusCode).toBe(200);
      expect(createdB.json()).toEqual({ status: 'processed' });
      const integrationB = await pool.query<{ tenant_id: string; kapso_account_id: string }>(
        `SELECT tenant_id, kapso_account_id
         FROM whatsapp_integrations WHERE phone_number_id = $1`,
        [numberB.phoneNumberId],
      );
      expect(integrationB.rows[0]).toEqual({ tenant_id: tenantB, kapso_account_id: accountId });
    } finally {
      await database.close();
    }
  });

  it('leaves existing Cloud API integrations and existing AI state unchanged', async () => {
    await pool.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id)
       VALUES ('cloud-api-phone', $1)`,
      [tenantA],
    );
    const existing = await pool.query<{ provider: string; kapso_account_id: string | null }>(
      `SELECT provider, kapso_account_id FROM whatsapp_integrations
       WHERE phone_number_id = 'cloud-api-phone'`,
    );
    expect(existing.rows[0]).toEqual({ provider: 'meta', kapso_account_id: null });

    await createAccount({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      status: 'in_use',
      tenantId: tenantB,
    });
    kapso.seedNumber('api-key-b', numberB);
    const body = JSON.stringify({
      phone_number_id: numberB.phoneNumberId,
      project: { id: 'project-b' },
      customer: { id: 'customer-b' },
    });
    const response = await sendProjectEvent({
      body,
      secret: 'project-secret-project-b',
      idempotencyKey: 'event-b-created',
    });
    expect(response.json()).toEqual({ status: 'processed' });
    const ai = await pool.query<{ ai_enabled: boolean }>(
      `SELECT ai_enabled FROM tenants WHERE id = $1`,
      [tenantB],
    );
    expect(ai.rows[0]!.ai_enabled).toBe(true);
  });

  async function connectNumber(input: {
    apiKey: string;
    projectId: string;
    number: PhoneNumber;
    idempotencyKey: string;
  }) {
    kapso.seedNumber(input.apiKey, input.number);
    const response = await sendProjectEvent({
      body: JSON.stringify({
        phone_number_id: input.number.phoneNumberId,
        project: { id: input.projectId },
        customer: { id: `customer-${input.projectId}` },
      }),
      secret: `project-secret-${input.projectId}`,
      idempotencyKey: input.idempotencyKey,
    });
    expect(response.json()).toEqual({ status: 'processed' });
  }

  /** Um cenário típico: conta em uso com a empresa A e o número conectado. */
  async function connectedTenantA(options: { customerId?: string } = {}) {
    const accountId = await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
      tenantId: tenantA,
      customerId: options.customerId ?? null,
    });
    await connectNumber({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      number: numberA,
      idempotencyKey: 'created-a',
    });
    // A sonda do `created` termina antes do cenário de estado.
    await flushProbes();
    return accountId;
  }

  function lifecycleBody(input: {
    event: string;
    projectId?: string;
    phoneNumberId?: string;
    phoneNumbers?: string[];
    sourceEvent?: string;
    reason?: string;
    occurredAt?: string;
  }) {
    return JSON.stringify({
      id: `wae-${input.event}`,
      event: input.event,
      occurred_at: input.occurredAt ?? '2026-11-23T12:00:00.000000Z',
      ...(input.phoneNumberId ? { phone_number_id: input.phoneNumberId } : {}),
      ...(input.phoneNumbers
        ? {
            phone_numbers: input.phoneNumbers.map((id) => ({
              id,
              display_phone_number: '+55 11 90000-0000',
            })),
          }
        : {}),
      project: { id: input.projectId ?? 'project-a' },
      ...(input.sourceEvent
        ? { source: { provider: 'meta', event: input.sourceEvent, business_account_id: 'waba-a' } }
        : {}),
      ...(input.reason ? { disconnection: { reason: input.reason, initiated_by: 'system' } } : {}),
    });
  }

  function sendLifecycle(
    input: { event: string; idempotencyKey: string },
    body: string,
    projectId = 'project-a',
  ) {
    return sendProjectEvent({
      body,
      secret: `project-secret-${projectId}`,
      event: input.event,
      idempotencyKey: input.idempotencyKey,
    });
  }

  async function connectionDownAlerts(tenantId = tenantA) {
    const result = await pool.query<{ resolved_at: Date | null }>(
      `SELECT resolved_at FROM operational_alerts
       WHERE tenant_id = $1 AND kind = 'connection_down' ORDER BY created_at`,
      [tenantId],
    );
    return result.rows;
  }

  it('stores the disconnect reason with one alert and one e-mail, and ignores the replay', async () => {
    await connectedTenantA();
    const body = lifecycleBody({
      event: 'whatsapp.phone_number.disconnected',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'PARTNER_REMOVED',
      reason: 'PRIMARY_INACTIVITY',
    });

    const first = await sendLifecycle(
      { event: 'whatsapp.phone_number.disconnected', idempotencyKey: 'wa-event-down-1' },
      body,
    );
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ status: 'processed' });

    const integration = await readIntegration(numberA.phoneNumberId);
    expect(integration).toMatchObject({
      tenant_id: tenantA,
      health_status: 'disconnected',
      health_reason_code: 'PRIMARY_INACTIVITY',
      health_source_event: 'PARTNER_REMOVED',
    });
    expect(integration!.disconnected_at).not.toBeNull();
    expect(await connectionDownAlerts()).toHaveLength(1);
    expect(emails).toHaveLength(1);

    const firstDownAt = integration!.disconnected_at;
    const replay = await sendLifecycle(
      { event: 'whatsapp.phone_number.disconnected', idempotencyKey: 'wa-event-down-1' },
      body,
    );
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toEqual({ status: 'duplicate' });
    expect(emails).toHaveLength(1);
    expect(await connectionDownAlerts()).toHaveLength(1);
    expect((await readIntegration(numberA.phoneNumberId))!.disconnected_at).toEqual(firstDownAt);
  });

  const downScenarios = [
    {
      event: 'whatsapp.phone_number.offboarded',
      expectedReason: 'ACCOUNT_OFFBOARDED',
      sourceEvent: 'ACCOUNT_OFFBOARDED',
      payload: () => ({
        phoneNumberId: numberA.phoneNumberId,
        sourceEvent: 'ACCOUNT_OFFBOARDED',
      }),
    },
    {
      event: 'whatsapp.phone_number.deleted',
      expectedReason: 'whatsapp.phone_number.deleted',
      sourceEvent: undefined,
      payload: () => ({ phoneNumberId: numberA.phoneNumberId }),
    },
    {
      event: 'whatsapp.account.disabled',
      expectedReason: 'DISABLED_UPDATE',
      sourceEvent: 'DISABLED_UPDATE',
      payload: () => ({
        phoneNumbers: [numberA.phoneNumberId],
        sourceEvent: 'DISABLED_UPDATE',
      }),
    },
  ] as const;

  for (const scenario of downScenarios) {
    it(`marks the channel down on ${scenario.event} with its source event as reason`, async () => {
      await connectedTenantA();
      const body = lifecycleBody({ event: scenario.event, ...scenario.payload() });

      const response = await sendLifecycle(
        { event: scenario.event, idempotencyKey: `wa-event-${scenario.event}` },
        body,
      );
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'processed' });

      const integration = await readIntegration(numberA.phoneNumberId);
      expect(integration).toMatchObject({
        tenant_id: tenantA,
        health_status: 'disconnected',
        health_reason_code: scenario.expectedReason,
        health_source_event: scenario.sourceEvent ?? scenario.event,
      });
      expect(integration!.disconnected_at).not.toBeNull();
      expect(await connectionDownAlerts()).toHaveLength(1);
      expect(emails).toHaveLength(1);
    });
  }

  it('reconnects the channel and resolves the alert on reconnected', async () => {
    await connectedTenantA();
    const down = lifecycleBody({
      event: 'whatsapp.phone_number.disconnected',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'PARTNER_REMOVED',
      reason: 'primary_inactivity',
    });
    expect(
      (
        await sendLifecycle(
          { event: 'whatsapp.phone_number.disconnected', idempotencyKey: 'down-before-up' },
          down,
        )
      ).json(),
    ).toEqual({ status: 'processed' });

    const up = lifecycleBody({
      event: 'whatsapp.phone_number.reconnected',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'ACCOUNT_RECONNECTED',
      occurredAt: '2026-11-23T13:00:00.000000Z',
    });
    const response = await sendLifecycle(
      { event: 'whatsapp.phone_number.reconnected', idempotencyKey: 'up-1' },
      up,
    );
    expect(response.json()).toEqual({ status: 'processed' });

    const integration = await readIntegration(numberA.phoneNumberId);
    expect(integration).toMatchObject({
      disconnected_at: null,
      health_status: 'connected',
      health_reason_code: null,
      health_source_event: 'ACCOUNT_RECONNECTED',
    });
    expect((await connectionDownAlerts())[0]!.resolved_at).not.toBeNull();
    expect(emails).toHaveLength(1);
  });

  it('reinstates the channel on account.reinstated and resolves the alert', async () => {
    await connectedTenantA();
    const down = lifecycleBody({
      event: 'whatsapp.account.disabled',
      phoneNumbers: [numberA.phoneNumberId],
      sourceEvent: 'DISABLED_UPDATE',
    });
    expect(
      (
        await sendLifecycle(
          { event: 'whatsapp.account.disabled', idempotencyKey: 'disabled-1' },
          down,
        )
      ).json(),
    ).toEqual({ status: 'processed' });

    const up = lifecycleBody({
      event: 'whatsapp.account.reinstated',
      phoneNumbers: [numberA.phoneNumberId],
      sourceEvent: 'DISABLED_UPDATE',
    });
    const response = await sendLifecycle(
      { event: 'whatsapp.account.reinstated', idempotencyKey: 'reinstated-1' },
      up,
    );
    expect(response.json()).toEqual({ status: 'processed' });

    expect(await readIntegration(numberA.phoneNumberId)).toMatchObject({
      disconnected_at: null,
      health_status: 'connected',
    });
    expect((await connectionDownAlerts())[0]!.resolved_at).not.toBeNull();
  });

  it('ignores a replayed drop after the number came back', async () => {
    await connectedTenantA();
    const down = lifecycleBody({
      event: 'whatsapp.phone_number.disconnected',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'PARTNER_REMOVED',
      reason: 'primary_inactivity',
    });
    const downHeaders = {
      event: 'whatsapp.phone_number.disconnected',
      idempotencyKey: 'down-replayed-after-up',
    };
    expect((await sendLifecycle(downHeaders, down)).json()).toEqual({ status: 'processed' });
    const up = lifecycleBody({
      event: 'whatsapp.phone_number.reconnected',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'ACCOUNT_RECONNECTED',
    });
    expect(
      (
        await sendLifecycle(
          { event: 'whatsapp.phone_number.reconnected', idempotencyKey: 'up-before-replay' },
          up,
        )
      ).json(),
    ).toEqual({ status: 'processed' });

    // A Kapso reenvia a queda antiga: o canal que voltou continua de pé.
    expect((await sendLifecycle(downHeaders, down)).json()).toEqual({ status: 'duplicate' });
    expect(await readIntegration(numberA.phoneNumberId)).toMatchObject({
      disconnected_at: null,
      health_status: 'connected',
    });
    expect(emails).toHaveLength(1);
  });

  it('keeps the reason of an attention event without a probe that would erase it', async () => {
    kapso.health = phoneHealth();
    await connectedTenantA();
    await flushProbes();
    const probesBefore = kapso.healthCalls.length;
    const body = lifecycleBody({
      event: 'whatsapp.account.restricted',
      phoneNumbers: [numberA.phoneNumberId],
      sourceEvent: 'ACCOUNT_RESTRICTION',
    });
    await sendLifecycle(
      { event: 'whatsapp.account.restricted', idempotencyKey: 'restricted-no-probe' },
      body,
    );
    await flushProbes();
    expect(kapso.healthCalls).toHaveLength(probesBefore);
    expect(await readIntegration(numberA.phoneNumberId)).toMatchObject({
      health_status: 'attention',
      health_reason_code: 'ACCOUNT_RESTRICTION',
    });
  });

  const attentionScenarios = [
    {
      event: 'whatsapp.account.restricted',
      expectedReason: 'ACCOUNT_RESTRICTION',
    },
    {
      event: 'whatsapp.account.violation',
      expectedReason: 'ACCOUNT_VIOLATION',
    },
  ] as const;

  for (const scenario of attentionScenarios) {
    it(`marks attention without disconnecting on ${scenario.event}`, async () => {
      await connectedTenantA();
      const body = lifecycleBody({
        event: scenario.event,
        phoneNumbers: [numberA.phoneNumberId],
        sourceEvent: scenario.expectedReason,
      });
      const response = await sendLifecycle(
        { event: scenario.event, idempotencyKey: `wa-event-${scenario.event}` },
        body,
      );
      expect(response.json()).toEqual({ status: 'processed' });

      expect(await readIntegration(numberA.phoneNumberId)).toMatchObject({
        disconnected_at: null,
        health_status: 'attention',
        health_reason_code: scenario.expectedReason,
      });
      expect(await connectionDownAlerts()).toHaveLength(0);
      expect(emails).toHaveLength(0);
    });
  }

  it('probes after a handled event and never revives a number a down event marked', async () => {
    await connectedTenantA();
    kapso.health = phoneHealth({
      checks: {
        phone_number_connection: healthCheck({ passed: true, details: { status: 'CONNECTED' } }),
      },
    });

    const down = lifecycleBody({
      event: 'whatsapp.phone_number.disconnected',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'PARTNER_REMOVED',
      reason: 'primary_inactivity',
    });
    await sendLifecycle(
      { event: 'whatsapp.phone_number.disconnected', idempotencyKey: 'probe-down-1' },
      down,
    );
    await flushProbes();

    // A sonda do `created` e a do evento de queda.
    expect(kapso.healthCalls).toHaveLength(2);
    expect(kapso.healthCalls.at(-1)).toEqual({
      apiKey: 'api-key-a',
      phoneNumberId: numberA.phoneNumberId,
    });
    const integration = await readIntegration(numberA.phoneNumberId);
    // A sonda saudável não limpa a queda nem o motivo dela: só um evento de
    // reconexão faz isso.
    expect(integration).toMatchObject({
      health_status: 'disconnected',
      health_reason_code: 'primary_inactivity',
    });
    expect(integration!.disconnected_at).not.toBeNull();
    const state = await pool.query<{ state: string }>(
      `SELECT CASE WHEN disconnected_at IS NOT NULL OR health_status = 'disconnected'
         THEN 'disconnected'
         WHEN health_status = 'attention' THEN 'attention'
         ELSE 'connected' END AS state
       FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [numberA.phoneNumberId],
    );
    expect(state.rows[0]!.state).toBe('disconnected');
  });

  it('records probe_error and backs off with retry_after when the probe fails', async () => {
    await connectedTenantA();
    kapso.health = new KapsoApiError(429, 'rate limit exceeded', 12);

    // A volta do número dispara a sonda; a sonda falha com retry_after.
    const body = lifecycleBody({
      event: 'whatsapp.account.reinstated',
      phoneNumbers: [numberA.phoneNumberId],
      sourceEvent: 'DISABLED_UPDATE',
    });
    await sendLifecycle(
      { event: 'whatsapp.account.reinstated', idempotencyKey: 'probe-error-1' },
      body,
    );
    await flushProbes();

    expect(await readIntegration(numberA.phoneNumberId)).toMatchObject({
      health_status: 'attention',
      health_reason_code: 'probe_error',
    });
    expect(probeBackoffs).toEqual([{ projectKey: 'project-a', retryAfterSeconds: 12 }]);
  });

  it('updates last_app_echo_at from an smb_message_echoes webhook', async () => {
    await connectedTenantA();
    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-a',
          changes: [
            {
              field: 'smb_message_echoes',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '5511999990001',
                  phone_number_id: numberA.phoneNumberId,
                },
                message_echoes: [
                  {
                    from: '5511999990001',
                    to: '5511911112222',
                    id: 'wamid.echo-kapso-1',
                    timestamp: '1792670000',
                    type: 'text',
                    text: { body: 'Eu respondo pelo app' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const signature = `sha256=${createHmac('sha256', 'test-meta-app-secret').update(body).digest('hex')}`;
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      payload: body,
    });
    expect(response.statusCode).toBe(200);

    expect((await readIntegration(numberA.phoneNumberId))!.last_app_echo_at).toEqual(
      new Date(1792670000000),
    );
  });

  it('never touches another company when an event names its number', async () => {
    await connectedTenantA();
    await createAccount({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      status: 'in_use',
      tenantId: tenantB,
    });
    await connectNumber({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      number: numberB,
      idempotencyKey: 'created-b',
    });
    await flushProbes();
    const tenantBBefore = await readIntegration(numberB.phoneNumberId);

    const body = lifecycleBody({
      event: 'whatsapp.phone_number.disconnected',
      phoneNumberId: numberB.phoneNumberId,
      sourceEvent: 'PARTNER_REMOVED',
      reason: 'primary_inactivity',
    });
    const response = await sendLifecycle(
      { event: 'whatsapp.phone_number.disconnected', idempotencyKey: 'cross-tenant-down' },
      body,
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'conflict' });

    expect(await readIntegration(numberB.phoneNumberId)).toEqual(tenantBBefore);
    expect(await connectionDownAlerts(tenantB)).toHaveLength(0);
    expect(emails).toHaveLength(0);
  });

  it('ignores an event for a number that belongs to no integration', async () => {
    await createAccount({
      apiKey: 'api-key-a',
      projectId: 'project-a',
      status: 'in_use',
      tenantId: tenantA,
    });
    const body = lifecycleBody({
      event: 'whatsapp.phone_number.disconnected',
      phoneNumberId: 'phone-unknown',
      sourceEvent: 'PARTNER_REMOVED',
      reason: 'primary_inactivity',
    });
    const response = await sendLifecycle(
      { event: 'whatsapp.phone_number.disconnected', idempotencyKey: 'unknown-number' },
      body,
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ignored' });
    expect(await connectionDownAlerts()).toHaveLength(0);
    expect(emails).toHaveLength(0);
  });

  it('swaps the owner number inside the same Kapso account without a drop', async () => {
    kapso.health = phoneHealth();
    const accountId = await connectedTenantA({ customerId: 'customer-swap-a' });
    await createAccount({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      status: 'in_use',
      tenantId: tenantB,
    });
    await connectNumber({
      apiKey: 'api-key-b',
      projectId: 'project-b',
      number: numberB,
      idempotencyKey: 'created-b-before-swap',
    });
    await flushProbes();
    const tenantBBefore = await readIntegration(numberB.phoneNumberId);

    const response = await disconnect();
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'disconnected' });
    expect(kapso.deleted).toEqual([{ apiKey: 'api-key-a', phoneNumberId: numberA.phoneNumberId }]);

    await expect(readKapsoAccount(accountId)).resolves.toEqual({
      status: 'in_use',
      tenant_id: tenantA,
      phone_number_id: null,
      kapso_customer_id: 'customer-swap-a',
    });
    const integration = await readIntegration(numberA.phoneNumberId);
    expect(integration).toMatchObject({
      tenant_id: tenantA,
      kapso_account_id: null,
      health_status: 'disconnected',
      health_reason_code: 'owner_number_swap',
      health_source_event: 'owner_number_swap',
    });
    expect(integration!.disconnected_at).not.toBeNull();

    await expect(auditActions()).resolves.toEqual([
      { action: 'WHATSAPP_NUMBER_DISCONNECTED', actor_auth_subject: 'auth-platform-owner-a' },
    ]);
    expect(await connectionDownAlerts()).toHaveLength(0);
    expect(emails).toHaveLength(0);
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toEqual({
      state: 'never',
      checkedAt: null,
      reasonCode: null,
      sourceEvent: null,
      integrationId: null,
    });

    // A troca de A não toca a empresa B.
    await expect(readIntegration(numberB.phoneNumberId)).resolves.toEqual(tenantBBefore);
    await expect(database.getWhatsappConnectionState(tenantB)).resolves.toMatchObject({
      state: 'connected',
      integrationId: numberB.phoneNumberId,
    });
  });

  it('refuses a member on the number swap and changes nothing', async () => {
    kapso.health = phoneHealth();
    await connectedTenantA({ customerId: 'customer-swap-a' });

    const response = await disconnect(memberCookie);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'owner_required' });
    expect(kapso.deleted).toHaveLength(0);

    const accounts = await pool.query<{ phone_number_id: string; kapso_customer_id: string }>(
      `SELECT phone_number_id, kapso_customer_id FROM kapso_accounts`,
    );
    expect(accounts.rows).toEqual([
      { phone_number_id: numberA.phoneNumberId, kapso_customer_id: 'customer-swap-a' },
    ]);
    await expect(readIntegration(numberA.phoneNumberId)).resolves.toMatchObject({
      disconnected_at: null,
      health_reason_code: null,
    });
    await expect(auditActions()).resolves.toHaveLength(0);
    expect(emails).toHaveLength(0);
  });

  it('keeps the database unchanged when Kapso refuses the disconnect', async () => {
    kapso.health = phoneHealth();
    await connectedTenantA({ customerId: 'customer-swap-a' });
    kapso.deleteError = new KapsoApiError(500, 'kapso indisponível');

    const response = await disconnect();
    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ error: 'kapso_error' });

    const accounts = await pool.query<{ phone_number_id: string }>(
      `SELECT phone_number_id FROM kapso_accounts`,
    );
    expect(accounts.rows).toEqual([{ phone_number_id: numberA.phoneNumberId }]);
    await expect(readIntegration(numberA.phoneNumberId)).resolves.toMatchObject({
      disconnected_at: null,
      health_reason_code: null,
    });
    await expect(auditActions()).resolves.toHaveLength(0);
    expect(await connectionDownAlerts()).toHaveLength(0);
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      integrationId: numberA.phoneNumberId,
    });
    kapso.deleteError = null;
  });

  it('repeats the swap without another Kapso call', async () => {
    await connectedTenantA({ customerId: 'customer-swap-a' });
    expect((await disconnect()).statusCode).toBe(200);

    const repeated = await disconnect();
    expect(repeated.statusCode).toBe(200);
    expect(repeated.json()).toEqual({ status: 'already_disconnected' });
    expect(kapso.deleted).toHaveLength(1);
    await expect(auditActions()).resolves.toHaveLength(1);
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'never',
    });
  });

  it('closes the open connection alerts of the old number on a swap', async () => {
    await connectedTenantA({ customerId: 'customer-swap-alerts' });
    await pool.query(
      `INSERT INTO operational_alerts (kind, scope, tenant_id, period, occurrence, message)
       VALUES ('connection_attention', $1, $2, '2026-11', 'swap-open-attention', 'Atenção')`,
      [`tenant:${tenantA}`, tenantA],
    );
    expect((await disconnect()).statusCode).toBe(200);
    const open = await pool.query(
      `SELECT 1 FROM operational_alerts
       WHERE tenant_id = $1 AND kind IN ('connection_down', 'connection_attention')
         AND resolved_at IS NULL`,
      [tenantA],
    );
    expect(open.rowCount).toBe(0);
  });

  it('connects a new number on the same account after an event dropped the old one', async () => {
    const accountId = await connectedTenantA({ customerId: 'customer-drop-a' });
    const down = lifecycleBody({
      event: 'whatsapp.phone_number.offboarded',
      phoneNumberId: numberA.phoneNumberId,
      sourceEvent: 'ACCOUNT_OFFBOARDED',
    });
    await sendLifecycle(
      { event: 'whatsapp.phone_number.offboarded', idempotencyKey: 'offboarded-before-new' },
      down,
    );

    kapso.seedNumber('api-key-a', numberC);
    const created = await sendProjectEvent({
      body: JSON.stringify({
        phone_number_id: numberC.phoneNumberId,
        project: { id: 'project-a' },
        customer: { id: 'customer-drop-a' },
      }),
      secret: 'project-secret-project-a',
      idempotencyKey: 'created-a-after-drop',
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({ status: 'processed' });
    await expect(readIntegration(numberC.phoneNumberId)).resolves.toMatchObject({
      tenant_id: tenantA,
      kapso_account_id: accountId,
    });
    await expect(readIntegration(numberA.phoneNumberId)).resolves.toMatchObject({
      kapso_account_id: null,
    });
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      integrationId: numberC.phoneNumberId,
    });
  });

  it('reconnects the new number on the same account and customer after a swap', async () => {
    const accountId = await connectedTenantA({ customerId: 'customer-swap-a' });
    expect((await disconnect()).statusCode).toBe(200);
    // Uma conta livre na reserva não pode ser usada pela reconexão.
    const spareId = await createAccount({ apiKey: 'api-key-spare', projectId: 'project-spare' });
    await activeSubscription(tenantA);

    const reconnect = await connect();
    expect(reconnect.statusCode).toBe(200);
    expect(kapso.customers).toHaveLength(0);
    expect(kapso.customerLookups).toHaveLength(0);
    expect(kapso.setupLinks.at(-1)?.customerId).toBe('customer-swap-a');
    await expect(readKapsoAccount(accountId)).resolves.toMatchObject({
      status: 'in_use',
      tenant_id: tenantA,
      kapso_customer_id: 'customer-swap-a',
    });
    await expect(readKapsoAccount(spareId)).resolves.toMatchObject({
      status: 'available',
      tenant_id: null,
    });

    kapso.seedNumber('api-key-a', numberC);
    const created = await sendProjectEvent({
      body: JSON.stringify({
        phone_number_id: numberC.phoneNumberId,
        project: { id: 'project-a' },
        customer: { id: 'customer-swap-a' },
      }),
      secret: 'project-secret-project-a',
      idempotencyKey: 'created-a-new-number',
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({ status: 'processed' });
    await expect(readKapsoAccount(accountId)).resolves.toMatchObject({
      phone_number_id: numberC.phoneNumberId,
    });
    await expect(readIntegration(numberC.phoneNumberId)).resolves.toMatchObject({
      tenant_id: tenantA,
      kapso_account_id: accountId,
    });
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'connected',
      integrationId: numberC.phoneNumberId,
    });
  });

  it('reuses the Kapso customer after the account went back to the reserve', async () => {
    await activeSubscription(tenantA);
    await connectedTenantA({ customerId: 'customer-old' });
    kapso.existingCustomers.set(tenantA, 'customer-old');
    await expect(
      database.releaseKapsoAccountForTenant(
        'auth-platform-owner-a',
        tenantA,
        numberA.phoneNumberId,
      ),
    ).resolves.toBe('released');

    const reconnect = await connect();
    expect(reconnect.statusCode).toBe(200);
    expect(kapso.customers).toHaveLength(0);
    expect(kapso.customerLookups).toEqual([{ apiKey: 'api-key-a', externalCustomerId: tenantA }]);
    expect(kapso.setupLinks.at(-1)?.customerId).toBe('customer-old');
    const accounts = await pool.query<{
      status: string;
      tenant_id: string;
      kapso_customer_id: string;
    }>(`SELECT status, tenant_id, kapso_customer_id FROM kapso_accounts`);
    expect(accounts.rows).toEqual([
      { status: 'in_use', tenant_id: tenantA, kapso_customer_id: 'customer-old' },
    ]);
  });

  it('treats the deleted event of a swapped number as expected', async () => {
    await connectedTenantA({ customerId: 'customer-swap-a' });
    expect((await disconnect()).statusCode).toBe(200);
    const before = await readIntegration(numberA.phoneNumberId);
    const healthCallsBefore = kapso.healthCalls.length;

    const body = lifecycleBody({
      event: 'whatsapp.phone_number.deleted',
      phoneNumberId: numberA.phoneNumberId,
    });
    const response = await sendLifecycle(
      { event: 'whatsapp.phone_number.deleted', idempotencyKey: 'swap-deleted-1' },
      body,
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'processed' });
    await expect(readIntegration(numberA.phoneNumberId)).resolves.toEqual(before);
    expect(await connectionDownAlerts()).toHaveLength(0);
    expect(emails).toHaveLength(0);
    await flushProbes();
    expect(kapso.healthCalls).toHaveLength(healthCallsBefore);
    await expect(database.getWhatsappConnectionState(tenantA)).resolves.toMatchObject({
      state: 'never',
    });
  });

  it('ignores a message webhook for the old number', async () => {
    await connectedTenantA({ customerId: 'customer-swap-a' });
    const numberSecret = kapso.numberWebhooks[0]!.input.secret;
    expect((await disconnect()).statusCode).toBe(200);

    const body = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-a',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: {
                  display_phone_number: '5511999990001',
                  phone_number_id: numberA.phoneNumberId,
                },
                contacts: [{ wa_id: '5511911112222', profile: { name: 'Cliente Antigo' } }],
                messages: [
                  {
                    from: '5511911112222',
                    id: 'wamid.swap-old-1',
                    timestamp: '1792670000',
                    type: 'text',
                    text: { body: 'Oi, ainda atende por aqui?' },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const signature = createHmac('sha256', numberSecret).update(body).digest('hex');
    const response = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': signature },
      payload: body,
    });
    expect(response.statusCode).toBe(200);

    const counts = await pool.query<{
      contacts: string;
      conversations: string;
      messages: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM contacts WHERE tenant_id = $1) AS contacts,
         (SELECT count(*)::text FROM conversations WHERE tenant_id = $1) AS conversations,
         (SELECT count(*)::text FROM messages WHERE tenant_id = $1) AS messages`,
      [tenantA],
    );
    expect(counts.rows[0]).toEqual({ contacts: '0', conversations: '0', messages: '0' });
  });
});
