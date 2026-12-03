import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires the disposable PostgreSQL and the API fixture');

async function signIn(page: Page) {
  // A Pendência do seed abre o aviso de cliente esperando; esta spec olha as telas.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Ver depois' }).click();
  });
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openProfile(page: Page) {
  await page.getByRole('button', { name: 'Perfil da empresa', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
}

async function openTab(page: Page, name: string) {
  await page.getByRole('tab', { name, exact: true }).click();
  await expect(page.getByRole('tab', { name, exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
}

/** Google conectado sem tocar no banco: só o estado que o painel lê. */
async function mockGoogleConnected(page: Page) {
  await page.route('**/api/integrations', (route) =>
    route.fulfill({
      json: {
        googleCalendar: {
          available: true,
          connected: true,
          accountEmail: 'dono.e2e@example.test',
          connectedAt: '2026-11-20T15:30:00Z',
        },
      },
    }),
  );
  await page.route('**/api/integrations/google-calendar/settings', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({
      json: {
        settings: {
          timeZone: 'America/Sao_Paulo',
          pixHoldMinutes: 30,
          weeklyHours: [],
          services: [],
        },
        catalogServices: [],
      },
    });
  });
}

async function mockGoogleDisconnected(page: Page) {
  await page.route('**/api/integrations', (route) =>
    route.fulfill({
      json: {
        googleCalendar: {
          available: true,
          connected: false,
          accountEmail: null,
          connectedAt: null,
        },
      },
    }),
  );
}

async function mockEmptyCatalog(page: Page) {
  await page.route('**/api/settings/assistant/catalog', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({ json: { version: 0, entries: [], history: [], canEdit: true } });
  });
}

test('a dica do Perfil deixa 8 px antes do primeiro rótulo em 1440 e 390 px', async ({ page }) => {
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Dados');

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width < 1000 ? 1600 : 1000 });
    const form = page.locator('form.company-data-form');
    const hint = form.locator('.profile-hint').first();
    const label = form.locator('.ui-field-label').first();
    await expect(hint).toBeVisible();
    const hintBox = (await hint.boundingBox())!;
    const labelBox = (await label.boundingBox())!;
    expect(labelBox.y - (hintBox.y + hintBox.height)).toBeGreaterThanOrEqual(8);
  }
});

test('o integrante atual aparece em Equipe, não como convite pendente', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Equipe');

  const panel = page.getByRole('tabpanel');
  const team = panel.locator('.profile-subsection', {
    has: page.getByRole('heading', { name: 'Equipe', exact: true }),
  });
  await expect(team).toHaveCount(1);
  await expect(team.locator('.team-list')).toContainText('daniel-e2e@example.test');
  await expect(team.locator('.team-list')).toContainText('Proprietário · acesso total');

  const invites = panel.locator('.profile-subsection', { hasText: 'Convites pendentes' });
  await expect(invites).toHaveCount(1);
  // Outras specs do mesmo banco deixam convites pendentes; o critério aqui é
  // só que o integrante atual não apareça entre os convites.
  await expect(
    invites.locator('.pending-invite').filter({ hasText: 'daniel-e2e@example.test' }),
  ).toHaveCount(0);
});

test('as linhas de horário têm a mesma altura em Dados e em Integrações', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await mockGoogleConnected(page);
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Dados');

  const dataRows = page.locator('.company-data-form .business-hours li');
  await expect(dataRows).toHaveCount(7);
  const dataHeight = (await dataRows.first().boundingBox())!.height;

  await openTab(page, 'Integrações');
  const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
  await expect(agenda).toBeVisible();
  const agendaRows = agenda.locator('.agenda-weekday');
  await expect(agendaRows).toHaveCount(7);
  await expect(agendaRows.first()).toContainText('Fechado');
  for (const row of await agendaRows.all()) {
    expect((await row.boundingBox())!.height).toBe(dataHeight);
  }
});

test('"Assinatura" aparece uma vez e "Prazo para o Pix" também', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await mockGoogleConnected(page);
  await signIn(page);
  await openProfile(page);

  await openTab(page, 'Assinatura');
  const subscription = page.getByRole('tabpanel');
  await expect(
    subscription.getByRole('heading', { name: 'Assinatura', exact: true }),
  ).toBeVisible();
  await expect(subscription.getByText('Assinatura', { exact: true })).toHaveCount(1);

  await openTab(page, 'Integrações');
  const integrations = page.getByRole('tabpanel');
  await expect(
    integrations.getByRole('heading', { name: 'Prazo para o Pix', exact: true }),
  ).toBeVisible();
  await expect(integrations.getByText('Prazo para o Pix')).toHaveCount(1);
});

