import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

/** Tenant semeado pelo e2e (mesmo de platform-admin.spec.ts). */
const seededTenantId = '60606060-6060-4060-8060-606060606060';
const seededCompanyName = 'Robinson & Robinson Tapeçaria';
const failuresRoute = '**/api/platform/whatsapp-connection-failures';
const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

let pool: Pool;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id = $1`, [
    seededTenantId,
  ]);
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id = $1`, [
    seededTenantId,
  ]);
  await pool.end();
});

async function signInOwner(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: seededCompanyName })).toBeVisible();
}

async function signInPlatform(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
}

async function openFailures(page: Page) {
  await page.getByRole('button', { name: 'Conexões com falha' }).click();
  await expect(page.getByRole('heading', { name: 'Conexões com falha' })).toBeVisible();
}

/** Registra a falha pela rota real, como a volta da Kapso faz pelo painel da empresa. */
async function recordFailure(page: Page, params: Record<string, string>) {
  const response = await page.request.post(
    `${apiUrl}/api/onboarding/whatsapp/connection-failures`,
    { data: { params } },
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as { reason: string | null };
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Lista fixa para os estados que dependem da resposta, sem tocar no banco. */
async function mockFailures(page: Page) {
  await page.route(failuresRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        failures: [
          {
            id: 'failure-1',
            tenantId: seededTenantId,
            companyName: 'Empresa Exemplo',
            createdAt: '2026-11-20T18:42:00.000Z',
            reason: 'portfolio_limit',
            params: {
              error_subcode: '1690114',
              error_message: 'x'.repeat(180),
            },
          },
          {
            id: 'failure-2',
            tenantId: seededTenantId,
            companyName: 'Outra Empresa Exemplo',
            createdAt: '2026-11-19T09:05:00.000Z',
            reason: null,
            params: {},
          },
        ],
      }),
    }),
  );
}

test('a falha registrada aparece para o PLATFORM_ADMIN com empresa, data, motivo e parâmetros', async ({
  page,
}) => {
  await signInOwner(page);
  const portfolio = await recordFailure(page, {
    error_subcode: '1690114',
    error_message: 'Você atingiu o limite do número de negócios que pode criar no momento',
  });
  expect(portfolio.reason).toBe('portfolio_limit');
  const registered = await recordFailure(page, {
    error_message: 'This number is already registered on WhatsApp',
  });
  expect(registered.reason).toBe('number_registered');

  await page.context().clearCookies();
  await signInPlatform(page);
  await openFailures(page);

  const rows = page.locator('.platform-failure-item').filter({ hasText: seededCompanyName });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Número ligado a outra API ou provedor');
  await expect(rows.nth(1)).toContainText('Limite de portfólios na Meta');
  for (const row of await rows.all()) {
    await expect(row.locator('time')).toHaveText(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    await expect(row.locator('details')).not.toHaveAttribute('open', '');
  }

  const portfolioRow = rows.nth(1);
  await expect(portfolioRow.getByText('error_subcode: 1690114')).toBeHidden();
  await portfolioRow.getByText('Ver parâmetros').click();
  await expect(portfolioRow.getByText('error_subcode: 1690114')).toBeVisible();
  await expect(
    portfolioRow.getByText(
      'error_message: Você atingiu o limite do número de negócios que pode criar no momento',
    ),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('a empresa não vê "Conexões com falha" e a API recusa a lista', async ({ page }) => {
  await signInOwner(page);

  await expect(page.getByRole('button', { name: 'Conexões com falha' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Conexões com falha' })).toHaveCount(0);
  await expect(page.getByText('Conexões com falha')).toHaveCount(0);

  const denied = await page.request.get(`${apiUrl}/api/platform/whatsapp-connection-failures`);
  expect(denied.status()).toBe(403);
  expect(await denied.json()).toEqual({ error: 'platform_admin_required' });
});

test('estado vazio e erro com "Tentar de novo"', async ({ page }) => {
  let mode: 'empty' | 'error' = 'error';
  await page.route(failuresRoute, (route) => {
    if (mode === 'error') {
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'internal_error' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ failures: [] }),
    });
  });

  await signInPlatform(page);
  await openFailures(page);

  await expect(page.getByRole('alert')).toContainText(
    'Não foi possível carregar as falhas de conexão.',
  );
  await expect(page.getByText('Nenhuma falha de conexão registrada.')).toHaveCount(0);

  mode = 'empty';
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByText('Nenhuma falha de conexão registrada.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('a lista vira cartões em 390 px e tabela em 1440 px, sem rolagem horizontal', async ({
  page,
}) => {
  await mockFailures(page);
  await signInPlatform(page);
  await openFailures(page);

  const items = page.locator('.platform-failure-item');
  await expect(items).toHaveCount(2);
  await page.locator('.platform-failure-item summary').first().click();
  await expect(page.locator('.platform-failure-item details').first()).toHaveAttribute('open', '');

  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.getByRole('heading', { name: 'Conexões com falha' })).toBeVisible();
  await expect(items.first()).toContainText('Empresa Exemplo');
  await expect(items.first()).toContainText('Limite de portfólios na Meta');
  await expect(items.nth(1)).toContainText('Não informado');
  await expect(items.first().locator('td').first()).toHaveCSS('display', 'block');
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(items.first()).toContainText('Empresa Exemplo');
  await expect(items.first().locator('td').first()).toHaveCSS('display', 'table-cell');
  await expect(items.first().getByText('Ver parâmetros')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
