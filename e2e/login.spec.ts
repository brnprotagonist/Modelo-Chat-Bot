import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

test('Daniel signs in and sees only Robinson & Robinson', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();

  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
  await expect(page.getByText('Daniel Prado')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toHaveCount(0);
});
