import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

/** Tenant semeado pelo e2e (mesmo de company-profile.spec.ts). */
const seededTenantId = '60606060-6060-4060-8060-606060606060';
const connectionRoute = '**/api/onboarding/whatsapp/connection';
const failureRoute = '**/api/onboarding/whatsapp/connection-failures';
const supportUrl = 'https://wa.me/5500000000000';

let pool: Pool;

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id = $1`, [
    seededTenantId,
  ]);
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id = $1`, [
    seededTenantId,
  ]);
  await pool.end();
});

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openWhatsAppTab(page: Page) {
  await signIn(page);
  await openProfile(page);
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
  // No celular a lista de seções some quando o painel abre; o painel aberto é
  // o mesmo sinal de aba escolhida que o aria-selected no computador.
  await expect(page.getByRole('tabpanel')).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

function beforeDialog(page: Page) {
  return page.getByRole('dialog', { name: 'Antes de conectar', exact: true });
}

async function expectBeforeChecks(page: Page) {
  const dialog = beforeDialog(page);
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Antes de conectar', exact: true }),
  ).toBeVisible();
  await expect(dialog).toContainText('O número está no WhatsApp Business atualizado no celular.');
  await expect(dialog).toContainText('Entre com o Facebook de quem administra a empresa.');
  await expect(dialog).toContainText('Já tem um portfólio empresarial na Meta?');
  await expect(dialog).toContainText('Selecione-o. Não crie outro.');
  await expect(dialog.getByRole('button', { name: 'Conectar agora', exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Voltar', exact: true })).toBeVisible();
}

test('Reconectar abre "Antes de conectar" e só "Conectar agora" sai para a conexão', async ({
  page,
}) => {
  let connectionCalls = 0;
  await page.route(connectionRoute, (route) => {
    connectionCalls += 1;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ url: '/conectar/retorno?status=success' }),
    });
  });
  await openWhatsAppTab(page);

  await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
  await expectBeforeChecks(page);
  await expectNoHorizontalOverflow(page);

  // Esc fecha sem sair da aba.
  await page.keyboard.press('Escape');
  await expect(beforeDialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#perfil\/whatsapp$/);
  expect(connectionCalls).toBe(0);

  await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
  await beforeDialog(page).getByRole('button', { name: 'Voltar', exact: true }).click();
  await expect(beforeDialog(page)).toHaveCount(0);
  await expect(page).toHaveURL(/#perfil\/whatsapp$/);
  expect(connectionCalls).toBe(0);

  await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
  await beforeDialog(page).getByRole('button', { name: 'Conectar agora', exact: true }).click();
  await expect(page).toHaveURL(/\/conectar\/retorno\?status=success$/);
  expect(connectionCalls).toBe(1);
});

test('a volta com falha explica os três erros, destaca o motivo e registra uma vez', async ({
  page,
}) => {
  await page.route(connectionRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        url: `/conectar/retorno?status=failure&error_code=1690114&error_message=Limite+de+portfolio`,
      }),
    }),
  );
  await openWhatsAppTab(page);
  await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
  await beforeDialog(page).getByRole('button', { name: 'Conectar agora', exact: true }).click();

  await expect(page).toHaveURL(/\/conectar\/retorno\?status=failure/);
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible();
  const errors = page.locator('.connect-return-errors > li');
  await expect(errors).toHaveCount(3);
  await expect(errors.first()).toContainText('Limite de portfólios na Meta');
  await expect(errors.first()).toContainText('Provável causa');
  await expect(errors.first()).toContainText(
    'Volte e selecione o portfólio empresarial que você já tem, em vez de criar outro.',
  );
  await expect(errors.nth(1)).toContainText('Número ligado a outra API ou provedor');
  await expect(errors.nth(1)).toContainText('Desconecte o número lá antes de tentar de novo.');
  await expect(errors.nth(2)).toContainText('Conta ou portfólio restrito');
  await expect(errors.nth(2)).toContainText('Use outro portfólio ou resolva a restrição na Meta.');
  await expect(page.getByRole('link', { name: 'Falar com a Pulso', exact: true })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await expect
    .poll(async () => {
      const rows = await pool.query<{ reason: string; params: Record<string, string> }>(
        `SELECT reason, params FROM whatsapp_connection_failures WHERE tenant_id = $1`,
        [seededTenantId],
      );
      return rows.rows;
    })
    .toEqual([
      {
        reason: 'portfolio_limit',
        params: { error_code: '1690114', error_message: 'Limite de portfolio' },
      },
    ]);

  // Recarregar a volta não duplica o registro (idempotência no servidor).
  await page.reload();
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible();
  await expect
    .poll(async () => {
      const rows = await pool.query(
        `SELECT 1 FROM whatsapp_connection_failures WHERE tenant_id = $1`,
        [seededTenantId],
      );
      return rows.rowCount;
    })
    .toBe(1);

  // "Tentar de novo" volta para a tela de conferências antes da Kapso.
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expectBeforeChecks(page);
  await beforeDialog(page).getByRole('button', { name: 'Voltar', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible();
});

test('com link de suporte a volta oferece "Falar com a Pulso" e envia os parâmetros uma vez', async ({
  page,
}) => {
  const posted: Array<Record<string, string>> = [];
  await page.route(failureRoute, async (route) => {
    posted.push((route.request().postDataJSON() as { params: Record<string, string> }).params);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ reason: 'restricted_account', supportUrl }),
    });
  });

  await signIn(page);
  await page.goto('/conectar/retorno?status=failure&error_code=131042&error_message=restrita');
  await expect(
    page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
  ).toBeVisible();

  const errors = page.locator('.connect-return-errors > li');
  await expect(errors.first()).toContainText('Conta ou portfólio restrito');
  await expect(errors.first()).toContainText('Provável causa');
  const support = page.getByRole('link', { name: 'Falar com a Pulso', exact: true });
  await expect(support).toHaveAttribute('href', supportUrl);
  await expect(support).toHaveAttribute('target', '_blank');
  await expect(support).toHaveAttribute('rel', /noopener/);
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ status: 'failure', error_code: '131042' });
  await expectNoHorizontalOverflow(page);
});

