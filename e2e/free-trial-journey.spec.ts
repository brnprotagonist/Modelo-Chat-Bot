import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { completeMandatoryAssistantQuestions } from './assistant-company.js';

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

function firstSteps(page: Page) {
  return page.locator('[data-testid^="first-steps"]:visible');
}

function step(page: Page, key: string) {
  return firstSteps(page).locator(`li[data-step="${key}"]`);
}

async function confirmSignupEmail(page: Page, email: string) {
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
  await expect(page.getByRole('heading', { name: 'Criar empresa', exact: true })).toBeVisible();
}

async function expectNoVendorName(page: Page) {
  expect(await page.locator('body').innerText()).not.toMatch(/kapso/i);
}

async function signUpAndCreateCompany(page: Page, label: string) {
  const email = uniqueEmail(label);
  const companyName = `Teste grátis ${label} ${Date.now()} ${sequence}`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Crie sua conta', exact: true })).toBeVisible();
  await page.getByLabel('Seu nome').fill('Dona Teste Grátis');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Criar conta', exact: true }).click();

  await confirmSignupEmail(page, email);
  await page.getByLabel('Nome da empresa').fill(companyName);
  await page.getByRole('button', { name: 'Criar empresa', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(firstSteps(page)).toBeVisible();

  const created = await pool.query<{ id: string }>(`SELECT id FROM tenants WHERE name = $1`, [
    companyName,
  ]);
  expect(created.rowCount).toBe(1);
  const tenantId = created.rows[0]!.id;
  createdTenantIds.push(tenantId);
  return { email, tenantId };
}

async function saveDraft(page: Page, assistantName: string) {
  await page.getByRole('button', { name: 'Mais ajustes', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Mais ajustes', exact: true });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true }),
  ).toHaveCount(0);
  const form = panel.getByRole('form', { name: 'Rascunho do assistente', exact: true });
  await form.getByLabel('Nome do assistente').fill(assistantName);
  await form
    .getByLabel('Objetivo do assistente')
    .fill('Entender o pedido do cliente e encaminhar os valores à equipe.');
  await form
    .getByLabel('Orientações de atendimento (opcional)')
    .fill('Faça uma pergunta por vez e nunca invente preço ou prazo.');
  await form.getByRole('button', { name: 'Salvar rascunho', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Rascunho salvo');
  await page.getByRole('button', { name: 'Fechar painel', exact: true }).click();
}

async function testAssistant(page: Page) {
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  const simulator = page.getByRole('region', { name: 'Prévia ao vivo', exact: true });
  await expect(simulator.getByRole('heading', { name: 'Teste com IA', exact: true })).toBeVisible();
  const input = simulator.getByRole('textbox', { name: 'Mensagem de teste', exact: true });
  for (const question of ['Oi! Como vocês atendem?', 'Qual o prazo?', 'Como pago?']) {
    await input.fill(question);
    const response = page.waitForResponse('**/api/settings/assistant/simulations');
    await simulator.getByRole('button', { name: 'Enviar teste', exact: true }).click();
    expect((await response).status()).toBe(200);
  }
  await expect(
    simulator.getByRole('log', { name: 'Conversa de teste', exact: true }),
  ).toContainText('Oi! Para começarmos');
  await expect
    .poll(async () => {
      const progress = await (await page.request.get(`${apiUrl}/api/setup-assistant`)).json();
      return progress.facts?.questionsTested;
    })
    .toBe(3);
}

async function publishAssistant(page: Page) {
  await completeMandatoryAssistantQuestions(page, apiUrl);
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Revisar e publicar', exact: true });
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

async function insertConnection(tenantId: string) {
  await pool.query(
    `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES ($1, $2)`,
    [`trial-phone-${tenantId}`, tenantId],
  );
}

async function insertFirstConversation(tenantId: string) {
  const contact = await pool.query<{ id: string }>(
    `INSERT INTO contacts (tenant_id, whatsapp_user_id) VALUES ($1, $2) RETURNING id`,
    [tenantId, `5513${Date.now()}`],
  );
  const conversation = await pool.query<{ id: string }>(
    `INSERT INTO conversations (tenant_id, contact_id) VALUES ($1, $2) RETURNING id`,
    [tenantId, contact.rows[0]!.id],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Oi, tem pão?', now())`,
    [tenantId, conversation.rows[0]!.id, `wamid.trial.${Date.now()}`],
  );
}

test('o cadastro segue os Primeiros passos sem pagamento e comemora a primeira conversa', async ({
  page,
}) => {
  const paymentRequests: string[] = [];
  page.on('request', (request) => {
    if (/\/api\/billing\/(checkout|portal)/.test(request.url())) {
      paymentRequests.push(request.url());
    }
  });

  const { tenantId } = await signUpAndCreateCompany(page, 'jornada');
  await expect(step(page, 'explain')).toHaveAttribute('aria-current', 'step');
  await expect(firstSteps(page).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');

  await step(page, 'explain').getByRole('link').click();
  await expect(page.locator('.ui-page-title', { hasText: 'Meu Assistente' })).toBeVisible();
  await saveDraft(page, 'Aurora Teste Grátis');
  await testAssistant(page);
  await publishAssistant(page);

  await page.reload();
  await expect(step(page, 'test')).toHaveAttribute('data-done', 'true');
  await expect(step(page, 'publish')).toHaveAttribute('data-done', 'true');
  await expect(step(page, 'connect')).toHaveAttribute('aria-current', 'step');
  await expect(step(page, 'connect')).toContainText('Conectar o WhatsApp');

  await page.route(connectionRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: '/conectar/retorno?status=success' }),
    }),
  );
  await step(page, 'connect').getByRole('link').click();
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await insertConnection(tenantId);
  // A aba lê a conexão ao abrir; recarregar mostra a conexão gravada depois disso.
  // Entre a gravação e o reload, a sonda do tutorial pode notar o passo
  // concluído e já avançar para "Ligar a IA": nesse caso, voltar à aba.
  // A sonda pode navegar durante o reload e abortá-lo (ERR_ABORTED); o goto
  // abaixo leva de volta à aba em qualquer caso.
  await page.reload().catch(() => page.waitForLoadState());
  if (!page.url().includes('#perfil/whatsapp')) await page.goto('/#perfil/whatsapp');
  await expect(page.getByRole('tab', { name: 'WhatsApp', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Antes de conectar', exact: true })
    .getByRole('button', { name: 'Conectar agora', exact: true })
    .click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toBeVisible();
  await expectNoVendorName(page);
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  // Tutorial contínuo: "Continuar" leva direto ao próximo passo, Ligar a IA.
  await expect(page).toHaveURL(/\/ligar-ia$/);
  await expect(step(page, 'connect')).toHaveAttribute('data-done', 'true');
  await expect(step(page, 'enable')).toHaveAttribute('aria-current', 'step');
  await expect(page.getByRole('heading', { name: 'Ligar a IA', exact: true })).toBeVisible();
  await expect(page.getByText('Ao ligar a IA, começa seu teste grátis de 7 dias.')).toBeVisible();
  await page.locator('.ai-step').getByRole('button', { name: 'Ligar a IA', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Ligar a IA agora?', exact: true })
    .getByRole('button', { name: 'Ligar a IA', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: 'IA ligada', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Ver conversas', exact: true }).click();
  await expect(page).toHaveURL(/\/#conversas$/);
  await page.goto('/#hoje');
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(step(page, 'enable')).toHaveAttribute('data-done', 'true');

  const tenant = await pool.query<{ ai_enabled: boolean; trial_started_at: Date | null }>(
    `SELECT ai_enabled, trial_started_at FROM tenants WHERE id = $1`,
    [tenantId],
  );
  expect(tenant.rows[0]!.ai_enabled).toBe(true);
  expect(tenant.rows[0]!.trial_started_at).not.toBeNull();

  await insertFirstConversation(tenantId);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(firstSteps(page).getByRole('status')).toContainText('Primeira conversa real!');
  await expect(firstSteps(page)).toHaveCount(0, { timeout: 12_000 });

  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Primeiros passos', exact: true }).click();
  await expect(firstSteps(page)).toBeVisible();
  await expect(firstSteps(page).getByText('Tudo pronto')).toBeVisible();
  await expect(firstSteps(page).locator('li[data-done="true"]')).toHaveCount(6);

  await page.getByRole('link', { name: 'Perfil da empresa', exact: true }).click();
  await page.getByRole('tab', { name: 'Assinatura', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  const endsAt = new Date(tenant.rows[0]!.trial_started_at!.getTime() + 7 * 24 * 60 * 60 * 1000);
  await expect(panel).toContainText(`Teste grátis até ${endsAt.toLocaleDateString('pt-BR')}.`);
  await expect(panel.getByRole('button', { name: 'Assinar', exact: true })).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Assinar', exact: true })).toHaveCount(0);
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
  await expect(banner.getByRole('link', { name: 'Ver assinatura', exact: true })).toHaveAttribute(
    'href',
    '#perfil/assinatura',
  );

  await banner.getByRole('link', { name: 'Ver assinatura', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Assinatura', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(panel).toContainText('Seu teste grátis acabou. A IA está pausada.');
  if (process.env.E2E_BILLING_ENABLED === '1') {
    // Com a cobrança ligada, o checkout é o caminho principal depois do teste.
    await expect(panel.getByRole('button', { name: 'Assinar', exact: true })).toBeVisible();
  } else {
    await expect(panel.getByRole('button', { name: /^Assinar/ })).toBeDisabled();
  }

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
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-shell')).toBeVisible();

    await expect(page.getByTestId('alert-banners')).toHaveCount(0);
    await expect(page.locator('[data-alert-kind="trial_expired"]')).toHaveCount(0);
    await expect(firstSteps(page)).toHaveCount(0);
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