test('Pagamento tem um único botão primário e um único caminho para cadastrar a chave', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Pagamento');

  const panel = page.getByRole('tabpanel');
  const primary = panel.locator('button.ui-button[data-variant="primary"]');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveText('Adicionar chave');
  const box = (await primary.boundingBox())!;
  const form = (await panel.locator('form.profile-form').first().boundingBox())!;
  expect(box.width).toBeLessThan(form.width - 40);

  const empty = panel.getByTestId('ui-empty-state');
  await expect(empty).toBeVisible();
  await expect(empty.getByRole('button')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Cadastrar chave' })).toHaveCount(0);
});

test('o catálogo vazio tem uma única chamada para o primeiro serviço', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await mockEmptyCatalog(page);
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Produtos e serviços');

  const catalog = page.locator('.assistant-catalog');
  await expect(catalog).toContainText('Nenhum serviço ainda');
  const addCalls = catalog.getByRole('button', { name: /Adicionar/ });
  await expect(addCalls).toHaveCount(1);
  await expect(addCalls).toHaveText('Adicionar serviço');
});

test('a integração desconectada usa o mesmo cabeçalho de seção da conectada', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockGoogleDisconnected(page);
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Integrações');

  const disconnected = page.locator('[data-testid="ui-section"][aria-label="Google Agenda"]');
  await expect(disconnected.locator('.ui-section-head h2')).toHaveText('Google Agenda');
  await expect(disconnected.locator('.ui-section-meta')).toHaveText('Desconectado');
  await expect(disconnected.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();

  await page.unroute('**/api/integrations');
  await mockGoogleConnected(page);
  await page.reload();
  await openProfile(page);
  await openTab(page, 'Integrações');

  const connected = page.locator('[data-testid="ui-section"][aria-label="Google Agenda"]');
  await expect(connected.locator('.ui-section-head h2')).toHaveText('Google Agenda');
  await expect(connected.locator('.ui-section-meta')).toHaveText('Conectado');
  expect(await connected.locator('.ui-section-head').count()).toBe(
    await disconnected.locator('.ui-section-head').count(),
  );
  await expect(connected.locator('.ui-section-head > h2')).toHaveCount(1);
});

test('a grade de retenção não deixa célula sozinha em 1440 px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Privacidade');
  // evaluateAll não espera: a grade precisa estar na tela antes da medição.
  await expect(page.locator('.retention-grid > div')).toHaveCount(5);

  const rows = await page
    .locator('.retention-grid > div')
    .evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
  expect(rows.length).toBe(5);
  const perRow = new Map<number, number>();
  for (const top of rows) perRow.set(top, (perRow.get(top) ?? 0) + 1);
  expect(perRow.size).toBeGreaterThan(1);
  for (const count of perRow.values()) expect(count).toBeGreaterThan(1);
});

test('"Conectado" aparece uma vez e o controle fica à esquerda em 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'WhatsApp');

  const tab = page.getByRole('region', { name: 'Conexão do WhatsApp' });
  await expect(tab.getByText('Conectado', { exact: true })).toHaveCount(1);

  const button = tab.getByRole('button', { name: 'Reconectar', exact: true });
  const heading = tab.getByRole('heading', { name: 'Conexão do WhatsApp', exact: true });
  const buttonBox = (await button.boundingBox())!;
  const headingBox = (await heading.boundingBox())!;
  expect(Math.abs(buttonBox.x - headingBox.x)).toBeLessThanOrEqual(1);
  expect(buttonBox.width).toBeLessThan(280);
});

test('a versão publicada usa a data única do painel, sem segundos', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Meu Assistente');

  const published = page.getByRole('region', { name: 'Versão publicada' });
  await expect(published).toContainText(/Versão publicada em \d{2}\/\d{2} às \d{2}:\d{2} por /);
  await expect(published).not.toContainText(/\d{2}:\d{2}:\d{2}/);
  await expect(published).not.toContainText(/\d{2}\/\d{2}\/\d{4},/);
});
