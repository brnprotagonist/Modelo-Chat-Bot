import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';
const webOrigin = process.env.E2E_WEB_URL ?? 'http://localhost:5173';
const evidenceDir = 'docs/engineering/evidence';

async function signIn(page: Page, email: string, password = 'segredo-teste') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

async function openMyAccount(page: Page) {
  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Minha conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Minha conta', exact: true })).toBeVisible();
}

async function changeName(page: Page, name: string) {
  await page.getByLabel('Nome', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Salvar nome', exact: true }).click();
  await expect(page.getByText('Nome atualizado.')).toBeVisible();
}

async function fillPasswordForm(page: Page, currentPassword: string, newPassword: string) {
  await page.getByLabel('Senha atual').fill(currentPassword);
  await page.getByLabel('Nova senha').fill(newPassword);
}

function accountRequest(page: Page, path: string, data: Record<string, unknown>) {
  return page.request.post(`${apiUrl}/api/auth/${path}`, {
    headers: { origin: webOrigin, 'content-type': 'application/json' },
    data,
  });
}

async function restoreAccount(page: Page, changedPassword: string, name: string) {
  // Nome e senha são de usuários compartilhados pela suíte: a restauração
  // roda no finally, então a falha pode ter ocorrido antes ou depois da
  // troca de senha; as duas tentativas cobrem os dois estados.
  try {
    await accountRequest(page, 'change-password', {
      currentPassword: changedPassword,
      newPassword: 'segredo-teste',
      revokeOtherSessions: true,
    });
  } catch {
    // A senha ainda é a original: a segunda tentativa abaixo a mantém.
  }
  try {
    await accountRequest(page, 'change-password', {
      currentPassword: 'segredo-teste',
      newPassword: 'segredo-teste',
      revokeOtherSessions: true,
    });
    await accountRequest(page, 'update-user', { name });
  } catch {
    // Restauração em finally não pode mascarar o erro original do teste.
  }
}

test('troca nome e senha no painel, encerra a outra sessão e entra com a senha nova', async ({
  page,
  browser,
}) => {
  await signIn(page, 'daniel-e2e@example.test');
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();

  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signIn(otherPage, 'daniel-e2e@example.test');
  await expect(
    otherPage.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();

  try {
    await openMyAccount(page);
    await expect(
      page.getByRole('link', { name: 'Perfil da empresa', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue('daniel-e2e@example.test');
    await expect(page.getByLabel('E-mail', { exact: true })).toHaveAttribute('readonly', '');
    await page.screenshot({
      path: `${evidenceDir}/minha-conta-1440.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 390, height: 1400 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
    await page.screenshot({
      path: `${evidenceDir}/minha-conta-390.png`,
      fullPage: true,
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1280, height: 900 });

    await changeName(page, 'Daniel Prado Renomeado');
    // O cabeçalho lê o estado da sessão: o nome novo aparece sem recarregar.
    await expect(page.locator('.profile-menu-identity strong')).toHaveText(
      'Daniel Prado Renomeado',
    );

    await fillPasswordForm(page, 'senha-atual-errada', 'senha-nova-375');
    await page.getByRole('button', { name: 'Alterar senha', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('Senha atual incorreta.');

    await fillPasswordForm(page, 'segredo-teste', 'senha-nova-375');
    await page.getByRole('button', { name: 'Alterar senha', exact: true }).click();
    await expect(
      page.getByText('Senha alterada. As outras sessões foram encerradas.'),
    ).toBeVisible();

    // A outra sessão morre no backend, não só na tela desta janela.
    expect((await otherPage.request.get(`${apiUrl}/api/me`)).status()).toBe(401);
    await otherPage.reload();
    await expect(otherPage.getByRole('button', { name: 'Entrar', exact: true })).toBeVisible();
    await otherPage.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await otherPage.getByLabel('Senha', { exact: true }).fill('senha-nova-375');
    await otherPage.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(
      otherPage.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
    ).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);

    const restoredPassword = await accountRequest(page, 'change-password', {
      currentPassword: 'senha-nova-375',
      newPassword: 'segredo-teste',
      revokeOtherSessions: true,
    });
    expect(restoredPassword.ok()).toBeTruthy();
    const restoredName = await accountRequest(page, 'update-user', { name: 'Daniel Prado' });
    expect(restoredName.ok()).toBeTruthy();
  } finally {
    await restoreAccount(page, 'senha-nova-375', 'Daniel Prado');
    await other.close();
  }
});

test('a administração também abre Minha conta pelo menu do perfil', async ({ page }) => {
  await signIn(page, 'platform-e2e@example.test');
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Menu do perfil', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Minha conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Minha conta', exact: true })).toBeVisible();
  await expect(page.locator('.profile-menu-identity strong')).toHaveText('Admin Pulso');
  try {
    await changeName(page, 'Admin Pulso Novo');
    await expect(page.locator('.profile-menu-identity strong')).toHaveText('Admin Pulso Novo');

    await fillPasswordForm(page, 'segredo-teste', 'senha-admin-375');
    await page.getByRole('button', { name: 'Alterar senha', exact: true }).click();
    await expect(
      page.getByText('Senha alterada. As outras sessões foram encerradas.'),
    ).toBeVisible();

    const restoredPassword = await accountRequest(page, 'change-password', {
      currentPassword: 'senha-admin-375',
      newPassword: 'segredo-teste',
      revokeOtherSessions: true,
    });
    expect(restoredPassword.ok()).toBeTruthy();
    const restoredName = await accountRequest(page, 'update-user', { name: 'Admin Pulso' });
    expect(restoredName.ok()).toBeTruthy();

    await page.getByRole('button', { name: 'Voltar ao painel', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
  } finally {
    await restoreAccount(page, 'senha-admin-375', 'Admin Pulso');
  }
});
