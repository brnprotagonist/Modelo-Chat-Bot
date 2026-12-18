import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const authSubject = 'auth-e2e-owner';
const evidence = 'docs/engineering/evidence';
const emptyActionCenter = {
  quotesAwaitingValue: { count: 0, items: [] },
  paymentsAwaitingVerification: { count: 0, items: [] },
  humanAttention: { count: 0, items: [] },
  hotLeadsWithoutNextStep: { count: 0, items: [] },
  confirmedValueCents: 0,
};

let pool: Pool;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.beforeEach(async ({ page }) => {
  // A fixture do e2e responde "visto" para todas as telas. `?real=1` pede o
  // estado real, que é o que este spec precisa para ver o tour.
  await page.route('**/api/tour', (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('real', '1');
    return route.continue({ url: url.toString() });
  });
  await pool.query('DELETE FROM tour_views WHERE tenant_id = $1 AND auth_subject = $2', [
    tenantId,
    authSubject,
  ]);
});

test.afterAll(async () => {
  await pool.query('DELETE FROM tour_views WHERE tenant_id = $1 AND auth_subject = $2', [
    tenantId,
    authSubject,
  ]);
  await pool.end();
});

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

function tour(page: Page) {
  return page.getByTestId('tour');
}

async function seenOnReload(page: Page) {
  const response = page.waitForResponse(
    (candidate) =>
      new URL(candidate.url()).pathname === '/api/tour' && candidate.request().method() === 'GET',
  );
  await page.reload();
  return (await (await response).json()) as { seen: string[] };
}

test('primeira visita, teclado, pular com gravação e rever o tour', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  const dialog = tour(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('data-screen', 'conversas');
  await expect(dialog).toContainText('1 de 3');
  await expect(dialog).toContainText('Três painéis');

  await expect
    .poll(() => page.evaluate(() => document.activeElement?.className))
    .toBe('tour-balloon');
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Próximo', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Pular', exact: true })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  let seen = await seenOnReload(page);
  expect(seen.seen).not.toContain('conversas');
  await expect(tour(page)).toBeVisible();

  const marked = page.waitForResponse(
    (candidate) =>
      candidate.url().endsWith('/api/tour/conversas') && candidate.request().method() === 'POST',
  );
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  expect((await marked).status()).toBe(200);
  await expect(tour(page)).toBeHidden();
  seen = await seenOnReload(page);
  expect(seen.seen).toContain('conversas');
  await page.waitForTimeout(400);
  await expect(tour(page)).toHaveCount(0);

  await page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Hoje', exact: true })
    .click();
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toContainText('1 de 3');
  await expect(tour(page)).toContainText('Escolha o período');
  await page.screenshot({ path: `${evidence}/tour-1440.png` });

  await tour(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(tour(page)).toContainText('Os números do período');
  await tour(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(tour(page)).toContainText('O que precisa de você');
  await tour(page).getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.getByRole('button', { name: 'Conta de Daniel Prado', exact: true }).click();
  const deleted = page.waitForResponse(
    (candidate) =>
      candidate.url().endsWith('/api/tour/hoje') && candidate.request().method() === 'DELETE',
  );
  await page.getByRole('menuitem', { name: 'Rever o tour', exact: true }).click();
  expect((await deleted).status()).toBe(200);
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toContainText('Escolha o período');
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
});

test('o balão cabe na tela de 390 px e mostra só destaques visíveis', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toContainText('1 de 2');
  const box = await tour(page).locator('.tour-balloon').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);

  await page.screenshot({ path: `${evidence}/tour-390.png` });

  await tour(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(tour(page)).toContainText('2 de 2');
  await expect(tour(page)).toContainText('Filtre e busque');
  await page.keyboard.press('Escape');
  await expect(tour(page)).toBeHidden();
});

test('movimento reduzido desliga a animação do balão', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await expect(tour(page)).toBeVisible();

  expect(
    await tour(page)
      .locator('.tour-balloon')
      .evaluate((element) => getComputedStyle(element).animationName),
  ).toBe('none');
  expect(
    await tour(page)
      .locator('.tour-spotlight')
      .evaluate((element) => getComputedStyle(element).transitionDuration),
  ).toBe('0s');
});

