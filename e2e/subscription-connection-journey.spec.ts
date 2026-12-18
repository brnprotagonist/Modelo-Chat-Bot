import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { completeMandatoryAssistantQuestions } from './assistant-company.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const password = 'segredo-jornada';
const checkoutUrl = 'https://checkout.example.test/pulso-jornada';
const authUrl = 'http://localhost:4010';
const connectionRoute = '**/api/onboarding/whatsapp/connection';
const connectionDownMessage = 'A conexão do WhatsApp caiu. Reconecte para a IA voltar a atender.';

type Subscription = {
  id: string;
  tenantId: string;
  status: 'pending' | 'active';
  method: 'pix' | 'card' | null;
  planId: string;
  amountCents: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: string | null;
  daysOfGraceLeft: number;
  banner: boolean;
  externalCustomerId: string | null;
};

type BillingStub = {
  subscription: Subscription | null;
  checkoutRequests: number;
  markPaid: () => void;
};

let pool: Pool;
const createdTenantIds: string[] = [];
let sequence = 0;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test.afterAll(async () => {
  if (createdTenantIds.length) {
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

function firstSteps(page: Page) {
  return page.locator('[data-testid^="first-steps"]:visible');
}

function step(page: Page, key: string) {
  return firstSteps(page).locator(`li[data-step="${key}"]`);
}

async function confirmSignupEmail(page: Page, email: string) {
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  const response = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const body = (await response.json()) as { code: string | null };
  if (!body.code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(body.code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
}

async function goHome(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) <= 900) await page.goto('/#hoje');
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

async function forceBillingFlow(page: Page) {
  // O painel lê a capacidade de cobrança em /api/settings, que reflete o
  // ambiente do servidor. O e2e roda com a cobrança desligada e liga as duas
  // respostas para exercitar o caminho de assinatura.
  await page.route('**/api/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      status: response.status(),
      contentType: 'application/json',
      body: JSON.stringify({ ...body, billingEnabled: true }),
    });
  });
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
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Jornada');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await confirmSignupEmail(page, email);
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await goHome(page);
  await expect(firstSteps(page)).toBeVisible();

  const created = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    companyName,
  ]);
  expect(created.rowCount).toBe(1);
  const tenantId = created.rows[0]!.id;
  createdTenantIds.push(tenantId);
  return { email, tenantId };
}

async function saveDraft(page: Page, assistantName: string) {
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Mais ajustes', exact: true });
  await expect(
    panel.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toHaveCount(0);
  const form = panel.getByRole('form', { name: 'Rascunho do assistente', exact: true });
  await form.getByLabel('Nome do assistente').fill(assistantName);
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender o pedido do cliente e encaminhar os valores à equipe.');
  await form
    .getByLabel('Orientações de atendimento (opcional)')
    .fill('Faça uma pergunta por vez e nunca invente preço ou prazo.');
  await form.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');
  await page.getByRole('button', { name: 'Fechar painel', exact: true }).click();
}

async function testAssistant(page: Page) {
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  for (const question of ['Oi! Como vocês atendem?', 'Qual o prazo?', 'Como pago?']) {
    await input.fill(question);
    const response = page.waitForResponse('**/api/settings/assistant/simulations');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    expect((await response).status()).toBe(200);
  }
}

async function publishAssistant(page: Page) {
  await completeMandatoryAssistantQuestions(page);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
  const publication = panel.getByRole('region', { name: 'Publicação do perfil', exact: true });
  await publication.getByRole('checkbox', { name: /^Conferi o rascunho salvo/ }).check();
  await panel.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Publicar esta configuração no WhatsApp agora?', exact: true })
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  // Tutorial contínuo: publicar leva direto ao próximo passo, sem procurar.
  await expect(page).toHaveURL(/#perfil\/(whatsapp|assinatura)/);
  await expect(page.getByRole('dialog', { name: 'Revisar e publicar', exact: true })).toHaveCount(
    0,
  );
}

async function configureAssistant(page: Page) {
  await page.goto('/#assistente');
  await expect(page.locator('.ui-page-title', { hasText: 'Meu Assistente' })).toBeVisible();
  await saveDraft(page, 'Aurora Jornada');
  await testAssistant(page);
  await publishAssistant(page);
  await page.goto('/#hoje');
  await expect(step(page, 'publish')).toHaveAttribute('data-done', 'true');
}

async function mockBilling(page: Page): Promise<BillingStub> {
  const state: BillingStub = {
    subscription: null,
    checkoutRequests: 0,
    markPaid() {
      if (!state.subscription) throw new Error('no subscription to pay');
      state.subscription = {
        ...state.subscription,
        status: 'active',
        method: 'card',
        currentPeriodEnd: '2026-12-15T12:00:00.000Z',
      };
    },
  };
  await page.route('https://checkout.example.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<main><h1>Checkout</h1></main>',
    }),
  );
  await page.route('**/api/billing/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/api/billing/subscription' && request.method() === 'GET') {
      await json(200, {
        subscription: state.subscription,
        cardCheckoutAvailable: true,
        checkoutAvailable: true,
        billingEnabled: true,
      });
      return;
    }
    if (path === '/api/billing/checkout' && request.method() === 'POST') {
      state.checkoutRequests += 1;
      state.subscription = {
        id: 'subscription-journey',
        tenantId: 'journey',
        status: 'pending',
        method: null,
        planId: 'pulso-mensal',
        amountCents: 19_700,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        daysOfGraceLeft: 0,
        banner: false,
        externalCustomerId: 'cus_journey',
      };
      await json(201, { checkoutUrl });
      return;
    }
    await json(404, { error: 'not_found' });
  });
  return state;
}

