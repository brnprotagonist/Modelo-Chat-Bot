import { expect, test, type Page } from '@playwright/test';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

type ConnectionState = 'connected' | 'attention' | 'disconnected' | 'never';

const reason = {
  code: 'primary_inactivity',
  title: 'O WhatsApp Business ficou 14 dias sem ser aberto no celular.',
  step: 'Abra o app e toque em Reconectar.',
};

const fiveMinutesAgo = () => new Date(Date.now() - 5 * 60_000 - 20_000).toISOString();

const connection = (state: ConnectionState, checkedAt: string | null) => ({
  state,
  checkedAt,
  reason: state === 'attention' || state === 'disconnected' ? reason : null,
});

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function signInPlatform(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
}

type ChannelOptions = {
  checkedAt?: string | null;
  failHealthCheck?: boolean;
  alerts?: Array<Record<string, unknown>>;
  /** O Perfil da empresa lê as permissões do /api/settings real. */
  mockSettings?: boolean;
};

/** Serve o perfil e a sonda com o mesmo estado, como a API da #400 fará. */
async function mockChannel(page: Page, state: ConnectionState, options: ChannelOptions = {}) {
  const view = connection(state, options.checkedAt ?? null);
  let healthCalls = 0;

  if (options.mockSettings !== false) {
    await page.route('**/api/settings', (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          whatsapp: {
            connected: state === 'connected' || state === 'attention',
            integrationCount: state === 'never' ? 0 : 1,
            whatsappConnection: view,
          },
        }),
      });
    });
  }

  await page.route('**/api/company-profile', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Robinson & Robinson Tapeçaria',
        address: '',
        phone: '',
        businessHours: [],
        canEdit: true,
        whatsapp: {
          status:
            state === 'disconnected'
              ? 'disconnected'
              : state === 'never'
                ? 'not_connected'
                : 'connected',
          number: state === 'never' ? null : '+55 13 99999-0352',
          ...view,
        },
      }),
    }),
  );

  await page.route('**/api/whatsapp/health-check', (route) => {
    healthCalls += 1;
    if (options.failHealthCheck) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(view),
    });
  });

  await page.route('**/api/alerts', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ alerts: options.alerts ?? [] }),
    }),
  );

  return { healthCalls: () => healthCalls };
}

function footer(page: Page) {
  return page.getByTestId('whatsapp-footer');
}

test.describe('rodapé do estado do WhatsApp', () => {
  test.use({ viewport: { width: 1440, height: 960 } });

  // O design mostra o rótulo em destaque e a checagem como detalhe embaixo,
  // sem o " · " que existia no texto corrido.
  const cases: Array<{
    state: ConnectionState;
    tone: string;
    label: string;
    detail: RegExp | null;
  }> = [
    {
      state: 'connected',
      tone: 'success',
      label: 'Conectado',
      detail: /verificado há \d+ min/,
    },
    { state: 'attention', tone: 'warning', label: 'Atenção', detail: /verificado há \d+ min/ },
    {
      state: 'disconnected',
      tone: 'danger',
      label: 'Desconectado',
      detail: /verificado há \d+ min/,
    },
    { state: 'never', tone: 'neutral', label: 'Nenhum número conectado', detail: null },
  ];

  for (const item of cases) {
    test(`mostra ${item.state} com o tom ${item.tone} e texto`, async ({ page }) => {
      await mockChannel(page, item.state, {
        checkedAt: item.state === 'never' ? null : fiveMinutesAgo(),
      });
      await signIn(page);

      await expect(footer(page)).toHaveAttribute('data-tone', item.tone);
      await expect(footer(page)).toContainText(item.label);
      if (item.detail) await expect(footer(page)).toContainText(item.detail);
      if (item.state === 'connected') {
        await expect(footer(page)).not.toHaveAttribute('data-tone', 'danger');
      }
    });
  }

  test('uma falha na sonda não muda o que está na tela', async ({ page }) => {
    await mockChannel(page, 'connected', {
      checkedAt: fiveMinutesAgo(),
      failHealthCheck: true,
    });
    await signIn(page);
    await expect(footer(page)).toHaveAttribute('data-tone', 'success');
    await expect(footer(page)).toContainText('Conectado');
    await expect(footer(page)).toContainText(/verificado há \d+ min/);
  });
});

test.describe('sonda ao abrir o painel', () => {
  test.use({ viewport: { width: 1440, height: 960 } });

  test('chama a sonda uma vez por carga e atualiza o rodapé', async ({ page }) => {
    const calls = await mockChannel(page, 'connected', {
      checkedAt: new Date().toISOString(),
    });
    await signIn(page);
    await expect(footer(page)).toContainText('Conectado');
    await expect(footer(page)).toContainText('verificado agora');
    await expect.poll(calls.healthCalls).toBe(1);
    await page.reload();
    await expect(footer(page)).toContainText('Conectado');
    await expect(footer(page)).toContainText('verificado agora');
    await expect.poll(calls.healthCalls).toBe(2);
  });
});

