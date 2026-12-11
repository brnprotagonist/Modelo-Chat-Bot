import { expect, test, type APIRequestContext } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';
const authUrl = process.env.E2E_AUTH_URL ?? 'http://localhost:4010';

async function signInPlatform(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Pulso' })).toBeVisible();
}

async function capturedInviteUrl(request: APIRequestContext, email: string) {
  let url = '';
  await expect
    .poll(async () => {
      const response = await request.get(`${apiUrl}/__e2e/invites`);
      if (!response.ok()) return '';
      const invitations = (await response.json()) as Array<{ to: string; url: string }>;
      url = [...invitations].reverse().find((item) => item.to === email)?.url ?? '';
      return url;
    })
    .not.toBe('');
  return url;
}

async function verificationCode(request: APIRequestContext, email: string) {
  const response = await request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as { code: string | null };
  expect(body.code).toMatch(/^\d{6}$/);
  return body.code!;
}

test('platform admin enters one tenant in audited support mode', async ({ page }) => {
  await signInPlatform(page);
  await expect(page.getByText('Robinson & Robinson Tapeçaria')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toBeVisible();

  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click();
  await expect(page.getByText(/Admin Pulso.*Robinson & Robinson Tapeçaria/)).toBeVisible();
  await expect(
    page.locator('.support-banner').getByText('Admin Pulso', { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('.user-menu strong').getByText('Admin Pulso', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('img', { name: 'Pulso' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await expect(page.getByText('Contato Outro Tenant')).toHaveCount(0);

  await page.getByRole('button', { name: 'Sair do modo suporte' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
});

test('the profile menu signs out so another account can sign in', async ({ page }) => {
  await signInPlatform(page);
  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click();
  await expect(page.locator('.support-banner')).toBeVisible();

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Sair da conta' }).click();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('pulso-support-tenant'))).toBeNull();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();

  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await expect(page.locator('.support-banner')).toHaveCount(0);

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Sair da conta' }).click();
  await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
  await signInPlatform(page);
});

test('the profile menu stays visible and usable on narrower screens', async ({ page }) => {
  for (const width of [1024, 390]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await page.getByLabel('Senha').fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(
      page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' }),
    ).toBeVisible();

    const accountButton = page.getByRole('button', { name: /^Conta de / });
    await expect(accountButton).toBeVisible();
    await accountButton.click();
    await page.getByRole('menuitem', { name: 'Sair da conta' }).click();
    await expect(page.getByRole('button', { name: 'Entrar' })).toBeVisible();
  }
});

test('founder switches to their own company with OWNER access and returns to platform', async ({
  page,
}) => {
  await signInPlatform(page);
  await page.getByRole('button', { name: 'Acessar painel Empresa do fundador' }).click();
  await expect(page.locator('.support-banner')).toHaveCount(0);
  await expect(page.locator('.app-header')).toContainText('Empresa do fundador');
  await page.getByRole('link', { name: 'Assistente' }).click();
  await expect(
    page.getByRole('heading', { name: 'Meu Assistente', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole('region', { name: 'Configuradora do assistente' })).toBeVisible();
  await page.getByRole('button', { name: 'Voltar à administração' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
});

test('Meu Assistente explains permission denial instead of appearing blank in support mode', async ({
  page,
}) => {
  await signInPlatform(page);
  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click();
  await page.getByRole('link', { name: 'Assistente' }).click();
  await expect(page.getByRole('alert')).toContainText(
    'Este acesso não tem permissão para configurar a IA.',
  );
  await expect(page.getByRole('button', { name: 'Sair do modo suporte' })).toBeVisible();
});

test('platform admin suspends a tenant and the owner sees the suspended state until reactivation', async ({
  page,
}) => {
  await signInPlatform(page);
  await page
    .getByRole('button', { name: 'Suspender empresa Robinson & Robinson Tapeçaria' })
    .click();
  await expect(page.getByText('Robinson & Robinson Tapeçaria foi suspensa.')).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(
    page.getByRole('heading', { name: 'Acesso operacional temporariamente suspenso' }),
  ).toBeVisible();
  await expect(page.getByText('Robinson & Robinson Tapeçaria')).toBeVisible();

  await page.context().clearCookies();
  await signInPlatform(page);
  await page
    .getByRole('button', { name: 'Reativar empresa Robinson & Robinson Tapeçaria' })
    .click();
  await expect(page.getByText('Robinson & Robinson Tapeçaria foi reativada.')).toBeVisible();
});

test('platform admin creates a tenant and the invited owner activates access', async ({
  page,
  request,
}) => {
  const ownerEmail = 'owner-invite-e2e@example.test';
  await signInPlatform(page);

  await page.getByRole('button', { name: 'Criar empresa' }).click();
  await page.getByLabel('Nome da empresa').fill('Cliente Novo E2E');
  await page.getByLabel('Nome do proprietário').fill('Maria Silva');
  await page.getByLabel('E-mail do proprietário').fill(ownerEmail);
  await page.getByRole('button', { name: 'Criar empresa e gerar convite' }).click();
  await expect(page.getByText('Empresa criada e convite do proprietário enviado.')).toBeVisible();

  const inviteUrl = await capturedInviteUrl(request, ownerEmail);
  await page.goto(inviteUrl);
  await expect(page.getByText('Você foi convidado para acessar Cliente Novo E2E')).toBeVisible();
  await page.getByLabel('Nome').fill('Maria Silva');
  await page.getByLabel('Criar senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Criar acesso' }).click();

  await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${ownerEmail}`)).toBeVisible();
  await page.getByLabel('Código').fill(await verificationCode(request, ownerEmail));
  await page.getByRole('button', { name: 'Confirmar' }).click();

  await expect(page.getByRole('heading', { name: 'Cliente Novo E2E' })).toBeVisible();
});

test('failed support session validation keeps platform context and restores controls', async ({
  page,
}) => {
  await signInPlatform(page);

  let failNextMe = false;
  await page.route('**/api/me', async (route) => {
    if (failNextMe) {
      failNextMe = false;
      await route.abort('failed');
      return;
    }
    await route.continue();
  });

  failNextMe = true;
  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click();

  await expect(page.getByRole('alert')).toContainText(
    'Não foi possível acessar o painel desta empresa. Tente novamente.',
  );
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Acessar painel.*Robinson/ })).toBeEnabled();
  await expect(page.getByRole('button', { name: /Acessar painel.*Outro Tenant/ })).toBeEnabled();
  expect(
    await page.evaluate(() => window.sessionStorage.getItem('pulso-support-tenant')),
  ).toBeNull();
});

test('support entry is exclusive while tenant validation is pending', async ({ page }) => {
  await signInPlatform(page);

  let releaseMe!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseMe = resolve;
  });
  let intercepted!: () => void;
  const interceptedMe = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  let holdNextMe = false;

  await page.route('**/api/me', async (route) => {
    if (holdNextMe) {
      holdNextMe = false;
      intercepted();
      await release;
    }
    await route.continue();
  });

  holdNextMe = true;
  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click({ noWaitAfter: true });
  await interceptedMe;

  await expect(page.getByRole('button', { name: /Acessar painel.*Outro Tenant/ })).toBeDisabled();
  releaseMe();

  await expect(page.locator('.support-banner')).toContainText('Robinson & Robinson Tapeçaria');
  await expect
    .poll(() => page.evaluate(() => window.sessionStorage.getItem('pulso-support-tenant')))
    .not.toBeNull();
});

test('platform admin grants and removes an unlimited free trial for a company', async ({
  page,
}) => {
  await signInPlatform(page);

  await page
    .getByRole('button', {
      name: 'Isentar de cobrança empresa Robinson & Robinson Tapeçaria',
    })
    .click();
  const enableDialog = page.getByRole('dialog', { name: 'Isentar de cobrança?' });
  await expect(enableDialog).toBeVisible();
  await enableDialog.getByRole('button', { name: 'Isentar de cobrança', exact: true }).click();
  await expect(
    page.getByText('Robinson & Robinson Tapeçaria está isenta de cobrança.'),
  ).toBeVisible();
  await expect(page.getByText('Isenção de cobrança', { exact: true })).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  await page.goto('/#perfil/assinatura');
  const panel = page.getByRole('region', { name: 'Assinatura' });
  await expect(panel.getByTestId('trial-status')).toContainText('Teste grátis sem prazo');
  await expect(panel.getByTestId('trial-status')).not.toContainText('Teste grátis até');
  await expect(panel.getByTestId('trial-status')).not.toContainText('Seu teste grátis acabou');
  await expect(panel.getByRole('button', { name: 'Assinar' })).toHaveCount(0);

  await page.context().clearCookies();
  await signInPlatform(page);
  await page
    .getByRole('button', {
      name: 'Remover isenção empresa Robinson & Robinson Tapeçaria',
    })
    .click();
  const removeDialog = page.getByRole('dialog', { name: 'Remover a isenção?' });
  await expect(removeDialog).toBeVisible();
  await removeDialog.getByRole('button', { name: 'Remover isenção', exact: true }).click();
  await expect(
    page.getByText('Robinson & Robinson Tapeçaria não está mais isenta de cobrança.'),
  ).toBeVisible();
  await expect(page.getByText('Isenção de cobrança', { exact: true })).toHaveCount(0);
});

test('platform admin sees the monthly AI budget warning on the home screen', async ({ page }) => {
  await signInPlatform(page);
  await expect(page.locator('.platform-ai-budget')).toContainText(
    'Orçamento de IA não configurado',
  );

  await page.route('**/api/platform/ai-budget', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ budgetUsd: 10, spentUsd: 8.2, percent: 82, level: 'warn80' }),
    }),
  );
  await page.reload();

  await expect(page.locator('.platform-ai-budget')).toContainText(
    'Gasto de IA passou de 80% do orçamento do mês (US$ 8,20 de US$ 10,00)',
  );
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
});

test('expired platform session cannot be restored by delayed support validation', async ({
  page,
}) => {
  await signInPlatform(page);

  let releaseSupportMe!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseSupportMe = resolve;
  });
  let supportMeIntercepted!: () => void;
  const intercepted = new Promise<void>((resolve) => {
    supportMeIntercepted = resolve;
  });
  let holdNextMe = false;

  await page.route('**/api/me', async (route) => {
    if (holdNextMe) {
      holdNextMe = false;
      supportMeIntercepted();
      await release;
    }
    await route.continue();
  });

  holdNextMe = true;
  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click({ noWaitAfter: true });
  await intercepted;

  await page.route('**/api/platform/tenants', async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":"session_expired"}',
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole('button', { name: 'Criar empresa' }).click();
  await page.getByLabel('Nome da empresa').fill('Expiração E2E');
  await page.getByLabel('Nome do proprietário').fill('Teste Expiração');
  await page.getByLabel('E-mail do proprietário').fill('expired-session-e2e@example.test');
  await page.getByRole('button', { name: 'Criar empresa e gerar convite' }).click();

  await expect(page.getByRole('heading', { name: 'Que bom te ver de novo' })).toBeVisible();
  releaseSupportMe();
  await page.waitForTimeout(400);

  await expect(page.getByRole('heading', { name: 'Que bom te ver de novo' })).toBeVisible();
  await expect(page.locator('.app-header')).toHaveCount(0);
  expect(
    await page.evaluate(() => window.sessionStorage.getItem('pulso-support-tenant')),
  ).toBeNull();
});
