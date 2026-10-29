import { expect, test } from '@playwright/test';
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');
test('CRM persists contacts through the real API on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  await page.getByText('Novo contato', { exact: true }).click();
  await page.getByLabel('Nome', { exact: true }).fill('Cliente CRM');
  await page.getByLabel('Telefone', { exact: true }).fill('5511999998831');
  await page.getByRole('button', { name: 'Criar contato', exact: true }).click();
  await page.getByRole('button', { name: /Cliente CRM/ }).click();
  await page.getByLabel('Nome do contato').fill('Cliente CRM atualizado');
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
