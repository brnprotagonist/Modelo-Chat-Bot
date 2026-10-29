import { expect, test } from '@playwright/test';
test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');
test('CRM persists contacts through the real API on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Seu funil de vendas', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
  const settings = page.locator('section[aria-labelledby="config-title"]');
  await settings
    .locator('summary')
    .filter({ hasText: /^Etiquetas$/ })
    .click();
  await settings.getByRole('button', { name: 'Adicionar etiqueta', exact: true }).click();
  await settings.getByLabel('Nome', { exact: true }).last().fill('Prioritário CRM');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/crm/configuration') && r.request().method() === 'PUT',
  );
  await settings.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await page.getByRole('button', { name: /Novo contato/ }).click();
  await page
    .getByRole('region', { name: 'Contatos', exact: true })
    .getByLabel('Nome', { exact: true })
    .fill('Cliente CRM');
  await page.getByLabel('Telefone', { exact: true }).fill('5511999998831');
  await page.getByRole('button', { name: 'Criar contato', exact: true }).click();
  await page.getByRole('button', { name: /Cliente CRM/ }).click();
  await page.getByLabel('Nome do contato').fill('Cliente CRM atualizado');
  await page.getByRole('button', { name: 'Kanban', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Cliente CRM atualizado');
  await page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true }).check();
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('Kanban persists stage and assignee without changing financial results', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();
  const api = 'http://localhost:3001/api/crm';
  const meta = await (await page.request.get(api)).json();
  const pipeline = crypto.randomUUID(),
    stage = crypto.randomUUID();
  const config = {
    ...meta.configuration,
    pipelines: [
      ...meta.configuration.pipelines,
      {
        id: pipeline,
        name: 'CRM E2E',
        archived: false,
        stages: [{ id: stage, name: 'Em atendimento', archived: false, commercialStage: null }],
      },
    ],
  };
  expect((await page.request.put(api + '/configuration', { data: config })).status()).toBe(200);
  const before = await (await page.request.get(api + '/board?pipelineId=' + pipeline)).json();
  expect(before.items.length).toBeGreaterThan(0);
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('combobox', { name: 'Funil', exact: true }).selectOption(pipeline);
  const card = page.locator('.crm .card').first();
  await card.getByText('Gerenciar cartão', { exact: true }).click();
  const moved = page.waitForResponse(
    (r) => r.url().includes('/api/crm/opportunities/') && r.request().method() === 'PUT',
  );
  await card.getByRole('combobox', { name: 'Etapa', exact: true }).selectOption(stage);
  expect((await moved).status()).toBe(200);
  const lane = page.getByRole('region', { name: 'Etapa Em atendimento', exact: true });
  await expect(lane.locator('.card')).toHaveCount(1);
  await lane.getByText('Gerenciar cartão', { exact: true }).click();
  const assigned = page.waitForResponse(
    (r) => r.url().includes('/api/crm/opportunities/') && r.request().method() === 'PUT',
  );
  await lane
    .getByRole('combobox', { name: 'Responsável', exact: true })
    .selectOption('auth-e2e-owner');
  expect((await assigned).status()).toBe(200);
  const after = await (await page.request.get(api + '/board?pipelineId=' + pipeline)).json();
  for (const original of before.items)
    expect(after.items.find((o: { id: string }) => o.id === original.id).result).toBe(
      original.result,
    );
  await page.getByRole('button', { name: 'Recarregar dados', exact: true }).click();
  await expect(lane.getByRole('combobox', { name: 'Responsável', exact: true })).toHaveValue(
    'auth-e2e-owner',
  );
  await expect(page.getByTestId('crm-summary-assigned')).toHaveText('1');
  await page.getByText('Filtros', { exact: true }).click();
  await page
    .locator('.crm-filter')
    .getByRole('combobox', { name: 'Responsável', exact: true })
    .selectOption('unassigned');
  await expect(page.getByTestId('crm-summary-assigned')).toHaveText('0');
  await page.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
  await expect(page.getByTestId('crm-summary-assigned')).toHaveText('1');
  await page
    .getByRole('searchbox', { name: 'Buscar no funil', exact: true })
    .fill('nao-existe-aqui');
  await expect(page.getByTestId('crm-summary-open')).toHaveText('0');
  await expect(page.locator('.crm .card')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Buscar no funil', exact: true }).fill('');
  await expect(page.getByTestId('crm-summary-assigned')).toHaveText('1');
  await page.getByText('Filtros', { exact: true }).click();
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-c-desktop.png',
      fullPage: true,
    });
  await page.getByRole('link', { name: 'Configurações', exact: true }).click();
  await page.getByRole('combobox', { name: 'Tema do painel', exact: true }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByTestId('crm-summary-assigned')).toHaveText('1');
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-c-dark.png',
      fullPage: true,
      animations: 'disabled',
    });
  await page.setViewportSize({ width: 320, height: 812 });
  await page.getByText('Filtros', { exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByText('Filtros', { exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Funil', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  if (process.env.CRM_EVIDENCE_DIR)
    await page.screenshot({
      path: process.env.CRM_EVIDENCE_DIR + '/crm-c-mobile.png',
      fullPage: true,
    });
});
