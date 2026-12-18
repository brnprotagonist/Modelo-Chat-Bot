import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const authUrl = process.env.E2E_AUTH_URL ?? 'http://localhost:4010';
const PASSWORD = 'segredo-jornada';
const NEW_PASSWORD = 'segredo-jornada-nova';

type AccessOtp = { code: string | null; resetCode: string | null };

async function accessOtp(request: APIRequestContext, email: string): Promise<AccessOtp> {
  const response = await request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as AccessOtp;
}

function profileTrigger(page: Page) {
  return page.getByRole('button', { name: /^Conta de / });
}

async function signOut(page: Page) {
  await profileTrigger(page).click();
  await page.getByRole('menuitem', { name: 'Sair da conta', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
}

async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
}

// A empresa nova cai no painel com o tour da primeira visita aberto.
async function dismissTour(page: Page) {
  const tour = page.getByTestId('tour');
  await tour.waitFor({ state: 'visible', timeout: 10_000 }).catch(() => undefined);
  if (await tour.isVisible()) {
    await tour.getByRole('button', { name: 'Pular', exact: true }).click();
    await expect(tour).toHaveCount(0);
  }
}

test('cadastro, login, senha nova e Minha conta na mesma conta', async ({
  page,
  request,
}, testInfo) => {
  const stamp = `${testInfo.retry}-${Date.now()}`;
  const email = `jornada-${stamp}@example.test`;
  const companyName = `Empresa Jornada ${stamp}`;

  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Jornada');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${email}`)).toBeVisible();
  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();
  const signup = await accessOtp(request, email);
  expect(signup.code).toMatch(/^\d{6}$/);
  await page.getByLabel('Código').fill(signup.code!);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible();
  await dismissTour(page);

  await signOut(page);
  await signIn(page, email, PASSWORD);
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible();

  await signOut(page);
  await page.getByRole('button', { name: 'Esqueci a senha', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Redefinir senha', exact: true })).toBeVisible();
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Enviar código', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Se esse e-mail existir');
  const reset = await accessOtp(request, email);
  expect(reset.resetCode).toMatch(/^\d{6}$/);
  await page.getByLabel('Código').fill(reset.resetCode!);
  await page.getByLabel('Nova senha').fill(NEW_PASSWORD);
  await page.getByRole('button', { name: 'Redefinir senha', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('Senha redefinida');

  await signIn(page, email, NEW_PASSWORD);
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible();

  await profileTrigger(page).click();
  await page.getByRole('menuitem', { name: 'Minha conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Minha conta', exact: true })).toBeVisible();
  await expect(page.getByLabel('E-mail', { exact: true })).toHaveValue(email);
  await expect(page.getByLabel('E-mail', { exact: true })).toHaveAttribute('readonly', '');
  await page.getByLabel('Nome', { exact: true }).fill('Dona Jornada Nova');
  await page.getByRole('button', { name: 'Salvar nome', exact: true }).click();
  await expect(page.getByText('Nome atualizado.')).toBeVisible();
  await expect(page.locator('.profile-menu-identity strong')).toHaveText('Dona Jornada Nova');

  await signOut(page);
  await expect(profileTrigger(page)).toHaveCount(0);
});
