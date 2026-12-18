import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
}

function pane(page: Page, selector: string) {
  return page.locator(selector);
}

test('Conversas vira visão de uma coluna antes de espremer a conversa', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await signIn(page);
  await page.goto('/#conversas');
  await expect(pane(page, '.conv-pane-list')).toBeVisible();
  await expect(pane(page, '.conv-pane-chat')).toBeHidden();
  await expect(pane(page, '.conv-pane-details')).toBeHidden();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await expect(pane(page, '.conv-pane-list')).toBeVisible();
  await expect(pane(page, '.conv-pane-chat')).toBeVisible();
  await expect(pane(page, '.conv-pane-details')).toBeVisible();
  // boundingBox() não espera: um re-render entre a checagem e a medição devolve null.
  await expect
    .poll(async () => (await pane(page, '.conv-pane-chat').boundingBox())?.width ?? 0)
    .toBeGreaterThan(300);
});

test('o cabeçalho dos Produtos não encosta na lista', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.goto('/#perfil/produtos');
  const head = page.locator('.perfil-produtos-head');
  const label = page.locator('.perfil-produtos :is(.service-list, .ui-state-card)');
  await expect(head).toBeVisible();
  await expect(label).toBeVisible();
  const headBox = (await head.boundingBox())!;
  const labelBox = (await label.boundingBox())!;
  expect(headBox.y + headBox.height).toBeLessThanOrEqual(labelBox.y + 0.5);
});

test('falha do catálogo mostra erro com Tentar de novo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.route('**/api/settings/assistant/catalog', (route) =>
    route.fulfill({ status: 500, body: 'boom' }),
  );
  await page.route('**/api/settings/assistant', (route) =>
    new URL(route.request().url()).pathname === '/api/settings/assistant' &&
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, body: 'boom' })
      : route.continue(),
  );
  await page.goto('/#perfil/produtos');
  await expect(page.getByText('Não foi possível carregar o catálogo')).toBeVisible();
  await page.unroute('**/api/settings/assistant/catalog');
  await page.unroute('**/api/settings/assistant');
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(page.getByText('Produtos e serviços da empresa')).toBeVisible();
});

test('falha ao carregar o CRM mostra erro com Tentar de novo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.route('**/api/crm', (route) => route.fulfill({ status: 500, body: 'boom' }));
  await page.goto('/#crm');
  await expect(page.getByText('Não foi possível carregar o CRM')).toBeVisible();
  await page.unroute('**/api/crm');
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(
    page.getByRole('region', { name: 'Quadro de contatos por Etapa', exact: true }),
  ).toBeVisible();
});

test('a conversa com IA no controle não mostra o aviso de pendência humana', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.goto('/#conversas');
  await page.locator('.conv-item').filter({ hasText: 'Métrica Cliente 3' }).click();
  await expect(page.getByTestId('conversation-state-title')).toHaveText('IA atendendo');
  await expect(page.locator('.conv-detail-hint')).toHaveCount(0);
});

test('a Equipe usa singular quando há um único integrante', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.goto('/#perfil/equipe');
  await expect(page.getByText('1 integrante', { exact: true })).toBeVisible();
  await expect(page.getByText('1 integrantes', { exact: true })).toHaveCount(0);
});
