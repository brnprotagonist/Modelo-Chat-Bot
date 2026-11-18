import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const password = 'segredo-jornada';
const pixCode =
  '00020126580014BR.GOV.BCB.PIX0136pulso-jornada-assinatura-e2e-3545204000053039865802BR';
const onePixelPng =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const apiUrl = 'http://localhost:3001';
const authUrl = 'http://localhost:4010';
const connectionRoute = '**/api/onboarding/whatsapp/connection';
const connectionDownMessage = 'A conexão do WhatsApp caiu. Reconecte para a IA voltar a atender.';

type SubscriptionStatus = 'active' | 'pending';

type Subscription = {
  id: string;
  tenantId: string;
  status: SubscriptionStatus;
  method: 'pix' | 'card';
  planId: string;
  amountCents: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: string | null;
  daysOfGraceLeft: number;
  banner: boolean;
  pix: { code: string; image: string | null } | null;
};

/** AmploPay has no client in the e2e API server, so billing is served here. */
type BillingStub = {
  subscription: Subscription | null;
  pixRequests: number;
  markPaid: () => void;
};

let pool: Pool;
const createdTenantIds: string[] = [];
let sequence = 0;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  if (createdTenantIds.length) {
    // `billing_subscriptions` restricts tenant deletion; everything else cascades.
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = ANY($1)`, [
      createdTenantIds,
    ]);
    await pool.query(`DELETE FROM tenants WHERE id = ANY($1)`, [createdTenantIds]);
  }
  await pool.end();
});

function uniqueEmail(label: string) {
  sequence += 1;
  return `${label}-${Date.now()}-${sequence}@example.test`;
}

function currentStage(page: Page) {
  return page.getByRole('list', { name: 'Progresso da configuração' }).locator('[aria-current]');
}

async function confirmSignupEmail(page: Page, email: string) {
  await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
  const response = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const body = (await response.json()) as { code: string | null };
  if (!body.code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(body.code);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Criar empresa' })).toBeVisible();
}

async function expectNoVendorName(page: Page) {
  expect(await page.locator('body').innerText()).not.toMatch(/kapso/i);
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/**
 * The e2e API fixture mounts no billing client, so it reports billing disabled.
 * These tests run only with E2E_BILLING_ENABLED=1 and exercise the payment flow.
 */
async function forceBillingFlow(page: Page) {
  await page.route('**/api/setup-assistant', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify({ ...body, billingEnabled: true }),
    });
  });
}

async function signUpAndCreateCompany(page: Page, label: string) {
  const email = uniqueEmail(label);
  const companyName = `Jornada ${label} ${Date.now()} ${sequence}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Criar conta' })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Jornada');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Criar conta' }).click();

  await confirmSignupEmail(page, email);
  await expect(page.locator('form input')).toHaveCount(1);
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa' }).click();
  await expect(page.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();
  await expect(currentStage(page)).toHaveText('1 Explicar o negócio');

  const created = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    companyName,
  ]);
  expect(created.rowCount).toBe(1);
  const tenantId = created.rows[0]!.id;
  createdTenantIds.push(tenantId);
  return { email, companyName, tenantId };
}

/**
 * Step 1 through the real Meu Assistente: the setup page mounts the studio, and
 * the draft is saved and published from the "Mais ajustes" panel.
 */
async function publishAssistant(page: Page, assistantName: string) {
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Mais ajustes' });
  await expect(panel).toBeVisible();
  const form = panel.getByRole('form', { name: 'Rascunho do assistente' });
  await form.getByLabel('Nome do assistente').fill(assistantName);
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender o pedido do cliente e encaminhar os valores à equipe.');
  await form
    .getByLabel('Orientações de atendimento (opcional)')
    .fill('Faça uma pergunta por vez e nunca invente preço ou prazo.');
  await form.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');

  const publication = panel.getByRole('region', { name: 'Publicação do perfil' });
  await publication.getByRole('checkbox', { name: /Conferi o rascunho salvo/ }).check();
  await publication.getByRole('button', { name: 'Publicar perfil no WhatsApp' }).click();
  await expect(publication).toContainText(/\d+ publicada para o atendimento/);
  await page.getByRole('button', { name: 'Fechar painel' }).click();
}