test.describe('390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('as duas telas cabem no celular sem rolagem lateral', async ({ page }) => {
    await page.route(connectionRoute, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ url: '/conectar/retorno?status=failure&error_code=1690114' }),
      }),
    );
    await page.route(failureRoute, (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ reason: 'portfolio_limit', supportUrl }),
      }),
    );
    await openWhatsAppTab(page);
    await page.getByRole('button', { name: 'Reconectar', exact: true }).click();
    await expectBeforeChecks(page);
    await expectNoHorizontalOverflow(page);

    await beforeDialog(page).getByRole('button', { name: 'Conectar agora', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'A conexão não terminou', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'Falar com a Pulso', exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

const setupRoute = '**/api/setup-assistant';
const enableAiRoute = '**/api/setup-assistant/enable-ai';
const companyProfileRoute = '**/api/company-profile';
/** Número de mentira só para provar que o sucesso mostra o que a Meta informou. */
const mockNumber = '+00 00 0000-0000';

const readyProgress = {
  selfService: true,
  step: 'enable_ai',
  billingEnabled: true,
  facts: {
    assistantExplained: true,
    assistantPublished: true,
    questionsTested: 3,
    simulatorTested: true,
    subscriptionActive: true,
    subscriptionAllowsAi: true,
    whatsappConnected: true,
    aiEnabled: false,
    firstConversation: false,
  },
};

/**
 * A ativação é a única chamada que muda um fato: o resto da tela e da barra
 * lateral usa o mesmo progresso pronto, para o teste falar só do #401/#402.
 */
async function mockActivation(page: Page) {
  let calls = 0;
  let status = 200;
  let body: object = { ok: true };
  await page.route(setupRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(readyProgress),
    }),
  );
  await page.route(enableAiRoute, async (route) => {
    calls += 1;
    // Um instante de espera para a caixa mostrar a espera antes de comemorar.
    await new Promise((resolve) => setTimeout(resolve, 350));
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });
  });
  return {
    calls: () => calls,
    refuse: (code: string) => {
      status = 422;
      body = { error: code };
    },
  };
}

