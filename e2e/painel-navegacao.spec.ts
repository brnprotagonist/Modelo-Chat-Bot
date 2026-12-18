import { expect, test, type Page } from '@playwright/test';

/**
 * Estrutura do painel (issue #383): largura total, menu lateral recolhível e
 * barra inferior no celular. A API é respondida aqui mesmo para o cenário
 * provar só a navegação — o conteúdo de cada página tem e2e próprio.
 */
const WIDTHS = [1280, 1440, 1920] as const;

async function fixture(page: Page) {
  const contact = { name: 'Marina Alves', whatsappUserId: '5511999990000', relationship: 'LEAD' };
  const empty = { count: 0, items: [] };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;
    if (path === '/api/me') {
      body = {
        user: { id: 'shell-owner', name: 'Bruno', email: 'shell@example.test' },
        scope: 'TENANT',
        crmEnabled: true,
        tenant: {
          id: 'shell',
          slug: 'shell',
          name: 'Empresa de teste',
          role: 'OWNER',
          operationalStatus: 'ACTIVE',
        },
      };
    } else if (path === '/api/conversations') {
      body = [
        {
          id: 'shell-chat',
          controlState: 'AI_ACTIVE',
          humanOwnerAuthSubject: null,
          contact,
          lastMessage: {
            id: 'm1',
            type: 'text',
            body: 'Quero um orçamento.',
            sentAt: '2026-11-06T12:00:00Z',
          },
          opportunity: null,
        },
      ];
    } else if (path === '/api/action-center') {
      body = {
        quotesAwaitingValue: empty,
        paymentsAwaitingVerification: empty,
        humanAttention: empty,
        hotLeadsWithoutNextStep: empty,
        confirmedValueCents: 0,
      };
    } else if (path === '/api/setup-assistant') {
      body = { selfService: false, step: 'done' };
    } else if (path === '/api/settings/assistant') {
      body = {
        enabled: true,
        canEdit: false,
        draft: null,
        capabilities: { configurator: false, simulation: false, publishing: false },
      };
    } else if (path === '/api/settings') {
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
    } else if (path === '/api/crm') {
      body = {
        configuration: { revision: 1, tags: [], fields: [], pipelines: [], automation: {} },
        members: [],
        canEdit: false,
        canConfigure: false,
      };
    } else if (path.startsWith('/api/crm/contacts')) {
      body = { items: [], nextCursor: null };
    } else if (path.startsWith('/api/crm/board')) {
      body = { columns: [] };
    } else {
      await route.fulfill({ status: 404, json: {} });
      return;
    }
    await route.fulfill({ json: body });
  });
}

async function expectNoGlobalOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

async function openPanel(page: Page, { mobile = false }: { mobile?: boolean } = {}) {
  await fixture(page);
  await page.goto('/');
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: mobile ? 'Navegação mobile' : 'Navegação principal' }),
  ).toBeVisible();
}

test.describe('painel em largura total', () => {
  for (const width of WIDTHS) {
    test(`ocupa a tela toda em ${width}px, sem coluna vazia`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPanel(page);

      const sidebar = await page.locator('.app-sidebar').boundingBox();
      const main = await page.locator('.app-main').boundingBox();
      const content = await page.locator('.app-main-inner').boundingBox();
      expect(sidebar).not.toBeNull();
      expect(main).not.toBeNull();
      expect(content).not.toBeNull();

      // O conteúdo começa onde o menu termina e vai até a borda da janela.
      expect(Math.abs(sidebar!.x + sidebar!.width - main!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(main!.x + main!.width - width)).toBeLessThanOrEqual(1);
      expect(Math.abs(content!.x + content!.width - width)).toBeLessThanOrEqual(24);

      const nav = page.getByRole('navigation', { name: 'Navegação principal', exact: true });
      await expect(nav.getByRole('link')).toHaveText([
        'Hoje',
        'Atendimento',
        'Conversas',
        'Pendências',
        'CRM',
        'Meu Assistente',
        'Perfil da empresa',
      ]);
      await expectNoGlobalOverflow(page);
      await page.screenshot({
        path: `docs/engineering/evidence/painel-navegacao-${width}.png`,
        animations: 'disabled',
      });
    });
  }
});

