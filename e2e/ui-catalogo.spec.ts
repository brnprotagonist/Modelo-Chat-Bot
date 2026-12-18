import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * O catálogo de componentes é só do modo dev (`import.meta.env.DEV` em
 * `app.tsx`). O e2e normal roda contra o build de produção em :5173, então
 * aqui subimos um Vite de desenvolvimento em :5174 para revisar os componentes
 * e conferir, no build de produção, que `#ui` não existe.
 */
const devPort = 5174;
const devUrl = `http://127.0.0.1:${devPort}`;
const evidenceDir = join(process.cwd(), 'docs/engineering/evidence');

let devServer: ChildProcess | null = null;

async function waitForDevServer(url: string, timeoutMs = 90_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // servidor ainda subindo
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`dev server did not start at ${url}`);
}

test.beforeAll(async () => {
  devServer = spawn(
    `pnpm --filter @pulso/web exec vite --host 127.0.0.1 --port ${devPort} --strictPort`,
    { shell: true, stdio: 'ignore' },
  );
  await waitForDevServer(devUrl);
  await mkdir(evidenceDir, { recursive: true });
});

test.afterAll(() => {
  if (!devServer?.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${devServer.pid} /T /F`, { stdio: 'ignore' });
    } else {
      process.kill(-devServer.pid, 'SIGKILL');
    }
  } catch {
    // o processo já saiu
  }
  devServer = null;
});

test('o catálogo não existe no build de produção', async ({ page }) => {
  await page.goto('/#ui');
  await expect(page.getByTestId('ui-catalog')).toHaveCount(0);
  // O painel normal (ou o login) assume o lugar do catálogo.
  await expect(page.getByTestId('ui-catalog')).not.toBeVisible();
  expect(await page.locator('body').innerText()).not.toContain('Catálogo de componentes');
});

test('o catálogo em #ui mostra todos os componentes e não rola na horizontal', async ({ page }) => {
  await page.goto(`${devUrl}/#ui`);
  const catalog = page.getByTestId('ui-catalog');
  await expect(catalog).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Catálogo de componentes', exact: true, level: 1 }),
  ).toBeVisible();

  // Componentes base.
  await expect(catalog.getByTestId('ui-page')).toHaveCount(1);
  await expect(catalog.getByTestId('ui-section').first()).toBeVisible();
  await expect(catalog.getByTestId('ui-list')).toHaveCount(2);
  await expect(catalog.getByTestId('ui-list-row')).toHaveCount(2);
  await expect(catalog.getByTestId('ui-empty-state')).toBeVisible();
  await expect(catalog.getByTestId('ui-error-state')).toBeVisible();
  await expect(catalog.getByTestId('ui-toast')).toHaveCount(1);
  await expect(catalog.getByTestId('ui-skeleton').first()).toBeVisible();
  await expect(catalog.getByTestId('ui-field')).toHaveCount(4);
  await expect(catalog.getByTestId('ui-badge')).toHaveCount(7);
  await expect(catalog.getByTestId('ui-tabs')).toBeVisible();
  await expect(catalog.getByRole('button', { name: 'Tentar de novo', exact: true })).toBeVisible();

  // Erro honesto e vazio que ensina.
  await expect(catalog.getByTestId('ui-error-state')).toContainText('não carregou');
  await expect(catalog.getByText('Nenhuma pendência aberta')).toBeVisible();

  // Abas trocam o painel.
  await catalog.getByRole('tab', { name: 'Teste', exact: true }).click();
  await expect(catalog.getByRole('tab', { name: 'Teste', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(catalog.getByRole('tabpanel')).toContainText('Conversa de teste com a IA.');

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 900 : 1000 });
    await page.goto(`${devUrl}/#ui`);
    await expect(page.getByTestId('ui-catalog')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `rolagem horizontal em ${width}px`).toBeLessThanOrEqual(1);
    await page.screenshot({
      path: join(evidenceDir, `ui-catalogo-${width}.png`),
      fullPage: true,
    });
  }
});