function aiStep(page: Page) {
  return page.locator('.ai-step');
}

function aiDialog(page: Page) {
  return page.getByRole('dialog', { name: 'Ligar a IA agora?', exact: true });
}

test('a volta conectada abre dentro do painel, mostra o número e o aviso das tarefas da Meta', async ({
  page,
}) => {
  await page.route(companyProfileRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Aurora E2E',
        address: 'Rua E2E, 1',
        phone: mockNumber,
        businessHours: [],
        canEdit: true,
        whatsapp: { status: 'connected', number: mockNumber },
      }),
    }),
  );
  await mockActivation(page);
  await signIn(page);
  await page.goto('/conectar/retorno?status=success');

  await expect(page.locator('.app-sidebar')).toBeVisible();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Seu número', exact: true })).toContainText(
    mockNumber,
  );

  const notice = page.getByTestId('meta-tasks-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(
    'A Meta mostra uma lista de tarefas no Gerenciador do WhatsApp. Você não precisa fazer nenhuma para a Pulso funcionar.',
  );
  const why = notice.getByRole('button', { name: 'Por quê?', exact: true });
  await expect(why).toHaveAttribute('aria-expanded', 'false');
  await expect(notice.getByText(/não depende dessas tarefas/)).toBeHidden();

  await why.focus();
  await page.keyboard.press('Enter');
  await expect(why).toHaveAttribute('aria-expanded', 'true');
  await expect(notice.getByText(/não depende dessas tarefas/)).toBeVisible();

  await page.keyboard.press('Space');
  await expect(why).toHaveAttribute('aria-expanded', 'false');
  await expect(notice.getByText(/não depende dessas tarefas/)).toBeHidden();

  // Tutorial contínuo: "Continuar" vai ao próximo passo pendente, não volta à aba.
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page).toHaveURL(/\/ligar-ia$/);
});

test.describe('390px conectado', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('o sucesso e o aviso das tarefas cabem no celular', async ({ page }) => {
    await mockActivation(page);
    await signIn(page);
    await page.goto('/conectar/retorno?status=success');

    await expect(page.getByRole('heading', { name: 'Conectado ✓', exact: true })).toBeVisible();
    await expect(page.getByTestId('meta-tasks-notice')).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});

test('o que falta para ligar a IA leva direto a cada tela', async ({ page }) => {
  await page.route(setupRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...readyProgress,
        facts: {
          ...readyProgress.facts,
          assistantPublished: false,
          questionsTested: 0,
          whatsappConnected: false,
          subscriptionAllowsAi: false,
        },
      }),
    }),
  );
  await signIn(page);
  await page.goto('/ligar-ia');

  await expect(page.getByRole('heading', { name: 'Ligar a IA', exact: true })).toBeVisible();
  await expect(
    aiStep(page).getByRole('link', { name: 'Publique o assistente.', exact: true }),
  ).toHaveAttribute('href', '/#assistente/publicar');
  await expect(
    aiStep(page).getByRole('link', {
      name: 'Teste a IA com 3 perguntas no Meu Assistente.',
      exact: true,
    }),
  ).toHaveAttribute('href', '/#assistente/testar');
  await expect(
    aiStep(page).getByRole('link', { name: 'Conecte o WhatsApp.', exact: true }),
  ).toHaveAttribute('href', '/#perfil/whatsapp');
  await expect(
    aiStep(page).getByRole('link', { name: 'Ative a assinatura.', exact: true }),
  ).toHaveAttribute('href', '/#perfil/assinatura');
  await expect(
    page.getByRole('link', { name: 'Voltar aos Primeiros passos', exact: true }),
  ).toHaveCount(0);
});

