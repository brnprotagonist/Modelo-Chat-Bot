import { expect, test, type APIRequestContext } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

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
      const response = await request.get('http://localhost:3001/__e2e/invites');
      if (!response.ok()) return '';
      const invitations = (await response.json()) as Array<{ to: string; url: string }>;
      url = [...invitations].reverse().find((item) => item.to === email)?.url ?? '';
      return url;
    })
    .not.toBe('');
  return url;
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
  await page.getByLabel('Confirmar senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Criar acesso' }).click();

  await expect(page.getByRole('heading', { name: 'Cliente Novo E2E' })).toBeVisible();
});
