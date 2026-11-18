import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');
test.skip(
  process.env.E2E_BILLING_ENABLED !== '1',
  'pagamento fora do fluxo até a AmploPay voltar (PM-20261116-073803ed)',
);

test.use({ viewport: { width: 360, height: 740 } });

const password = 'segredo-cadastro';
const companyName = 'Padaria Cadastro E2E';
const authUrl = 'http://localhost:4010';
const connectionRoute = '**/api/onboarding/whatsapp/connection';

let pool: Pool;
/** O cadastro público é de uso único no servidor de autenticação do teste. */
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

function currentStage(page: Page) {
  return page.getByRole('list', { name: 'Progresso da configuração' }).locator('[aria-current]');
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

/** The e2e API fixture has no billing client; this spec only runs with billing enabled. */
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

test('a new customer goes from public signup to the AI turned on', async ({ page, context }) => {
  await forceBillingFlow(page);
  accountEmail = `dona-cadastro-${Date.now()}@example.test`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Criar conta' })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Cadastro');
  await page.getByLabel('E-mail').fill(accountEmail);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Criar conta' }).click();

  await confirmSignupEmail(page, accountEmail);
  await expect(page.locator('form input')).toHaveCount(1);
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa' }).dblclick();

  const stages = page
    .getByRole('list', { name: 'Progresso da configuração' })
    .getByRole('listitem');
  await expect(stages).toHaveText([
    '1 Explicar o negócio',
    '2 Testar',
    '3 Assinar e conectar',
    'Ligar a IA',
  ]);
  await expect(currentStage(page)).toHaveText('1 Explicar o negócio');
  await expect(page.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();
  await expectFitsPhone(page);

  const companies = await pool.query<{ id: string; created_by_auth_subject: string }>(
    `SELECT id, created_by_auth_subject FROM tenants WHERE name = $1`,
    [companyName],
  );
  expect(companies.rowCount).toBe(1);
  const tenantId = companies.rows[0]!.id;
  const ownerSubject = companies.rows[0]!.created_by_auth_subject;

  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(page.getByText('Publique o assistente para continuar.')).toBeVisible();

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
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('2 Testar');

  await context.clearCookies();
  await page.goto('/');
  await page.getByLabel('E-mail').fill(accountEmail);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(currentStage(page)).toHaveText('2 Testar');
  await expect(page.getByRole('heading', { name: 'Teste o seu assistente' })).toBeVisible();

  await pool.query(
    `INSERT INTO assistant_simulation_usage (tenant_id, attempts, last_outcome)
     VALUES ($1, 1, 'SUCCESS')`,
    [tenantId],
  );
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('3 Assinar e conectar');
  const walkthrough = page.locator('.setup-walkthrough li');
  await expect(walkthrough).toHaveText([
    /Facebook/,
    /número/,
    /QR code no app/,
    /Não compartilhar conversas/,
    /Concluir/,
  ]);
  await expect(page.getByText('Antes de conectar, ative a assinatura.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Conectar WhatsApp' })).toHaveCount(0);
  await expectFitsPhone(page);

  await pool.query(
    `INSERT INTO billing_subscriptions (
       tenant_id, method, status, plan_id, amount_cents, provider_identifier, current_period_end
     ) VALUES ($1, 'pix', 'active', 'plano-mensal', 9700, $2, now() + interval '20 days')`,
    [tenantId, `provider-e2e-setup-${tenantId}`],
  );
  await page.reload();
  const connect = page.getByRole('button', { name: 'Conectar WhatsApp' });
  await expect(connect).toBeVisible();

  let connectionCalls = 0;
  let connectionAnswer: { status: number; body: object } = {
    status: 503,
    body: { error: 'reserve_empty' },
  };
  await page.route(connectionRoute, async (route) => {
    connectionCalls += 1;
    await route.fulfill({ status: connectionAnswer.status, json: connectionAnswer.body });
  });
  await connect.click();
  await expect(page.getByText('Estamos preparando sua conexão, avisaremos em breve')).toBeVisible();

  connectionAnswer = {
    status: 200,
    body: { url: '/conectar/retorno?status=failure' },
  };
  await connect.click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=failure$/);
  expect(context.pages()).toHaveLength(1);
  await expect(page.getByRole('heading', { name: 'Não conectou, tente de novo' })).toBeVisible();
  await expectNoVendorName(page);
  await expectFitsPhone(page);

  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`e2e-setup-phone-${tenantId}`, tenantId],
  );
  connectionAnswer = {
    status: 200,
    body: { url: '/conectar/retorno?status=success' },
  };
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  expect(connectionCalls).toBe(3);
  await expect(page.getByRole('heading', { name: 'Conectado ✓' })).toBeVisible();
  await expectNoVendorName(page);

  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('Ligar a IA');
  await expect(page).toHaveURL(/\/$/);
  await page.getByRole('button', { name: 'Ligar a IA' }).click();
  await expect(page.getByRole('list', { name: 'Progresso da configuração' })).toHaveCount(0);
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
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-shell')).toBeVisible();

  await pool.query(`UPDATE tenants SET ai_enabled = false, ai_enabled_at = NULL WHERE name = $1`, [
    companyName,
  ]);
  await pool.query(
    `DELETE FROM whatsapp_integrations
     WHERE tenant_id IN (SELECT id FROM tenants WHERE name = $1)`,
    [companyName],
  );
  await page.goto('/conectar/retorno?status=success');
  await expect(page.getByRole('heading', { name: 'Não conectou, tente de novo' })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole('heading', { name: 'Conectado ✓' })).toHaveCount(0);
});
