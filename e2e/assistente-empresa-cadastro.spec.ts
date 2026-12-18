import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const api = 'http://localhost:3001';
const authUrl = 'http://localhost:4010';
const password = 'segredo-cadastro';

let pool: Pool;
let companyName = '';
let tenantId = '';

async function removeCompany(id: string) {
  await pool.query('DELETE FROM billing_subscriptions WHERE tenant_id = $1', [id]);
  await pool.query('DELETE FROM whatsapp_integrations WHERE tenant_id = $1', [id]);
  await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
}

async function createSignupCompany(page: Page) {
  const email = `assistente-cadastro-${Date.now()}@example.test`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Assistente');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  const codeResponse = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const { code } = (await codeResponse.json()) as { code: string | null };
  if (!code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
  companyName = `Empresa Cadastro ${Date.now()}`;
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.getByTestId('first-steps-sidebar')).toBeVisible();
  return email;
}

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  if (tenantId) await removeCompany(tenantId);
  await pool.end();
});

test('empresa do cadastro salva a configuração e publica o assistente pelo painel', async ({
  page,
}) => {
  await createSignupCompany(page);

  const firstSteps = page.getByTestId('first-steps-sidebar');
  await expect(firstSteps.locator('li[data-step="explain"]')).toHaveAttribute(
    'aria-current',
    'step',
  );
  await firstSteps.locator('li[data-step="explain"]').getByRole('link').click();
  await expect(
    page.getByRole('heading', { name: 'Meu Assistente', exact: true }).first(),
  ).toBeVisible();

  const companies = await pool.query<{ id: string; slug: string }>(
    'SELECT id, slug FROM tenants WHERE name = $1',
    [companyName],
  );
  expect(companies.rowCount).toBe(1);
  tenantId = companies.rows[0]!.id;
  const slug = companies.rows[0]!.slug;
  // O cadastro público gera um slug aleatório; não existe slug liberado por configuração.
  expect(slug).not.toBe('pulso-homolog');
  expect(slug).toMatch(/-[0-9a-f]{8}$/);

  const assistant = await (await page.request.get(`${api}/api/settings/assistant`)).json();
  expect(assistant.enabled).toBe(true);
  expect(assistant.canEdit).toBe(true);
  expect(assistant.capabilities).toEqual(
    expect.objectContaining({ configurator: true, simulation: true, publishing: true }),
  );

  const chat = page.getByRole('region', { name: 'Configuradora do assistente', exact: true });
  await expect(chat.getByLabel('Mensagem para a configuradora')).toBeVisible();
  const explained = page.waitForResponse(`${api}/api/settings/assistant/configurator/messages`);
  await chat
    .getByLabel('Mensagem para a configuradora')
    .fill(
      'Alinhamento empresarial: somos uma empresa de segurança do trabalho, com consultoria e treinamentos para outras empresas.',
    );
  await page.waitForTimeout(1100);
  await chat.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await explained).status()).toBe(200);
  await expect(chat).toContainText('Atualizei a proposta de serviços e preços.');

  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  const saved = page.waitForResponse(
    (response) =>
      response.url() === `${api}/api/settings/assistant` && response.request().method() === 'PUT',
  );
  const savedResponse = await saved;
  expect(savedResponse.status()).toBe(200);
  const payload = savedResponse.request().postDataJSON() as {
    companyConfiguration?: { catalogEntries: unknown[] };
  };
  expect(payload.companyConfiguration?.catalogEntries).toHaveLength(2);
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  await expect(simulator).toContainText('IA · rascunho salvo');

  const simulated = page.waitForResponse(`${api}/api/settings/assistant/simulations`);
  await simulator
    .getByRole('textbox', { name: 'Mensagem de teste', exact: true })
    .fill('Quanto custa o treinamento empresarial?');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await simulated).status()).toBe(200);
  await expect(
    simulator.getByRole('log', { name: 'Conversa de teste', exact: true }),
  ).toContainText('Treinamento empresarial custa R$ 550,00');

  await page
    .getByRole('list', { name: 'Etapas da configuração', exact: true })
    .getByRole('button', { name: 'Etapa 3: Publicar', exact: true })
    .click();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
  await review.getByRole('checkbox', { name: /^Conferi o rascunho salvo/ }).check();
  const published = page.waitForResponse(`${api}/api/settings/assistant/publish`);
  await review.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Publicar esta configuração no WhatsApp agora?', exact: true })
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  expect((await published).status()).toBe(200);
  // Só 1 de 3 perguntas testadas: publicar fecha a revisão e leva à Etapa 2.
  await expect(review).toBeHidden();
  await expect(page.getByRole('button', { name: 'Etapa 2: Testar', exact: true })).toHaveAttribute(
    'aria-current',
    'step',
  );
  await expect(page.getByTestId('first-steps-sidebar')).toContainText(
    'Publicado! Próximo passo: Testar a IA com 3 perguntas.',
  );

  const after = await (await page.request.get(`${api}/api/settings/assistant`)).json();
  expect(after.publishedVersion).toBe(1);
  expect(after.publishedProfile.assistantName).toBe('Blessing');
  expect(after.publishedProfile.companyConfiguration.catalogEntries).toHaveLength(2);
  const catalog = await (await page.request.get(`${api}/api/settings/assistant/catalog`)).json();
  expect(catalog.version).toBe(1);
  expect(catalog.entries).toHaveLength(2);

  await page.reload();
  const steps = page.getByTestId('first-steps-sidebar');
  // O painel reflete a publicação no checklist; a próxima ação sugerida é conectar o WhatsApp.
  await expect(steps.locator('li[data-step="publish"]')).toHaveAttribute('data-done', 'true');
  await expect(steps.locator('li[data-step="connect"]')).toContainText('Conectar o WhatsApp');
  await steps.locator('li[data-step="connect"]').getByRole('link').click();
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});
