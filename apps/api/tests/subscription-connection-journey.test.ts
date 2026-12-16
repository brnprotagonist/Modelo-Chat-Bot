import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, migrate, type ClaimedSalesJob } from '@pulso/database';
import { buildApp } from '../src/app.js';
import Stripe from 'stripe';
import { createStripeBillingClient } from '../src/billing/stripe-client.js';
import { createKapsoClient, type KapsoPhoneNumber } from '../src/kapso/client.js';
import { encryptSecret, parseEncryptionKey } from '../src/kapso/crypto.js';
import { PULSO_THEME_CONFIG } from '../src/onboarding/connection.js';
import { processSalesJob } from '../src/sales/worker.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { createWhatsAppTransportResolver } from '../src/whatsapp/transport.js';
import { createTestTextSender } from './channel-test-fixtures.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const appSecret = 'meta-app-secret-subscription-journey';
const verifyToken = 'verify-token-subscription-journey';
const webOrigin = 'http://127.0.0.1:5173';
const panelPublicUrl = 'https://painel.pulso.example.test';
const kapsoWebhookUrl = 'https://api.pulso.example.test/webhooks/kapso/project';
const kapsoProxyBaseUrl = 'https://api.kapso.ai/meta/whatsapp/v24.0';
const kapsoPlatformBaseUrl = 'https://api.kapso.ai/platform/v1';
const kapsoProjectWebhookPath = '/webhooks/kapso/project';
const planId = 'plano-mensal-jornada';
const amountCents = 19700;
const webhookSecret = 'whsec_journey_secret';
const platformAlertEmail = 'platform@example.test';
const platformAdmin = 'auth-platform-admin';
const keyEncryptionKey = randomBytes(32).toString('base64');
const encryptionKey = parseEncryptionKey(keyEncryptionKey);
const customer = {
  name: 'Joana da Padaria',
  email: 'joana@padaria.example.test',
  phone: '(13) 99999-0101',
  document: '123.456.789-00',
};

const pendingTenant = 'f8d20000-0000-4000-8000-000000000001';
const emptyReserveTenant = 'f8d20000-0000-4000-8000-000000000002';
const cancelledTenant = 'f8d20000-0000-4000-8000-000000000003';
const droppedTenant = 'f8d20000-0000-4000-8000-000000000004';

const customerWhatsapp = '5513997000180';
const outboundReply = 'Claro! Consigo ajudar com o pão de hoje, sim.';

type SentMessage = {
  messaging_product: 'whatsapp';
  to: string;
  type: 'text';
  text: { body: string };
};

