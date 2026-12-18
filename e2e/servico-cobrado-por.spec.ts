import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openAssistant(page: Page) {
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  const advanced = page.getByRole('button', { name: 'Mais ajustes', exact: true });
  await expect(advanced).toBeVisible();
  const form = page.getByRole('form', { name: 'Rascunho do assistente', exact: true });
  if (!(await form.isVisible())) await advanced.click();
  return form;
}

async function addService(page: Page, service: { name: string; price: string; chargedBy: string }) {
  await page.getByRole('button', { name: /^Adicionar serviço$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Adicionar serviço', exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Nome do serviço').fill(service.name);
  await dialog.getByLabel('Preço em reais').fill(service.price);
  await dialog.getByLabel(/Cobrado por/).fill(service.chargedBy);
  await dialog.getByRole('button', { name: 'Salvar serviço', exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test('serviço com preço e Cobrado por vazio salva; com por turma mostra a base na lista', async ({
  page,
}) => {
  const run = Date.now();
  await signIn(page);
  await openAssistant(page);
  await page.getByRole('button', { name: 'Fechar painel', exact: true }).click();
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    const semBase = `Serviço sem base ${run} ${width}`;
    const comBase = `Treinamento por turma ${run} ${width}`;

    await addService(page, { name: semBase, price: '2000', chargedBy: '' });
    await addService(page, { name: comBase, price: '2000', chargedBy: 'por turma' });

    const semBaseItem = page.locator('.service-list li', { hasText: semBase }).first();
    await expect(semBaseItem).toContainText('R$ 2.000,00');
    await expect(semBaseItem).not.toContainText('por turma');

    const comBaseItem = page.locator('.service-list li', { hasText: comBase }).first();
    await expect(comBaseItem).toContainText('R$ 2.000,00 por turma');

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  }
});
