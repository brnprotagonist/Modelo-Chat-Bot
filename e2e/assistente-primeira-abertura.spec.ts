import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const password = 'segredo-primeira-abertura';
const authUrl = 'http://localhost:4010';

let pool: Pool;
let tenantId = '';

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  if (tenantId) {
    await pool.query(`DELETE FROM whatsapp_integrations WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM tenants WHERE id = $1`, [tenantId]);
  }
  await pool.end();
});

/** Empresa do cadastro público, com WhatsApp conectado e nenhum dado do assistente. */
async function signUpConnectedCompany(page: Page) {
  const email = `primeira-abertura-${Date.now()}@example.test`;
  const company = `Primeira Abertura ${Date.now()}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.getByLabel('Seu nome').fill('Dona Abertura');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  const response = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const { code } = (await response.json()) as { code: string };
  await page.getByLabel('Código').fill(code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByLabel('Nome da empresa').fill(company);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();

  const created = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    company,
  ]);
  tenantId = created.rows[0]!.id;
  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`primeira-abertura-${Date.now()}`, tenantId],
  );
  // O reset de uma empresa mantém a auditoria, inclusive os testes antigos da IA.
  await pool.query(
    `INSERT INTO audit_events (tenant_id, actor_auth_subject, action, target_type, target_id)
     SELECT tenant_id, auth_subject, 'ASSISTANT_SIMULATION_SUCCESS', 'tenant', tenant_id
     FROM memberships, generate_series(1, 3) WHERE tenant_id = $1`,
    [tenantId],
  );
}

/** Uma página nova da mesma sessão, com o tour como na primeira visita. */
async function openFresh(context: BrowserContext, path: string) {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1366, height: 700 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // A fixture do e2e responde "tour visto"; `?real=1` pede o estado real.
  await page.route('**/api/tour', (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('real', '1');
    return route.continue({ url: url.toString() });
  });
  await page.goto(path);
  return { page, errors };
}

function heading(page: Page) {
  return page.locator('.ui-page-title', { hasText: 'Meu Assistente' });
}

test('Meu Assistente abre em carga direta para uma empresa sem dados do assistente', async ({
  page,
  context,
}) => {
  await signUpConnectedCompany(page);
  await page.close();

  // `/painel/` é a chegada sem hash: o painel retoma o primeiro passo pendente.
  for (const path of ['/painel/', '/painel/#assistente']) {
    const fresh = await openFresh(context, path);
    await expect(fresh.page).toHaveURL(/\/painel\/#assistente$/);
    await expect(heading(fresh.page)).toBeVisible();
    await expect(fresh.page.locator('.assistant-configurator textarea')).toBeVisible();
    await expect(fresh.page.getByTestId('tour')).toHaveAttribute('data-screen', 'assistente');
    await expect(fresh.page.getByTestId('first-steps-sidebar')).toBeVisible();
    expect(fresh.errors).toEqual([]);
    await fresh.page.close();
  }

  for (const step of ['testar', 'publicar']) {
    const fresh = await openFresh(context, `/painel/#assistente/${step}`);
    await expect(heading(fresh.page)).toBeVisible();
    await expect(fresh.page.getByTestId('tour')).toHaveAttribute(
      'data-screen',
      `assistente/${step}`,
    );
    expect(fresh.errors).toEqual([]);
    await fresh.page.close();
  }

  // Primeiros passos: no desktop a lista fica no menu; o cartão da Hoje é do celular.
  const home = await openFresh(context, '/painel/#hoje');
  await expect(home.page.getByTestId('first-steps-sidebar')).toBeVisible();
  await expect(home.page.getByTestId('first-steps-card')).toBeHidden();
  await home.page.setViewportSize({ width: 390, height: 800 });
  await expect(home.page.getByTestId('first-steps-card')).toBeVisible();
  expect(home.errors).toEqual([]);
});