test.describe('Perfil da empresa, aba WhatsApp', () => {
  test.use({ viewport: { width: 1440, height: 960 } });

  test('mostra estado, última checagem e o motivo com o passo', async ({ page }) => {
    await mockChannel(page, 'attention', { checkedAt: fiveMinutesAgo(), mockSettings: false });
    await signIn(page);
    await openProfile(page);
    await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();

    const tab = page.getByRole('region', { name: 'Conexão do WhatsApp', exact: true });
    await expect(tab.getByTestId('ui-badge')).toHaveText('Atenção');
    await expect(tab).toContainText('+55 13 99999-0352');
    await expect(tab.getByTestId('whatsapp-checked-at')).toContainText(/verificado há \d+ min/);
    const problem = tab.getByTestId('whatsapp-connection-reason');
    await expect(problem).toContainText(reason.title);
    await expect(problem).toContainText(reason.step);
    await expect(tab.getByRole('button', { name: 'Reconectar', exact: true })).toBeVisible();
  });

  test('número conectado sem cartão mostra a nota certa e nenhuma Atenção', async ({ page }) => {
    await mockChannel(page, 'connected', { checkedAt: fiveMinutesAgo(), mockSettings: false });
    await signIn(page);
    await expect(footer(page)).toContainText(/^Conectado/);

    await openProfile(page);
    await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
    const tab = page.getByRole('region', { name: 'Conexão do WhatsApp', exact: true });
    await expect(tab.getByTestId('ui-badge')).toHaveText('Conectado');
    await expect(tab).toContainText('Responder clientes não tem custo na Meta.');
    await expect(tab).toContainText(
      'A Meta só cobra conversas que a empresa inicia, e a Pulso não inicia conversas.',
    );
    await expect(tab).not.toContainText('limite gratuito');
    await expect(tab).not.toContainText('Atenção');
    await expect(tab.getByTestId('whatsapp-connection-reason')).toHaveCount(0);
    await expect(tab.getByRole('button', { name: 'Reconectar', exact: true })).toHaveAttribute(
      'data-variant',
      'default',
    );
  });

  test('mostra o aviso das tarefas da Meta e abre o "Por quê?" pelo teclado', async ({ page }) => {
    await mockChannel(page, 'connected', { checkedAt: fiveMinutesAgo(), mockSettings: false });
    await signIn(page);
    await openProfile(page);
    await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();

    const notice = page.getByTestId('meta-tasks-notice');
    await expect(notice).toHaveAttribute('data-collapsed', 'true');
    await expect(notice).toContainText('Você não precisa fazer nenhuma para a Pulso funcionar.');
    const why = notice.getByRole('button', { name: 'Por quê?', exact: true });
    await expect(why).toHaveAttribute('aria-expanded', 'false');
    await why.focus();
    await page.keyboard.press('Enter');
    await expect(why).toHaveAttribute('aria-expanded', 'true');
    await expect(notice).toContainText('A Pulso responde quem chama primeiro');
    await page.keyboard.press('Enter');
    await expect(why).toHaveAttribute('aria-expanded', 'false');
  });

  test('não mostra o aviso da Meta sem número conectado', async ({ page }) => {
    await mockChannel(page, 'never', { mockSettings: false });
    await signIn(page);
    await openProfile(page);
    await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
    await expect(
      page.getByRole('region', { name: 'Conexão do WhatsApp', exact: true }),
    ).toBeVisible();
    await expect(page.getByTestId('meta-tasks-notice')).toHaveCount(0);
  });
});

test.describe('banners de conexão', () => {
  test.use({ viewport: { width: 1440, height: 960 } });

  const alerts = [
    {
      id: 'alert-down',
      kind: 'connection_down',
      period: '2026-11',
      message: 'A conexão do WhatsApp caiu.',
      actionUrl: '#perfil/whatsapp',
      createdAt: '2026-11-22T12:00:00.000Z',
      reason,
    },
    {
      id: 'alert-attention',
      kind: 'connection_attention',
      period: '2026-11',
      message: 'A conexão do WhatsApp precisa de atenção.',
      actionUrl: null,
      createdAt: '2026-11-22T13:00:00.000Z',
      reason,
    },
  ];

  test('mostra motivo e passo na queda e na atenção', async ({ page }) => {
    await mockChannel(page, 'disconnected', { checkedAt: fiveMinutesAgo(), alerts });
    await signIn(page);

    const down = page.locator('[data-alert-kind="connection_down"]');
    await expect(down).toContainText(reason.title);
    await expect(down).toContainText(reason.step);
    await expect(down.getByRole('link', { name: 'Reconectar', exact: true })).toHaveAttribute(
      'href',
      '#perfil/whatsapp',
    );

    const attention = page.locator('[data-alert-kind="connection_attention"]');
    await expect(attention).toContainText(reason.title);
    await expect(attention).toContainText(reason.step);
    await expect(attention.getByRole('link')).toHaveCount(0);
  });
});

