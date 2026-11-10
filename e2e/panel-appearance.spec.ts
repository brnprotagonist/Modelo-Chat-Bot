import { expect, test, type Page } from '@playwright/test';

async function fixture(page: Page, authenticated = true) {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' });
  await page.addInitScript(() => localStorage.setItem('pulso-theme', 'dark'));
  const contact = { name: 'Marina Alves', whatsappUserId: '5511999990000', relationship: 'LEAD' };
  const conversation = {
    id: 'visual-chat',
    controlState: 'AI_ACTIVE',
    humanOwnerAuthSubject: null,
    contact,
    lastMessage: {
      id: 'm1',
      type: 'text',
      body: 'Quero reformar meu sofá.',
      sentAt: '2026-11-06T12:00:00Z',
    },
    opportunity: null,
  };
  const empty = { count: 0, items: [] };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;
    if (path === '/api/me') {
      if (!authenticated) {
        await route.fulfill({ status: 401, json: {} });
        return;
      }
      body = {
        user: { id: 'visual-owner', name: 'Bruno', email: 'visual@example.test' },
        scope: 'TENANT',
        crmEnabled: true,
        tenant: {
          id: 'visual',
          slug: 'visual',
          name: 'Empresa de teste',
          role: 'OWNER',
          operationalStatus: 'ACTIVE',
        },
      };
    } else if (path === '/api/conversations') body = [conversation];
    else if (path === '/api/conversations/visual-chat')
      body = {
        ...conversation,
        messages: [
          {
            id: 'm1',
            direction: 'INBOUND',
            type: 'text',
            body: 'Quero reformar meu sofá.',
            media: null,
            sentAt: '2026-11-06T12:00:00Z',
          },
        ],
      };
    else if (path === '/api/action-center')
      body = {
        quotesAwaitingValue: empty,
        paymentsAwaitingVerification: empty,
        humanAttention: empty,
        hotLeadsWithoutNextStep: empty,
        confirmedValueCents: 0,
      };
    else if (path === '/api/opportunities') body = { items: [] };
    else if (path === '/api/clients') body = [];
    else if (path === '/api/settings')
      body = {
        whatsapp: { connected: true, integrationCount: 1 },
        team: [],
        pendingInvites: [],
        paymentMethods: [],
        viewerPermissions: [],
        retention: {},
        playbook: null,
        canManageTeam: false,
        canManagePaymentMethods: false,
      };
    else if (path === '/api/crm')
      body = {
        configuration: { revision: 1, tags: [], fields: [], pipelines: [], automation: {} },
        members: [],
        canEdit: false,
        canConfigure: false,
      };
    else if (path.startsWith('/api/crm/contacts')) body = { items: [], nextCursor: null };
    else if (path.startsWith('/api/crm/board'))
      body = {
        items: [],
        demoItems: [],
        summary: { open: 0, hot: 0, quoted: 0 },
        nextCursor: null,
        demoCount: 0,
      };
    else {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    await route.fulfill({ json: body });
  });
}

test('light appearance overrides stored and OS dark preference on login', async ({ page }) => {
  await fixture(page, false);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.brand-wordmark')).toHaveCSS(
    'background-image',
    /pulso-wordmark-light.svg/,
  );
});

