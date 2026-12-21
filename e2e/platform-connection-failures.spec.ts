import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

/** Tenant semeado pelo e2e (mesmo de platform-admin.spec.ts). */
const seededTenantId = '60606060-6060-4060-8060-606060606060';
const seededCompanyName = 'Robinson & Robinson Tapeçaria';
const failuresRoute = '**/api/platform/whatsapp-connection-failures';
const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

let pool: Pool;

async function restoreSeededWhatsApp(pagePool: Pool) {
  await pagePool.query(
    `UPDATE whatsapp_integrations SET health_status = NULL, health_checked_at = NULL,
       health_reason_code = NULL, health_source_event = NULL
     WHERE tenant_id = $1`,
    [seededTenantId],
  );
}

test.beforeAll(async () => {
  pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id = $1`, [
    seededTenantId,
  ]);
  await restoreSeededWhatsApp(pool);
});

test.afterAll(async () => {
  await pool.query(`DELETE FROM whatsapp_connection_failures WHERE tenant_id = $1`, [
    seededTenantId,
  ]);
  await restoreSeededWhatsApp(pool);
  await pool.end();
});

async function signInOwner(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: seededCompanyName })).toBeVisible();
}

async function signInPlatform(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
}

async function openFailures(page: Page) {
  const desktop = page
    .getByRole('navigation', { name: 'Páginas', exact: true })
    .getByRole('link', { name: /^Conexões com falha/ })
    .first();
  if (await desktop.isVisible().catch(() => false)) {
    await desktop.click();
  } else {
    await page.locator('.pa-mobile-navigation a').filter({ hasText: 'Conexões' }).first().click();
  }
  await expect(
    page.getByRole('heading', { name: 'Conexões com falha', exact: true }),
  ).toBeVisible();
}

/** Registra a falha pela rota real, como a volta da Kapso faz pelo painel da empresa. */
async function recordFailure(page: Page, params: Record<string, string>) {
  const response = await page.request.post(
    `${apiUrl}/api/onboarding/whatsapp/connection-failures`,
    { data: { params } },
  );
  expect(response.status()).toBe(200);
  return (await response.json()) as { reason: string | null };
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

/** Lista fixa para os estados que dependem da resposta, sem tocar no banco. */
async function mockFailures(page: Page) {
  await page.route(failuresRoute, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        failures: [
          {
            id: 'failure-1',
            tenantId: seededTenantId,
            companyName: 'Empresa Exemplo',
            createdAt: '2026-11-20T18:42:00.000Z',
            reason: 'portfolio_limit',
            params: {
              error_subcode: '1690114',
              error_message: 'x'.repeat(180),
            },
          },
          {
            id: 'failure-2',
            tenantId: seededTenantId,
            companyName: 'Outra Empresa Exemplo',
            createdAt: '2026-11-19T09:05:00.000Z',
            reason: null,
            params: {},
          },
        ],
      }),
    }),
  );
}

test('a falha registrada aparece para o PLATFORM_ADMIN com empresa, data, motivo e parâmetros', async ({
  page,
}) => {
  await signInOwner(page);
  const portfolio = await recordFailure(page, {
    error_subcode: '1690114',
    error_message: 'Você atingiu o limite do número de negócios que pode criar no momento',
  });
  expect(portfolio.reason).toBe('portfolio_limit');
  const registered = await recordFailure(page, {
    error_message: 'This number is already registered on WhatsApp',
  });
  expect(registered.reason).toBe('number_registered');

  await page.context().clearCookies();
  await signInPlatform(page);
  await openFailures(page);

  const section = page.locator('section').filter({ hasText: 'Registros de falha de conexão' });
  const rows = section.locator('.pa-issue').filter({ hasText: seededCompanyName });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Número ligado a outra API ou provedor');
  await expect(rows.nth(1)).toContainText('Limite de portfólios na Meta');
  for (const row of await rows.all()) {
    await expect(row.locator('time')).toHaveText(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
    await expect(row.locator('details')).not.toHaveAttribute('open', '');
  }

  const portfolioRow = rows.nth(1);
  await expect(portfolioRow.getByText('error_subcode: 1690114')).toBeHidden();
  await portfolioRow.getByText('Ver parâmetros').click();
  await expect(portfolioRow.getByText('error_subcode: 1690114')).toBeVisible();
  await expect(
    portfolioRow.getByText(
      'error_message: Você atingiu o limite do número de negócios que pode criar no momento',
    ),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('Verificar chama a rota real de checagem e mantém a empresa em atenção', async ({ page }) => {
  // Sem conta Kapso vinculada, a sonda do servidor não sai para a Kapso: a
  // rota real devolve o estado atual (atenção) com a data da última checagem.
  await pool.query(
    `UPDATE whatsapp_integrations
     SET health_status = 'attention', health_checked_at = now() - interval '2 hours'
     WHERE tenant_id = $1`,
    [seededTenantId],
  );
  try {
    await signInPlatform(page);
    await openFailures(page);

    const checkSection = page.locator('section[aria-label="Empresas que precisam de verificação"]');
    const row = checkSection.locator('.pa-issue').filter({ hasText: seededCompanyName });
    await expect(row).toContainText('Número cadastrado · verificar conexão');
    await expect(row).toContainText('Daniel Prado');

    const notify = row.getByRole('button', { name: 'Avisar proprietário', exact: true });
    await expect(notify).toBeEnabled();

    const checkResponse = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/platform/tenants/${seededTenantId}/whatsapp/check`) &&
        response.request().method() === 'POST' &&
        response.status() === 200,
    );
    await row.getByRole('button', { name: 'Verificar', exact: true }).click();
    const response = await checkResponse;
    const body = (await response.json()) as {
      whatsappState: string;
      whatsappConnected: boolean;
      checkedAt: string | null;
    };
    expect(body.whatsappState).toBe('attention');
    expect(body.whatsappConnected).toBe(true);
    expect(body.checkedAt).not.toBeNull();

    await expect(
      page.getByText(`A conexão de ${seededCompanyName} ainda precisa de verificação.`),
    ).toBeVisible();
    await expect(row).toContainText(/verificado em \d{2}\/\d{2}\/\d{4}/);
  } finally {
    await restoreSeededWhatsApp(pool);
  }
});

