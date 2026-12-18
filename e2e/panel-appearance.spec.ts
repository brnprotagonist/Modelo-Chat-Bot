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
    else if (path === '/api/today')
      body = {
        conversations: 0,
        sales: 0,
        conversionRate: null,
        aiResponseSeconds: null,
        humanResponseSeconds: null,
        openPendencies: 0,
      };
    else if (path === '/api/setup-assistant') body = { selfService: false, step: 'done' };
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
    else if (path.startsWith('/api/crm/board')) body = { columns: [] };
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
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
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
  await expect(page.locator('.app-sidebar')).toHaveCSS(
    'background-color',
    'rgba(255, 255, 255, 0.58)',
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
      .getByRole('button', { name: 'Ver contato', exact: true })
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
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await expect(page.locator('.crm-contacts')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toHaveCount(1);
  await expect(page.getByLabel('Buscar contatos', { exact: true })).toBeVisible();
  await expect(page.locator('.crm-contacts')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.crm-contacts')).toHaveCSS('background-color', 'rgb(246, 247, 249)');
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
    .getByRole('navigation', { name: 'Navegação mobile', exact: true })
    .getByRole('link', { name: 'Atendimento', exact: true })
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

test('clean header has the company name and the design navigation', async ({ page }) => {
  await fixture(page);
  await page.goto('/');
  await expect(page.locator('.app-header')).toContainText('Empresa de teste');
  await expect(page.getByRole('heading', { name: 'Painel ADM', exact: true })).toHaveCount(0);
  await expect(page.getByText('Painel sincronizado', { exact: true })).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Navegação principal', exact: true })
      .getByRole('link', { name: 'Oportunidades', exact: true }),
  ).toHaveCount(0);
  const settings = page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Perfil da empresa', exact: true });
  await expect(settings).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Conta de Bruno', exact: true })).toBeVisible();
  await settings.click();
  await expect(page.getByRole('region', { name: 'Perfil da empresa', exact: true })).toBeVisible();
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
  await page.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Meu Assistente', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Navegação principal', exact: true })
      .getByRole('link', { name: 'Perfil da empresa', exact: true }),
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
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
});

test('approved navigation groups attendance and lets the customer details reopen', async ({
  page,
}) => {
  await fixture(page);
  await page.goto('/');
  await expect(
    page.getByRole('navigation', { name: 'Navegação principal', exact: true }).getByRole('link'),
  ).toHaveText([
    'Hoje',
    'Atendimento',
    'Conversas',
    'Pendências',
    'CRM',
    'Meu Assistente',
    'Perfil da empresa',
  ]);
  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pendências', exact: true })).toBeVisible();
  await page.locator('.conversation-card').click();
  await page
    .getByRole('button', { name: 'Recolher painel de detalhes ( ] )', exact: true })
    .first()
    .click();
  await expect(page.getByLabel('Contexto comercial')).toBeHidden();
  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeVisible();
  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await expect(page.getByTestId('pendencias-page')).toBeVisible();
  await expect(page.getByText('Nenhuma pendência')).toBeVisible();
  await expect(page.getByLabel('Lista de conversas')).toHaveCount(0);
});

test('conversation pane fills the collapsed details column at intermediate desktop widths', async ({
  page,
}) => {
  await fixture(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.locator('.conversation-card').click();
  const workspace = await page.locator('.conv-workspace').boundingBox();
  const chat = page.getByLabel('Conversa aberta');
  const details = page.getByLabel('Contexto comercial');
  const detailsBox = await details.boundingBox();
  expect(detailsBox!.x + detailsBox!.width).toBeGreaterThan(workspace!.x + workspace!.width - 5);
  const before = await chat.boundingBox();
  await page
    .getByRole('button', { name: 'Recolher painel de detalhes ( ] )', exact: true })
    .first()
    .click();
  await expect(details).toBeHidden();
  await expect
    .poll(async () => (await chat.boundingBox())!.width)
    .toBeGreaterThan(before!.width + 200);
  await expect
    .poll(async () => {
      const collapsed = (await chat.boundingBox())!;
      return collapsed.x + collapsed.width;
    })
    .toBeGreaterThan(workspace!.x + workspace!.width - 5);
  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(details).toBeVisible();
});

test('mobile keeps the same names in the more menu', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Navegação mobile', exact: true })
    .getByRole('button', { name: 'Mais', exact: true })
    .click();
  const more = page.getByRole('dialog', { name: 'Mais opções', exact: true });
  await expect(more.getByRole('heading', { name: 'Mais', exact: true })).toBeVisible();
  await expect(more.getByRole('link')).toHaveText([
    'Perfil da empresa',
    'Integrações',
    'Ativar notificações',
  ]);
  await expect(more.getByRole('button')).toHaveText(['Fechar', 'Fazer o tour', 'Sair']);
});

test('preserves the selected area through reload and browser history', async ({ page }) => {
  await fixture(page, true);
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Navegação principal', exact: true });
  await nav.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page).toHaveURL(/#crm$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  await nav.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
  await expect(page).toHaveURL(/#assistente$/);
  await page.goBack();
  await expect(page).toHaveURL(/#crm$/);
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/#assistente$/);
});

test('does not claim operational WhatsApp connectivity from a stored integration', async ({
  page,
}) => {
  await fixture(page, true);
  await page.goto('/');
  await expect(page.getByText('Atenção', { exact: true })).toBeVisible();
  await expect(page.getByText('Conectado', { exact: true })).toHaveCount(0);
});