test('Etapa 2: Testar tem tour próprio ao abrir pela sub-rota', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.goto('/#assistente/testar');
  await expect(page.getByRole('button', { name: 'Etapa 2: Testar', exact: true })).toHaveAttribute(
    'aria-current',
    'step',
  );
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'assistente/testar');
  await expect(tour(page)).toContainText('Teste como cliente');

  const marked = page.waitForResponse(
    (candidate) =>
      candidate.url().endsWith('/api/tour/assistente/testar') &&
      candidate.request().method() === 'POST',
  );
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  expect((await marked).status()).toBe(200);
  const seen = await seenOnReload(page);
  expect(seen.seen).toContain('assistente/testar');
  expect(seen.seen).not.toContain('assistente');
});

test('Etapa 3: Publicar tem tour próprio ao abrir pela sub-rota', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.goto('/#assistente/publicar');
  await expect(
    page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }),
  ).toHaveAttribute('aria-current', 'step');
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'assistente/publicar');
  await expect(tour(page)).toContainText('Confira a versão');

  const marked = page.waitForResponse(
    (candidate) =>
      candidate.url().endsWith('/api/tour/assistente/publicar') &&
      candidate.request().method() === 'POST',
  );
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  expect((await marked).status()).toBe(200);
  const seen = await seenOnReload(page);
  expect(seen.seen).toContain('assistente/publicar');
});

test('aba WhatsApp do Perfil tem tour próprio ancorado nela', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.goto('/#perfil/whatsapp');
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'perfil/whatsapp');
  await expect(tour(page)).toContainText('WhatsApp da empresa');
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();
});

test('sidebar de #crm para Hoje abre o tour da Hoje e rever mira a Hoje', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.goto('/#crm');
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'crm');
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Hoje', exact: true })
    .click();
  await expect(page).toHaveURL(/#hoje$/);
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'hoje');
  await expect(tour(page)).toContainText('Escolha o período');
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.getByRole('button', { name: 'Conta de Daniel Prado', exact: true }).click();
  const deleted = page.waitForResponse(
    (candidate) =>
      candidate.url().endsWith('/api/tour/hoje') && candidate.request().method() === 'DELETE',
  );
  await page.getByRole('menuitem', { name: 'Rever o tour', exact: true }).click();
  expect((await deleted).status()).toBe(200);
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'hoje');
});

test('sidebar de #assistente/testar para Meu Assistente volta à Etapa 1 com tour próprio', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page.goto('/#assistente/testar');
  await expect(page.getByRole('button', { name: 'Etapa 2: Testar', exact: true })).toHaveAttribute(
    'aria-current',
    'step',
  );
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'assistente/testar');
  await tour(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(tour(page)).toBeHidden();

  await page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Meu Assistente', exact: true })
    .click();
  await expect(page).toHaveURL(/#assistente$/);
  await expect(
    page.getByRole('button', { name: 'Etapa 1: Conversar', exact: true }),
  ).toHaveAttribute('aria-current', 'step');
  await expect(tour(page)).toBeVisible();
  await expect(tour(page)).toHaveAttribute('data-screen', 'assistente');
  await expect(tour(page)).toContainText('Três passos');
});

test('estados vazios ensinam e oferecem a próxima ação', async ({ page }) => {
  await page.unroute('**/api/tour');
  await page.route('**/api/conversations', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/action-center', (route) => route.fulfill({ json: emptyActionCenter }));
  await page.route('**/api/crm/board*', (route) => route.fulfill({ json: { columns: [] } }));
  await page.route('**/api/settings/assistant', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: { enabled: false, canEdit: false, draft: null } })
      : route.continue(),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  await expect(page.getByText('Ainda sem conversas')).toBeVisible();
  await expect(
    page.getByText('Quando um cliente mandar mensagem, a conversa aparece aqui'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Testar', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByText('Nenhum contato no funil ainda')).toBeVisible();
  await expect(page.getByText('A IA move a Etapa sozinha')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver contatos', exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
  await expect(page.getByText('Assistente indisponível')).toBeVisible();
  await expect(page.getByText('O assistente ainda não está disponível')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Tentar de novo', exact: true })).toBeVisible();
});
