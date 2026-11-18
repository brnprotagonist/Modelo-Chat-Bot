import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const password = 'segredo-teste-gratis';
const apiUrl = 'http://localhost:3001';
const authUrl = 'http://localhost:4010';
const connectionRoute = '**/api/onboarding/whatsapp/connection';
const seededTenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';

let pool: Pool;
const createdTenantIds: string[] = [];
let sequence = 0;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
});

test.afterAll(async () => {
  if (createdTenantIds.length) {
    // `billing_subscriptions` restricts tenant deletion; everything else cascades.
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = ANY($1)`, [
      createdTenantIds,
    ]);
    await pool.query(`DELETE FROM tenants WHERE id = ANY($1)`, [createdTenantIds]);
  }
  await pool.end();
});

function uniqueEmail(label: string) {
  sequence += 1;
  return `${label}-${Date.now()}-${sequence}@example.test`;
}

function currentStage(page: Page) {
  return page.getByRole('list', { name: 'Progresso da configuração' }).locator('[aria-current]');
}

async function confirmSignupEmail(page: Page, email: string) {
  await expect(page.getByRole('heading', { name: 'Confirme seu e-mail' })).toBeVisible();
  const response = await page.request.get(
    `${authUrl}/__e2e/email-otp?email=${encodeURIComponent(email)}`,
  );
  const body = (await response.json()) as { code: string | null };
  if (!body.code) throw new Error(`signup code missing for ${email}`);
  await page.getByLabel('Código').fill(body.code);
  await page.getByRole('button', { name: 'Confirmar' }).click();
  await expect(page.getByRole('heading', { name: 'Criar empresa' })).toBeVisible();
}

async function expectNoVendorName(page: Page) {
  expect(await page.locator('body').innerText()).not.toMatch(/kapso/i);
}

async function signUpAndCreateCompany(page: Page, label: string) {
  const email = uniqueEmail(label);
  const companyName = `Teste grátis ${label} ${Date.now()} ${sequence}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta' }).click();
  await expect(page.getByRole('heading', { name: 'Criar conta' })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Teste Grátis');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Criar conta' }).click();

  await confirmSignupEmail(page, email);
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa' }).click();
  await expect(page.getByRole('heading', { name: 'Explique o seu negócio' })).toBeVisible();

  const created = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    companyName,
  ]);
  expect(created.rowCount).toBe(1);
  const tenantId = created.rows[0]!.id;
  createdTenantIds.push(tenantId);
  return { email, tenantId };
}

/**
 * Passo 1 pelo Meu Assistente real: o rascunho é salvo e publicado pelo painel
 * "Mais ajustes", como no roteiro de pagamento.
 */
async function publishAssistant(page: Page, assistantName: string) {
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Mais ajustes' });
  await expect(panel).toBeVisible();
  const form = panel.getByRole('form', { name: 'Rascunho do assistente' });
  await form.getByLabel('Nome do assistente').fill(assistantName);
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender o pedido do cliente e encaminhar os valores à equipe.');
  await form
    .getByLabel('Orientações de atendimento (opcional)')
    .fill('Faça uma pergunta por vez e nunca invente preço ou prazo.');
  await form.getByRole('button', { name: 'Salvar rascunho' }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');

  const publication = panel.getByRole('region', { name: 'Publicação do perfil' });
  await publication.getByRole('checkbox', { name: /Conferi o rascunho salvo/ }).check();
  await publication.getByRole('button', { name: 'Publicar perfil no WhatsApp' }).click();
  await expect(publication).toContainText(/\d+ publicada para o atendimento/);
  await page.getByRole('button', { name: 'Fechar painel' }).click();
}

/** Passo 2 pelo simulador real, contra o modelo de teste da API. */
async function testAssistantInSimulator(page: Page) {
  if ((page.viewportSize()?.width ?? 1280) <= 980) {
    await page.getByRole('button', { name: 'Simulador', exact: true }).click();
  }
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo' });
  await expect(simulator.getByRole('heading', { name: 'Teste com IA' })).toBeVisible();
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  await input.fill('Oi! Queria entender como vocês atendem.');
  const response = page.waitForResponse('**/api/settings/assistant/simulations');
  await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(simulator.getByRole('log', { name: 'Conversa de teste' })).toContainText(
    'Oi! Para começarmos',
  );
  await expect
    .poll(async () => {
      const progress = await (await page.request.get(`${apiUrl}/api/setup-assistant`)).json();
      return progress.facts?.simulatorTested;
    })
    .toBe(true);
}

async function insertConnection(tenantId: string) {
  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`trial-phone-${tenantId}`, tenantId],
  );
}