/** Step 2 through the real simulator, against the e2e API fixture model. */
async function testAssistantInSimulator(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) <= 980) {
    await page.getByRole('button', { name: 'Simulador', exact: true }).click();
  }
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo' });
  await expect(simulator.getByRole('heading', { name: 'Teste com IA' })).toBeVisible();
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  await input.fill('Oi! Queria entender como vocês atendem.');
  const response = page.waitForResponse('**/api/settings/assistant/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(simulator.getByRole('log', { name: 'Conversa de teste' })).toContainText(
    'Oi! Para começarmos',
  );
  await expect
    .poll(async () => {
      const progress = await (await page.request.get(`${apiUrl}/api/setup-assistant`)).json();
      return progress.facts?.simulatorTested;
    })
    .toBe(true);
}

async function mockBilling(page: Page): Promise<BillingStub> {
  const state: BillingStub = {
    subscription: null,
    pixRequests: 0,
    markPaid() {
      if (!state.subscription) throw new Error('no subscription to pay');
      state.subscription = {
        ...state.subscription,
        status: 'active',
        currentPeriodEnd: '2026-12-15T12:00:00.000Z',
        pix: null,
      };
    },
  };
  await page.route('**/api/billing/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/api/billing/subscription' && request.method() === 'GET') {
      await json(200, { subscription: state.subscription });
      return;
    }
    if (path === '/api/billing/pix-subscription' && request.method() === 'POST') {
      state.pixRequests += 1;
      const pix = { code: pixCode, image: onePixelPng };
      state.subscription = {
        id: 'subscription-journey',
        tenantId: 'journey',
        status: 'pending',
        method: 'pix',
        planId: 'pulso-mensal',
        amountCents: 19_900,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        daysOfGraceLeft: 0,
        banner: false,
        pix,
      };
      await json(201, { subscription: state.subscription, pix });
      return;
    }
    await json(404, { error: 'not_found' });
  });
  return state;
}

async function fillPixCustomer(page: Page) {
  const panel = page.getByRole('region', { name: 'Assinatura' });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Telefone', { exact: true }).fill('11999990000');
  await panel.getByLabel('CPF ou CNPJ', { exact: true }).fill('12345678901');
  return panel;
}

async function insertActiveSubscription(tenantId: string) {
  await pool.query(
    `INSERT INTO billing_subscriptions (
       tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end
     ) VALUES ($1, 'pix', 'active', 'plano-mensal', 19900, $2, now() + interval '20 days')`,
    [tenantId, `journey-${tenantId}`],
  );
}

async function insertConnection(tenantId: string) {
  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`journey-phone-${tenantId}`, tenantId],
  );
}

/** Seeds the durable facts steps 1 and 2 leave behind so a test can start at step 3. */
async function seedSubscribeStage(tenantId: string) {
  const owner = await pool.query<{ created_by_auth_subject: string }>(
    `SELECT created_by_auth_subject FROM tenants WHERE id = $1`,
    [tenantId],
  );
  const subject = owner.rows[0]!.created_by_auth_subject;
  await pool.query(
    `INSERT INTO assistant_profile_versions (
       tenant_id, version, draft_revision, assistant_name, personality, objective_text,
       published_by_auth_subject
     ) VALUES ($1, 1, 1, 'Aurora', 'FRIENDLY_CLOSE', 'Vender pelo WhatsApp', $2)`,
    [tenantId, subject],
  );
  await pool.query(`INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)`, [
    tenantId,
  ]);
  await pool.query(
    `INSERT INTO assistant_simulation_usage (tenant_id, attempts, last_outcome)
     VALUES ($1, 1, 'SUCCESS')`,
    [tenantId],
  );
}