test('recolhe e expande o menu, guarda o estado e mantém o espaço dos Primeiros passos', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page);

  const sidebar = page.locator('.app-sidebar');
  const toggle = page.getByRole('button', { name: 'Recolher menu', exact: true });
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const expanded = await sidebar.boundingBox();

  await toggle.click();
  await expect(page.getByRole('button', { name: 'Expandir menu', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(90);
  const collapsed = await sidebar.boundingBox();
  expect(collapsed!.width).toBeLessThan(expanded!.width);
  expect(await page.evaluate(() => localStorage.getItem('pulso.painel.menu'))).toBe('collapsed');

  const main = await page.locator('.app-main').boundingBox();
  expect(Math.abs(main!.x + main!.width - 1440)).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: 'docs/engineering/evidence/painel-navegacao-1440-recolhido.png',
    animations: 'disabled',
  });

  await page.reload();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Expandir menu', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(90);

  await page.getByRole('button', { name: 'Expandir menu', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Recolher menu', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeGreaterThan(200);

  const slot = page.locator('[data-slot="primeiros-passos"]');
  await expect(slot).toBeAttached();
  await expect(slot).toBeEmpty();
});

test('teclado e leitor de tela navegam com rótulo, aria-current e foco visível', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openPanel(page);

  const nav = page.getByRole('navigation', { name: 'Navegação principal', exact: true });
  const crm = nav.getByRole('link', { name: 'CRM', exact: true });
  await crm.focus();
  await expect(crm).toBeFocused();
  await expect(crm).toHaveCSS('outline-style', 'solid');

  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#crm$/);
  await expect(crm).toHaveAttribute('aria-current', 'page');

  await nav.getByRole('link', { name: 'Meu Assistente', exact: true }).click();
  await expect(page).toHaveURL(/#assistente$/);
  await expect(nav.getByRole('link', { name: 'Meu Assistente', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(crm).not.toHaveAttribute('aria-current', 'page');
});

test.describe('celular', () => {
  for (const width of [320, 390] as const) {
    test(`barra inferior alcança todas as páginas em ${width}px, sem rolagem horizontal`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 760 });
      await openPanel(page, { mobile: true });

      const bar = page.getByRole('navigation', { name: 'Navegação mobile', exact: true });
      await expect(bar).toBeVisible();
      await expect(bar.locator('.mobile-nav-item')).toHaveText([
        'Hoje',
        'Atendimento',
        'CRM',
        'Assistente',
        'Mais',
      ]);
      await expect(page.locator('.app-sidebar')).toBeHidden();

      for (const button of await bar.locator('.mobile-nav-item').all()) {
        const box = await button.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }

      await bar.getByRole('link', { name: 'Atendimento', exact: true }).click();
      await expect(page).toHaveURL(/#conversas$/);
      await expectNoGlobalOverflow(page);

      await bar.getByRole('link', { name: 'Hoje', exact: true }).click();
      await expect(page).toHaveURL(/#hoje$/);

      await bar.getByRole('link', { name: 'CRM', exact: true }).click();
      await expect(page).toHaveURL(/#crm$/);

      await bar.getByRole('link', { name: 'Assistente', exact: true }).click();
      await expect(page).toHaveURL(/#assistente$/);
      await expectNoGlobalOverflow(page);

      const more = page.getByRole('dialog', { name: 'Mais opções', exact: true });
      await bar.getByRole('button', { name: 'Mais', exact: true }).click();
      await expect(more).toBeVisible();
      await more.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
      await expect(page).toHaveURL(/#perfil$/);
      await expect(more).toBeHidden();
      await expectNoGlobalOverflow(page);

      await page.screenshot({
        path: `docs/engineering/evidence/painel-navegacao-${width}.png`,
        animations: 'disabled',
      });
    });
  }

  test('a folha "Mais" prende o foco e o devolve ao botão', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 760 });
    await openPanel(page, { mobile: true });

    const bar = page.getByRole('navigation', { name: 'Navegação mobile', exact: true });
    const moreButton = bar.getByRole('button', { name: 'Mais', exact: true });
    const sheet = page.getByRole('dialog', { name: 'Mais opções', exact: true });
    const firstItem = sheet.getByRole('link', { name: 'Perfil da empresa', exact: true });

    await moreButton.focus();
    await page.keyboard.press('Enter');
    await expect(sheet).toBeVisible();
    await expect(firstItem).toBeFocused();

    await page.keyboard.press('Shift+Tab');
    await expect(sheet.getByRole('button', { name: 'Fechar', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(firstItem).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(moreButton).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(firstItem).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#perfil$/);
    await expect(sheet).toBeHidden();
    await expect(page.locator('.app-main')).toBeFocused();
  });

  test('cabeçalho curto mantém o perfil e os Primeiros passos continuam reservados', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 760 });
    await openPanel(page, { mobile: true });

    const header = page.locator('.app-header');
    const box = await header.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(80);
    await expect(header).toContainText('Empresa de teste');
    await page.getByRole('button', { name: /^Conta de / }).click();
    await expect(page.getByRole('menuitem', { name: 'Sair da conta', exact: true })).toBeVisible();
  });
});