function journeyDecision(): SalesTurnDecision {
  return {
    reply_parts: [outboundReply],
    intent: 'ATENDIMENTO',
    commercial_stage: 'DISCOVERY',
    temperature: 'MORNO',
    signals: ['cliente perguntou sobre a entrega do dia'],
    classification_reason: 'Cliente fez uma pergunta operacional simples.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:journey-v1'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Responder e continuar o atendimento.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

function sessionCookie(header: string | string[] | undefined): string {
  const values = (Array.isArray(header) ? header : [header]).filter(Boolean) as string[];
  return values
    .map((value) => String(value).split(';')[0] ?? '')
    .filter((value) => value.includes('session_token='))
    .join('; ');
}

function signature(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

function messagePayload(
  phoneNumberId: string,
  input: { id: string; from: string; timestamp: number; body: string },
): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-journey',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513997000181', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: 'Cliente Jornada' }, wa_id: input.from }],
              messages: [
                {
                  from: input.from,
                  id: input.id,
                  timestamp: String(input.timestamp),
                  type: 'text',
                  text: { body: input.body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

function echoPayload(
  phoneNumberId: string,
  input: { id: string; to: string; timestamp: number; body: string },
): string {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-journey',
        changes: [
          {
            field: 'smb_message_echoes',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513997000181', phone_number_id: phoneNumberId },
              message_echoes: [
                {
                  from: '5513997000181',
                  to: input.to,
                  id: input.id,
                  timestamp: String(input.timestamp),
                  type: 'text',
                  text: { body: input.body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

type FakeKapsoCall = {
  method: string;
  path: string;
  apiKey: string;
  body: unknown;
};

/** Kapso simulada no nível do HTTP: o cliente real monta URL, headers e parse. */
function createFakeKapso() {
  const calls: FakeKapsoCall[] = [];
  const numbers = new Map<string, KapsoPhoneNumber[]>();
  let customerSequence = 0;
  let linkSequence = 0;

  function json(data: unknown) {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  const fetchImpl = async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const headers = (init.headers ?? {}) as Record<string, string>;
    const body = init.body ? (JSON.parse(String(init.body)) as unknown) : null;
    calls.push({ method, path: url.pathname, apiKey: headers['X-API-Key'] ?? '', body });

    if (method === 'POST' && url.pathname === '/platform/v1/customers') {
      customerSequence += 1;
      return json({ data: { id: `customer-${customerSequence}` } });
    }
    if (method === 'GET' && url.pathname === '/platform/v1/customers') {
      return json({
        data: [],
        meta: { page: 1, per_page: 100, total_pages: 0, total_count: 0 },
      });
    }
    const setupLink = /^\/platform\/v1\/customers\/([^/]+)\/setup_links$/.exec(url.pathname);
    if (method === 'POST' && setupLink) {
      linkSequence += 1;
      return json({
        data: {
          id: `setup-link-${linkSequence}`,
          url: `https://app.kapso.ai/whatsapp/setup/link-${linkSequence}`,
        },
      });
    }
    const numberWebhook = /^\/platform\/v1\/whatsapp\/phone_numbers\/([^/]+)\/webhooks$/.exec(
      url.pathname,
    );
    if (method === 'POST' && numberWebhook) {
      return json({ data: { id: `number-webhook-${calls.length}` } });
    }
    const phoneNumber = /^\/platform\/v1\/whatsapp\/phone_numbers\/([^/]+)$/.exec(url.pathname);
    if (method === 'GET' && phoneNumber) {
      const id = decodeURIComponent(phoneNumber[1]!);
      const found = (numbers.get(headers['X-API-Key'] ?? '') ?? []).find(
        (number) => number.phoneNumberId === id,
      );
      if (!found) return new Response('not found', { status: 404 });
      return json({
        data: {
          phone_number_id: found.phoneNumberId,
          name: found.name,
          status: found.status,
          meta_app_id: found.metaAppId,
          business_account_id: found.businessAccountId,
          display_phone_number: found.displayPhoneNumber,
        },
      });
    }
    if (method === 'POST' && url.pathname === '/platform/v1/whatsapp/webhooks') {
      return json({ data: { id: 'project-webhook', project_id: 'project-journey' } });
    }
    return new Response(`unexpected ${method} ${url.pathname}`, { status: 400 });
  };

  return {
    fetch: fetchImpl,
    calls,
    addNumber(apiKey: string, number: KapsoPhoneNumber) {
      numbers.set(apiKey, [...(numbers.get(apiKey) ?? []), number]);
    },
    customerCreations() {
      return calls.filter(
        (call) => call.method === 'POST' && call.path === '/platform/v1/customers',
      );
    },
    setupLinks() {
      return calls.filter((call) => call.method === 'POST' && call.path.endsWith('/setup_links'));
    },
    numberWebhooks() {
      return calls.filter(
        (call) =>
          call.method === 'POST' &&
          call.path.endsWith('/webhooks') &&
          call.path.includes('/phone_numbers/'),
      );
    },
  };
}

type OutboundCall = { url: string; headers: Record<string, string>; body: string };

function captureOutbound(): { calls: OutboundCall[]; restore: () => void } {
  const calls: OutboundCall[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body ?? ''),
    });
    return new Response(
      JSON.stringify({ messages: [{ id: `wamid.journey.out.${calls.length}` }] }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' },
      },
    );
  });
  return { calls, restore: () => vi.unstubAllGlobals() };
}

const journeyNumber: KapsoPhoneNumber = {
  phoneNumberId: 'phone-journey',
  name: 'Linha Jornada',
  status: 'CONNECTED',
  metaAppId: 'meta-app-journey',
  businessAccountId: 'waba-journey',
  displayPhoneNumber: '+55 13 99700-0181',
};

describeWithDatabase('subscription and WhatsApp connection journey', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const kapso = createFakeKapso();
  const stripeCalls: Array<{
    method: string;
    params: Record<string, unknown> | null;
    id?: string;
  }> = [];
  const journeySubscriptions = new Map<string, Record<string, unknown>>();
  const alertEmails: Array<{ to: string; subject: string; text: string }> = [];
  let journeyTenantId = '';
  let journeyCookie = '';
  let journeyNumberSecret = '';

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'platform@example.test', 'Plataforma Pulso'),
         ('auth-platform-owner-a', 'owner-a@example.test', 'Dona A'),
         ('auth-platform-owner-b', 'owner-b@example.test', 'Dono B'),
         ('auth-quote-owner', 'quote-owner@example.test', 'Dono Conexão'),
         ('auth-team-owner', 'team-owner@example.test', 'Dono Alerta')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [platformAdmin],
    );
    authServer = await startFakeNeonAuth();
    let journeyCustomerSeq = 0;
    let journeySessionSeq = 0;
    const realJourneyStripe = new Stripe('sk_test_journey');
    const stripeSdk = {
      customers: {
        create: async (params: Record<string, unknown>) => {
          stripeCalls.push({ method: 'customers.create', params });
          journeyCustomerSeq += 1;
          return { id: `cus_journey_${journeyCustomerSeq}` };
        },
      },
      checkout: {
        sessions: {
          create: async (params: Record<string, unknown>) => {
            stripeCalls.push({ method: 'checkout.sessions.create', params });
            journeySessionSeq += 1;
            const subscriptionId = `sub_journey_${journeySessionSeq}`;
            const subscriptionData = params.subscription_data as
              { metadata?: Record<string, unknown> } | undefined;
            journeySubscriptions.set(subscriptionId, {
              id: subscriptionId,
              object: 'subscription',
              customer: params.customer,
              status: 'incomplete',
              cancel_at_period_end: false,
              metadata: subscriptionData?.metadata ?? {},
              items: {
                data: [
                  {
                    current_period_end: Math.floor((Date.now() + 30 * 24 * 60 * 60 * 1000) / 1000),
                  },
                ],
              },
            });
            return {
              id: `cs_journey_${journeySessionSeq}`,
              url: `https://checkout.stripe.test/c/cs_journey_${journeySessionSeq}`,
              subscription: subscriptionId,
              customer: params.customer,
            };
          },
        },
      },
      billingPortal: {
        sessions: {
          create: async (params: Record<string, unknown>) => {
            stripeCalls.push({ method: 'billingPortal.sessions.create', params });
            return { id: 'bps_journey_1', url: 'https://billing.stripe.test/p/bps_journey_1' };
          },
        },
      },
      subscriptions: {
        retrieve: async (id: string) => {
          stripeCalls.push({ method: 'subscriptions.retrieve', params: null, id });
          const subscription = journeySubscriptions.get(id);
          if (!subscription) throw new Error(`no such subscription: ${id}`);
          return subscription;
        },
        update: async (id: string, params: Record<string, unknown>) => {
          stripeCalls.push({ method: 'subscriptions.update', params, id });
          const subscription = journeySubscriptions.get(id);
          if (subscription) {
            subscription.cancel_at_period_end = params.cancel_at_period_end === true;
          }
          return subscription ?? { id };
        },
      },
      webhooks: realJourneyStripe.webhooks,
    };
    const stripeClient = createStripeBillingClient(stripeSdk as unknown as Stripe, webhookSecret);
    app = await buildApp({
      databaseUrl,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin,
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      kapsoClient: createKapsoClient({ baseUrl: kapsoPlatformBaseUrl, fetch: kapso.fetch }),
      kapsoKeyEncryptionKey: keyEncryptionKey,
      kapsoWebhookUrl,
      panelPublicUrl,
      stripeClient,
      billingConfig: {
        planId,
        amountCents,
        priceId: 'price_fake_journey',
        webOrigin,
        alertEmail: 'billing@example.test',
        webhookSecret,
      },
      billingAlertEmail: async () => undefined,
      assistantDraftEnabled: true,
      assistantCatalogEnabled: true,
      assistantSimulationEnabled: true,
      assistantSimulationDecider: {
        model: 'fake:journey-simulation',
        decide: async () => journeyDecision(),
      },
      operationalAlerts: {
        panelPublicUrl,
        platformAlertEmail,
        monthlyMessageLimit: 2000,
        autoStart: false,
        emailSender: async (email) => {
          alertEmails.push({ to: email.to, subject: email.subject, text: email.text });
        },
      },
    });
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await app?.close();
    await authServer?.close();
    await database?.close();
    await pool?.end();
  });

  async function seedTenant(input: {
    id: string;
    slug: string;
    subject: string;
    activeSubscription?: boolean;
  }) {
    await pool.query(`INSERT INTO tenants (id, slug, name) VALUES ($1, $2, $3)`, [
      input.id,
      input.slug,
      `Empresa ${input.slug}`,
    ]);
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, $2, 'OWNER', true)`,
      [input.id, input.subject],
    );
    if (input.activeSubscription) {
      await pool.query(
        `INSERT INTO billing_subscriptions (
           tenant_id, method, status, plan_id, amount_cents, provider_identifier,
           external_subscription_id, current_period_end
         ) VALUES ($1, 'pix', 'active', $2, $3, $4, $5, now() + interval '20 days')`,
        [input.id, planId, amountCents, `provider-${input.id}`, `sub-seeded-${input.id}`],
      );
    }
  }

  async function seedKapsoAccount(input: {
    projectId: string;
    apiKey: string;
    webhookSecret: string;
    number: KapsoPhoneNumber;
    status?: 'available' | 'in_use';
    tenantId?: string;
  }): Promise<string> {
    kapso.addNumber(input.apiKey, input.number);
    const status = input.status ?? 'available';
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO kapso_accounts (
         label, api_key_ciphertext, api_key_last4, webhook_secret_ciphertext,
         kapso_project_id, status, tenant_id, reserved_at, created_by_auth_subject
       ) VALUES ($1, $2, 'key1', $3, $4, $5, $6,
         CASE WHEN $5 = 'in_use' THEN now() ELSE NULL END, $7)
       RETURNING id`,
      [
        `Conta ${input.projectId}`,
        encryptSecret(input.apiKey, encryptionKey),
        encryptSecret(input.webhookSecret, encryptionKey),
        input.projectId,
        status,
        status === 'in_use' ? (input.tenantId ?? null) : null,
        platformAdmin,
      ],
    );
    return inserted.rows[0]!.id;
  }

  function projectEvent(input: {
    projectId: string;
    phoneNumberId: string;
    customerId: string;
    event: string;
    idempotencyKey: string;
    secret: string;
    occurredAt?: string;
    disconnection?: string;
  }) {
    const body = JSON.stringify({
      id: input.idempotencyKey,
      event: input.event,
      phone_number_id: input.phoneNumberId,
      project: { id: input.projectId },
      customer: { id: input.customerId },
      ...(input.occurredAt ? { occurred_at: input.occurredAt } : {}),
      ...(input.disconnection ? { disconnection: { reason: input.disconnection } } : {}),
    });
    return app.inject({
      method: 'POST',
      url: kapsoProjectWebhookPath,
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': signature(body, input.secret),
        'x-webhook-event': input.event,
        'x-idempotency-key': input.idempotencyKey,
      },
      payload: body,
    });
  }

  async function connectAndCreateNumber(input: {
    tenantId: string;
    cookie: string;
    projectId: string;
    apiKey: string;
    customerId: string;
    number: KapsoPhoneNumber;
  }): Promise<{ accountId: string; setupUrl: string; numberSecret: string }> {
    const accountId = await seedKapsoAccount({
      projectId: input.projectId,
      apiKey: input.apiKey,
      webhookSecret: `project-secret-${input.projectId}`,
      number: input.number,
    });
    const connection = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie: input.cookie },
    });
    expect(connection.statusCode).toBe(200);
    const setupUrl = (connection.json() as { url: string }).url;
    const reserved = await pool.query<{ status: string; tenant_id: string }>(
      `SELECT status, tenant_id FROM kapso_accounts WHERE id = $1`,
      [accountId],
    );
    expect(reserved.rows[0]).toEqual({ status: 'in_use', tenant_id: input.tenantId });

    const created = await projectEvent({
      projectId: input.projectId,
      phoneNumberId: input.number.phoneNumberId,
      customerId: input.customerId,
      event: 'whatsapp.phone_number.created',
      idempotencyKey: `created-${input.projectId}`,
      secret: `project-secret-${input.projectId}`,
    });
    expect(created.statusCode).toBe(200);
    expect(created.json()).toEqual({ status: 'processed' });

    const webhookCall = kapso
      .numberWebhooks()
      .find((call) => call.path.includes(`/${input.number.phoneNumberId}/webhooks`));
    const numberSecret = (
      webhookCall?.body as { whatsapp_webhook?: { secret_key?: string } } | undefined
    )?.whatsapp_webhook?.secret_key;
    expect(numberSecret).toBeTruthy();
    return { accountId, setupUrl, numberSecret: numberSecret! };
  }

  async function claimJob(conversationId: string): Promise<ClaimedSalesJob> {
    const token = randomUUID();
    const result = await pool.query<{
      id: string;
      tenant_id: string;
      conversation_id: string;
      phone_number_id: string;
      latest_external_message_id: string;
      generation: string;
      claim_token: string;
    }>(
      `UPDATE conversation_jobs
       SET processing_generation = generation, claim_token = $2,
           lease_until = now() + interval '2 minutes', available_at = now()
       WHERE conversation_id = $1
       RETURNING id, tenant_id, conversation_id, phone_number_id,
                 latest_external_message_id, generation, claim_token`,
      [conversationId, token],
    );
    const row = result.rows[0];
    if (!row) throw new Error('expected a claimed job');
    return {
      id: row.id,
      tenantId: row.tenant_id,
      conversationId: row.conversation_id,
      phoneNumberId: row.phone_number_id,
      latestExternalMessageId: row.latest_external_message_id,
      generation: Number(row.generation),
      claimToken: row.claim_token,
      decision: null,
      decisionGeneration: null,
      sendState: 'NONE',
      sentReplyParts: 0,
    };
  }

  async function progress(cookie: string) {
    const response = await app.inject({
      method: 'GET',
      url: '/api/setup-assistant',
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    return response.json() as {
      selfService: boolean;
      step: string;
      facts: Record<string, boolean>;
    };
  }

  it('takes one company from public signup to the first AI answer and the app reply pause', async () => {
    // Cadastro público real pela rota que a web usa.
    const journeyEmail = `journey-${randomUUID()}@example.test`;
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: webOrigin, 'content-type': 'application/json' },
      payload: {
        email: journeyEmail,
        password: 'segredo-teste',
        name: 'Dona Jornada',
      },
    });
    expect(signup.statusCode).toBe(200);
    journeyCookie = sessionCookie(signup.headers['set-cookie']);
    expect(journeyCookie).toContain('session_token=');

    const journeyCode = authServer.verificationCode(journeyEmail);
    if (!journeyCode) throw new Error('signup code missing');
    const verification = await app.inject({
      method: 'POST',
      url: '/api/auth/email-otp/verify-email',
      headers: { cookie: journeyCookie, 'content-type': 'application/json' },
      payload: { email: journeyEmail, otp: journeyCode },
    });
    expect(verification.statusCode).toBe(200);

    // Empresa só com o nome.
    const company = await app.inject({
      method: 'POST',
      url: '/api/companies',
      headers: { cookie: journeyCookie },
      payload: { name: 'Padaria Jornada' },
    });
    expect(company.statusCode).toBe(201);
    const companyBody = company.json() as { tenant: { id: string; name: string } };
    journeyTenantId = companyBody.tenant.id;
    expect(companyBody.tenant.name).toBe('Padaria Jornada');
    const storedTenant = await pool.query<{ name: string; ai_enabled: boolean }>(
      `SELECT name, ai_enabled FROM tenants WHERE id = $1`,
      [journeyTenantId],
    );
    expect(storedTenant.rows[0]).toEqual({ name: 'Padaria Jornada', ai_enabled: false });
    expect(await progress(journeyCookie)).toMatchObject({ selfService: true, step: 'explain' });

    // Playbook publicado: o worker não cria job sem playbook ativo.
    await pool.query(
      `WITH version AS (
         INSERT INTO playbook_versions (
           tenant_id, version, content_markdown, content_sha256, source_refs, published_by
         ) VALUES ($1, 'journey-v1', '# Playbook da Padaria Jornada', repeat('b', 64), '[]', 'test')
         RETURNING id
       )
       INSERT INTO active_playbooks (tenant_id, playbook_version_id)
       SELECT $1, id FROM version`,
      [journeyTenantId],
    );

    // Publicar o assistente pela tela de Meu Assistente.
    const settings = await app.inject({
      method: 'GET',
      url: '/api/settings/assistant',
      headers: { cookie: journeyCookie },
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json().capabilities).toMatchObject({ simulation: true, publishing: true });
    const draft = await app.inject({
      method: 'PUT',
      url: '/api/settings/assistant',
      headers: { cookie: journeyCookie, 'content-type': 'application/json' },
      payload: {
        assistantName: 'Aurora',
        personality: 'FRIENDLY_CLOSE',
        objectiveText: 'Entender o pedido e conduzir a venda com clareza.',
        instructionsText: 'Fale em nome da Padaria Jornada.',
        companyConfiguration: {
          businessSummary: 'Padaria de bairro que entrega pão fresco no mesmo dia.',
          pricingPolicy: 'QUOTE_REQUIRED',
          requiredCustomerData: 'Endereço de entrega.',
          handoffRules: 'Chamar uma pessoa quando o cliente pedir outro valor.',
          catalogEntries: [],
          commercialPolicy: {
            discount: { offered: false, maxPercentPix: null },
            installments: { offered: false, maxInstallments: null, withInterest: null },
            deposit: { required: false, percent: null },
          },
        },
        revision: 0,
      },
    });
    expect(draft.statusCode, JSON.stringify(draft.json())).toBe(200);
    const draftRevision = (draft.json() as { draft: { revision: number } }).draft.revision;
    const published = await app.inject({
      method: 'POST',
      url: '/api/settings/assistant/publish',
      headers: { cookie: journeyCookie, 'content-type': 'application/json' },
      payload: { expectedVersion: 0, draftRevision, confirmed: true },
    });
    expect(published.statusCode).toBe(200);
    expect(published.json()).toEqual({ version: 1 });
    expect(await progress(journeyCookie)).toMatchObject({ step: 'test' });

    // Teste no simulador com o modelo falso: três perguntas completam o passo.
    for (const question of [
      'Bom dia! Vocês entregam pão hoje?',
      'Qual é o prazo de entrega?',
      'Como faço o pagamento?',
    ]) {
      const simulation = await app.inject({
        method: 'POST',
        url: '/api/settings/assistant/simulations',
        headers: { cookie: journeyCookie, 'content-type': 'application/json' },
        payload: {
          revision: draftRevision,
          messages: [{ role: 'user', content: question }],
        },
      });
      expect(simulation.statusCode, JSON.stringify(simulation.json())).toBe(200);
      expect(simulation.json()).toMatchObject({ replyParts: [outboundReply] });
    }
    expect(await progress(journeyCookie)).toMatchObject({
      step: 'subscribe_connect',
      facts: {
        assistantPublished: true,
        questionsTested: 3,
        simulatorTested: true,
        subscriptionActive: false,
        subscriptionAllowsAi: true,
        trial: { startedAt: null, active: false, expired: false },
      },
    });

    // Sem pagamento o teste grátis já libera; ainda falta conectar o WhatsApp.
    const trialNeedsWhatsapp = await app.inject({
      method: 'POST',
      url: '/api/setup-assistant/enable-ai',
      headers: { cookie: journeyCookie },
    });
    expect(trialNeedsWhatsapp.statusCode).toBe(409);
    expect(trialNeedsWhatsapp.json()).toEqual({ error: 'whatsapp_not_connected' });

    // Checkout da Stripe criado no fake (cartão ou Pix Automático).
    const checkout = await app.inject({
      method: 'POST',
      url: '/api/billing/pix-subscription',
      headers: { cookie: journeyCookie, 'content-type': 'application/json' },
      payload: customer,
    });
    expect(checkout.statusCode, JSON.stringify(checkout.json())).toBe(201);
    expect(checkout.json().subscription).toMatchObject({
      status: 'pending',
      method: null,
      planId,
      amountCents,
    });
    expect(checkout.json().checkoutUrl).toBe('https://checkout.stripe.test/c/cs_journey_1');
    const sessionCall = stripeCalls
      .filter((call) => call.method === 'checkout.sessions.create')
      .at(-1)!;
    expect(sessionCall.params).toMatchObject({
      mode: 'subscription',
      allowed_payment_method_types: ['card', 'pix'],
      payment_method_options: {
        pix: {
          mandate_options: {
            amount: amountCents,
            amount_type: 'fixed',
            payment_schedule: 'monthly',
          },
        },
      },
    });
    const providerSubscriptionId = [...journeySubscriptions.keys()].at(-1)!;
    const pending = await pool.query<{ status: string; external_subscription_id: string }>(
      `SELECT status, external_subscription_id FROM billing_subscriptions WHERE tenant_id = $1`,
      [journeyTenantId],
    );
    expect(pending.rows[0]).toEqual({
      status: 'pending',
      external_subscription_id: providerSubscriptionId,
    });

    // Webhook assinado da Stripe confirma o pagamento e ativa a assinatura.
    const dueDate = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    const paidPeriodEndDate = new Date(`${dueDate.toISOString().slice(0, 10)}T00:00:00.000Z`);
    paidPeriodEndDate.setUTCMonth(paidPeriodEndDate.getUTCMonth() + 1);
    const paidPeriodEnd = paidPeriodEndDate.toISOString();
    const journeySubscription = journeySubscriptions.get(providerSubscriptionId)!;
    journeySubscription.status = 'active';
    (
      journeySubscription.items as { data: Array<{ current_period_end: number }> }
    ).data[0]!.current_period_end = Math.floor(paidPeriodEndDate.getTime() / 1000);
    const paidPayload = JSON.stringify({
      id: 'evt_journey_paid',
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_journey_1',
          object: 'invoice',
          customer: 'cus_journey_1',
          subscription: providerSubscriptionId,
          payments: { data: [{ payment: { payment_method_type: 'pix' } }] },
        },
      },
    });
    const paid = await app.inject({
      method: 'POST',
      url: '/webhooks/stripe',
      headers: {
        'stripe-signature': new Stripe('sk_test_journey').webhooks.generateTestHeaderString({
          payload: paidPayload,
          secret: webhookSecret,
        }),
        'content-type': 'application/json',
      },
      payload: paidPayload,
    });
    expect(paid.statusCode).toBe(200);
    expect(paid.json()).toEqual({ status: 'processed' });
    const active = await pool.query<{ status: string; current_period_end: Date }>(
      `SELECT status, current_period_end FROM billing_subscriptions WHERE tenant_id = $1`,
      [journeyTenantId],
    );
    expect(active.rows[0]!.status).toBe('active');
    expect(active.rows[0]!.current_period_end.toISOString()).toBe(paidPeriodEnd);
    expect(await progress(journeyCookie)).toMatchObject({
      step: 'subscribe_connect',
      facts: { subscriptionActive: true, whatsappConnected: false },
    });

    // Pagar não liga a IA e não conecta o WhatsApp.
    const blockedByConnection = await app.inject({
      method: 'POST',
      url: '/api/setup-assistant/enable-ai',
      headers: { cookie: journeyCookie },
    });
    expect(blockedByConnection.statusCode).toBe(409);
    expect(blockedByConnection.json()).toEqual({ error: 'whatsapp_not_connected' });

    // Link de conexão da Kapso, com retorno de sucesso e de falha.
    const connection = await connectAndCreateNumber({
      tenantId: journeyTenantId,
      cookie: journeyCookie,
      projectId: 'project-journey',
      apiKey: 'kapso-journey-company-key',
      customerId: 'customer-1',
      number: journeyNumber,
    });
    journeyNumberSecret = connection.numberSecret;
    expect(connection.setupUrl).toBe('https://app.kapso.ai/whatsapp/setup/link-1');
    const setupLink = kapso.setupLinks()[0]!.body as {
      setup_link: {
        allowed_connection_types: string[];
        success_redirect_url: string;
        failure_redirect_url: string;
        language: string;
        meta_billing_mode: string;
        theme_config: Record<string, string>;
      };
    };
    expect(setupLink.setup_link).toMatchObject({
      allowed_connection_types: ['coexistence'],
      success_redirect_url: `${panelPublicUrl}/conectar/retorno?status=success`,
      failure_redirect_url: `${panelPublicUrl}/conectar/retorno?status=failure`,
      language: 'pt',
      meta_billing_mode: 'customer_managed',
      theme_config: PULSO_THEME_CONFIG,
    });

    const reserved = await pool.query<{
      status: string;
      tenant_id: string;
      kapso_customer_id: string;
    }>(`SELECT status, tenant_id, kapso_customer_id FROM kapso_accounts WHERE id = $1`, [
      connection.accountId,
    ]);
    expect(reserved.rows[0]).toEqual({
      status: 'in_use',
      tenant_id: journeyTenantId,
      kapso_customer_id: 'customer-1',
    });

    // O webhook de projeto cria a integração e mantém a IA desligada.
    const integration = await pool.query<{
      tenant_id: string;
      provider: string;
      display_phone_number: string;
      kapso_account_id: string;
    }>(
      `SELECT tenant_id, provider, display_phone_number, kapso_account_id
       FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [journeyNumber.phoneNumberId],
    );
    expect(integration.rows[0]).toMatchObject({
      tenant_id: journeyTenantId,
      provider: 'kapso',
      display_phone_number: '+55 13 99700-0181',
      kapso_account_id: connection.accountId,
    });
    const stillOff = await pool.query<{ ai_enabled: boolean }>(
      `SELECT ai_enabled FROM tenants WHERE id = $1`,
      [journeyTenantId],
    );
    expect(stillOff.rows[0]!.ai_enabled).toBe(false);
    expect(kapso.numberWebhooks()).toHaveLength(1);
    expect(await progress(journeyCookie)).toMatchObject({
      step: 'enable_ai',
      facts: { whatsappConnected: true },
    });

    // Ligar a IA é o passo explícito do dono.
    const enabled = await app.inject({
      method: 'POST',
      url: '/api/setup-assistant/enable-ai',
      headers: { cookie: journeyCookie },
    });
    expect(enabled.statusCode).toBe(200);
    expect(enabled.json()).toEqual({ aiEnabled: true });
    const enabledRow = await pool.query<{ ai_enabled: boolean; ai_enabled_at: Date }>(
      `SELECT ai_enabled, ai_enabled_at FROM tenants WHERE id = $1`,
      [journeyTenantId],
    );
    expect(enabledRow.rows[0]!.ai_enabled).toBe(true);
    expect(enabledRow.rows[0]!.ai_enabled_at).not.toBeNull();
    expect(await progress(journeyCookie)).toMatchObject({ step: 'first_conversation' });

    // Mensagem nova do cliente entra assinada pela Kapso.
    const inbound = messagePayload(journeyNumber.phoneNumberId, {
      id: 'wamid.journey.in.1',
      from: customerWhatsapp,
      timestamp: nowSeconds() + 5,
      body: 'Oi, vocês entregam pão hoje?',
    });
    const inboundResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': signature(inbound, journeyNumberSecret),
      },
      payload: inbound,
    });
    expect(inboundResponse.statusCode).toBe(200);
    expect(inboundResponse.body).toBe('EVENT_RECEIVED');

    const conversation = await pool.query<{ id: string }>(
      `SELECT conversations.id FROM conversations
       JOIN contacts ON contacts.tenant_id = conversations.tenant_id
         AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [journeyTenantId, customerWhatsapp],
    );
    expect(conversation.rowCount).toBe(1);
    const conversationId = conversation.rows[0]!.id;
    const storedInbound = await pool.query<{ tenant_id: string; direction: string }>(
      `SELECT tenant_id, direction FROM messages WHERE external_message_id = 'wamid.journey.in.1'`,
    );
    expect(storedInbound.rows).toEqual([{ tenant_id: journeyTenantId, direction: 'INBOUND' }]);
    expect(await progress(journeyCookie)).toMatchObject({ step: 'done' });

    // A IA responde pelo proxy da Kapso com a chave da própria empresa.
    const job = await claimJob(conversationId);
    const outbound = captureOutbound();
    try {
      const resolver = createWhatsAppTransportResolver({
        database,
        encryptionKey,
        metaAccessToken: 'unused-global-meta-token',
        graphApiVersion: 'v26.0',
        kapsoProxyBaseUrl,
      });
      const outcome = await processSalesJob({
        database,
        job,
        adapters: {
          model: 'fake:journey-sales',
          decide: async () => journeyDecision(),
          sendWhatsAppText: createTestTextSender(resolver),
        },
      });
      expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 1 });
    } finally {
      outbound.restore();
    }
    expect(outbound.calls).toHaveLength(1);
    const sent = outbound.calls[0]!;
    expect(sent.url).toBe(`${kapsoProxyBaseUrl}/phone-journey/messages`);
    expect(sent.headers['X-API-Key']).toBe('kapso-journey-company-key');
    expect(sent.headers.authorization).toBeUndefined();
    expect(JSON.parse(sent.body) as SentMessage).toMatchObject({
      messaging_product: 'whatsapp',
      to: customerWhatsapp,
      type: 'text',
      text: { body: outboundReply },
    });
    const delivered = await pool.query<{ direction: string; text_body: string }>(
      `SELECT direction, text_body FROM messages
       WHERE tenant_id = $1 AND external_message_id = 'wamid.journey.out.1'`,
      [journeyTenantId],
    );
    expect(delivered.rows).toEqual([{ direction: 'OUTBOUND', text_body: outboundReply }]);

    // O dono responde pelo app: o eco pausa a IA por 15 minutos.
    const echo = echoPayload(journeyNumber.phoneNumberId, {
      id: 'wamid.journey.echo.1',
      to: customerWhatsapp,
      timestamp: nowSeconds(),
      body: 'Respondo eu mesmo por aqui.',
    });
    const echoResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': signature(echo, journeyNumberSecret),
      },
      payload: echo,
    });
    expect(echoResponse.statusCode).toBe(200);
    const echoRow = await pool.query<{ last_app_echo_at: Date | null }>(
      `SELECT last_app_echo_at FROM conversations WHERE id = $1`,
      [conversationId],
    );
    expect(echoRow.rows[0]!.last_app_echo_at).not.toBeNull();
    expect(await database.conversationAppReplyPaused(journeyTenantId, conversationId)).toBe(true);

    // A próxima mensagem dentro da janela fica sem resposta automática.
    const pausedInbound = messagePayload(journeyNumber.phoneNumberId, {
      id: 'wamid.journey.in.paused',
      from: customerWhatsapp,
      timestamp: nowSeconds() + 1,
      body: 'E o pão integral?',
    });
    const pausedResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': signature(pausedInbound, journeyNumberSecret),
      },
      payload: pausedInbound,
    });
    expect(pausedResponse.statusCode).toBe(200);
    const pausedMessage = await pool.query(
      `SELECT 1 FROM messages WHERE external_message_id = 'wamid.journey.in.paused'`,
    );
    expect(pausedMessage.rowCount).toBe(1);
    const pausedJob = await pool.query<{ latest_external_message_id: string }>(
      `SELECT latest_external_message_id FROM conversation_jobs WHERE conversation_id = $1`,
      [conversationId],
    );
    expect(pausedJob.rowCount).toBe(1);
    expect(pausedJob.rows[0]!.latest_external_message_id).toBe('wamid.journey.in.1');

    // Depois dos 15 minutos a mesma conversa volta a gerar trabalho para a IA.
    await pool.query(
      `UPDATE conversations SET last_app_echo_at = now() - interval '16 minutes' WHERE id = $1`,
      [conversationId],
    );
    const resumedInbound = messagePayload(journeyNumber.phoneNumberId, {
      id: 'wamid.journey.in.resumed',
      from: customerWhatsapp,
      timestamp: nowSeconds() + 2,
      body: 'Alguém aí?',
    });
    const resumedResponse = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: {
        'content-type': 'application/json',
        'x-webhook-signature': signature(resumedInbound, journeyNumberSecret),
      },
      payload: resumedInbound,
    });
    expect(resumedResponse.statusCode).toBe(200);
    const resumedJob = await pool.query<{ latest_external_message_id: string }>(
      `SELECT latest_external_message_id FROM conversation_jobs WHERE conversation_id = $1`,
      [conversationId],
    );
    expect(resumedJob.rows[0]!.latest_external_message_id).toBe('wamid.journey.in.resumed');
  });

  it('keeps the WhatsApp connection locked while the payment is pending', async () => {
    await seedTenant({
      id: pendingTenant,
      slug: 'jornada-pagamento-pendente',
      subject: 'auth-platform-owner-a',
    });
    const accountId = await seedKapsoAccount({
      projectId: 'project-journey-pending',
      apiKey: 'kapso-pending-key',
      webhookSecret: 'project-secret-project-journey-pending',
      number: {
        ...journeyNumber,
        phoneNumberId: 'phone-journey-pending',
        displayPhoneNumber: '+55 13 99700-0182',
      },
    });
    const cookie = fakeNeonSessionCookie('auth-platform-owner-a');
    const checkout = await app.inject({
      method: 'POST',
      url: '/api/billing/pix-subscription',
      headers: { cookie, 'content-type': 'application/json' },
      payload: customer,
    });
    expect(checkout.statusCode).toBe(201);
    expect(checkout.json().subscription.status).toBe('pending');
    const customersBefore = kapso.customerCreations().length;

    const connection = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie },
    });
    expect(connection.statusCode).toBe(402);
    expect(connection.json()).toEqual({ error: 'subscription_required' });
    expect(kapso.customerCreations()).toHaveLength(customersBefore);
    const account = await pool.query<{
      status: string;
      tenant_id: string | null;
      kapso_customer_id: string | null;
    }>(`SELECT status, tenant_id, kapso_customer_id FROM kapso_accounts WHERE id = $1`, [
      accountId,
    ]);
    expect(account.rows[0]).toEqual({
      status: 'available',
      tenant_id: null,
      kapso_customer_id: null,
    });
    const integrations = await pool.query(
      `SELECT 1 FROM whatsapp_integrations WHERE tenant_id = $1`,
      [pendingTenant],
    );
    expect(integrations.rowCount).toBe(0);
  });

  it('refuses an empty reserve without taking an account', async () => {
    await seedTenant({
      id: emptyReserveTenant,
      slug: 'jornada-reserva-vazia',
      subject: 'auth-platform-owner-b',
      activeSubscription: true,
    });
    await pool.query(`DELETE FROM kapso_accounts WHERE status = 'available'`);
    const customersBefore = kapso.customerCreations().length;

    const connection = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie: fakeNeonSessionCookie('auth-platform-owner-b') },
    });
    expect(connection.statusCode).toBe(503);
    expect(connection.json()).toEqual({ error: 'reserve_empty' });
    expect(kapso.customerCreations()).toHaveLength(customersBefore);
    const accounts = await pool.query(`SELECT 1 FROM kapso_accounts WHERE tenant_id = $1`, [
      emptyReserveTenant,
    ]);
    expect(accounts.rowCount).toBe(0);
    const integrations = await pool.query(
      `SELECT 1 FROM whatsapp_integrations WHERE tenant_id = $1`,
      [emptyReserveTenant],
    );
    expect(integrations.rowCount).toBe(0);
  });

  it('returns the failure redirect and reuses the same account and customer after a cancelled connection', async () => {
    await seedTenant({
      id: cancelledTenant,
      slug: 'jornada-conexao-cancelada',
      subject: 'auth-quote-owner',
      activeSubscription: true,
    });
    const cookie = fakeNeonSessionCookie('auth-quote-owner');
    const accountId = await seedKapsoAccount({
      projectId: 'project-journey-cancelled',
      apiKey: 'kapso-cancelled-key',
      webhookSecret: 'project-secret-project-journey-cancelled',
      number: {
        ...journeyNumber,
        phoneNumberId: 'phone-journey-cancelled',
        displayPhoneNumber: '+55 13 99700-0183',
      },
    });
    const customersBefore = kapso.customerCreations().length;
    const linksBefore = kapso.setupLinks().length;

    const first = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie },
    });
    expect(first.statusCode).toBe(200);
    const firstUrl = (first.json() as { url: string }).url;

    // Volta pelo redirect de falha e tenta de novo: mesma conta, mesmo cliente.
    const second = await app.inject({
      method: 'POST',
      url: '/api/onboarding/whatsapp/connection',
      headers: { cookie },
    });
    expect(second.statusCode).toBe(200);
    expect((second.json() as { url: string }).url).not.toBe(firstUrl);
    expect(kapso.customerCreations()).toHaveLength(customersBefore + 1);
    const links = kapso.setupLinks().slice(linksBefore);
    expect(links).toHaveLength(2);
    const customerIds = links.map(
      (call) => /\/customers\/([^/]+)\/setup_links$/.exec(call.path)?.[1],
    );
    expect(customerIds[0]).toBe(customerIds[1]);
    const setupLink = links[0]!.body as {
      setup_link: { failure_redirect_url: string; success_redirect_url: string };
    };
    expect(setupLink.setup_link.failure_redirect_url).toBe(
      `${panelPublicUrl}/conectar/retorno?status=failure`,
    );
    expect(setupLink.setup_link.success_redirect_url).toBe(
      `${panelPublicUrl}/conectar/retorno?status=success`,
    );
    const accounts = await pool.query<{ id: string; status: string; tenant_id: string }>(
      `SELECT id, status, tenant_id FROM kapso_accounts WHERE tenant_id = $1`,
      [cancelledTenant],
    );
    expect(accounts.rows).toEqual([
      { id: accountId, status: 'in_use', tenant_id: cancelledTenant },
    ]);
  });

  it('alerts the owner when the connected number drops', async () => {
    await seedTenant({
      id: droppedTenant,
      slug: 'jornada-conexao-caida',
      subject: 'auth-team-owner',
      activeSubscription: true,
    });
    const cookie = fakeNeonSessionCookie('auth-team-owner');
    const number: KapsoPhoneNumber = {
      ...journeyNumber,
      phoneNumberId: 'phone-journey-dropped',
      businessAccountId: 'waba-journey-dropped',
      displayPhoneNumber: '+55 13 99700-0184',
    };
    await connectAndCreateNumber({
      tenantId: droppedTenant,
      cookie,
      projectId: 'project-journey-dropped',
      apiKey: 'kapso-dropped-key',
      customerId: 'customer-journey-dropped',
      number,
    });

    const disconnected = await projectEvent({
      projectId: 'project-journey-dropped',
      phoneNumberId: number.phoneNumberId,
      customerId: 'customer-journey-dropped',
      event: 'whatsapp.phone_number.disconnected',
      idempotencyKey: 'disconnected-project-journey-dropped',
      secret: 'project-secret-project-journey-dropped',
      occurredAt: '2026-11-15T13:00:00.000Z',
      disconnection: 'primary_inactivity',
    });
    expect(disconnected.statusCode).toBe(200);
    expect(disconnected.json()).toEqual({ status: 'processed' });

    const alert = await pool.query<{
      kind: string;
      action_url: string;
      emailed_at: Date | null;
      resolved_at: Date | null;
    }>(
      `SELECT kind, action_url, emailed_at, resolved_at FROM operational_alerts
       WHERE tenant_id = $1`,
      [droppedTenant],
    );
    expect(alert.rows).toHaveLength(1);
    expect(alert.rows[0]).toMatchObject({
      kind: 'connection_down',
      action_url: `${panelPublicUrl}/conectar`,
    });
    expect(alert.rows[0]!.emailed_at).not.toBeNull();
    expect(alert.rows[0]!.resolved_at).toBeNull();
    const ownerEmail = alertEmails.find((email) => email.to === 'team-owner@example.test');
    expect(ownerEmail).toBeDefined();
    expect(ownerEmail!.text).toContain(`${panelPublicUrl}/conectar`);
    expect(ownerEmail!.text).not.toContain('Kapso');
    const integration = await pool.query<{ disconnected_at: Date | null }>(
      `SELECT disconnected_at FROM whatsapp_integrations WHERE phone_number_id = $1`,
      [number.phoneNumberId],
    );
    expect(integration.rows[0]!.disconnected_at).not.toBeNull();
  });
});
