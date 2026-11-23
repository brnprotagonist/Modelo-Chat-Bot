import { createHmac, randomBytes } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type {
  KapsoClient,
  KapsoCustomerInput,
  KapsoPhoneHealth,
  KapsoPhoneNumber,
  KapsoPhoneNumberWebhookInput,
  KapsoProjectWebhookInput,
  KapsoSetupLinkInput,
} from '../src/kapso/client.js';
import { decryptSecret, encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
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

class FakeKapsoClient implements KapsoClient {
  numbers = new Map<string, PhoneNumber[]>();
  projects = new Map<string, string>();
  customers: Array<{ apiKey: string; input: KapsoCustomerInput }> = [];
  setupLinks: Array<{ apiKey: string; customerId: string; input: KapsoSetupLinkInput }> = [];
  webhookCalls: Array<{ apiKey: string; input: KapsoProjectWebhookInput }> = [];
  numberWebhooks: Array<{
    apiKey: string;
    phoneNumberId: string;
    input: KapsoPhoneNumberWebhookInput;
  }> = [];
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
    this.setupLinks = [];
    this.webhookCalls = [];
    this.numberWebhooks = [];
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

  async deletePhoneNumber() {}

  async getPhoneNumberHealth(): Promise<KapsoPhoneHealth> {
    throw new Error('not used');
  }
}

describeWithDatabase('Kapso WhatsApp connection', () => {
  let pool: Pool;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const kapso = new FakeKapsoClient();

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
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
    });
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    kapso.reset();
    await pool.query(`DELETE FROM kapso_project_webhook_events`);
    await pool.query(`DELETE FROM conversations WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await pool.query(`DELETE FROM contacts WHERE tenant_id IN ($1, $2)`, [tenantA, tenantB]);
    await pool.query(`DELETE FROM whatsapp_integrations`);
    await pool.query(`DELETE FROM kapso_accounts`);
    await pool.query(`DELETE FROM billing_subscriptions`);
    await pool.query(`UPDATE tenants SET ai_enabled = false WHERE id = $1`, [tenantA]);
    await pool.query(`UPDATE tenants SET ai_enabled = true WHERE id = $1`, [tenantB]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app.close();
    await authServer.close();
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
});
