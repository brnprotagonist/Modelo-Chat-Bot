import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Entrada do Perfil da empresa no painel redesenhado: no computador é o link do
 * menu lateral; no celular, o link dentro da folha "Mais opções". Devolve o
 * mesmo tipo de elemento nos dois casos para os testes medirem o toque.
 */
export async function profileEntry(page: Page): Promise<Locator> {
  const sidebar = page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Perfil da empresa', exact: true });
  if (await sidebar.isVisible()) return sidebar;

  await page
    .getByRole('navigation', { name: 'Navegação mobile', exact: true })
    .getByRole('button', { name: 'Mais', exact: true })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Mais opções', exact: true });
  await expect(sheet).toBeVisible();
  return sheet.getByRole('link', { name: 'Perfil da empresa', exact: true });
}

/** Abre o Perfil da empresa pelo menu que estiver disponível na largura atual. */
export async function openProfile(page: Page): Promise<void> {
  await (await profileEntry(page)).click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
}
