import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

async function mockPushBrowser(page: Page, permission: 'granted' | 'denied' = 'granted') {
  await page.addInitScript((perm) => {
    class FakeNotification {
      static permission = perm;
      static requestPermission = async () => perm;
    }
    Object.defineProperty(window, 'Notification', {
      configurable: true,
      value: FakeNotification,
    });
    const fake = {
      endpoint: 'https://push.test/e2e-android',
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
  }, permission);
}

async function openNotifications(page: Page) {
  await page.setViewportSize({ width: 390, height: 844 });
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

async function mockAndroid(page: Page) {
  await page.evaluate((ua) => {
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: ua });
    Object.defineProperty(window.navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5,
    });
  }, ANDROID_UA);
}

function guide(page: Page) {
  return page.getByTestId('notif-guide');
}

test('no Android o toque pede a permissão na hora, ativa e oferece a tela inicial', async ({
  page,
}) => {
  await mockPushBrowser(page);
  await openNotifications(page);
  await mockAndroid(page);

  const subscribed = page.waitForResponse(
    (response) =>
      response.url().includes('/api/push/subscriptions') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  expect((await subscribed).status()).toBe(200);
  await expect(page.getByText('Notificações ativadas neste aparelho.')).toBeVisible();
  await expect(guide(page)).toBeHidden();

  // Sem beforeinstallprompt, um guia curto de dois passos.
  await page.getByRole('button', { name: 'Colocar na tela inicial', exact: true }).click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page)).toContainText('Toque no menu ⋮');
  await guide(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(guide(page)).toContainText('Adicionar à tela inicial');
  await guide(page).getByRole('button', { name: 'Concluir', exact: true }).click();
  await expect(guide(page)).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Colocar na tela inicial', exact: true }),
  ).toBeHidden();
});

test('no Android, com beforeinstallprompt, um toque abre o aviso nativo', async ({ page }) => {
  await mockPushBrowser(page);
  await openNotifications(page);
  await mockAndroid(page);
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const win = window as any;
    win.__installPrompted = false;
    const event = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string }>;
    };
    event.prompt = async () => {
      win.__installPrompted = true;
    };
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(event);
  });

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  await expect(page.getByText('Notificações ativadas neste aparelho.')).toBeVisible();
  await page.getByRole('button', { name: 'Colocar na tela inicial', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        () => (window as any).__installPrompted as boolean,
      ),
    )
    .toBe(true);
  await expect(
    page.getByRole('button', { name: 'Colocar na tela inicial', exact: true }),
  ).toBeHidden();
});

test('no Android negado, aparece o guia curto para liberar', async ({ page }) => {
  await mockPushBrowser(page, 'denied');
  await openNotifications(page);
  await mockAndroid(page);

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  await expect(guide(page)).toBeVisible();
  await expect(guide(page)).toContainText('ícone ao lado do endereço');
  await guide(page).getByRole('button', { name: 'Próximo', exact: true }).click();
  await expect(guide(page)).toContainText('Permitir');
  await page.keyboard.press('Escape');
  await expect(guide(page)).toBeHidden();
});

test('instalado (standalone) no Android, a ação de tela inicial não aparece', async ({ page }) => {
  await mockPushBrowser(page);
  await openNotifications(page);
  await mockAndroid(page);
  await page.evaluate(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => {
      const list = original(query);
      if (query.includes('standalone')) {
        Object.defineProperty(list, 'matches', { configurable: true, value: true });
      }
      return list;
    };
  });

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  await expect(page.getByText('Notificações ativadas neste aparelho.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Colocar na tela inicial', exact: true }),
  ).toBeHidden();
});