test('o cadastro chega à IA ligada sem pagamento e a aba Assinatura mostra o fim do teste', async ({
  page,
}) => {
  const paymentRequests: string[] = [];
  page.on('request', (request) => {
    if (/\/api\/billing\/(pix-subscription|card-checkout)/.test(request.url())) {
      paymentRequests.push(request.url());
    }
  });

  const { tenantId } = await signUpAndCreateCompany(page, 'jornada');
  const stages = page
    .getByRole('list', { name: 'Progresso da configuração' })
    .getByRole('listitem');
  await expect(stages).toHaveText([
    '1 Explicar o negócio',
    '2 Testar no simulador',
    '3 Conectar o WhatsApp',
    '4 Ligar a IA',
  ]);
  await expect(currentStage(page)).toHaveText('1 Explicar o negócio');

  await publishAssistant(page, 'Aurora Teste Grátis');
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('2 Testar no simulador');

  await testAssistantInSimulator(page);
  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('3 Conectar o WhatsApp');
  await expect(page.getByRole('heading', { name: 'Conecte o WhatsApp' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Assinatura' })).toHaveCount(0);
  await expect(page.getByText(/assinatura/i)).toHaveCount(0);
  await expectNoVendorName(page);

  await page.route(connectionRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: '/conectar/retorno?status=success' }),
    }),
  );
  // Simulated Kapso phone-number webhook: the number is already linked on return.
  await insertConnection(tenantId);
  await page.getByRole('button', { name: 'Conectar WhatsApp' }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  await expect(page.getByRole('heading', { name: 'Conectado ✓' })).toBeVisible();
  await expectNoVendorName(page);

  await page.getByRole('button', { name: 'Continuar' }).click();
  await expect(currentStage(page)).toHaveText('4 Ligar a IA');
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('Ao ligar a IA, começa seu teste grátis de 7 dias.')).toBeVisible();

  await page.getByRole('button', { name: 'Ligar a IA' }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Progresso da configuração' })).toHaveCount(0);

  const tenant = await pool.query<{ ai_enabled: boolean; trial_started_at: Date | null }>(
    `SELECT ai_enabled, trial_started_at FROM tenants WHERE id = $1`,
    [tenantId],
  );
  expect(tenant.rows[0]!.ai_enabled).toBe(true);
  expect(tenant.rows[0]!.trial_started_at).not.toBeNull();

  await page.getByRole('button', { name: 'Perfil da empresa', exact: true }).click();
  await page.getByRole('tab', { name: 'Assinatura', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Assinatura' });
  const endsAt = new Date(tenant.rows[0]!.trial_started_at!.getTime() + 7 * 24 * 60 * 60 * 1000);
  await expect(panel).toContainText(`Teste grátis até ${endsAt.toLocaleDateString('pt-BR')}.`);
  await expect(panel.getByRole('button', { name: 'Assinar' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Gerar Pix' })).toHaveCount(0);
  await expect(panel.getByText(/cartão/i)).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Cancelar assinatura' })).toHaveCount(0);
  expect(paymentRequests).toEqual([]);
});

test('com o teste acabado, o proprietário vê a faixa e a aba, e o membro não vê a faixa', async ({
  page,
}) => {
  const { tenantId } = await signUpAndCreateCompany(page, 'expirado');
  await pool.query(
    `UPDATE tenants
     SET ai_enabled = true, ai_enabled_at = now() - interval '8 days',
         trial_started_at = now() - interval '8 days'
     WHERE id = $1`,
    [tenantId],
  );
  await page.goto('/');
  await expect(page.locator('.app-shell')).toBeVisible();

  const banner = page.locator('[data-alert-kind="trial_expired"]');
  await expect(banner).toContainText('Seu teste grátis acabou e a IA está pausada.');
  await expect(banner.getByRole('link', { name: 'Ver assinatura' })).toHaveAttribute(
    'href',
    '#perfil/assinatura',
  );

  await banner.getByRole('link', { name: 'Ver assinatura' }).click();
  await expect(page.getByRole('tab', { name: 'Assinatura', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const panel = page.getByRole('region', { name: 'Assinatura' });
  await expect(panel).toContainText('Seu teste grátis acabou. A IA está pausada.');
  await expect(panel.getByRole('button', { name: 'Assinar' })).toBeDisabled();
  await expect(panel).toContainText('Pagamento em breve');
  await expect(panel.getByRole('button', { name: 'Gerar Pix' })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Cancelar assinatura' })).toHaveCount(0);

  // O membro precisa de um único vínculo ativo para a sessão resolver a empresa.
  const previous = await pool.query(
    'SELECT role,is_active FROM memberships WHERE tenant_id=$1 AND auth_subject=$2',
    [seededTenantId, memberSubject],
  );
  await pool.query(
    'UPDATE memberships SET is_active=false WHERE tenant_id=$1 AND auth_subject=$2',
    [seededTenantId, memberSubject],
  );
  await pool.query(
    `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
     VALUES ($1, $2, 'MEMBER', true)`,
    [tenantId, memberSubject],
  );
  try {
    await page.context().clearCookies();
    await page.goto('/');
    await page.getByLabel('E-mail').fill('e2e-team-member@example.test');
    await page.getByLabel('Senha').fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page.locator('.app-shell')).toBeVisible();

    await expect(page.getByTestId('alert-banners')).toHaveCount(0);
    await expect(page.locator('[data-alert-kind="trial_expired"]')).toHaveCount(0);
    await expect(page.getByText('Seu teste grátis acabou e a IA está pausada.')).toHaveCount(0);
  } finally {
    await pool.query('DELETE FROM memberships WHERE tenant_id=$1 AND auth_subject=$2', [
      tenantId,
      memberSubject,
    ]);
    if (previous.rowCount) {
      await pool.query(
        'UPDATE memberships SET role=$3,is_active=$4 WHERE tenant_id=$1 AND auth_subject=$2',
        [seededTenantId, memberSubject, previous.rows[0].role, previous.rows[0].is_active],
      );
    }
  }
});