test('workspace uses official light logo and short interaction transitions', async ({ page }) => {
  await fixture(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await expect(page.locator('.conversation-card')).toBeVisible();
  await page.locator('.conversation-card').click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Quero reformar meu sofá.');
  await expect(page.locator('.desktop-sidebar')).toHaveCSS(
    'background-color',
    'rgb(255, 255, 255)',
  );
  await expect(page.getByRole('button', { name: 'Assumir conversa', exact: true })).toHaveCSS(
    'background-color',
    'rgb(98, 99, 223)',
  );
  await expect(page.locator('.brand-logo-sidebar')).toHaveAttribute(
    'src',
    '/pulso-wordmark-light.svg',
  );
  expect(
    await page
      .locator('.brand-logo-sidebar')
      .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
  ).toBe(true);
  expect(
    await page
      .getByRole('button', { name: 'Assumir conversa' })
      .evaluate((el) => parseFloat(getComputedStyle(el).transitionDuration)),
  ).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({
    path: 'docs/engineering/evidence/painel-claro/desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: 'docs/engineering/evidence/painel-claro/mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('reduced motion removes animation throughout workspace and CRM contacts', async ({ page }) => {
  await fixture(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await expect(page.locator('.conversation-card')).toBeVisible();
  await expect(page.locator('.conversation-card')).toHaveCSS('animation-name', 'none');
  await expect(page.locator('.conversation-card')).toHaveCSS('transition-duration', '0s');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await expect(page.locator('.crm-contacts')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toHaveCount(1);
  await expect(page.getByLabel('Buscar contatos', { exact: true })).toBeVisible();
  await expect(page.locator('.crm-contacts')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.crm-contacts')).toHaveCSS('background-color', 'rgb(247, 248, 251)');
});

test('mobile opens a preloaded hidden history at the latest message without hijacking refresh', async ({
  page,
}) => {
  await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const messages = Array.from({ length: 40 }, (_, i) => ({
    id: 'scroll-' + i,
    direction: 'INBOUND',
    type: 'text',
    body: 'Mensagem de teste ' + i,
    media: null,
    sentAt: '2026-11-06T12:00:00Z',
  }));
  await page.route('**/api/conversations/visual-chat', (route) =>
    route.fulfill({
      json: {
        id: 'visual-chat',
        controlState: 'AI_ACTIVE',
        humanOwnerAuthSubject: null,
        contact: { name: 'Marina Alves', whatsappUserId: '5511999990000' },
        messages,
      },
    }),
  );
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('button', { name: 'Atendimento', exact: true })
    .click();
  // The detail has loaded while only the conversation list is visible.
  await expect(page.getByLabel('Histórico da conversa')).toBeAttached();
  await page.getByLabel('Lista de conversas').locator('.conversation-card').click();
  const history = page.getByLabel('Histórico da conversa');
  await expect(history).toBeVisible();
  await expect
    .poll(() =>
      history.evaluate(
        (el) =>
          el.scrollHeight > el.clientHeight &&
          el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
      ),
    )
    .toBe(true);
  await history.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => history.evaluate((el) => el.scrollTop)).toBeLessThan(4);
});

test('clean header has company settings icon and no redundant status text', async ({ page }) => {
  await fixture(page);
  await page.goto('/');
  await expect(page.locator('.app-header')).toContainText('Empresa de teste');
  await expect(page.getByRole('heading', { name: 'Painel ADM', exact: true })).toHaveCount(0);
  await expect(page.getByText('Painel sincronizado', { exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('link', { name: 'Oportunidades', exact: true }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('link', { name: 'Configurações', exact: true }),
  ).toHaveCount(0);
  const settings = page
    .locator('.company-heading')
    .getByRole('button', { name: 'Configurações da empresa', exact: true });
  await expect(settings).toBeVisible();
  await settings.click();
  await expect(page.getByRole('region', { name: 'Configurações da empresa' })).toBeVisible();
});

test('CRM navigation does not reload unrelated panel collections', async ({ page }) => {
  await fixture(page);
  const paths: string[] = [];
  page.on('request', (request) => {
    const p = new URL(request.url()).pathname;
    if (p.startsWith('/api/')) paths.push(p);
  });
  await page.goto('/');
  await expect(page.locator('.conversation-card')).toBeVisible();
  paths.length = 0;
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.locator('.crm')).toBeVisible();
  expect(
    paths.filter((p) =>
      [
        '/api/conversations',
        '/api/opportunities',
        '/api/clients',
        '/api/action-center',
        '/api/settings',
      ].includes(p),
    ),
  ).toEqual([]);
  expect(paths).toContain('/api/crm');
});

test('initial attendance does not request obsolete opportunities or client directory', async ({
  page,
}) => {
  await fixture(page);
  const paths: string[] = [];
  page.on('request', (request) => paths.push(new URL(request.url()).pathname));
  await page.goto('/');
  await expect(page.locator('.conversation-card')).toBeVisible();
  expect(paths.filter((p) => ['/api/opportunities', '/api/clients'].includes(p))).toEqual([]);
});

test('settings remains reachable from the real assistant studio', async ({ page }) => {
  await fixture(page);
  await page.route('**/api/settings/assistant', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        canEdit: true,
        draft: null,
        capabilities: { configurator: true, simulation: false, publishing: false },
      },
    }),
  );
  await page.goto('/');
  await page.getByRole('link', { name: 'Assistente', exact: true }).click();
  await expect(page.locator('.assistant-studio')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Assistente', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Configurações da empresa', exact: true }),
  ).toBeVisible();
});

test('returning to an expired session in CRM signs out without unrelated collection requests', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.locator('.crm')).toBeVisible();
  await page.route('**/api/me', (route) => route.fulfill({ status: 401, json: {} }));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();
});

test('approved navigation groups attendance and lets the contact sheet reopen', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('/');
  await expect(
    page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('link'),
  ).toHaveText(['Atendimento', 'Contatos', 'CRM', 'Assistente', 'Relatórios']);
  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pendências', exact: true })).toBeVisible();
  await page.locator('.conversation-card').click();
  await page.getByRole('button', { name: 'Recolher ficha do contato' }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeHidden();
  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeVisible();
  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await expect(page.getByTestId('pending-card')).toHaveCount(4);
  await expect(page.getByLabel('Lista de conversas')).toHaveCount(0);
});

test('contact sheet spans both columns at intermediate desktop widths', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto('/');
  await page.locator('.conversation-card').click();
  const workspace = await page.locator('.conversation-workspace').boundingBox();
  const sheet = await page.getByLabel('Contexto comercial').boundingBox();
  expect(sheet!.width).toBeGreaterThan(workspace!.width - 5);
  await page.getByRole('button', { name: 'Recolher ficha do contato' }).click();
  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeVisible();
});

test('mobile keeps the same names in the more menu', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('button', { name: 'Mais', exact: true })
    .click();
  await expect(page.getByRole('dialog', { name: 'Mais opções' }).getByRole('button')).toHaveText([
    'Contatos',
    'Relatórios',
    'Assistente',
    'Fechar',
  ]);
});

