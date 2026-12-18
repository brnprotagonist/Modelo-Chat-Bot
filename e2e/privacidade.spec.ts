import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

test('a tela de login mostra o link da política de privacidade', async ({ page }) => {
  await page.goto('/');
  const link = page.getByRole('link', { name: 'Política de privacidade', exact: true });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', '/privacidade/');
  await link.click();
  await expect(page).toHaveURL(/\/privacidade\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Política de privacidade', exact: true }),
  ).toBeVisible();
});

test('a política abre sem login e traz o contato e o Uso Limitado do Google', async ({ page }) => {
  const response = await page.goto('/privacidade/');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveURL(/\/privacidade\/$/);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Política de privacidade', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('contato@dashblock.fun').first()).toBeVisible();
  await expect(page.getByText(/incluindo os requisitos de Uso Limitado/)).toBeVisible();
  await expect(page.getByRole('link', { name: /^Política de Dados do Usuário/ })).toHaveAttribute(
    'href',
    'https://developers.google.com/terms/api-services-user-data-policy',
  );
  await expect(page.getByLabel('Senha', { exact: true })).toHaveCount(0);
});
