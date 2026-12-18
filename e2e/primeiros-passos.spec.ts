import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { completeMandatoryAssistantQuestions } from './assistant-company.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const password = 'segredo-primeiros-passos';
const authUrl = 'http://localhost:4010';
const evidence = 'docs/engineering/evidence';

let pool: Pool;
const createdTenantIds: string[] = [];
let sequence = 0;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  if (createdTenantIds.length) {
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = ANY($1)`, [
      createdTenantIds,
    ]);
    await pool.query(`DELETE FROM tenants WHERE id = ANY($1)`, [createdTenantIds]);
  }
  await pool.end();
});

function firstSteps(page: Page) {
  return page.locator('[data-testid^="first-steps"]:visible');
}

function step(page: Page, key: string) {
  return firstSteps(page).locator(`li[data-step="${key}"]`);
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

async function signUp(page: Page, label: string) {
  sequence += 1;
  const email = `primeiros-${label}-${Date.now()}-${sequence}@example.test`;
  const companyName = `Primeiros ${label} ${Date.now()} ${sequence}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await page.getByLabel('Seu nome').fill('Dona Primeiros Passos');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Confirme seu e-mail', exact: true }),
  ).toBeVisible();
  const response = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const body = (await response.json()) as { code: string | null };
  if (!body.code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(body.code);
  await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();

  const created = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    companyName,
  ]);
  createdTenantIds.push(created.rows[0]!.id);
  return { email };
}

async function saveTestPublish(page: Page) {
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  let panel = page.getByRole('dialog', { name: 'Mais ajustes', exact: true });
  await expect(
    panel.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toHaveCount(0);
  const form = panel.getByRole('form', { name: 'Rascunho do assistente', exact: true });
  await form.getByLabel('Nome do assistente').fill('Aurora Primeiros Passos');
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender o pedido e encaminhar os valores à equipe.');
  await form
    .getByLabel('Orientações de atendimento (opcional)')
    .fill('Faça uma pergunta por vez e nunca invente preço.');
  await form.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');
  await page.getByRole('button', { name: 'Fechar painel', exact: true }).click();

  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  for (const question of ['Oi!', 'Qual o prazo?', 'Como pago?']) {
    await input.fill(question);
    const response = page.waitForResponse('**/api/settings/assistant/simulations');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    expect((await response).status()).toBe(200);
  }

  await completeMandatoryAssistantQuestions(page);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  panel = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
  const publication = panel.getByRole('region', { name: 'Publicação do perfil', exact: true });
  await publication.getByRole('checkbox', { name: /^Conferi o rascunho salvo/ }).check();
  await panel.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Publicar esta configuração no WhatsApp agora?', exact: true })
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  // Tutorial contínuo: publicar leva direto ao próximo passo, sem procurar.
  await expect(page).toHaveURL(/#perfil\/(whatsapp|assinatura)/);
  await expect(page.getByRole('dialog', { name: 'Revisar e publicar', exact: true })).toHaveCount(
    0,
  );
}

test.describe('desktop 1440', () => {
  test.use({ viewport: { width: 1440, height: 960 } });

  test('o passo do WhatsApp pede Reconectar quando o canal caiu', async ({ page }) => {
    await page.route('**/api/company-profile', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          name: 'Primeiros reconectar',
          address: '',
          phone: '',
          businessHours: [],
          canEdit: true,
          whatsapp: {
            status: 'disconnected',
            number: '+55 13 99999-0352',
            state: 'disconnected',
            checkedAt: '2026-11-22T12:00:00.000Z',
            reason: {
              code: 'primary_inactivity',
              title: 'O WhatsApp Business ficou 14 dias sem ser aberto no celular.',
              step: 'Abra o app e toque em Reconectar.',
            },
          },
        }),
      }),
    );
    await signUp(page, 'reconectar');
    await page.goto('/#hoje');
    const connect = step(page, 'connect');
    await expect(connect).toHaveAttribute('data-done', 'false');
    await expect(connect).toContainText('Reconectar');
  });

  test('a lista fixa mostra os seis passos e comemora a publicação', async ({ page }) => {
    await signUp(page, 'desktop');
    // Cadastro recém-criado cai no primeiro passo pendente (Explicar o
    // negócio, no Meu Assistente), não na página padrão Conversas.
    await expect(page).toHaveURL(/#assistente$/);
    const list = firstSteps(page);
    await expect(list).toBeVisible();
    await expect(
      list.getByRole('list', { name: 'Lista dos Primeiros passos', exact: true }),
    ).toBeVisible();
    await expect(list.locator('li')).toHaveText([
      /Explicar o negócio/,
      /Testar a IA com 3 perguntas/,
      /Publicar o assistente/,
      /Conectar o WhatsApp/,
      /Ligar a IA/,
      /Primeira conversa real/,
    ]);
    await expect(step(page, 'explain')).toHaveAttribute('aria-current', 'step');
    await expect(step(page, 'test').getByRole('link')).toHaveAttribute(
      'href',
      '#assistente/testar',
    );
    await expect(step(page, 'publish').getByRole('link')).toHaveAttribute(
      'href',
      '#assistente/publicar',
    );
    await expectNoOverflow(page);
    await page.screenshot({ path: `${evidence}/primeiros-passos-1440.png` });

    await step(page, 'explain').getByRole('link').click();
    await saveTestPublish(page);
    await page.goto('/#hoje');
    await expect(step(page, 'test')).toHaveAttribute('data-done', 'true');
    await expect(step(page, 'publish')).toHaveAttribute('data-done', 'true');
    await expect(firstSteps(page).getByRole('status')).toContainText('Publicado!');
    // Quem volta à Etapa 2 encontra as 3 perguntas que o servidor registrou.
    await page.goto('/#assistente/testar');
    await expect(page.getByRole('button', { name: 'Etapa 2: Testar', exact: true })).toContainText(
      '3 de 3 perguntas',
    );
    await page.reload();
    await expect(page.getByRole('button', { name: 'Etapa 2: Testar', exact: true })).toContainText(
      '3 de 3 perguntas',
    );
    await expectNoOverflow(page);
    await page.screenshot({ path: `${evidence}/primeiros-passos-publicado-1440.png` });
  });

  test('o login retoma o passo atual e o link direto vence', async ({ page }) => {
    const { email } = await signUp(page, 'login');
    await expect(page).toHaveURL(/#assistente$/);

    // Link direto é escolha explícita: a Hoje abre mesmo com o tutorial aberto.
    await page.goto('/#hoje');
    await expect(page).toHaveURL(/#hoje$/);
    await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toBeVisible();

    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('E-mail', { exact: true }).fill(email);
    await page.getByLabel('Senha', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page).toHaveURL(/#assistente$/);
    await expect(step(page, 'explain')).toHaveAttribute('aria-current', 'step');
  });

  test('os passos Testar e Publicar abrem a etapa certa do Meu Assistente', async ({ page }) => {
    await signUp(page, 'etapas');
    const list = firstSteps(page);
    await expect(list).toBeVisible();
    await step(page, 'test').getByRole('link').click();
    await expect(page).toHaveURL(/#assistente\/testar$/);
    await expect(
      page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }),
    ).toHaveAttribute('aria-current', 'step');
    await expect(page.getByRole('region', { name: 'Prévia ao vivo', exact: true })).toBeVisible();
    await step(page, 'publish').getByRole('link').click();
    await expect(page).toHaveURL(/#assistente\/publicar$/);
    await expect(
      page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }),
    ).toHaveAttribute('aria-current', 'step');
    await expect(page.getByRole('region', { name: 'Prévia ao vivo', exact: true })).toBeHidden();
  });
});