test('Avisar proprietário envia o e-mail pela Pulso e o aviso aparece no detalhe', async ({
  page,
}) => {
  const editedNotice = 'Aviso editado pelo suporte E2E: reconecte o WhatsApp da empresa.';
  await pool.query(
    `UPDATE whatsapp_integrations
     SET health_status = 'attention', health_checked_at = now() - interval '2 hours'
     WHERE tenant_id = $1`,
    [seededTenantId],
  );
  try {
    await signInPlatform(page);
    await openFailures(page);

    const checkSection = page.locator('section[aria-label="Empresas que precisam de verificação"]');
    const row = checkSection.locator('.pa-issue').filter({ hasText: seededCompanyName });
    await row.getByRole('button', { name: 'Avisar proprietário', exact: true }).click();

    const dialog = page.getByRole('dialog', { name: 'Avisar proprietário', exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Daniel Prado');
    await expect(dialog).toContainText(seededCompanyName);
    const message = dialog.getByLabel('Mensagem', { exact: true });
    await expect(message).toHaveValue(/precisa ser verificada/);
    await message.fill(editedNotice);

    await dialog.getByRole('button', { name: 'Enviar aviso', exact: true }).click();
    await expect(
      page.getByText('Aviso enviado. Daniel Prado recebe o aviso por e-mail.'),
    ).toBeVisible();
    await expect(dialog).toBeHidden();

    const noticesResponse = await page.request.get(`${apiUrl}/__e2e/owner-notices`);
    expect(noticesResponse.ok()).toBeTruthy();
    const captured = (await noticesResponse.json()) as Array<{
      to: string;
      replyTo: string;
      subject: string;
      text: string;
      idempotencyKey: string | null;
    }>;
    const notice = [...captured].reverse().find((item) => item.text === editedNotice);
    expect(notice).toBeDefined();
    expect(notice?.to).toBe('daniel-e2e@example.test');
    expect(notice?.replyTo).toBe('platform-e2e@example.test');
    expect(notice?.subject).toBe(`Aviso da Pulso sobre a ${seededCompanyName}`);
    expect(notice?.idempotencyKey).toMatch(/^owner-notice:[0-9a-f-]{36}$/);

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
    await page
      .getByRole('row', { name: `${seededCompanyName}, ativa. Abrir detalhes`, exact: true })
      .click();
    const details = page.getByRole('dialog', { name: 'Detalhes da empresa', exact: true });
    await expect(details).toBeVisible();
    await expect(details).toContainText('Últimos avisos ao proprietário');
    await expect(details).toContainText(editedNotice);
    await expect(details.locator('time')).toHaveText(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/);
  } finally {
    await restoreSeededWhatsApp(pool);
  }
});

test('a empresa não vê "Conexões com falha" e a API recusa a lista', async ({ page }) => {
  await signInOwner(page);

  await expect(page.getByRole('link', { name: /^Conexões com falha/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Conexões com falha', exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByText('Conexões com falha')).toHaveCount(0);

  const denied = await page.request.get(`${apiUrl}/api/platform/whatsapp-connection-failures`);
  expect(denied.status()).toBe(403);
  expect(await denied.json()).toEqual({ error: 'platform_admin_required' });

  const deniedCheck = await page.request.post(
    `${apiUrl}/api/platform/tenants/${seededTenantId}/whatsapp/check`,
  );
  expect(deniedCheck.status()).toBe(403);
  expect(await deniedCheck.json()).toEqual({ error: 'platform_admin_required' });
});

test('estado vazio e erro com "Tentar de novo"', async ({ page }) => {
  let mode: 'empty' | 'error' = 'error';
  await page.route(failuresRoute, (route) => {
    if (mode === 'error') {
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'internal_error' }),
      });
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ failures: [] }),
    });
  });

  await signInPlatform(page);
  await openFailures(page);

  await expect(page.getByRole('alert')).toContainText(
    'Não foi possível carregar as falhas de conexão.',
  );
  await expect(page.getByText('Nenhuma falha de conexão registrada.')).toHaveCount(0);

  mode = 'empty';
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(page.getByText('Nenhuma falha de conexão registrada.')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('a lista fica legível em 390 px e em 1440 px, sem rolagem horizontal', async ({ page }) => {
  await mockFailures(page);
  await signInPlatform(page);
  await openFailures(page);

  const section = page.locator('section').filter({ hasText: 'Registros de falha de conexão' });
  const items = section.locator('.pa-issue');
  await expect(items).toHaveCount(2);
  await items.first().locator('summary').click();
  await expect(items.first().locator('details')).toHaveAttribute('open', '');

  await page.setViewportSize({ width: 390, height: 900 });
  await expect(
    page.getByRole('heading', { name: 'Conexões com falha', exact: true }),
  ).toBeVisible();
  await expect(items.first()).toContainText('Empresa Exemplo');
  await expect(items.first()).toContainText('Limite de portfólios na Meta');
  await expect(items.nth(1)).toContainText('Não informado');
  await expectNoHorizontalOverflow(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(items.first()).toContainText('Empresa Exemplo');
  await expect(items.first().getByText('Ver parâmetros')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});
