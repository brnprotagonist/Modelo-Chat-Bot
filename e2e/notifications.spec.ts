import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/**
 * O Chromium de teste não tem serviço de push real. Permissão e inscrição do
 * navegador são simuladas; a chamada ao backend é a rota de verdade (#464).
 */
async function mockPushBrowser(page: Page) {
  await page.addInitScript(() => {
    class FakeNotification {
      static permission = 'granted';
      static requestPermission = async () => 'granted';
    }
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: FakeNotification,
    });
    const fake = {
      endpoint: 'https://push.test/e2e-notifications',
      expirationTime: null,
      options: { userVisibleOnly: true },
      getKey: () => null,
      toJSON() {
        return {
          endpoint: this.endpoint,
          expirationTime: null,
          keys: { p256dh: 'p256dh-e2e', auth: 'auth-e2e' },
        };
      },
      unsubscribe: async () => true,
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).PushManager.prototype.subscribe = async () => fake;
  });
}

async function openNotifications(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockPushBrowser(page);
  await page.route('**/api/push/public-key', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: true, publicKey: 'chave-publica-de-teste' }),
    }),
  );
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
  await page.goto('/#notificacoes');
  await expect(
    page.getByRole('heading', { name: 'Ativar notificações', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Ativar notificações', exact: true }),
  ).toBeVisible();
}

const IPHONE_CHROME_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
const IPADOS_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';

async function mockIphone(page: Page, standalone: boolean, ua = IPHONE_UA, touch = 5) {
  await page.evaluate(
    ({ ua: agent, installed, points }) => {
      Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: agent });
      Object.defineProperty(window.navigator, 'maxTouchPoints', {
        configurable: true,
        value: points,
      });
      if (installed) {
        Object.defineProperty(window.navigator, 'standalone', {
          configurable: true,
          value: true,
        });
      }
    },
    { ua, installed: standalone, points: touch },
  );
}

function rootInert(page: Page) {
  return page.evaluate(() => document.getElementById('root')?.hasAttribute('inert') ?? false);
}

function guide(page: Page) {
  return page.getByTestId('notif-guide');
}

test('no Safari do iPhone o botão abre o Compartilhar e aponta Adicionar à Tela de Início', async ({
  page,
}) => {
  await openNotifications(page);
  await mockIphone(page, false);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    win.__shareCall = null;
    Object.defineProperty(window.navigator, 'share', {
      configurable: true,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      value: async (data: any) => {
        win.__shareCall = data;
      },
    });
  });

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();

  const shared = await page.evaluate(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => (window as any).__shareCall as { url: string; title: string } | null,
  );
  expect(shared?.title).toBe('Pulso');
  expect(shared?.url).toContain('#notificacoes');

  await expect(guide(page)).toBeVisible();
  await expect.poll(() => rootInert(page)).toBe(true);
  // O passo a passo aparece antes da folha e começa pelo Compartilhar.
  await expect(guide(page)).toContainText('1 de 3');
  await expect(guide(page)).toContainText('Na barra do Safari, toque em Compartilhar.');
  await expect(page.locator('.notif-guide-highlight')).toBeVisible();
  const box = await guide(page).locator('.notif-guide-balloon').boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);

  await guide(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(guide(page)).toContainText('2 de 3');
  await expect(guide(page)).toContainText('Adicionar à Tela de Início');
  await guide(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(guide(page)).toContainText('3 de 3');
  await expect(guide(page)).toContainText('Abra a Pulso pelo ícone');
  await guide(page).getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(guide(page)).toBeHidden();
  await expect.poll(() => rootInert(page)).toBe(false);
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect(focused).toContain('Ativar notificações');
});

test('no Chrome do iPhone o primeiro passo muda e no iPadOS o fluxo é o de instalar', async ({
  page,
}) => {
  await openNotifications(page);
  await mockIphone(page, false, IPHONE_CHROME_UA);
  await page.evaluate(() => {
    Object.defineProperty(window.navigator, 'share', { configurable: true, value: undefined });
  });
  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  await expect(guide(page)).toContainText('Toque em Compartilhar, ao lado do endereço.');
  await expect(guide(page)).not.toContainText('Na barra do Safari');
  await page.keyboard.press('Escape');
  await expect(guide(page)).toBeHidden();

  await mockIphone(page, false, IPADOS_UA, 5);
  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  await expect(guide(page)).toContainText('1 de 3');
  await expect(guide(page)).not.toContainText('Use o Safari no iPhone');
  await guide(page).getByRole('button', { name: 'Pular', exact: true }).click();
  await expect(guide(page)).toBeHidden();
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
  expect(focused).toContain('Ativar notificações');
});

test('sem o Compartilhar, o passo mostra a barra do Safari', async ({ page }) => {
  await openNotifications(page);
  await mockIphone(page, false);
  await page.evaluate(() => {
    Object.defineProperty(window.navigator, 'share', { configurable: true, value: undefined });
  });

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();

  await expect(guide(page)).toBeVisible();
  await expect(guide(page)).toContainText('1 de 3');
  await expect(guide(page)).toContainText('Toque em Compartilhar');
  await expect(page.locator('.notif-guide-safari-share')).toBeVisible();

  await guide(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(guide(page)).toContainText('Adicionar à Tela de Início');
  await page.keyboard.press('Escape');
  await expect(guide(page)).toBeHidden();
});

test('pela Tela de Início o passo final ativa e o teste chama a rota', async ({ page }) => {
  await openNotifications(page);
  await expect(
    page.getByRole('button', { name: 'Enviar notificação de teste', exact: true }),
  ).toBeHidden();
  await mockIphone(page, true);

  let testCalls = 0;
  await page.route('**/api/notifications/push/test', async (route) => {
    testCalls += 1;
    expect(route.request().method()).toBe('POST');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ sent: 1, devices: 1 }),
    });
  });

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page)).toContainText('1 de 2');
  await expect(guide(page)).toContainText('Você abriu pelo ícone');
  await guide(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(guide(page)).toContainText('Ative os avisos');

  const subscribed = page.waitForResponse(
    (response) =>
      response.url().includes('/api/push/subscriptions') && response.request().method() === 'POST',
  );
  await guide(page).getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  expect((await subscribed).status()).toBe(200);
  await expect(guide(page)).toBeHidden();
  await expect(page.getByText('Notificações ativadas neste aparelho.')).toBeVisible();

  await page.getByRole('button', { name: 'Enviar notificação de teste', exact: true }).click();
  await expect(page.getByText('Enviada. Olhe a tela de bloqueio.')).toBeVisible();
  expect(testCalls).toBe(1);
});
