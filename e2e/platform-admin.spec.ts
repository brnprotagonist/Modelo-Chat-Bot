import { expect, test } from '@playwright/test';

test('platform admin enters one tenant in audited support mode', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
  await expect(page.getByText('Robinson & Robinson Tapeçaria')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toBeVisible();

  await page.getByRole('button', { name: /Acessar painel.*Robinson/ }).click();
  await expect(page.getByText(/Modo suporte Pulso.*Robinson & Robinson Tapeçaria/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await expect(page.getByText('Contato Outro Tenant')).toHaveCount(0);

  await page.getByRole('button', { name: 'Sair do modo suporte' }).click();
  await expect(page.getByRole('heading', { name: 'Empresas' })).toBeVisible();
});