test.describe('celular 390', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('o cartão do Hoje mostra a lista sem rolar de lado', async ({ page }) => {
    await signUp(page, 'celular');
    await page.goto('/#hoje');
    await expect(firstSteps(page)).toBeVisible();
    await expect(firstSteps(page)).toHaveAttribute('data-variant', 'card');
    await expect(step(page, 'explain')).toHaveAttribute('aria-current', 'step');
    await expectNoOverflow(page);
    await page.screenshot({ path: `${evidence}/primeiros-passos-390.png` });
  });
});

test.describe('celular 360', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('a folha Mais mostra Primeiros passos enquanto o tutorial não termina', async ({ page }) => {
    await signUp(page, 'mais');
    await expect(page).toHaveURL(/#assistente$/);

    await page.getByRole('button', { name: 'Mais', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Mais opções', exact: true });
    await expect(sheet.getByTestId('mobile-more-first-steps')).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'Primeiros passos', exact: true })).toBeVisible();
    await page.screenshot({ path: `${evidence}/primeiros-passos-mais-360.png` });

    await sheet.getByRole('link', { name: 'Primeiros passos', exact: true }).click();
    await expect(page).toHaveURL(/#hoje$/);
    await expect(firstSteps(page)).toBeVisible();
    await expect(firstSteps(page)).toHaveAttribute('data-variant', 'card');
    await expect(step(page, 'explain')).toHaveAttribute('aria-current', 'step');
  });
});

test.describe('movimento reduzido', () => {
  test.use({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });

  test('a barra de progresso não anima', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signUp(page, 'reduzido');
    const transition = await firstSteps(page)
      .locator('.first-steps-fill')
      .evaluate((element) => getComputedStyle(element).transitionDuration);
    expect(transition).toBe('0s');
    const itemTransition = await step(page, 'explain')
      .locator('.first-steps-check')
      .evaluate((element) => getComputedStyle(element).transitionDuration);
    expect(itemTransition).toBe('0s');
  });
});
