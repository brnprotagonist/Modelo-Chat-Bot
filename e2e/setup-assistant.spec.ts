import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { completeMandatoryAssistantQuestions } from './assistant-company.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');
test.skip(
  process.env.E2E_BILLING_ENABLED !== '1',
  'cobrança desligada: o teste grátis segue sem pagamento (PM-20261116-073803ed)',
);

test.use({ viewport: { width: 360, height: 740 } });

const password = 'segredo-cadastro';
const authUrl = 'http://localhost:4010';
const connectionRoute = '**/api/onboarding/whatsapp/connection';

let pool: Pool;
let accountEmail = '';

async function removeSignupCompanies() {
  const own = `(SELECT id FROM tenants WHERE created_by_auth_subject LIKE 'auth-signup-%')`;
  await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id IN ${own}`);
  await pool.query(`DELETE FROM whatsapp_integrations WHERE tenant_id IN ${own}`);
  await pool.query(`DELETE FROM tenants WHERE created_by_auth_subject LIKE 'auth-signup-%'`);
}

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await removeSignupCompanies();
});

test.afterAll(async () => {
  await removeSignupCompanies();
  await pool.end();
});

function firstSteps(page: Page) {
  return page.locator('[data-testid^="first-steps"]:visible');
}

function step(page: Page, key: string) {
  return firstSteps(page).locator(`li[data-step="${key}"]`);
}

async function goHome(page: Page) {
  await page.goto('/#hoje');
}

async function expectFitsPhone(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectNoVendorName(page: Page) {
  expect(await page.locator('body').innerText()).not.toMatch(/kapso/i);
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

async function saveTestPublish(page: Page) {
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  let panel = page.getByRole('dialog', { name: 'Mais ajustes', exact: true });
  await expect(
    panel.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toHaveCount(0);
  const form = panel.getByRole('form', { name: 'Rascunho do assistente', exact: true });
  await form.getByLabel('Nome do assistente').fill('Aurora Cadastro');
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender o pedido e encaminhar os valores à equipe.');
  await form
    .getByLabel('Orientações de atendimento (opcional)')
    .fill('Faça uma pergunta por vez e nunca invente preço.');
  await form.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');
  await page.getByRole('button', { name: 'Fechar painel', exact: true }).click();

  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  for (const question of ['Oi!', 'Qual o prazo?', 'Como pago?']) {
    await input.fill(question);
    const response = page.waitForResponse('**/api/settings/assistant/simulations');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    expect((await response).status()).toBe(200);
  }

  await completeMandatoryAssistantQuestions(page);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  panel = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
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

test('a new customer goes from public signup to the AI turned on', async ({ page, context }) => {
  accountEmail = `dona-cadastro-${Date.now()}@example.test`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Cadastro');
  await page.getByLabel('E-mail').fill(accountEmail);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await confirmSignupEmail(page, accountEmail);
  await page.getByLabel('Nome da empresa').fill('Padaria Cadastro E2E');
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).dblclick();

  await expect(page.locator('.app-shell')).toBeVisible();
  await goHome(page);
  await expect(firstSteps(page)).toBeVisible();
  await expect(step(page, 'explain')).toHaveAttribute('aria-current', 'step');
  await expectFitsPhone(page);

  const companies = await pool.query<{ id: string }>(
    `SELECT id FROM tenants WHERE name = 'Padaria Cadastro E2E'`,
  );
  expect(companies.rowCount).toBe(1);
  const tenantId = companies.rows[0]!.id;

  // Erro de rede mostra erro e não pula o tutorial.
  await page.route('**/api/setup-assistant', (route) => route.abort('failed'));
  await page.reload();
  await goHome(page);
  await expect(firstSteps(page).getByRole('alert')).toContainText(
    'Não foi possível carregar os seus Primeiros passos.',
  );
  await page.unroute('**/api/setup-assistant');
  await firstSteps(page).getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(step(page, 'explain')).toBeVisible();

  await step(page, 'explain').getByRole('link').click();
  await expect(page.locator('.ui-page-title', { hasText: 'Meu Assistente' })).toBeVisible();
  await saveTestPublish(page);

  await page.goto('/#hoje');
  await expect(step(page, 'publish')).toHaveAttribute('data-done', 'true');
  await expectFitsPhone(page);

  await page.goto('/#perfil/assinatura');
  const subscription = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(subscription).toBeVisible();
  // Com a cobrança ligada, o teste grátis continua sendo o conteúdo principal:
  // assinar é uma ação secundária até o teste vencer.
  await expect(subscription.getByTestId('trial-status')).toContainText(
    'Seu teste grátis de 7 dias começa quando você ligar a IA.',
  );
  await expect(
    subscription.getByRole('button', { name: 'Assinar agora', exact: true }),
  ).toBeVisible();
  await expect(subscription.getByRole('button', { name: 'Assinar', exact: true })).toHaveCount(0);
  await pool.query(
    `INSERT INTO billing_subscriptions (
       tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end
     ) VALUES ($1, 'pix', 'active', 'plano-mensal', 19900, $2, now() + interval '20 days')`,
    [tenantId, `setup-e2e-${tenantId}`],
  );
  await page.reload();
  await goHome(page);
  await expect(step(page, 'connect')).toHaveAttribute('aria-current', 'step');
  // Com assinatura em dia, conectar o WhatsApp não pede pagamento.
  await expect(step(page, 'connect')).toContainText('Conectar o WhatsApp');
  await page.goto('/#perfil/whatsapp');
  await expect(page.getByRole('tabpanel')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Conexão do WhatsApp', exact: true }),
  ).toBeVisible();

  let connectionCalls = 0;
  let connectionAnswer: { status: number; body: object } = {
    status: 503,
    body: { error: 'reserve_empty' },
  };
  await page.route(connectionRoute, (route) => {
    connectionCalls += 1;
    return route.fulfill({
      status: connectionAnswer.status,
      contentType: 'application/json',
      body: JSON.stringify(connectionAnswer.body),
    });
  });
  await page.getByRole('button', { name: 'Conectar o WhatsApp', exact: true }).click();
  const beforeDialog = page.getByRole('dialog', { name: 'Antes de conectar', exact: true });
  await expect(beforeDialog).toBeVisible();
  await beforeDialog.getByRole('button', { name: 'Conectar agora', exact: true }).click();
  await expect(
    page.getByText('Estamos preparando sua conexão, avisaremos em breve.'),
  ).toBeVisible();

  connectionAnswer = { status: 200, body: { url: '/conectar/retorno?status=failure' } };
  await page.getByRole('button', { name: 'Conectar o WhatsApp', exact: true }).click();
  await expect(beforeDialog).toBeVisible();
  await beforeDialog.getByRole('button', { name: 'Conectar agora', exact: true }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=failure$/);
  expect(context.pages()).toHaveLength(1);
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible();
  await expectNoVendorName(page);
  await expectFitsPhone(page);

  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`e2e-setup-phone-${tenantId}`, tenantId],
  );
  connectionAnswer = { status: 200, body: { url: '/conectar/retorno?status=success' } };
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(beforeDialog).toBeVisible();
  await beforeDialog.getByRole('button', { name: 'Conectar agora', exact: true }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  expect(connectionCalls).toBe(3);
  await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  // Tutorial contínuo: "Continuar" leva direto ao próximo passo, Ligar a IA.
  await expect(page).toHaveURL(/\/ligar-ia$/);
  await goHome(page);
  await expect(step(page, 'connect')).toHaveAttribute('data-done', 'true');
  await expect(step(page, 'enable')).toHaveAttribute('aria-current', 'step');
  await page.goto('/ligar-ia');
  await expect(page.locator('.app-shell')).toBeVisible();
  // O teste grátis começa ao ligar a IA, com a cobrança ligada ou desligada.
  await expect(page.getByText('Ao ligar a IA, começa seu teste grátis de 7 dias.')).toBeVisible();
  await page.locator('.ai-step').getByRole('button', { name: 'Ligar a IA', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Ligar a IA agora?', exact: true })
    .getByRole('button', { name: 'Ligar a IA', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'IA ligada', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Ver conversas', exact: true }).click();
  await expect(page).toHaveURL(/\/#conversas$/);
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('.app-shell')).toBeVisible();

  const tenant = await pool.query<{ ai_enabled: boolean; ai_enabled_at: Date | null }>(
    `SELECT ai_enabled, ai_enabled_at FROM tenants WHERE id = $1`,
    [tenantId],
  );
  expect(tenant.rows[0]!.ai_enabled).toBe(true);
  expect(tenant.rows[0]!.ai_enabled_at).not.toBeNull();
});

test('a return that says success is not trusted until the backend confirms', async ({ page }) => {
  test.skip(accountEmail === '', 'requires the account created by the previous test');
  await page.goto('/');
  await page.getByLabel('E-mail').fill(accountEmail);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();

  await pool.query(`UPDATE tenants SET ai_enabled = false, ai_enabled_at = NULL WHERE name = $1`, [
    'Padaria Cadastro E2E',
  ]);
  await pool.query(
    `DELETE FROM whatsapp_integrations
     WHERE tenant_id IN (SELECT id FROM tenants WHERE name = $1)`,
    ['Padaria Cadastro E2E'],
  );
  await page.goto('/conectar/retorno?status=success');
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toHaveCount(0);
});
