import { expect, test, type Page } from '@playwright/test';
test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');
const api = 'http://localhost:3001/api/crm';

test('a lost response reconciles the saved card beyond the first page without another write', async ({
  page,
}) => {
  await openExamples(page);
  const first = page.getByRole('region', { name: 'Etapa Novo contato', exact: true });
  const second = page.getByRole('region', { name: 'Etapa Qualificação', exact: true });
  const card = first.locator('[data-demo="true"]').first();
  const id = await card.getAttribute('data-card-id');
  let writes = 0,
    reads = 0;
  await page.route('**/api/crm/demo-cards/*', async (route) => {
    writes++;
    const saved = await route.fetch();
    expect(saved.status()).toBe(200);
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"error":"response_lost"}',
    });
  });
  await page.route('**/api/crm/board?*', async (route) => {
    reads++;
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json:
        reads === 1
          ? {
              ...body,
              items: [],
              demoItems: [],
              nextCursor: '00000000-0000-4000-8000-000000000001',
            }
          : body,
    });
  });
  const handle = card.getByRole('button', { name: /Mover cartão/ });
  await handle.press('Space');
  await handle.press('ArrowRight');
  await handle.press('Enter');
  await expect(second.locator(`[data-card-id="${id}"]`)).not.toHaveAttribute('aria-busy', 'true');
  await expect(second.locator(`[data-card-id="${id}"]`)).toBeVisible();
  expect(writes).toBe(1);
  expect(reads).toBe(2);
  await page.unrouteAll({ behavior: 'wait' });
  await page.request.delete(api + '/demo-cards');
});

test('another card stays usable while a move saves and survives its rollback', async ({ page }) => {
  await openExamples(page);
  const first = page.getByRole('region', { name: 'Etapa Novo contato', exact: true });
  const second = page.getByRole('region', { name: 'Etapa Qualificação', exact: true });
  const third = page.getByRole('region', { name: 'Etapa Proposta', exact: true });
  const card = first.locator('[data-demo="true"]').first();
  const id = await card.getAttribute('data-card-id');
  const otherId = await second.locator('[data-demo="true"]').first().getAttribute('data-card-id');
  let release: (() => void) | undefined;
  let seen: (() => void) | undefined;
  const started = new Promise<void>((resolve) => {
    seen = resolve;
  });
  await page.route('**/api/crm/demo-cards/*', async (route) => {
    if (
      !route
        .request()
        .url()
        .endsWith('/' + id)
    )
      return route.continue();
    await new Promise<void>((resolve) => {
      release = resolve;
      seen?.();
    });
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: '{"error":"revision_conflict"}',
    });
  });
  try {
    const handle = card.getByRole('button', { name: /Mover cartão/ });
    await handle.press('Space');
    await handle.press('ArrowRight');
    await handle.press('Enter');
    await started;
    await expect(second.locator(`[data-card-id="${id}"]`)).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByRole('combobox', { name: 'Funil', exact: true })).toBeDisabled();
    const other = second
      .locator(`[data-card-id="${otherId}"]`)
      .getByRole('button', { name: /Mover cartão/ });
    await other.press('Space');
    await other.press('ArrowRight');
    await other.press('Enter');
    await expect(third.locator(`[data-card-id="${otherId}"]`)).not.toHaveAttribute(
      'aria-busy',
      'true',
    );
    release?.();
    await expect(first.locator(`[data-card-id="${id}"]`)).toBeVisible();
    await expect(third.locator(`[data-card-id="${otherId}"]`)).toBeVisible();
  } finally {
    release?.();
    await page.unrouteAll({ behavior: 'wait' });
    await page.request.delete(api + '/demo-cards');
  }
});

async function openExamples(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Etapa Novo contato', exact: true })).toBeVisible();
  const meta = await (await page.request.get(api)).json();
  await page.request.delete(api + '/demo-cards');
  expect(
    (
      await page.request.post(api + '/demo-cards', {
        data: { pipelineId: meta.configuration.pipelines[0].id },
      })
    ).status(),
  ).toBe(200);
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.locator('.board [data-demo="true"]')).toHaveCount(5);
}

