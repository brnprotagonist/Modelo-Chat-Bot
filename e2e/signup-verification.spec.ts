import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const authUrl = 'http://localhost:4010';
const password = 'segredo-verificacao';

let sequence = 0;

function uniqueEmail(label: string) {
  sequence += 1;
  return `verificacao-${label}-${Date.now()}-${sequence}@example.test`;
}

type SignupCode = { code: string | null; sends: number; verified: boolean };

async function readSignupCode(request: APIRequestContext, email: string): Promise<SignupCode> {
  const response = await request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as SignupCode;
}

async function expectCode(request: APIRequestContext, email: string) {
  const body = await readSignupCode(request, email);
  expect(body.code).toMatch(/^\d{6}$/);
  expect(body.verified).toBe(false);
  return body;
}

async function openSignup(page: Page, email: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Verificação');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${email}`)).toBeVisible();
}

async function confirmCode(page: Page, code: string) {
  await page.getByLabel('Código').fill(code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
}

async function confirmSignup(page: Page, request: APIRequestContext, email: string) {
  const { code } = await expectCode(request, email);
  await confirmCode(page, code!);
  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
}

test('o código certo cria a empresa logo em seguida sem 403', async ({ page, request }) => {
  const email = uniqueEmail('certo');
  await openSignup(page, email);
  await confirmSignup(page, request, email);

  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();
  const companyName = `Empresa Código ${Date.now()}`;
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  // #389 aposentou a página de setup: a empresa nova entra direto no painel,
  // no primeiro passo pendente dos Primeiros passos (o Meu Assistente).
  await expect(page.getByRole('heading', { name: companyName })).toBeVisible();
  await expect(page).toHaveURL(/#assistente$/);
});

test('o código errado avisa e deixa digitar o certo', async ({ page, request }) => {
  const email = uniqueEmail('errado');
  await openSignup(page, email);

  await confirmCode(page, '000000');
  await expect(page.getByRole('alert')).toHaveText('Código incorreto ou expirado');
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();

  await confirmSignup(page, request, email);
});

test('o reenvio espera 60 s com contagem e depois envia outro código', async ({
  page,
  request,
}) => {
  const email = uniqueEmail('reenvio');
  await openSignup(page, email);

  const resend = page.getByRole('button', { name: /^Reenviar código em \d+ s$/ });
  await expect(resend).toBeVisible();
  await expect(resend).toBeDisabled();
  expect((await expectCode(request, email)).sends).toBe(1);

  await page.reload();
  const idleResend = page.getByRole('button', { name: 'Reenviar código', exact: true });
  await expect(idleResend).toBeEnabled();
  await idleResend.click();

  await expect(page.getByRole('button', { name: /^Reenviar código em \d+ s$/ })).toBeDisabled();
  expect((await expectCode(request, email)).sends).toBe(2);

  await confirmSignup(page, request, email);
});

test('recarregar retoma a etapa real sem enviar outro código', async ({ page, request }) => {
  const email = uniqueEmail('retomar');
  await openSignup(page, email);
  const before = await expectCode(request, email);

  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${email}`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reenviar código', exact: true })).toBeEnabled();
  expect((await readSignupCode(request, email)).sends).toBe(before.sends);

  await confirmSignup(page, request, email);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();
});

test('trocar de e-mail na etapa do código volta ao formulário e o recarregar mostra o login', async ({
  page,
}) => {
  const email = uniqueEmail('troca-codigo');
  await openSignup(page, email);

  await page.getByRole('button', { name: 'Usar outro e-mail', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await expect(page.getByLabel('E-mail')).toHaveValue('');

  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
});

test('trocar de e-mail na etapa da empresa encerra a sessão', async ({ page, request }) => {
  const email = uniqueEmail('troca-empresa');
  await openSignup(page, email);
  await confirmSignup(page, request, email);

  await page.getByRole('button', { name: 'Usar outro e-mail', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();

  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
});

test('cadastro com e-mail existente cai na mesma tela do cadastro novo', async ({ page }) => {
  const email = 'daniel-e2e@example.test';
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.getByLabel('Seu nome').fill('Já Tenho Conta');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(page.getByText(`Enviamos um código para ${email}`)).toBeVisible();
  await expect(page.getByText(`Entrando como ${email}`)).toBeVisible();
  await expect(page.getByText('Já existe uma conta com este e-mail')).toHaveCount(0);
});

test('o 6º cadastro em uma hora mostra a espera em minutos', async ({ page, request }) => {
  const email = uniqueEmail('limite');
  const origin = { origin: 'http://localhost:5173', 'content-type': 'application/json' };

  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = await request.post('http://localhost:3001/api/auth/sign-up/email', {
      headers: origin,
      data: { name: 'Limite Cadastro', email, password: password },
    });
    expect(response.status()).toBe(200);
  }

  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.getByLabel('Seu nome').fill('Limite Cadastro');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await expect(page.getByRole('alert')).toHaveText(
    /Muitas tentativas\. Tente de novo em \d+ minutos?\./,
  );
  await expect(page.getByRole('button', { name: 'Criar conta', exact: true })).toBeEnabled();
});
