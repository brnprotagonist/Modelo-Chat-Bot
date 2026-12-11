import { expect, type Page } from '@playwright/test';

/**
 * O design tirou o botão "Perfil da empresa" do cabeçalho: a página abre pelo
 * menu da conta, que existe igual no computador e no celular.
 */
export async function openProfile(page: Page) {
  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Perfil da empresa', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
}