async function fillSubscribeCustomer(page: Page) {
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(panel).toBeVisible();
  await panel.getByLabel('Nome', { exact: true }).fill('Dona Jornada');
  await panel.getByLabel('E-mail', { exact: true }).fill('dona@jornada.example.test');
  return panel;
}

async function insertActiveSubscription(tenantId: string) {
  await pool.query(
    `INSERT INTO billing_subscriptions (
       tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end
     ) VALUES ($1, 'card', 'active', 'plano-mensal', 19700, $2, now() + interval '20 days')`,
    [tenantId, `journey-${tenantId}`],
  );
}

async function insertConnection(tenantId: string) {
  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`journey-phone-${tenantId}`, tenantId],
  );
}

async function insertFirstConversation(tenantId: string) {
  const contact = await pool.query<{ id: string }>(
    `INSERT INTO contacts (tenant_id, whatsapp_user_id) VALUES ($1, $2) RETURNING id`,
    [tenantId, `5513${Date.now()}`],
  );
  const conversation = await pool.query<{ id: string }>(
    `INSERT INTO conversations (tenant_id, contact_id) VALUES ($1, $2) RETURNING id`,
    [tenantId, contact.rows[0]!.id],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Quero um orçamento', now())`,
    [tenantId, conversation.rows[0]!.id, `wamid.journey.${Date.now()}`],
  );
}

/**
 * No computador a aba fica visível e marca o aria-selected. No celular as abas
 * dão lugar à lista de seções: a seção escolhida abre direto no painel, então a
 * prova de que ela abriu é o conteúdo dela visível.
 */
async function expectProfileSection(page: Page, tabName: string, contentName: string) {
  const tab = page.getByRole('tab', { name: tabName, exact: true }).first();
  if (await tab.isVisible()) {
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  } else {
    await expect(page.getByRole('region', { name: contentName })).toBeVisible();
  }
}

