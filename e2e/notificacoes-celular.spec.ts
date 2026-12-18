import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const evidenceDir = 'docs/engineering/evidence';

async function signIn(page: Page, email: string, password = 'segredo-teste') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

/**
 * O Chromium de teste não tem serviço de push real. A permissão e a inscrição
 * do navegador são simuladas; a chamada ao backend é a rota de verdade (issue #464).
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
      endpoint: 'https://push.test/e2e-notificacoes',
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

test('ativa as notificações no celular e mostra o botão de teste', async ({ page }) => {
  await mockPushBrowser(page);
  await page.route('**/api/push/public-key', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: true, publicKey: 'chave-publica-de-teste' }),
    }),
  );

  await signIn(page, 'daniel-e2e@example.test');
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Ativar notificações', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Ativar notificações', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Neste aparelho')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enviar notificação de teste', exact: true }),
  ).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 900 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
  await page.screenshot({
    path: `${evidenceDir}/notificacoes-1280.png`,
    fullPage: true,
    animations: 'disabled',
  });

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  }
  await page.screenshot({
    path: `${evidenceDir}/notificacoes-celular-390.png`,
    fullPage: true,
    animations: 'disabled',
  });

  const subscribed = page.waitForResponse(
    (response) =>
      response.url().includes('/api/push/subscriptions') && response.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  expect((await subscribed).status()).toBe(200);
  await expect(page.getByText('Notificações ativadas neste aparelho.')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Desativar neste aparelho', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Enviar notificação de teste', exact: true }),
  ).toBeVisible();
});