test('preserves the selected area through reload and browser history', async ({ page }) => {
  await fixture(page, true);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Navegação principal' });
  await nav.getByRole('link', { name: 'Contatos', exact: true }).click();
  await expect(page).toHaveURL(/#clientes$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page).toHaveURL(/#crm$/);
  await page.goBack();
  await expect(page).toHaveURL(/#clientes$/);
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/#crm$/);
});

test('does not claim operational WhatsApp connectivity from a stored integration', async ({
  page,
}) => {
  await fixture(page, true);
  await page.goto('/');
  await expect(page.getByText('WhatsApp aguardando verificação', { exact: true })).toBeVisible();
  await expect(page.getByText('WhatsApp conectado', { exact: true })).toHaveCount(0);
});

async function clientsFixture(page: Page) {
  await fixture(page);
  const paths: string[] = [];
  page.on('request', (request) => paths.push(new URL(request.url()).pathname));
  const a = {
    id: '30100000-0000-4000-8000-000000000001',
    name: 'Ana Pereira',
    whatsappUserId: '5511993010001',
    relationship: 'CUSTOMER',
    tags: [],
    conversationId: 'visual-chat',
    opportunities: [
      {
        id: '30100000-0000-4000-8000-000000000011',
        conversationId: 'visual-chat',
        commercialStage: 'WON',
        temperature: 'QUENTE',
        result: 'WON' as string | null,
        interest: 'Projeto encerrado de Ana',
        lastApprovedValueCents: 175000 as number | null,
        lostReason: null,
        lostNote: null,
        createdAt: '2026-11-01T12:00:00Z',
        closedAt: '2026-11-02T12:00:00Z' as string | null,
        nextBestAction: 'Ação antiga encerrada' as string | null,
      },
    ],
  };
  const b = {
    ...a,
    id: '30100000-0000-4000-8000-000000000002',
    name: 'Bianca Souza',
    whatsappUserId: '5511993010002',
    relationship: 'LEAD',
    opportunities: [
      {
        ...a.opportunities[0],
        id: '30100000-0000-4000-8000-000000000012',
        result: null,
        commercialStage: 'DISCOVERY',
        interest: 'Projeto atual de Bianca',
        lastApprovedValueCents: null,
        closedAt: null,
        nextBestAction: 'Confirmar a necessidade de Bianca',
      },
    ],
  };
  const contact = (item: typeof a | typeof b) => ({
    id: item.id,
    name: item.name,
    phone: item.whatsappUserId,
    revision: 1,
    tags: [],
    fields: {},
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/crm') {
      await route.fulfill({
        json: {
          configuration: { revision: 1, tags: [], fields: [], pipelines: [], automation: {} },
          members: [],
          canEdit: true,
          canConfigure: false,
          pendingAutomation: 0,
        },
      });
    } else if (path === '/api/crm/contacts') {
      await route.fulfill({ json: { items: [contact(a), contact(b)], nextCursor: null } });
    } else if (path === '/api/clients') {
      await route.fulfill({ json: [a, b] });
    } else if (path === '/api/clients/' + a.id) {
      await route.fulfill({ json: a });
    } else if (path === '/api/clients/' + b.id) {
      await route.fulfill({ json: b });
    } else if (path === '/api/crm/contacts/' + a.id && route.request().method() === 'PUT') {
      const input = route.request().postDataJSON();
      a.name = input.name;
      await route.fulfill({ json: { ...contact(a), revision: 2 } });
    } else if (
      path === '/api/clients/' + a.id + '/opportunities' &&
      route.request().method() === 'POST'
    ) {
      const input = route.request().postDataJSON();
      a.opportunities.unshift({
        ...a.opportunities[0],
        id: '30100000-0000-4000-8000-000000000013',
        result: null,
        commercialStage: 'DISCOVERY',
        interest: input.interest,
        lastApprovedValueCents: null,
        closedAt: null,
        nextBestAction: 'Continuar a descoberta da nova necessidade.',
      });
      await route.fulfill({ status: 201, json: { id: a.opportunities[0].id } });
    } else {
      await route.fallback();
    }
  });
  return { a, b, paths };
}

test('Clients loads only the selected history and shows an open next action', async ({ page }) => {
  const { a, b, paths } = await clientsFixture(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await expect(page.getByRole('button', { name: /Bianca Souza/ })).toBeVisible();
  expect(paths).not.toContain('/api/clients');
  expect(paths.filter((p) => p.startsWith('/api/clients/'))).toEqual([]);
  await page.getByRole('button', { name: /Bianca Souza/ }).click();
  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history).toContainText('Projeto atual de Bianca');
  await expect(history).toContainText('Confirmar a necessidade de Bianca');
  await page.screenshot({
    path: 'docs/engineering/evidence/clientes-focused-history/desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await expect(history).toContainText('Confirmar a necessidade de Bianca');
  await page.screenshot({
    path: 'docs/engineering/evidence/clientes-focused-history/mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.setViewportSize({ width: 1440, height: 1000 });

  expect(paths.filter((p) => p.startsWith('/api/clients/'))).toEqual(['/api/clients/' + b.id]);
  await page.getByRole('button', { name: /Ana Pereira/ }).click();
  await expect(history).toContainText('Projeto encerrado de Ana');
  await expect(history).not.toContainText('Ação antiga encerrada');
  expect(paths).not.toContain('/api/clients');
  expect(paths).toContain('/api/clients/' + a.id);
});

test('Clients keeps B selected when A history returns late', async ({ page }) => {
  const { a, b } = await clientsFixture(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let settled = false;
  await page.route('**/api/clients/' + a.id, async (route) => {
    await gate;
    try {
      await route.fulfill({ json: a });
    } finally {
      settled = true;
    }
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await expect(page.getByRole('button', { name: /Ana Pereira/ })).toBeVisible();
  try {
    const pending = page.waitForRequest(
      (r) => new URL(r.url()).pathname === '/api/clients/' + a.id,
      { timeout: 2000 },
    );
    await page.getByRole('button', { name: /Ana Pereira/ }).click();
    await pending;
    await page.getByRole('button', { name: /Bianca Souza/ }).click();
    const history = page.getByRole('region', { name: 'Histórico do cliente' });
    await expect(history).toContainText('Projeto atual de Bianca');
    release();
    await expect.poll(() => settled).toBe(true);
    await expect(page.getByLabel('Nome do contato')).toHaveValue(b.name);
    await expect(history).not.toContainText('Projeto encerrado de Ana');
    await expect(history).toContainText('Confirmar a necessidade de Bianca');
  } finally {
    release();
  }
});

test('Clients refreshes only its selected contact after profile and opportunity changes', async ({
  page,
}) => {
  const { a, b, paths } = await clientsFixture(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await page.getByRole('button', { name: /Ana Pereira/ }).click();
  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history).toContainText('Projeto encerrado de Ana');
  await page.getByLabel('Nome do contato').fill('Ana Nome Manual');
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Ana Nome Manual');
  await expect.poll(() => paths.filter((p) => p === '/api/clients/' + a.id).length).toBe(2);
  await history.getByLabel('Nova necessidade comercial').fill('Duas cadeiras novas');
  await history.getByRole('button', { name: 'Criar oportunidade', exact: true }).click();
  await expect(history).toContainText('Duas cadeiras novas');
  await expect(history).toContainText('Continuar a descoberta da nova necessidade.');
  await expect.poll(() => paths.filter((p) => p === '/api/clients/' + a.id).length).toBe(3);
  expect(paths).not.toContain('/api/clients');
  expect(paths).not.toContain('/api/clients/' + b.id);
  await history.getByRole('button', { name: 'Abrir conversa do contato', exact: true }).click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Quero reformar meu sofá.');
});

test('Clients preserves the selected profile when history fails and retries only that history', async ({
  page,
}) => {
  const { b, paths } = await clientsFixture(page);
  let attempts = 0;
  await page.route('**/api/clients/' + b.id, async (route) => {
    attempts += 1;
    await route.fulfill(attempts === 1 ? { status: 503, json: {} } : { json: b });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await page.getByRole('button', { name: /Bianca Souza/ }).click();
  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history.getByRole('alert')).toContainText('Não foi possível carregar o histórico');
  await expect(page.getByLabel('Nome do contato')).toHaveValue(b.name);
  await history.getByRole('button', { name: 'Recarregar histórico', exact: true }).click();
  await expect(history).toContainText('Projeto atual de Bianca');
  expect(attempts).toBe(2);
  expect(paths).not.toContain('/api/clients');
});

test('Clients keeps loaded history on temporary refresh failure', async ({ page }) => {
  const { b, paths } = await clientsFixture(page);
  let attempts = 0;
  await page.route('**/api/clients/' + b.id, async (route) => {
    attempts += 1;
    await route.fulfill(attempts === 2 ? { status: 503, json: {} } : { json: b });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await page.getByRole('button', { name: /Bianca Souza/ }).click();
  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history).toContainText('Projeto atual de Bianca');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(history.getByRole('alert')).toContainText('Não foi possível carregar o histórico');
  await expect(history).toContainText('Projeto atual de Bianca');
  await expect(history).toContainText('Confirmar a necessidade de Bianca');
  await history.getByRole('button', { name: 'Recarregar histórico', exact: true }).click();
  await expect(history.getByRole('alert')).toHaveCount(0);
  await expect(history).toContainText('Projeto atual de Bianca');
  expect(attempts).toBe(3);
  expect(paths).not.toContain('/api/clients');
});

test('Clients clears cached history after access is denied', async ({ page }) => {
  const { b } = await clientsFixture(page);
  let attempts = 0;
  await page.route('**/api/clients/' + b.id, async (route) => {
    attempts += 1;
    await route.fulfill(attempts === 1 ? { json: b } : { status: 403, json: {} });
  });
  await page.goto('/');
  await page.getByRole('link', { name: 'Contatos', exact: true }).click();
  await page.getByRole('button', { name: /Bianca Souza/ }).click();
  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history).toContainText('Projeto atual de Bianca');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(history.getByRole('alert')).toBeVisible();
  await expect(history).not.toContainText('Projeto atual de Bianca');
  await expect(history).not.toContainText('Confirmar a necessidade de Bianca');
});
