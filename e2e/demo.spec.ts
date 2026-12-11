import { expect, test, type Page } from '@playwright/test';

/**
 * Demonstração de 60 s (#/demo).
 *
 * A demonstração roda só no navegador: prova que os dez passos terminam em
 * menos de 70 s, que pausar e sair funcionam, que nenhuma leitura ou escrita
 * da API acontece durante as telas de exemplo e que nada rola na horizontal
 * em 1440 e em 390 px.
 */
test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const EVIDENCE = 'docs/engineering/evidence';

async function expectNoHorizontalScroll(page: Page, label: string) {
  const sizes = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(sizes.document, `${label}: rolagem horizontal no documento`).toBeLessThanOrEqual(
    sizes.viewport + 1,
  );
  expect(sizes.body, `${label}: rolagem horizontal no corpo`).toBeLessThanOrEqual(
    sizes.viewport + 1,
  );
}

async function currentStep(page: Page) {
  const value = await page.getByTestId('demo-bar').getAttribute('data-demo-index');
  return Number(value);
}

test('a demonstração percorre os dez passos em menos de 70 s, sem chamar a API', async ({
  page,
}) => {
  test.setTimeout(140_000);
  const calls: string[] = [];
  let recording = false;
  page.on('request', (request) => {
    if (!recording) return;
    const method = request.method();
    const url = request.url();
    if (url.includes('/api/')) calls.push(`${method} ${url}`);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) calls.push(`${method} ${url}`);
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/demo');
  await expect(page.getByTestId('demo-app')).toBeVisible();
  await expect(page.getByTestId('demo-label')).toHaveText('Demonstração');
  await expectNoHorizontalScroll(page, '1440 · Hoje');

  const startedAt = Date.now();
  recording = true;

  // Pausar segura o avanço; continuar retoma a caminhada.
  await page.getByTestId('demo-pause').click();
  await expect(page.getByTestId('demo-pause')).toHaveText('Continuar');
  expect(await currentStep(page)).toBe(0);
  await page.waitForTimeout(1500);
  expect(await currentStep(page), 'pausada, a demonstração não avança').toBe(0);
  await page.screenshot({ path: `${EVIDENCE}/demo-1440.png` });
  await page.getByTestId('demo-pause').click();
  await expect(page.getByTestId('demo-pause')).toHaveText('Pausar');

  for (let step = 1; step < 10; step += 1) {
    await page.waitForFunction(
      (min) => {
        const bar = document.querySelector('[data-testid="demo-bar"]');
        return Number(bar?.getAttribute('data-demo-index') ?? -1) >= min;
      },
      step,
      { timeout: 12_000 },
    );
    if (step === 3) await expectNoHorizontalScroll(page, '1440 · CRM');
  }

  await expect(page.getByTestId('demo-bar')).toHaveAttribute('data-demo-last', 'true');
  await expect(page.getByTestId('demo-caption')).toContainText('sem sair do painel');
  const elapsed = Date.now() - startedAt;
  expect(elapsed, 'a demonstração inteira termina em menos de 70 s').toBeLessThan(70_000);
  await expectNoHorizontalScroll(page, '1440 · Hoje com a venda');
  await expect(page.getByTestId('demo-metric').filter({ hasText: 'Vendas' })).toContainText('1');

  recording = false;
  expect(calls, 'nenhuma chamada à API durante a demonstração').toEqual([]);
});

test('a demonstração cabe em 390 px sem rolagem horizontal', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#/demo');
  await expect(page.getByTestId('demo-app')).toBeVisible();
  await expect(page.getByTestId('demo-label')).toHaveText('Demonstração');
  await expectNoHorizontalScroll(page, '390 · Hoje');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${EVIDENCE}/demo-390.png` });

  // Com o relógio controlado, percorre os dez passos sem esperar os 58 s reais.
  let guard = 0;
  while ((await currentStep(page)) < 9 && guard < 60) {
    await page.clock.runFor(2_000);
    await expectNoHorizontalScroll(page, `390 · passo ${(await currentStep(page)) + 1}`);
    guard += 1;
  }
  expect(await currentStep(page), 'a demonstração chega ao último passo').toBe(9);
  await expect(page.getByTestId('demo-bar')).toHaveAttribute('data-demo-last', 'true');
  await expectNoHorizontalScroll(page, '390 · último passo');
});

test('sair da demonstração devolve a pessoa ao painel de verdade', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/demo');
  await expect(page.getByTestId('demo-app')).toBeVisible();
  await page.getByTestId('demo-exit').click();

  await expect(page.getByTestId('demo-app')).toHaveCount(0);
  await expect(page).toHaveURL(/#hoje/);
  const login = page.getByLabel('E-mail');
  const panel = page.locator('.app-shell');
  await expect(login.or(panel).first()).toBeVisible({ timeout: 15_000 });
});
