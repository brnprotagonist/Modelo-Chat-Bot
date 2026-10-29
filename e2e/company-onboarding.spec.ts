import { expect, test } from '@playwright/test';

test('cancelled Meta authorization releases its nonce and allows an immediate fresh attempt', async ({
  page,
}) => {
  let starts = 0;
  const cancelled: string[] = [];
  let completions = 0;
  await page.addInitScript(() => {
    (window as unknown as { FB: unknown }).FB = {
      init() {},
      login(callback: (result: unknown) => void) {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: 'https://www.facebook.com',
            data: { type: 'WA_EMBEDDED_SIGNUP', event: 'CANCEL' },
          }),
        );
        callback({});
      },
    };
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/onboarding/config') return route.fulfill({ json: { enabled: true } });
    if (path === '/api/me')
      return route.fulfill({
        json: {
          user: { id: 'owner', name: 'Maria', email: 'maria@example.test' },
          scope: 'TENANT',
          onboardingPending: true,
          tenant: {
            id: 'tenant',
            name: 'Clínica Maria',
            slug: 'clinica',
            role: 'OWNER',
            operationalStatus: 'ACTIVE',
          },
        },
      });
    if (path === '/api/onboarding')
      return route.fulfill({
        json: {
          status: {
            connectionState: 'NOT_CONNECTED',
            displayPhoneNumber: null,
            aiEnabled: false,
            assistantReady: false,
          },
          connectionAvailable: true,
          runtimeReady: false,
        },
      });
    if (path === '/api/onboarding/connection/start') {
      starts++;
      return route.fulfill({
        json: {
          state: String(starts).repeat(43),
          appId: '123',
          configId: '456',
          graphApiVersion: 'v25.0',
        },
      });
    }
    if (path === '/api/onboarding/connection/cancel') {
      cancelled.push(route.request().postDataJSON().state as string);
      return route.fulfill({ json: { cancelled: true } });
    }
    if (path === '/api/onboarding/connection/complete') completions++;
    return route.fulfill({ status: 404, json: { error: 'unexpected_request' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Preparar conexão' }).click();
  await page.getByRole('button', { name: 'Continuar na Meta' }).click();
  await expect(page.getByRole('button', { name: 'Preparar conexão' })).toBeEnabled();
  expect(cancelled).toEqual(['1'.repeat(43)]);
  await page.getByRole('button', { name: 'Preparar conexão' }).click();
  await page.getByRole('button', { name: 'Cancelar preparação' }).click();
  await expect(page.getByRole('button', { name: 'Preparar conexão' })).toBeEnabled();
  expect(starts).toBe(2);
  expect(cancelled).toEqual(['1'.repeat(43), '2'.repeat(43)]);
  expect(completions).toBe(0);
});

test('new company can open the merged assistant and preview without enabling live AI', async ({
  page,
  isMobile,
}) => {
  let activated = false;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/onboarding/config') return route.fulfill({ json: { enabled: true } });
    if (path === '/api/me')
      return route.fulfill({
        json: {
          user: { id: 'owner', name: 'Maria', email: 'maria@example.test' },
          scope: 'TENANT',
          onboardingPending: true,
          tenant: {
            id: 'tenant',
            name: 'Clínica Maria',
            slug: 'clinica',
            role: 'OWNER',
            operationalStatus: 'ACTIVE',
          },
        },
      });
    if (path === '/api/onboarding')
      return route.fulfill({
        json: {
          status: {
            connectionState: 'CONNECTED',
            displayPhoneNumber: '+5511999999999',
            aiEnabled: false,
            assistantReady: false,
            syncState: 'COMPLETE',
            syncProgress: 100,
            syncCanStart: false,
          },
          connectionAvailable: true,
          runtimeReady: true,
        },
      });
    if (path === '/api/settings/assistant')
      return route.fulfill({
        json: {
          enabled: true,
          canEdit: true,
          draft: null,
          suggestions: [],
          capabilities: { simulation: false, publishing: false },
        },
      });
    if (path === '/api/onboarding/activate') activated = true;
    return route.fulfill({ status: 404, json: { error: 'unexpected_request' } });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Ativar atendimento da IA' })).toBeDisabled();
  if (isMobile) {
    await page.getByRole('button', { name: 'Mais', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Meu Assistente' }).click();
  } else {
    await page.getByRole('link', { name: 'Meu Assistente' }).click();
  }
  await page.getByRole('button', { name: 'Abrir Meu Assistente' }).click();
  await expect(page.getByRole('form', { name: 'Rascunho do assistente' })).toBeVisible();
  await page.getByPlaceholder('Mensagem', { exact: true }).fill('Olá');
  await page.getByRole('button', { name: 'Enviar teste' }).click();
  await expect(page.getByRole('log', { name: 'Conversa de teste' })).toContainText('Olá');
  expect(activated).toBe(false);
});

test('does not offer activation until protocol synchronization is complete', async ({ page }) => {
  let complete = false;
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/onboarding/config') return route.fulfill({ json: { enabled: true } });
    if (path === '/api/me')
      return route.fulfill({
        json: {
          user: { id: 'owner', name: 'Maria', email: 'maria@example.test' },
          scope: 'TENANT',
          onboardingPending: true,
          tenant: {
            id: 'tenant',
            name: 'Clínica Maria',
            slug: 'clinica',
            role: 'OWNER',
            operationalStatus: 'ACTIVE',
          },
        },
      });
    if (path === '/api/onboarding')
      return route.fulfill({
        json: {
          status: {
            connectionState: 'CONNECTED',
            displayPhoneNumber: '+5511999999999',
            aiEnabled: false,
            assistantReady: true,
            syncState: complete ? 'COMPLETE' : 'PENDING',
            syncProgress: complete ? 100 : 55,
            syncCanStart: false,
          },
          connectionAvailable: true,
          runtimeReady: true,
        },
      });
    return route.fulfill({ status: 404, json: { error: 'unexpected_request' } });
  });
  await page.goto('/');
  await page.getByLabel('Revisei a configuração, fiz o teste e quero ativar a IA.').check();
  await expect(page.getByRole('button', { name: 'Ativar atendimento da IA' })).toBeDisabled();
  await expect(page.getByText(/Preparando a conexão: 55%/)).toBeVisible();
  complete = true;
  await page.getByRole('button', { name: 'Atualizar verificações' }).click();
  await expect(page.getByText('Preparação da conexão concluída.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ativar atendimento da IA' })).toBeEnabled();
});

test('completes the Business App event without a browser-supplied phone number', async ({
  page,
}) => {
  let connected = false;
  let completion: Record<string, unknown> | null = null;
  await page.addInitScript(() => {
    (window as unknown as { FB: unknown }).FB = {
      init() {},
      login(callback: (result: unknown) => void) {
        callback({ authResponse: { code: 'temporary-code' } });
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: 'https://www.facebook.com',
            data: JSON.stringify({
              type: 'WA_EMBEDDED_SIGNUP',
              event: 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING',
              data: { waba_id: '555' },
            }),
          }),
        );
      },
    };
  });
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/onboarding/config') return route.fulfill({ json: { enabled: true } });
    if (path === '/api/me')
      return route.fulfill({
        json: {
          user: { id: 'owner', name: 'Maria', email: 'maria@example.test' },
          scope: 'TENANT',
          onboardingPending: true,
          tenant: {
            id: 'tenant',
            name: 'Clínica Maria',
            slug: 'clinica',
            role: 'OWNER',
            operationalStatus: 'ACTIVE',
          },
        },
      });
    if (path === '/api/onboarding')
      return route.fulfill({
        json: {
          status: {
            connectionState: connected ? 'CONNECTED' : 'NOT_CONNECTED',
            displayPhoneNumber: connected ? '+5511999999999' : null,
            aiEnabled: false,
            assistantReady: false,
          },
          connectionAvailable: true,
          runtimeReady: false,
        },
      });
    if (path === '/api/onboarding/connection/start')
      return route.fulfill({
        json: { state: 'a'.repeat(43), appId: '123', configId: '456', graphApiVersion: 'v25.0' },
      });
    if (path === '/api/onboarding/connection/complete') {
      completion = route.request().postDataJSON();
      connected = true;
      return route.fulfill({ json: { connected: true, coexistence: true } });
    }
    return route.fulfill({ status: 404, json: { error: 'unexpected_request' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Preparar conexão' }).click();
  await page.getByRole('button', { name: 'Continuar na Meta' }).click();
  await expect(page.getByText('Conectado: +5511999999999')).toBeVisible();
  expect(completion).toEqual({ wabaId: '555', code: 'temporary-code', state: 'a'.repeat(43) });
  await expect(page.getByRole('button', { name: 'Ativar atendimento da IA' })).toBeDisabled();
});

test('a new owner creates an isolated company and sees real connection blockers before activation', async ({
  page,
}, testInfo) => {
  let stage: 'anonymous' | 'authenticated' | 'company' = 'anonymous';
  let companiesCreated = 0;
  const user = { id: 'owner', name: 'Maria', email: 'maria@example.test' };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/onboarding/config') return route.fulfill({ json: { enabled: true } });
    if (path === '/api/auth/sign-up/email') {
      stage = 'authenticated';
      return route.fulfill({ json: { user } });
    }
    if (path === '/api/me')
      return stage === 'anonymous'
        ? route.fulfill({ status: 401, json: { error: 'unauthenticated' } })
        : route.fulfill({
            json:
              stage === 'authenticated'
                ? { user, scope: 'ONBOARDING', tenant: null }
                : {
                    user,
                    scope: 'TENANT',
                    onboardingPending: true,
                    tenant: {
                      id: 'tenant',
                      name: 'Clínica Maria',
                      slug: 'clinica-maria',
                      role: 'OWNER',
                      operationalStatus: 'ACTIVE',
                    },
                  },
          });
    if (path === '/api/onboarding/company') {
      companiesCreated++;
      stage = 'company';
      return route.fulfill({ status: 201, json: { status: 'created', tenantId: 'tenant' } });
    }
    if (path === '/api/onboarding')
      return route.fulfill({
        json: {
          status: {
            connectionState: 'NOT_CONNECTED',
            displayPhoneNumber: null,
            aiEnabled: false,
            assistantReady: false,
          },
          connectionAvailable: false,
          runtimeReady: false,
        },
      });
    return route.fulfill({ status: 404, json: { error: 'unexpected_request' } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta para minha empresa' }).click();
  await page.getByLabel('Seu nome').fill('Maria');
  await page.getByLabel('E-mail', { exact: true }).fill('maria@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('senha-teste-123');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Cadastre sua empresa' })).toBeVisible();
  await page.getByLabel('Nome da empresa').fill('Clínica Maria');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Prepare sua empresa para atender' }),
  ).toBeVisible();
  await expect(
    page.getByText('A conexão oficial está aguardando habilitação pela Pulso.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ativar atendimento da IA' })).toBeDisabled();
  await page.getByLabel('Revisei a configuração, fiz o teste e quero ativar a IA.').check();
  await expect(page.getByRole('button', { name: 'Ativar atendimento da IA' })).toBeDisabled();
  await expect(page.getByTestId('quick-stat')).toHaveCount(0);
  expect(companiesCreated).toBe(1);
  await page.screenshot({ path: testInfo.outputPath('company-setup.png'), fullPage: true });
});