/** Full journey: signup, company, Meu Assistente, simulator, Pix, connect, Ligar a IA. */
async function runHappyPath(page: Page, label: string) {
  await forceBillingFlow(page);
  const { tenantId } = await signUpAndCreateCompany(page, label);
  await expectNoHorizontalOverflow(page);

  await publishAssistant(page, 'Aurora Jornada');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('2 Testar');

  await testAssistantInSimulator(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText(/3 (Assinar e conectar|Conectar o WhatsApp)/);

  const billing = await mockBilling(page);
  await page.reload();
  await expect(currentStage(page)).toHaveText(/3 (Assinar e conectar|Conectar o WhatsApp)/);
  const panel = await fillPixCustomer(page);
  await panel.getByRole('button', { name: 'Gerar Pix' }).click();
  await expect(panel.getByRole('img', { name: 'QR code do Pix da assinatura' })).toBeVisible();
  await expect(panel.getByText('Pagamento pendente')).toBeVisible();
  expect(billing.pixRequests).toBe(1);

  // Simulated AmploPay webhook: the paid cycle is written and the panel reloads.
  billing.markPaid();
  await insertActiveSubscription(tenantId);
  await page.getByRole('button', { name: 'Já paguei, continuar' }).click();
  const connect = page.getByRole('button', { name: 'Conectar WhatsApp' });
  await expect(connect).toBeVisible();

  let connectionCalls = 0;
  await page.route(connectionRoute, async (route) => {
    connectionCalls += 1;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: '/conectar/retorno?status=success' }),
    });
  });
  // Simulated Kapso phone-number webhook: the number is already linked on return.
  await insertConnection(tenantId);
  await connect.click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  expect(connectionCalls).toBe(1);
  await expect(page.getByRole('heading', { name: 'Conectado ✓' })).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  await expectNoVendorName(page);

  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('Ligar a IA');
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('button', { name: 'Ligar a IA' }).click();

  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Progresso da configuração' })).toHaveCount(0);
  const tenant = await pool.query<{ ai_enabled: boolean; ai_enabled_at: Date | null }>(
    `SELECT ai_enabled, ai_enabled_at FROM tenants WHERE id = $1`,
    [tenantId],
  );
  expect(tenant.rows[0]!.ai_enabled).toBe(true);
  expect(tenant.rows[0]!.ai_enabled_at).not.toBeNull();

  // The panel stays open for the owner: the setup is done for good.
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Progresso da configuração' })).toHaveCount(0);
  const progress = await (await page.request.get(`${apiUrl}/api/setup-assistant`)).json();
  expect(progress).toMatchObject({ step: 'done', facts: { aiEnabled: true } });
}

test('a new customer signs up and reaches the AI turned on through the panel', async ({ page }) => {
  test.skip(
    process.env.E2E_BILLING_ENABLED !== '1',
    'pagamento fora do fluxo até a AmploPay voltar (PM-20261116-073803ed)',
  );
  await runHappyPath(page, 'desktop');
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the same journey reaches the AI turned on at 360px', async ({ page }) => {
    test.skip(
      process.env.E2E_BILLING_ENABLED !== '1',
      'pagamento fora do fluxo até a AmploPay voltar (PM-20261116-073803ed)',
    );
    await runHappyPath(page, 'mobile');
  });
});

test('pending payment keeps the Pix panel and never opens the connection', async ({ page }) => {
  test.skip(
    process.env.E2E_BILLING_ENABLED !== '1',
    'pagamento fora do fluxo até a AmploPay voltar (PM-20261116-073803ed)',
  );
  await forceBillingFlow(page);
  const { tenantId } = await signUpAndCreateCompany(page, 'pendente');
  await seedSubscribeStage(tenantId);
  const billing = await mockBilling(page);
  await page.reload();
  await expect(currentStage(page)).toHaveText(/3 (Assinar e conectar|Conectar o WhatsApp)/);

  const panel = await fillPixCustomer(page);
  await panel.getByRole('button', { name: 'Gerar Pix' }).click();
  await expect(panel.getByRole('img', { name: 'QR code do Pix da assinatura' })).toBeVisible();
  await expect(panel.getByText('Pagamento pendente')).toBeVisible();
  expect(billing.pixRequests).toBe(1);

  let connectionCalls = 0;
  await page.route(connectionRoute, async (route) => {
    connectionCalls += 1;
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'reserve_empty' }),
    });
  });
  await page.getByRole('button', { name: 'Já paguei, continuar' }).click();

  await expect(page.getByText('A assinatura ainda não está ativa.')).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page.getByRole('button', { name: 'Conectar WhatsApp' })).toHaveCount(0);
  await expect(currentStage(page)).toHaveText(/3 (Assinar e conectar|Conectar o WhatsApp)/);
  expect(connectionCalls).toBe(0);
});

