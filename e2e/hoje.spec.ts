import { expect, test, type Locator, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

let pool: Pool;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  await pool.end();
});

/**
 * A semente grava as conversas do Funil com `now()` quando o banco é preparado.
 * Numa suíte inteira isso pode acontecer antes da meia-noite de America/Sao_Paulo
 * e o teste executar depois: o corte de "hoje" do app já virou outro dia e as
 * mensagens ficam fora dele. Reancorar no início de cada teste mantém a semente
 * no dia civil que o app usa agora.
 */
test.beforeEach(async () => {
  await pool.query(
    `UPDATE messages
        SET sent_at = now(), received_at = now()
      WHERE external_message_id IN (
        'wamid.e2e.funnel.quote.in',
        'wamid.e2e.funnel.receipt.in',
        'wamid.e2e.funnel.confirm.in'
      )`,
  );
});

async function signIn(page: Page) {
  await page.goto('/#hoje');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toBeVisible();
}

async function todayLoaded(page: Page) {
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

function metric(page: Page, key: string): Locator {
  return page.locator(`[data-testid="today-metric"][data-metric="${key}"]`);
}

function value(page: Page, key: string): Locator {
  return metric(page, key).locator('.today-metric-value');
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

test('Hoje mostra os números do banco e a fila que leva ao card certo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await todayLoaded(page);

  await expect(page.getByRole('heading', { name: 'Hoje', exact: true })).toBeVisible();
  await expect(value(page, 'conversas')).toHaveText('3');
  await expect(value(page, 'vendas')).toHaveText('0');
  await expect(value(page, 'conversao')).toHaveText('0,0%');
  await expect(value(page, 'pendencias')).toHaveText('4');
  // O design junta a resposta da IA e a do dono no cartão "Tempo de resposta".
  await expect(metric(page, 'tempo')).toContainText('Sem dado');
  await expect(page.getByTestId('today-metric')).toHaveCount(5);
  await expectNoOverflow(page);

  const queue = page.getByTestId('today-queue-item');
  await expect(queue).toHaveCount(4);
  await expect(
    page.getByTestId('today-queue-item').filter({ hasText: 'Cliente Funil Orçamento' }),
  ).toBeVisible();
  await expect(
    page.getByTestId('today-queue-item').filter({ hasText: 'Cliente Funil Comprovante' }),
  ).toBeVisible();

  await page.screenshot({
    path: 'docs/engineering/evidence/hoje-1440.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('o filtro de período troca os números sem sair da tela', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await todayLoaded(page);

  const monthResponse = page.waitForResponse(
    (response) => response.url().includes('/api/today?period=30') && response.status() === 200,
  );
  await page.getByRole('button', { name: '30 dias', exact: true }).click();
  const summary = (await (await monthResponse).json()) as { conversations: number; sales: number };
  await expect(page.getByRole('button', { name: '30 dias', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(value(page, 'conversas')).toHaveText(String(summary.conversations));
  await expect(value(page, 'vendas')).toHaveText(String(summary.sales));

  await page.getByRole('button', { name: 'Hoje', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(value(page, 'conversas')).toHaveText('3');
});

test('cada item abre a conversa que o card aponta', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await todayLoaded(page);

  await page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Orçamento aguardando valor' })
    .getByRole('button', { name: /^Definir valor/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Orçamento');

  await page.goto('/#hoje');
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Pagamento para confirmar' })
    .filter({ hasText: 'Cliente Funil Compra' })
    .getByRole('button', { name: /^Confirmar pagamento/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Compra');
});

test('Hoje não rola para o lado a 320 e 1280 px', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await todayLoaded(page);
    await expectNoOverflow(page);
  }
});

test('Hoje funciona no celular a 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await todayLoaded(page);

  await expect(page.getByTestId('today-metric')).toHaveCount(5);
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);
  for (const button of await page.getByTestId('today-queue-item').getByRole('button').all()) {
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  await expectNoOverflow(page);

  await page.screenshot({
    path: 'docs/engineering/evidence/hoje-390.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('a fila abre a conversa no celular a 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await todayLoaded(page);

  await page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Orçamento aguardando valor' })
    .getByRole('button', { name: /^Definir valor/ })
    .click();

  const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
  await expect(chat).toBeVisible();
  await expect(chat).toContainText('Cliente Funil Orçamento');
  await expect(page.getByLabel('Lista de conversas')).toBeHidden();
  await expectNoOverflow(page);
});

test('mostra o esqueleto com as dimensões reais enquanto carrega', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/today?*', async (route) => {
    await held;
    await route.fulfill({
      json: {
        conversations: 3,
        sales: 0,
        conversionRate: 0,
        aiResponseSeconds: null,
        humanResponseSeconds: null,
        openPendencies: 4,
      },
    });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.getByTestId('ui-skeleton').first()).toBeVisible();
  await expect(page.getByTestId('today-metric').first().locator('.ui-skeleton')).toHaveCount(3);
  release();
  await expect(value(page, 'conversas')).toHaveText('3');
  await page.unroute('**/api/today?*');
});

test('erro nas métricas mostra "Tentar de novo" e recupera no clique', async ({ page }) => {
  let fail = true;
  await page.route('**/api/today?*', async (route) => {
    if (fail) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"test"}',
      });
      return;
    }
    await route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await todayLoaded(page);
  await expect(page.getByText('Não foi possível carregar as métricas')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tentar de novo', exact: true })).toBeVisible();

  fail = false;
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(value(page, 'conversas')).toHaveText('3');
  await page.unroute('**/api/today?*');
});

test('vazio que ensina quando o tenant ainda não tem conversa', async ({ page }) => {
  await page.route('**/api/today?*', (route) =>
    route.fulfill({
      json: {
        conversations: 0,
        sales: 0,
        conversionRate: null,
        aiResponseSeconds: null,
        humanResponseSeconds: null,
        openPendencies: 0,
      },
    }),
  );
  await page.route('**/api/action-center', (route) =>
    route.fulfill({
      json: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: { count: 0, items: [] },
        hotLeadsWithoutNextStep: { count: 0, items: [] },
        confirmedValueCents: 0,
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await todayLoaded(page);

  await expect(page.getByText('Ainda sem conversas')).toBeVisible();
  await expect(page.getByText('Quando a IA responder ao primeiro cliente')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Abrir conversas', exact: true }).first(),
  ).toBeVisible();
  await page.unroute('**/api/today?*');
  await page.unroute('**/api/action-center');
});
