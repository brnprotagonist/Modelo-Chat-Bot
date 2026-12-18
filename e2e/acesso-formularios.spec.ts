import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';
const evidenceDir = 'docs/engineering/evidence';

async function expectNoHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

async function openSignup(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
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

test('login: o olho mostra e esconde a senha e o fluxo inteiro passa em 390 px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel('E-mail')).toBeFocused();
  await expect(page.getByLabel('E-mail')).toHaveAttribute('autocomplete', 'email');

  const password = page.getByLabel('Senha', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveAttribute('autocomplete', 'current-password');

  const toggle = page.getByRole('button', { name: 'Mostrar senha', exact: true });
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  const passwordId = await password.getAttribute('id');
  expect(passwordId).toBeTruthy();
  await expect(toggle).toHaveAttribute('aria-controls', passwordId!);
  await toggle.click();
  await expect(page.getByLabel('Senha', { exact: true })).toHaveAttribute('type', 'text');
  await expect(page.getByRole('button', { name: 'Ocultar senha', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Ocultar senha', exact: true }).click();
  await expect(page.getByLabel('Senha', { exact: true })).toHaveAttribute('type', 'password');

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expectNoHorizontalScroll(page);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${evidenceDir}/acesso-login-390.png`, fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${evidenceDir}/acesso-login-1280.png`, fullPage: true });

  // O fluxo de entrada termina no painel, ainda na largura do celular.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();
});

test('cadastro: senha curta é recusada, erro recebe foco e o e-mail vai em minúsculas', async ({
  page,
}) => {
  const stamp = Date.now();
  await openSignup(page);
  await page.getByLabel('Seu nome').fill('Formulário Único');
  await page.getByLabel('E-mail').fill(`  Formulario.${stamp}@Example.TEST  `);

  const password = page.getByLabel('Senha', { exact: true });
  await expect(password).toHaveAttribute('autocomplete', 'new-password');
  await password.fill('curta');
  await expect(page.getByText('Força da senha: Fraca')).toBeVisible();
  await page.getByRole('button', { name: 'Mostrar senha', exact: true }).click();
  await expect(page.getByLabel('Senha', { exact: true })).toHaveAttribute('type', 'text');

  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toHaveText('A senha precisa ter pelo menos 8 caracteres.');
  await expect(alert).toBeFocused();

  await page.getByLabel('Senha', { exact: true }).fill('senha-com-variedade-1A');
  await expect(page.getByText('Força da senha: Forte')).toBeVisible();
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(`Enviamos um código para formulario.${stamp}@example.test`),
  ).toBeVisible();
  const code = page.getByLabel('Código');
  await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(code).toHaveAttribute('inputmode', 'numeric');
  await expect(code).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${evidenceDir}/acesso-codigo-390.png`, fullPage: true });
});

test('convite: senha com menos de 8 caracteres é recusada e o olho funciona', async ({
  page,
  request,
}) => {
  const invitee = `formulario-convite-${Date.now()}@example.test`;
  await signIn(page);
  await page.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
  await page.getByRole('tab', { name: 'Equipe', exact: true }).click();
  const inviteForm = page.locator('form.team-invite-form');
  await inviteForm.getByLabel('E-mail do integrante').fill(invitee);
  await inviteForm.getByRole('button', { name: 'Gerar convite', exact: true }).click();
  await expect(page.locator('.pending-invite').filter({ hasText: invitee })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(await capturedInviteUrl(request, invitee));
  await expect(page.getByRole('heading', { name: /^Você foi convidado/ })).toBeVisible();
  await page.getByLabel('Nome').fill('Convidado Formulário');
  await page.getByLabel('Criar senha').fill('curta');
  await expect(page.getByText('Força da senha: Fraca')).toBeVisible();
  await page.getByRole('button', { name: 'Criar acesso', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('A senha precisa ter pelo menos 8 caracteres.');
  await expect(page.getByRole('heading', { name: /^Você foi convidado/ })).toBeVisible();

  await page.getByLabel('Criar senha').fill('segredo-teste');
  const toggle = page.getByRole('button', { name: 'Mostrar senha', exact: true });
  await toggle.click();
  await expect(page.getByLabel('Criar senha')).toHaveAttribute('type', 'text');
  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${evidenceDir}/acesso-convite-390.png`, fullPage: true });
});

test('redefinir senha: olho na senha nova e erro de código anunciado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: 'Esqueci a senha', exact: true }).click();
  await page.getByLabel('E-mail').fill('nao-existe-formulario@example.test');
  await page.getByRole('button', { name: 'Enviar código', exact: true }).click();

  const newPassword = page.getByLabel('Nova senha');
  await expect(newPassword).toHaveAttribute('autocomplete', 'new-password');
  await page.getByRole('button', { name: 'Mostrar senha', exact: true }).click();
  await expect(page.getByLabel('Nova senha')).toHaveAttribute('type', 'text');

  await page.getByLabel('Código').fill('000000');
  await newPassword.fill('segredo-novo-1A');
  await page.getByRole('button', { name: 'Redefinir senha', exact: true }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Código incorreto ou expirado');
  await expect(alert).toBeFocused();

  await expectNoHorizontalScroll(page);
  await page.screenshot({ path: `${evidenceDir}/acesso-redefinir-390.png`, fullPage: true });
});