async function runHappyPath(page: Page, label: string) {
  await forceBillingFlow(page);
  const { tenantId } = await signUpAndCreateCompany(page, label);
  await expectNoHorizontalOverflow(page);
  await configureAssistant(page);

  const billing = await mockBilling(page);
  await page.goto('/#perfil/assinatura');
  await expectProfileSection(page, 'Assinatura', 'Assinatura');
  // Com o teste grátis em curso, o checkout fica atrás da ação secundária.
  await page
    .getByRole('region', { name: 'Assinatura', exact: true })
    .getByRole('button', { name: 'Assinar agora', exact: true })
    .click();
  const panel = await fillSubscribeCustomer(page);
  await panel.getByRole('button', { name: 'Assinar', exact: true }).click();
  await page.waitForURL(checkoutUrl);
  await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
  expect(billing.checkoutRequests).toBe(1);

  billing.markPaid();
  await insertActiveSubscription(tenantId);
  await page.goto('/#perfil/assinatura');
  await page.reload();
  await goHome(page);
  await expect(step(page, 'connect')).toHaveAttribute('aria-current', 'step');
  await page.goto('/#perfil/whatsapp');
  await expectProfileSection(page, 'WhatsApp', 'Conexão do WhatsApp');

  await page.route(connectionRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: '/conectar/retorno?status=success' }),
    }),
  );
  // Sem número, o botão é "Conectar o WhatsApp". O número entra no banco só
  // depois do clique: um recarregamento do painel no meio do caminho trocaria
  // o rótulo para "Reconectar" antes de o teste clicar.
  await page.getByRole('button', { name: 'Conectar o WhatsApp', exact: true }).click();
  await insertConnection(tenantId);
  await page
    .getByRole('dialog', { name: 'Antes de conectar', exact: true })
    .getByRole('button', { name: 'Conectar agora', exact: true })
    .click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toBeVisible();
  await expectNoVendorName(page);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  // Tutorial contínuo: "Continuar" leva direto ao próximo passo, Ligar a IA.
  await expect(page).toHaveURL(/\/ligar-ia$/);
  await expect(page.getByRole('heading', { name: 'Ligar a IA', exact: true })).toBeVisible();
  await page.locator('.ai-step').getByRole('button', { name: 'Ligar a IA', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Ligar a IA agora?', exact: true })
    .getByRole('button', { name: 'Ligar a IA', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'IA ligada', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Ver conversas', exact: true }).click();
  await expect(page).toHaveURL(/\/#conversas$/);
  await expect(page.locator('.app-shell')).toBeVisible();
  await goHome(page);
  await expect(step(page, 'enable')).toHaveAttribute('data-done', 'true');

  const tenant = await pool.query<{ ai_enabled: boolean; ai_enabled_at: Date | null }>(
    `SELECT ai_enabled, ai_enabled_at FROM tenants WHERE id = $1`,
    [tenantId],
  );
  expect(tenant.rows[0]!.ai_enabled).toBe(true);
  expect(tenant.rows[0]!.ai_enabled_at).not.toBeNull();

  await insertFirstConversation(tenantId);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(firstSteps(page).getByText('Primeira conversa real!')).toBeVisible();
  await page.reload();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(firstSteps(page)).toHaveCount(0);
  const progress = await (
    await page.request.get('http://localhost:3001/api/setup-assistant')
  ).json();
  expect(progress).toMatchObject({
    step: 'done',
    facts: { aiEnabled: true, firstConversation: true, questionsTested: 3 },
  });
}

test('a new customer signs up and reaches the AI turned on through the panel', async ({ page }) => {
  await runHappyPath(page, 'desktop');
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the same journey reaches the AI turned on at 360px', async ({ page }) => {
    await runHappyPath(page, 'mobile');
  });
});

test('pending payment keeps the pending state and never opens the connection', async ({ page }) => {
  await forceBillingFlow(page);
  const { tenantId } = await signUpAndCreateCompany(page, 'pendente');
  await configureAssistant(page);
  const billing = await mockBilling(page);
  await page.goto('/#perfil/assinatura');
  // Com o teste grátis em curso, o checkout fica atrás da ação secundária.
  await page
    .getByRole('region', { name: 'Assinatura', exact: true })
    .getByRole('button', { name: 'Assinar agora', exact: true })
    .click();
  const panel = await fillSubscribeCustomer(page);
  await panel.getByRole('button', { name: 'Assinar', exact: true }).click();
  await page.waitForURL(checkoutUrl);
  expect(billing.checkoutRequests).toBe(1);

  await page.goto('/#perfil/assinatura');
  await expect(page.getByRole('button', { name: 'Conectar WhatsApp', exact: true })).toHaveCount(0);
  await expect(panel.getByText('Pagamento pendente')).toBeVisible();
  await expect(
    panel.getByText('O pagamento não foi concluído. Tente de novo abaixo.'),
  ).toBeVisible();
  await expect(
    panel.getByRole('img', { name: 'QR code do Pix da assinatura', exact: true }),
  ).toHaveCount(0);

  billing.markPaid();
  await page.reload();
  await expect(panel.getByText('Assinatura ativa')).toBeVisible();
  expect(tenantId).toBeTruthy();
});

test('an empty reserve asks the owner to wait instead of opening the connection', async ({
  page,
}) => {
  const { tenantId } = await signUpAndCreateCompany(page, 'reserva');
  await configureAssistant(page);
  await insertActiveSubscription(tenantId);
  await page.reload();
  await step(page, 'connect').getByRole('link').click();

  let connectionCalls = 0;
  await page.route(connectionRoute, (route) => {
    connectionCalls += 1;
    return route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'reserve_empty' }),
    });
  });
  await page.getByRole('button', { name: 'Conectar o WhatsApp', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Antes de conectar', exact: true })
    .getByRole('button', { name: 'Conectar agora', exact: true })
    .click();
  await expect(
    page.getByText('Estamos preparando sua conexão, avisaremos em breve.'),
  ).toBeVisible();
  expect(connectionCalls).toBe(1);
});

test('a cancelled connection offers a retry that calls the connect route again', async ({
  page,
}) => {
  const { tenantId } = await signUpAndCreateCompany(page, 'cancelada');
  await configureAssistant(page);
  await insertActiveSubscription(tenantId);
  await page.reload();
  await step(page, 'connect').getByRole('link').click();

  let connectionCalls = 0;
  await page.route(connectionRoute, (route) => {
    connectionCalls += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        url:
          connectionCalls === 1
            ? '/conectar/retorno?status=failure'
            : '/conectar/retorno?status=success',
      }),
    });
  });
  await page.getByRole('button', { name: 'Conectar o WhatsApp', exact: true }).click();
  const beforeDialog = page.getByRole('dialog', { name: 'Antes de conectar', exact: true });
  await expect(beforeDialog).toBeVisible();
  await beforeDialog.getByRole('button', { name: 'Conectar agora', exact: true }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=failure$/);
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible();
  await expectNoVendorName(page);
  expect(connectionCalls).toBe(1);

  await insertConnection(tenantId);
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(beforeDialog).toBeVisible();
  await beforeDialog.getByRole('button', { name: 'Conectar agora', exact: true }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  expect(connectionCalls).toBe(2);
  await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toBeVisible();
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
  const reconnect = banner.getByRole('link', { name: 'Reconectar', exact: true });
  await expect(reconnect).toHaveAttribute('href', 'http://localhost:5173/conectar');

  await reconnect.click();
  await expect(page).toHaveURL('http://localhost:5173/conectar');
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    page.getByRole('heading', { name: 'Conexão do WhatsApp', exact: true }),
  ).toBeVisible();
  await expectNoVendorName(page);
});