test('drop changes the column before the server replies and uses no board reload', async ({
  page,
}) => {
  await openExamples(page);
  let release: (() => void) | undefined;
  let seen: (() => void) | undefined;
  const requestSeen = new Promise<void>((resolve) => {
    seen = resolve;
  });
  let reads = 0;
  page.on('request', (r) => {
    if (r.url().includes('/api/crm/board')) reads++;
  });
  await page.route('**/api/crm/demo-cards/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    await new Promise<void>((resolve) => {
      release = resolve;
      seen?.();
    });
    await route.continue();
  });
  try {
    const first = page.getByRole('region', { name: 'Etapa Novo contato', exact: true });
    const second = page.getByRole('region', { name: 'Etapa Qualificação', exact: true });
    const card = first.locator('[data-demo="true"]').first();
    const id = await card.getAttribute('data-card-id');
    const a = await card.locator('.crm-drag-handle').boundingBox(),
      b = await second.boundingBox();
    await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2);
    await page.mouse.down();
    await page.mouse.move(b!.x + b!.width / 2, b!.y + 90, { steps: 12 });
    await expect(page.locator('.crm-drag-overlay')).toBeVisible();
    await expect(second.locator('.crm-drop-slot')).toBeVisible();
    await page.mouse.up();
    await requestSeen;
    await expect(second.locator(`[data-card-id="${id}"]`)).toBeVisible({ timeout: 1000 });
    expect(reads).toBe(0);
    const response = page.waitForResponse(
      (r) => r.url().includes('/api/crm/demo-cards/') && r.request().method() === 'PUT',
    );
    release?.();
    expect((await response).status()).toBe(200);
    await expect(second.locator(`[data-card-id="${id}"]`)).not.toHaveAttribute('aria-busy', 'true');
    expect(reads).toBe(0);
    await page.reload();
    await page.getByRole('link', { name: 'CRM', exact: true }).click();
    await expect(second.locator(`[data-card-id="${id}"]`)).toBeVisible();
  } finally {
    release?.();
    await page.unrouteAll({ behavior: 'wait' });
    await page.request.delete(api + '/demo-cards');
  }
});

test('escape cancels the drag and a rejected write restores only its card', async ({ page }) => {
  await openExamples(page);
  const first = page.getByRole('region', { name: 'Etapa Novo contato', exact: true });
  const second = page.getByRole('region', { name: 'Etapa Qualificação', exact: true });
  const card = first.locator('[data-demo="true"]').first();
  const id = await card.getAttribute('data-card-id');
  const source = await card.locator('.crm-drag-handle').boundingBox();
  const destination = await second.boundingBox();
  let writes = 0;
  await page.route('**/api/crm/demo-cards/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    writes++;
    await route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'revision_conflict' }),
    });
  });
  await page.mouse.move(source!.x + 10, source!.y + 10);
  await page.mouse.down();
  await page.mouse.move(destination!.x + 100, destination!.y + 90, { steps: 8 });
  await expect(page.locator('.crm-drag-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.crm-drag-overlay')).toHaveCount(0);
  expect(writes).toBe(0);
  const handle = card.getByRole('button', { name: /Mover cartão/ });
  await handle.focus();
  await handle.press('Space');
  await handle.press('ArrowRight');
  await handle.press('Enter');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(first.locator(`[data-card-id="${id}"]`)).toBeVisible();
  expect(writes).toBe(1);
  await expect(page.getByRole('button', { name: 'Contatos', exact: true })).toHaveCount(0);
  await expect(page.getByText('Filtros', { exact: true })).toHaveCount(0);
  await page.unrouteAll({ behavior: 'wait' });
  await page.request.delete(api + '/demo-cards');
});
