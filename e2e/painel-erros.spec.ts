import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { disableTour } from './tour-support.js';

test.beforeEach(async ({ page }) => {
  await disableTour(page);
});

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const settingsEndpoint = '**/api/settings/assistant';
const setupEndpoint = '**/api/setup-assistant';
const authUrl = 'http://localhost:4010';
const password = 'segredo-cadastro-erros';
const companyName = `Painel erros E2E ${Date.now()}`;

let pool: Pool;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  const tenants = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    companyName,
  ]);
  const ids = tenants.rows.map((row) => row.id);
  if (ids.length) {
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = ANY($1)`, [ids]);
    await pool.query(`DELETE FROM tenants WHERE id = ANY($1)`, [ids]);
  }
  await pool.end();
});

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openAssistantForm(page: Page) {
  await page.getByRole('link', { name: 'Assistente' }).click();
  const advanced = page.getByRole('button', { name: 'Mais ajustes', exact: true });
  await expect(advanced).toBeVisible();
  const form = page.getByRole('form', { name: 'Rascunho do assistente' });
  if (!(await form.isVisible())) await advanced.click();
  await expect(form).toBeVisible();
  return form;
}

test('um erro ao salvar mostra a mensagem, mantém o cartão e o texto digitado', async ({
  page,
}) => {
  await signIn(page);
  const form = await openAssistantForm(page);

  let answer: 'error' | 'saved' = 'error';
  await page.route(settingsEndpoint, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    if (answer === 'error') {
      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'assistant_company_configuration_disabled' }),
      });
      return;
    }
    const body = route.request().postDataJSON() as Record<string, unknown>;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        draft: {
          ...body,
          revision: Number(body.revision ?? 0) + 1,
          updatedAt: new Date().toISOString(),
          instructionsText: body.instructionsText ?? '',
          companyConfiguration: body.companyConfiguration ?? null,
        },
      }),
    });
  });

  await form.getByLabel('Nome do assistente').fill('Lia Erros');
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender a necessidade do cliente e coletar os detalhes.');
  await form.getByRole('button', { name: 'Salvar rascunho' }).click();

  await expect(form.getByRole('alert')).toContainText('Não foi possível salvar');
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Nome do assistente')).toHaveValue('Lia Erros');
  await expect(form.getByLabel('Objetivo do assistente')).toHaveValue(
    'Entender a necessidade do cliente e coletar os detalhes.',
  );

  answer = 'saved';
  await form.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');
  await expect(form.getByLabel('Nome do assistente')).toHaveValue('Lia Erros');
  await page.unroute(settingsEndpoint);
});

test('um erro de renderização mostra a ErrorBoundary sem derrubar o menu', async ({ page }) => {
  await signIn(page);
  await page.route(settingsEndpoint, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        enabled: true,
        canEdit: true,
        // `assistantName` numérico faz o cartão lançar ao renderizar.
        draft: {
          assistantName: 42,
          personality: 'FRIENDLY_CLOSE',
          objectiveText: 'Objetivo',
          instructionsText: '',
          revision: 1,
          updatedAt: '2026-11-18T12:00:00.000Z',
        },
      }),
    });
  });

  await page.getByRole('link', { name: 'Assistente' }).click();
  const boundary = page.getByTestId('error-boundary');
  await expect(boundary).toBeVisible();
  await expect(boundary).toContainText('Algo deu errado');
  await expect(boundary.getByRole('button', { name: 'Recarregar esta parte' })).toBeVisible();

  // O menu continua funcionando durante o erro.
  await page.getByRole('link', { name: 'Atendimento' }).click();
  await expect(boundary).toHaveCount(0);
  await expect(page.locator('.standard-page')).toBeVisible();

  // De volta à página com erro, "Recarregar esta parte" renderiza de novo.
  await page.getByRole('link', { name: 'Assistente' }).click();
  await expect(boundary).toBeVisible();
  await page.unroute(settingsEndpoint);
  await boundary.getByRole('button', { name: 'Recarregar esta parte' }).click();
  await expect(page.getByRole('form', { name: 'Rascunho do assistente' })).toHaveCount(0);
  await expect(boundary).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mais ajustes', exact: true })).toBeVisible();
});

test('falha ao carregar o progresso não tira o cliente do tutorial', async ({ page }) => {
  let setupFailures = 0;
  await page.route(setupEndpoint, async (route) => {
    if (route.request().method() !== 'GET' || setupFailures > 0) return route.continue();
    setupFailures += 1;
    await route.abort('failed');
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await page.getByLabel('Seu nome').fill('Dona Erros');
  const email = `dona-erros-${Date.now()}@example.test`;
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Criar conta' }).click();

  await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
  const challenge = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const code = (await challenge.json()) as { code: string | null };
  if (!code.code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(code.code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Criar empresa' })).toBeVisible();
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa' }).click();

  const error = page.getByRole('alert');
  await expect(error).toContainText('Não foi possível carregar o seu progresso');
  expect(setupFailures).toBe(1);
  // Continua no tutorial: o painel normal não abriu.
  await expect(page.locator('.app-shell')).toHaveCount(0);
  await expect(page.getByRole('list', { name: 'Progresso da configuração' })).toHaveCount(0);

  await error.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Progresso da configuração' }).locator('[aria-current]'),
  ).toHaveText('1 Explicar o negócio');

  await page.unroute(setupEndpoint);
});