test('WhatsApp conectado sem a IA ligada mostra "Continuar: ligar a IA" ao lado de Reconectar', async ({
  page,
}) => {
  await page.route(companyProfileRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        name: 'Aurora E2E',
        address: 'Rua E2E, 1',
        phone: mockNumber,
        businessHours: [],
        canEdit: true,
        whatsapp: { status: 'connected', number: mockNumber },
      }),
    }),
  );
  // readyProgress tem aiEnabled: false.
  await page.route(setupRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(readyProgress),
    }),
  );
  await openWhatsAppTab(page);

  const continueLink = page.getByRole('link', { name: 'Continuar: ligar a IA', exact: true });
  await expect(continueLink).toBeVisible();
  await expect(continueLink).toHaveAttribute('href', '/ligar-ia');
  await expect(continueLink).toHaveAttribute('data-variant', 'primary');
  await expect(page.getByRole('button', { name: 'Reconectar', exact: true })).toBeVisible();
});

for (const viewport of [
  { width: 1440, height: 960 },
  { width: 390, height: 844 },
]) {
  test(`Ligar a IA é um passo dentro do painel em ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const activation = await mockActivation(page);
    await signIn(page);
    await page.goto('/ligar-ia');

    await expect(page.locator('.app-shell')).toBeVisible();
    await expect(page.locator('.app-header')).toBeVisible();
    if (viewport.width >= 900) await expect(page.locator('.app-sidebar')).toBeVisible();
    else await expect(page.locator('.mobile-navigation')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ligar a IA', exact: true })).toBeVisible();
    await expect(aiStep(page)).toContainText(
      'A IA começa a responder seus clientes no WhatsApp. Você pode desligar quando quiser.',
    );
    await expectNoHorizontalOverflow(page);

    // Esc cancela sem ligar nada.
    await aiStep(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
    await expect(aiDialog(page)).toContainText('Ela começa a responder seus clientes no WhatsApp.');
    await page.keyboard.press('Escape');
    await expect(aiDialog(page)).toBeHidden();
    expect(activation.calls()).toBe(0);

    // Cancelar também.
    await aiStep(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
    await aiDialog(page).getByRole('button', { name: 'Cancelar', exact: true }).click();
    await expect(aiDialog(page)).toBeHidden();
    expect(activation.calls()).toBe(0);

    // Confirmar: espera, comemoração e passo concluído.
    await aiStep(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
    await aiDialog(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
    await expect(aiDialog(page).getByRole('button', { name: /^Aguarde…$/ })).toBeVisible();
    await expect(page.getByTestId('ai-celebration')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'IA ligada', exact: true })).toBeVisible();
    expect(activation.calls()).toBe(1);
    await expectNoHorizontalOverflow(page);

    await page.getByRole('link', { name: 'Ver conversas', exact: true }).click();
    await expect(page).toHaveURL(/\/#conversas$/);
    await expect(page.locator('.app-shell')).toBeVisible();
  });
}

test('um erro ao ligar a IA mostra a mensagem e "Tentar de novo"', async ({ page }) => {
  const activation = await mockActivation(page);
  activation.refuse('assistant_not_tested');
  await signIn(page);
  await page.goto('/ligar-ia');

  await aiStep(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
  await aiDialog(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
  await expect(aiDialog(page).getByRole('alert')).toContainText(
    'Teste a IA com 3 perguntas antes de ligar.',
  );
  await expect(
    aiDialog(page).getByRole('button', { name: 'Tentar de novo', exact: true }),
  ).toBeVisible();
  await expect(aiDialog(page)).toBeVisible();
});

test.describe('movimento reduzido', () => {
  test.use({ viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });

  test('a comemoração de Ligar a IA fica num check estático, sem confete', async ({ page }) => {
    await mockActivation(page);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await signIn(page);
    await page.goto('/ligar-ia');
    expect(
      await page.evaluate(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches),
    ).toBe(true);

    await aiStep(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
    await aiDialog(page).getByRole('button', { name: 'Ligar a IA', exact: true }).click();
    await expect(page.getByTestId('ai-celebration')).toBeVisible();

    const confetti = await page
      .locator('.ai-confetti')
      .evaluate((element) => getComputedStyle(element).display);
    expect(confetti).toBe('none');
    const check = await page
      .locator('.ai-celebration-check')
      .evaluate((element) => getComputedStyle(element).animationName);
    expect(check).toBe('none');
  });
});
