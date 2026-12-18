import { expect, test, type Page } from '@playwright/test';
import { openProfile } from './helpers/perfil.js';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires the disposable PostgreSQL and the API fixture');

async function signIn(page: Page) {
  // A Pendência do seed abre o aviso de cliente esperando; esta spec olha as telas.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
  });
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

/** Painel do Perfil; as sub-abas de Integrações têm tabpanel próprio aninhado. */
function profilePanel(page: Page) {
  return page.locator('#perfil-panel');
}

async function openTab(page: Page, name: string) {
  await page.getByRole('tab', { name }).click();
  await expect(profilePanel(page)).toBeVisible();
}

/** As configurações da agenda moram nas sub-abas Horários e Serviços com horário. */
async function openSubtab(page: Page, name: string) {
  const tab = page
    .getByRole('tablist', { name: 'Integrações', exact: true })
    .getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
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
    // A dica e o primeiro conteúdo são do mesmo bloco: o primeiro bloco que ainda tem dica.
    const block = page
      .locator('form.company-data-form .perfil-block')
      .filter({ has: page.locator('.perfil-block-head p') })
      .first();
    const hint = block.locator('.perfil-block-head p').first();
    const label = block.locator('.perfil-block-head + *').first();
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

  const panel = profilePanel(page);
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

  const dataRows = page.locator('.company-data-form .hours-row');
  await expect(dataRows).toHaveCount(7);
  const dataHeight = (await dataRows.first().boundingBox())!.height;

  await openTab(page, 'Integrações');
  // A agenda fica na sub-aba Horários; na sub-aba Google ela segue escondida.
  await openSubtab(page, 'Horários');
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
  const subscription = profilePanel(page);
  const heading = subscription.locator('.subscription-head h2');
  await expect(heading).toHaveText('Assinatura');
  await expect(heading).toHaveCount(1);

  await openTab(page, 'Integrações');
  // "Prazo para o Pix" mora na sub-aba Serviços com horário.
  await openSubtab(page, 'Serviços com horário');
  const integrations = profilePanel(page);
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

  const panel = profilePanel(page);
  const primary = panel.locator('button.ui-button[data-variant="primary"]');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveText('Adicionar chave');
  const box = (await primary.boundingBox())!;
  const form = (await panel.locator('form.profile-form').first().boundingBox())!;
  expect(box.width).toBeLessThan(form.width - 40);

  const empty = panel.getByTestId('ui-empty-state');
  await expect(empty).toBeVisible();
  await expect(empty.getByRole('button')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Cadastrar chave', exact: true })).toHaveCount(0);
});

test('Produtos e serviços vazio só mostra leitura e leva ao Meu Assistente', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await mockEmptyCatalog(page);
  await page.route('**/api/settings/assistant', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({
      json: {
        enabled: true,
        draft: null,
        publishedProfile: { companyConfiguration: { catalogEntries: [] } },
        publishedVersion: 1,
      },
    });
  });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Produtos e serviços');

  const panel = profilePanel(page);
  await expect(panel).toContainText('A IA ainda não tem produtos ou serviços publicados.');
  await expect(panel).toContainText(
    'Para adicionar ou mudar produtos e serviços, use o Meu Assistente.',
  );
  await expect(
    panel.getByRole('button', { name: /^(Adicionar|Editar|Remover|Publicar)/ }),
  ).toHaveCount(0);
  await panel.getByRole('link', { name: 'Abrir Meu Assistente', exact: true }).click();
  await expect(page).toHaveURL(/#assistente$/);
});

test('Produtos e serviços mostra só o publicado, sem item de rascunho', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  const item = (name: string) => ({
    kind: 'SERVICE',
    name,
    priceCents: 15000,
    chargedBy: 'por unidade',
  });
  await page.route('**/api/settings/assistant/catalog', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({ json: { version: 2, entries: [item('Serviço avulso antigo')] } });
  });
  await page.route('**/api/settings/assistant', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({
      json: {
        enabled: true,
        draft: {
          companyConfiguration: { catalogEntries: [item('Serviço só no rascunho')] },
        },
        publishedProfile: {
          companyConfiguration: { catalogEntries: [item('Serviço publicado')] },
        },
        publishedVersion: 3,
      },
    });
  });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Produtos e serviços');

  const panel = profilePanel(page);
  const list = panel.getByRole('list', { name: 'Serviços do catálogo', exact: true });
  await expect(list.getByRole('listitem').filter({ hasText: 'Serviço publicado' })).toContainText(
    '150,00',
  );
  await expect(panel).not.toContainText('Serviço só no rascunho');
  await expect(panel).not.toContainText('Serviço avulso antigo');
  await expect(
    panel.getByRole('button', { name: /^(Adicionar|Editar|Remover|Publicar)/ }),
  ).toHaveCount(0);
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

test('a política de retenção mostra as cinco linhas empilhadas, como o design', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'Privacidade');
  // evaluateAll não espera: as linhas precisam estar na tela antes da medição.
  await expect(page.locator('.retention-grid > div')).toHaveCount(5);

  const rows = await page
    .locator('.retention-grid > div')
    .evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
  expect(rows.length).toBe(5);
  // Cada dado ocupa a própria linha, com divisória, como os data-rows do design.
  expect(new Set(rows).size).toBe(5);
});

test('"Conectado" aparece uma vez e o controle fica à esquerda em 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await signIn(page);
  await openProfile(page);
  await openTab(page, 'WhatsApp');

  const tab = page.getByRole('region', { name: 'Conexão do WhatsApp', exact: true });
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

  const published = page.getByRole('region', { name: 'Versão publicada', exact: true });
  await expect(published).toContainText(/Versão publicada em \d{2}\/\d{2} às \d{2}:\d{2} por /);
  await expect(published).not.toContainText(/\d{2}:\d{2}:\d{2}/);
  await expect(published).not.toContainText(/\d{2}\/\d{2}\/\d{4},/);
});