test('an empty reserve asks the owner to wait instead of opening the connection', async ({
  page,
}) => {
  const { tenantId } = await signUpAndCreateCompany(page, 'reserva');
  await seedSubscribeStage(tenantId);
  await insertActiveSubscription(tenantId);
  await page.reload();
  await expect(currentStage(page)).toHaveText(/3 (Assinar e conectar|Conectar o WhatsApp)/);

  let connectionCalls = 0;
  await page.route(connectionRoute, async (route) => {
    connectionCalls += 1;
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'reserve_empty' }),
    });
  });
  await page.getByRole('button', { name: 'Conectar WhatsApp' }).click();

  await expect(page.getByText('Estamos preparando sua conexão, avisaremos em breve')).toBeVisible();
  expect(connectionCalls).toBe(1);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: 'Conectar WhatsApp' })).toBeVisible();
});

test('a cancelled connection offers a retry that calls the connect route again', async ({
  page,
}) => {
  const { tenantId } = await signUpAndCreateCompany(page, 'cancelada');
  await seedSubscribeStage(tenantId);
  await insertActiveSubscription(tenantId);
  await page.reload();
  await expect(currentStage(page)).toHaveText(/3 (Assinar e conectar|Conectar o WhatsApp)/);

  let connectionCalls = 0;
  await page.route(connectionRoute, async (route) => {
    connectionCalls += 1;
    const url =
      connectionCalls === 1
        ? '/conectar/retorno?status=failure'
        : '/conectar/retorno?status=success';
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url }),
    });
  });
  await page.getByRole('button', { name: 'Conectar WhatsApp' }).click();

  await expect(page).toHaveURL(/\/conectar\/retorno\?status=failure$/);
  await expect(page.getByRole('heading', { name: 'Não conectou, tente de novo' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Conectado ✓' })).toHaveCount(0);
  await expectNoVendorName(page);
  expect(page.context().pages()).toHaveLength(1);
  expect(connectionCalls).toBe(1);

  await insertConnection(tenantId);
  await page.getByRole('button', { name: 'Tentar de novo' }).click();

  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  expect(connectionCalls).toBe(2);
  await expect(page.getByRole('heading', { name: 'Conectado ✓' })).toBeVisible();
});

test('a fallen connection shows the owner banner that opens Perfil da empresa > WhatsApp', async ({
  page,
}) => {
  const { tenantId } = await signUpAndCreateCompany(page, 'caida');
  await pool.query(`UPDATE tenants SET ai_enabled = true, ai_enabled_at = now() WHERE id = $1`, [
    tenantId,
  ]);
  await insertActiveSubscription(tenantId);
  await insertConnection(tenantId);

  await page.route('**/api/alerts', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        alerts: [
          {
            id: 'alert-connection-journey',
            kind: 'connection_down',
            period: '2026-11',
            message: connectionDownMessage,
            actionUrl: 'http://localhost:5173/conectar',
            createdAt: '2026-11-12T12:00:00.000Z',
          },
        ],
      }),
    }),
  );
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();

  const banner = page.locator('[data-alert-kind="connection_down"]');
  await expect(banner).toContainText(connectionDownMessage);
  const reconnect = banner.getByRole('link', { name: 'Reconectar' });
  await expect(reconnect).toHaveAttribute('href', 'http://localhost:5173/conectar');

  await reconnect.click();
  await expect(page).toHaveURL('http://localhost:5173/conectar');
  await expect(page.getByRole('heading', { name: 'Perfil da empresa' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByRole('heading', { name: 'Conexão do WhatsApp' })).toBeVisible();
  await expectNoVendorName(page);
});
