import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const fakeAuthUrl = 'http://localhost:4010';
const apiUrl = 'http://localhost:3001';
const sessionDataCookie = '__Secure-neon-auth.local.session_data';

type Otp = { code: string | null; attempts: number; sends: number; verified: boolean };

async function readOtp(
  request: APIRequestContext,
  email: string,
  type: 'email-verification' | 'forget-password',
): Promise<Otp> {
  const response = await request.get(
    `${fakeAuthUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}&type=${type}`,
  );
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as Otp;
  expect(body.code).toMatch(/^\d{6}$/);
  return body;
}

async function expireOtp(request: APIRequestContext, email: string) {
  const response = await request.post(`${fakeAuthUrl}/__e2e/email-otp/expire`, {
    data: { email, type: 'forget-password' },
  });
  expect(response.ok()).toBeTruthy();
}

async function createAccount(
  page: Page,
  request: APIRequestContext,
  email: string,
  company: string,
) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await page.getByLabel('Seu nome').fill('Dona Senha');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
  const code = await readOtp(request, email, 'email-verification');
  await page.getByLabel('Código').fill(code.code!);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Criar empresa' })).toBeVisible();
  await page.getByLabel('Nome da empresa').fill(company);
  await page.getByRole('button', { name: 'Criar empresa' }).click();
  await expect(page.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();
}

async function signIn(page: Page, email: string, password: string) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

async function requestResetCode(page: Page, email: string) {
  await page.getByRole('button', { name: 'Esqueci ou quero definir minha senha' }).click();
  await page.getByLabel('E-mail').fill(email);
  await page.getByRole('button', { name: 'Enviar código' }).click();
  await expect(page.getByRole('heading', { name: 'Redefinir senha' })).toBeVisible();
}

async function resetPassword(page: Page, code: string, password: string) {
  await page.getByLabel('Código').fill(code);
  await page.getByLabel('Nova senha').fill(password);
  await page.getByRole('button', { name: 'Salvar nova senha' }).click();
}

test('pede código, redefine a senha e entra com a nova senha', async ({ page, request }) => {
  const stamp = Date.now();
  const email = `senha-otp-${stamp}@example.test`;
  await createAccount(page, request, email, `Empresa Senha ${stamp}`);

  await page.context().clearCookies();
  await page.goto('/');
  await requestResetCode(page, email);
  await expect(page.getByRole('status')).toContainText('Se esse e-mail existir');

  const otp = await readOtp(request, email, 'forget-password');
  await resetPassword(page, otp.code!, 'nova-senha-372');
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Senha redefinida');

  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('alert')).toHaveText('E-mail ou senha inválidos.');

  await page.getByLabel('Senha').fill('nova-senha-372');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();
});

test('código errado ou expirado mostra erro claro', async ({ page, request }) => {
  const stamp = Date.now();
  const email = `senha-erro-${stamp}@example.test`;
  await createAccount(page, request, email, `Empresa Erro ${stamp}`);

  await page.context().clearCookies();
  await page.goto('/');
  await requestResetCode(page, email);

  await resetPassword(page, '000000', 'nova-senha-372');
  await expect(page.getByRole('alert')).toHaveText(
    'Código incorreto ou expirado. Peça um novo código.',
  );

  const otp = await readOtp(request, email, 'forget-password');
  await expireOtp(request, email);
  await resetPassword(page, otp.code!, 'nova-senha-372');
  await expect(page.getByRole('alert')).toHaveText(
    'Código incorreto ou expirado. Peça um novo código.',
  );
});

test('a outra sessão aberta recebe 401 depois do reset', async ({ page, browser, request }) => {
  const stamp = Date.now();
  const email = `senha-sessoes-${stamp}@example.test`;
  await createAccount(page, request, email, `Empresa Sessões ${stamp}`);

  const second = await browser.newContext({ baseURL: 'http://localhost:5173' });
  const secondPage = await second.newPage();
  await signIn(secondPage, email, 'segredo-teste');
  await expect(secondPage.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/');
  await requestResetCode(page, email);
  const otp = await readOtp(request, email, 'forget-password');
  await resetPassword(page, otp.code!, 'nova-senha-372');
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();

  // O proxy do Neon Auth guarda a sessão por cinco minutos; a leitura sem cache é a autoritativa.
  const session = await second.request.get(
    `${apiUrl}/api/auth/get-session?disableCookieCache=true`,
  );
  expect(session.status()).toBe(401);

  await second.clearCookies({ name: sessionDataCookie });
  await secondPage.reload();
  await expect(secondPage.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();

  await signIn(secondPage, email, 'nova-senha-372');
  await expect(secondPage.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();
  await second.close();
});

test('e-mail inexistente vê a mesma mensagem neutra', async ({ page, request }) => {
  const stamp = Date.now();
  const email = `senha-neutra-${stamp}@example.test`;
  await createAccount(page, request, email, `Empresa Neutra ${stamp}`);

  await page.context().clearCookies();
  await page.goto('/');
  await requestResetCode(page, email);
  const existing = await page.getByRole('status').textContent();

  await page.getByRole('button', { name: 'Usar outro e-mail' }).click();
  const unknown = `senha-nao-existe-${stamp}@example.test`;
  await page.getByLabel('E-mail').fill(unknown);
  await page.getByRole('button', { name: 'Enviar código' }).click();
  await expect(page.getByRole('heading', { name: 'Redefinir senha' })).toBeVisible();
  const missing = await page.getByRole('status').textContent();

  expect(missing).toContain('Se esse e-mail existir');
  expect(missing).toBe(existing?.replace(email, unknown));
});
