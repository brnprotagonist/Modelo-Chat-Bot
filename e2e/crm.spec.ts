import { expect, test } from '@playwright/test';
import { Pool } from 'pg';
import { createDatabase } from '@pulso/database';
test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');

const stages = [
  'Novo',
  'Em atendimento',
  'Aguardando orçamento',
  'Orçamento enviado',
  'Aguardando pagamento',
  'Comprovante enviado',
  'Comprou',
  'Sem interesse',
];

test('CRM persists contacts through the real API on desktop and mobile', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('other@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
  const settings = page.locator('section[aria-labelledby="config-title"]');
  await settings
    .locator('summary')
    .filter({ hasText: /^Etiquetas$/ })
    .click();
  await settings.getByRole('button', { name: 'Adicionar etiqueta', exact: true }).click();
  await settings.getByLabel('Nome', { exact: true }).last().fill('Prioritário CRM');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api/crm/configuration') && r.request().method() === 'PUT',
  );
  await settings.getByRole('button', { name: 'Salvar configuração', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await page.getByRole('button', { name: /Novo contato/ }).click();
  await page
    .getByRole('region', { name: 'Contatos', exact: true })
    .getByLabel('Nome', { exact: true })
    .fill('Cliente CRM');
  await page.getByLabel('Telefone', { exact: true }).fill('5511999998831');
  await page.getByRole('button', { name: 'Criar contato', exact: true }).click();
  await page.getByRole('button', { name: /Cliente CRM/ }).click();
  await page.getByLabel('Nome do contato').fill('Cliente CRM atualizado');
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Cliente CRM atualizado');
  await page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true }).check();
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await page.getByLabel('Buscar contatos').fill('+55 (11) 99999-8831');
  await expect(page.getByRole('button', { name: /Cliente CRM atualizado/ })).toBeVisible();
  await page.getByLabel('Buscar contatos').fill('Prioritário CRM');
  await page.getByRole('button', { name: /Cliente CRM atualizado/ }).click();
  await expect(page.getByRole('checkbox', { name: 'Prioritário CRM', exact: true })).toBeChecked();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('O quadro mostra o contato na Etapa que a IA definiu, sem ação manual de Etapa', async ({
  page,
}) => {
  const tenant = '60606060-6060-4060-8060-606060606061';
  const contact = '60606060-6060-4060-8060-606060606071';
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const database = createDatabase(process.env.TEST_DATABASE_URL!);
  const before = (
    await pool.query<{ stage: string }>('SELECT stage FROM contacts WHERE id=$1', [contact])
  ).rows[0]!.stage;
  try {
    await page.goto('/');
    await page.getByLabel('E-mail').fill('other@example.test');
    await page.getByLabel('Senha').fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.getByRole('link', { name: 'CRM', exact: true }).click();
    for (const stage of stages)
      await expect(page.getByRole('region', { name: 'Etapa ' + stage, exact: true })).toBeVisible();

    await database.moveContactStageForAI(tenant, contact, 'Aguardando orçamento');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const card = page
      .getByRole('region', { name: 'Etapa Aguardando orçamento', exact: true })
      .locator(`[data-card-id="${contact}"]`);
    await expect(card).toBeVisible();

    // O quadro não tem Oportunidade, Ganho, Perdido, funil próprio nem arrastar.
    await expect(page.getByRole('button', { name: /Mover cartão/ })).toHaveCount(0);
    await expect(page.getByText('Gerenciar cartão')).toHaveCount(0);
    await expect(page.getByText(/^(Ganho|Perdido)$/)).toHaveCount(0);
    await expect(page.getByText(/oportunidade/i)).toHaveCount(0);
    await page.getByRole('button', { name: 'Configurar CRM', exact: true }).click();
    await expect(page.getByText('Funis e etapas')).toHaveCount(0);
    await expect(page.getByText('Criar cartões de teste')).toHaveCount(0);
  } finally {
    await pool.query('UPDATE contacts SET stage=$2 WHERE id=$1', [contact, before]);
    await database.close();
    await pool.end();
  }
});