test.describe('celular 390', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('rodapé e banner cabem na tela sem rolar de lado', async ({ page }) => {
    await mockChannel(page, 'disconnected', {
      checkedAt: fiveMinutesAgo(),
      alerts: [
        {
          id: 'alert-down',
          kind: 'connection_down',
          period: '2026-11',
          message: 'A conexão do WhatsApp caiu.',
          actionUrl: '#perfil/whatsapp',
          createdAt: '2026-11-22T12:00:00.000Z',
          reason,
        },
      ],
    });
    await signIn(page);

    await expect(footer(page)).toHaveAttribute('data-tone', 'danger');
    await expect(footer(page)).toContainText('Desconectado');
    const down = page.locator('[data-alert-kind="connection_down"]');
    await expect(down).toBeVisible();
    await expect(down.getByRole('link', { name: 'Reconectar', exact: true })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

test.describe('administração da plataforma', () => {
  test.use({ viewport: { width: 1440, height: 960 } });

  test('lista a queda com empresa, motivo e hora', async ({ page }) => {
    await page.route('**/api/platform/alerts', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          alerts: [
            {
              id: 'platform-down',
              kind: 'connection_down',
              period: '2026-11',
              message: 'O canal da Empresa Dois caiu.',
              createdAt: '2026-11-22T12:00:00.000Z',
              tenantName: 'Empresa Dois',
              phoneLast4: '4321',
              kapsoAccountLabel: 'Conta Dois',
              reason,
            },
          ],
        }),
      }),
    );
    await page.route('**/api/platform/kapso-accounts', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    );
    await signInPlatform(page);
    await page
      .getByRole('navigation', { name: 'Páginas', exact: true })
      .getByRole('link', { name: /^Contas Kapso/ })
      .first()
      .click();

    const list = page.getByRole('region', { name: 'Alertas', exact: true });
    const item = list.locator('.pa-issue').filter({ hasText: 'WhatsApp desconectado' });
    await expect(item).toContainText('Empresa: Empresa Dois');
    await expect(item.getByTestId('platform-alert-reason')).toContainText(reason.title);
    await expect(item).toContainText('Criado em 22/11/2026');
  });
});

test.describe('link para os clientes', () => {
  const bareLink = 'https://wa.me/5513999990352';

  async function openWhatsAppTab(page: Page) {
    await signIn(page);
    await openProfile(page);
    await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
    await expect(
      page.getByRole('region', { name: 'Conexão do WhatsApp', exact: true }),
    ).toBeVisible();
  }

  const card = (page: Page) =>
    page.getByRole('region', { name: 'Link para seus clientes', exact: true });

  test('mostra, copia e abre o link, com a mensagem inicial', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width: 1440, height: 960 });
    await mockChannel(page, 'connected', { mockSettings: false });
    await openWhatsAppTab(page);

    const link = card(page).getByTestId('whatsapp-link');
    const open = card(page).getByRole('link', { name: 'Abrir', exact: true });
    await expect(link).toHaveText(bareLink);
    await expect(open).toHaveAttribute('href', bareLink);
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open).toHaveAttribute('rel', 'noopener');

    const message = card(page).getByLabel('Mensagem inicial (opcional)');
    await message.fill('Olá! Vim pelo Instagram');
    const withText = `${bareLink}?text=Ol%C3%A1!%20Vim%20pelo%20Instagram`;
    await expect(link).toHaveText(withText);
    await expect(open).toHaveAttribute('href', withText);

    await card(page).getByRole('button', { name: 'Copiar link', exact: true }).click();
    await expect(card(page).getByRole('status')).toHaveText('Copiado');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(withText);

    await message.fill('');
    await expect(link).toHaveText(bareLink);
    await expect(open).toHaveAttribute('href', bareLink);
    await expect(card(page).getByRole('status')).toHaveCount(0);
  });

  test('no celular, sem área de transferência, seleciona o link', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => Promise.reject(new Error('denied')) },
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await mockChannel(page, 'connected', { mockSettings: false });
    await openWhatsAppTab(page);

    await card(page)
      .getByLabel('Mensagem inicial (opcional)')
      .fill('Olá! Vim pelo Instagram e quero saber o preço do banho e da tosa');
    await card(page).getByRole('button', { name: 'Copiar link', exact: true }).click();

    await expect(card(page).getByRole('alert')).toContainText('O link está selecionado');
    const link = await card(page).getByTestId('whatsapp-link').innerText();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(link);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('sem número conectado não há cartão', async ({ page }) => {
    await mockChannel(page, 'never', { mockSettings: false });
    await openWhatsAppTab(page);
    await expect(card(page)).toHaveCount(0);
  });
});
