import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';

type Alert = {
  id: string;
  kind: string;
  period: string;
  message: string;
  actionUrl: string | null;
  createdAt: string;
  tenantName?: string | null;
  phoneLast4?: string | null;
  kapsoAccountLabel?: string | null;
};

const reconnectUrl = 'http://localhost:5173/conectar';
const metaBillingUrl = 'https://business.facebook.com/billing_hub/payment_settings';

const tenantAlerts: Alert[] = [
  {
    id: 'alert-connection',
    kind: 'connection_down',
    period: '2026-11',
    message: 'A conexão do WhatsApp caiu. Reconecte para a IA voltar a atender.',
    actionUrl: reconnectUrl,
    createdAt: '2026-11-12T12:00:00.000Z',
  },
  {
    id: 'alert-bot-messages',
    kind: 'number_message_limit',
    period: '2026-11',
    message:
      'A IA já enviou 800 mensagens neste mês. Cadastre um cartão na Meta para manter o atendimento.',
    actionUrl: metaBillingUrl,
    createdAt: '2026-11-13T12:00:00.000Z',
  },
  {
    id: 'alert-paused',
    kind: 'account_message_limit_reached',
    period: '2026-11',
    message: 'Atendimento automático pausado, fale com a Pulso',
    actionUrl: 'http://localhost:5173/perfil',
    createdAt: '2026-11-14T12:00:00.000Z',
  },
  {
    id: 'alert-ai-budget-limit',
    kind: 'ai_budget_limit',
    period: '2026-11',
    message: 'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.',
    actionUrl: null,
    createdAt: '2026-11-15T12:00:00.000Z',
  },
];

const platformAlerts: Alert[] = [
  {
    id: 'alert-account',
    kind: 'account_message_limit',
    period: '2026-11',
    message: 'A conta Conta Dois chegou a 1.600 mensagens neste mês.',
    actionUrl: null,
    createdAt: '2026-11-12T12:00:00.000Z',
    tenantName: 'Empresa Dois',
    phoneLast4: '4321',
    kapsoAccountLabel: 'Conta Dois',
  },
  {
    id: 'alert-reserve-low',
    kind: 'reserve_low',
    period: '2026-11',
    message: 'A reserva tem apenas 1 conta disponível. Cadastre mais contas antes que acabe.',
    actionUrl: null,
    createdAt: '2026-11-13T12:00:00.000Z',
  },
  {
    id: 'alert-reserve-empty',
    kind: 'reserve_empty',
    period: '2026-12',
    message: 'A reserva de contas está vazia. Novas empresas não conseguem conectar o WhatsApp.',
    actionUrl: null,
    createdAt: '2026-12-02T12:00:00.000Z',
  },
];

/**
 * The Playwright API fixture runs no alerts worker and no Kapso credentials, so the
 * alert routes and the Kapso account list are served here.
 */
async function mockAlerts(page: Page, alerts: { tenant?: Alert[]; platform?: Alert[] }) {
  const requests = { tenant: 0, platform: 0 };
  const json = (body: unknown) => ({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
  await page.route('**/api/alerts', async (route) => {
    requests.tenant += 1;
    await route.fulfill(json({ alerts: alerts.tenant ?? [] }));
  });
  await page.route('**/api/platform/alerts', async (route) => {
    requests.platform += 1;
    await route.fulfill(json({ alerts: alerts.platform ?? [] }));
  });
  await page.route('**/api/platform/kapso-accounts', (route) => route.fulfill(json([])));
  return requests;
}

async function signInOwner(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function signInMember(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('e2e-team-member@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function signInPlatform(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('platform-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Empresas', exact: true })).toBeVisible();
}

/** Abre Contas Kapso pela barra lateral (desktop) ou inferior (celular). */
async function openKapsoPage(page: Page) {
  const desktop = page
    .getByRole('navigation', { name: 'Páginas', exact: true })
    .getByRole('link', { name: /^Contas Kapso/ })
    .first();
  if (await desktop.isVisible().catch(() => false)) {
    await desktop.click();
    return;
  }
  await page.locator('.pa-mobile-navigation a').filter({ hasText: 'Contas' }).first().click();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

function banner(page: Page, kind: string) {
  return page.locator(`[data-alert-kind="${kind}"]`);
}

test('owner sees the connection, 800 messages, pause and AI cap banners with the backend text', async ({
  page,
}) => {
  await mockAlerts(page, { tenant: tenantAlerts });
  await signInOwner(page);

  const connection = banner(page, 'connection_down');
  await expect(connection).toContainText(
    'A conexão do WhatsApp caiu. Reconecte para a IA voltar a atender.',
  );
  await expect(connection.getByRole('link', { name: 'Reconectar', exact: true })).toHaveAttribute(
    'href',
    reconnectUrl,
  );

  const botMessages = banner(page, 'number_message_limit');
  await expect(botMessages).toContainText(
    'A IA já enviou 800 mensagens neste mês. Cadastre um cartão na Meta para manter o atendimento.',
  );
  await expect(
    botMessages.getByRole('link', { name: 'Cadastrar cartão na Meta', exact: true }),
  ).toHaveAttribute('href', metaBillingUrl);

  const paused = banner(page, 'account_message_limit_reached');
  await expect(paused).toHaveText('Atendimento automático pausado, fale com a Pulso');
  await expect(paused.getByRole('link')).toHaveCount(0);

  const aiCap = banner(page, 'ai_budget_limit');
  await expect(aiCap).toHaveText(
    'A IA atingiu o limite de uso deste mês. Fale com a Pulso para liberar.',
  );
  await expect(aiCap).toHaveClass(/danger/);
  await expect(aiCap.getByRole('link')).toHaveCount(0);

  await expect(page.getByTestId('alert-banners')).not.toContainText(/kapso/i);

  await connection.getByRole('link', { name: 'Reconectar', exact: true }).click();
  await expect(page).toHaveURL(reconnectUrl);
});

test('no banner without alerts, and a platform session never asks for tenant alerts', async ({
  page,
}) => {
  const requests = await mockAlerts(page, { tenant: [] });
  await signInOwner(page);
  await expect.poll(() => requests.tenant).toBeGreaterThan(0);
  await expect(page.getByTestId('alert-banners')).toHaveCount(0);

  await page.context().clearCookies();
  await page.unrouteAll({ behavior: 'wait' });
  const platformRequests = await mockAlerts(page, { tenant: tenantAlerts });
  await signInPlatform(page);
  await openKapsoPage(page);
  await expect(page.getByRole('heading', { name: 'Contas Kapso', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Alertas', exact: true })).toContainText(
    'Nenhum alerta aberto.',
  );
  await expect(page.getByTestId('alert-banners')).toHaveCount(0);
  await expect(page.getByText('Reconectar')).toHaveCount(0);
  expect(platformRequests.tenant).toBe(0);
});

test('owner sees the finished trial banner with the subscription link', async ({ page }) => {
  await page.route('**/api/billing/subscription', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        subscription: null,
        billingEnabled: false,
        cardCheckoutAvailable: false,
        trial: {
          startedAt: '2026-11-01T12:00:00.000Z',
          endsAt: '2026-11-08T12:00:00.000Z',
          active: false,
          expired: true,
        },
      }),
    }),
  );
  await page.route('**/api/setup-assistant', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        selfService: true,
        step: 'subscribe_connect',
        billingEnabled: false,
        facts: {
          trial: {
            startedAt: '2026-11-01T12:00:00.000Z',
            endsAt: '2026-11-08T12:00:00.000Z',
            active: false,
            expired: true,
          },
          subscriptionAllowsAi: false,
        },
      }),
    }),
  );
  await mockAlerts(page, { tenant: [] });
  await signInOwner(page);

  const trial = banner(page, 'trial_expired');
  await expect(trial).toContainText('Seu teste grátis acabou e a IA está pausada.');
  await expect(trial.getByRole('link', { name: 'Ver assinatura', exact: true })).toHaveAttribute(
    'href',
    '#perfil/assinatura',
  );
});

test('member never receives or requests the owner alert banners', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const previous = await pool.query(
    'SELECT role,is_active FROM memberships WHERE tenant_id=$1 AND auth_subject=$2',
    [tenantId, 'auth-e2e-team-member'],
  );
  await pool.query(
    "INSERT INTO memberships(tenant_id,auth_subject,role,is_active) VALUES ($1,'auth-e2e-team-member','MEMBER',true) ON CONFLICT(tenant_id,auth_subject) DO UPDATE SET role='MEMBER',is_active=true",
    [tenantId],
  );
  try {
    const requests = await mockAlerts(page, { tenant: tenantAlerts });
    await signInMember(page);

    await expect(page.getByTestId('alert-banners')).toHaveCount(0);
    await expect(page.getByText('Reconectar')).toHaveCount(0);
    expect(requests.tenant).toBe(0);

    const response = await page.request.get('http://localhost:3001/api/alerts');
    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ error: 'owner_required' });
  } finally {
    if (previous.rowCount)
      await pool.query(
        'UPDATE memberships SET role=$3,is_active=$4 WHERE tenant_id=$1 AND auth_subject=$2',
        [tenantId, 'auth-e2e-team-member', previous.rows[0].role, previous.rows[0].is_active],
      );
    else
      await pool.query('DELETE FROM memberships WHERE tenant_id=$1 AND auth_subject=$2', [
        tenantId,
        'auth-e2e-team-member',
      ]);
    await pool.end();
  }
});

test('platform admin sees the platform alerts with kind, month and created date', async ({
  page,
}) => {
  await mockAlerts(page, { platform: platformAlerts });
  await signInPlatform(page);
  await openKapsoPage(page);

  const list = page.getByRole('region', { name: 'Alertas', exact: true });
  await expect(list.locator('.pa-issue')).toHaveCount(3);

  const account = list.locator('.pa-issue').filter({ hasText: 'Conta com 1.600 mensagens' });
  await expect(account).toContainText('A conta Conta Dois chegou a 1.600 mensagens neste mês.');
  await expect(account).toContainText('Mês 11/2026 · Criado em 12/11/2026');
  await expect(account.getByTestId('platform-alert-origin')).toHaveText(
    'Empresa: Empresa Dois · Número: final 4321 · Conta: Conta Dois',
  );
  await expect(list).not.toContainText('98888');
  await expect(account).not.toContainText('+55');

  const reserveLow = list.locator('.pa-issue').filter({ hasText: 'Reserva com 1 conta' });
  await expect(reserveLow).toContainText('A reserva tem apenas 1 conta disponível.');
  await expect(reserveLow).toContainText('Mês 11/2026 · Criado em 13/11/2026');
  await expect(reserveLow.getByTestId('platform-alert-origin')).toHaveCount(0);

  const reserveEmpty = list.locator('.pa-issue').filter({ hasText: 'Reserva vazia' });
  await expect(reserveEmpty).toContainText('A reserva de contas está vazia.');
  await expect(reserveEmpty).toContainText('Mês 12/2026 · Criado em 02/12/2026');

  // Linha do tempo da reserva separa os alertas de reserva por mês.
  const timeline = page.getByRole('region', { name: 'Histórico de alertas', exact: true });
  await expect(timeline).toContainText('2 alertas da reserva');
  await expect(timeline).toContainText('12/2026');
  await expect(timeline).toContainText('Reserva vazia');
  await expect(timeline).toContainText('11/2026');
  await expect(timeline).toContainText('Reserva com 1 conta');
});

test('platform admin sees the AI credit alert on the AI budget page', async ({ page }) => {
  await mockAlerts(page, {
    platform: [
      ...platformAlerts,
      {
        id: 'alert-ai-credit',
        kind: 'ai_budget_warn80',
        period: '2026-12',
        message:
          'O crédito da Vercel AI Gateway está em US$ 1,39, abaixo de US$ 3,00. Adicione crédito antes que a IA pare de responder.',
        actionUrl: null,
        createdAt: '2026-12-23T12:00:00.000Z',
      },
    ],
  });
  await signInPlatform(page);
  await page
    .getByRole('navigation', { name: 'Páginas', exact: true })
    .getByRole('link', { name: /^Orçamento de IA/ })
    .click();

  const list = page.getByRole('region', { name: 'Alertas', exact: true });
  await expect(list.locator('.pa-issue')).toHaveCount(1);
  await expect(list).toContainText('Crédito da IA acabando');
  await expect(list).toContainText('US$ 1,39, abaixo de US$ 3,00');
  await expectNoHorizontalOverflow(page);
});

test('platform admin without alerts reads that none is open', async ({ page }) => {
  await mockAlerts(page, { platform: [] });
  await signInPlatform(page);
  await openKapsoPage(page);

  const list = page.getByRole('region', { name: 'Alertas', exact: true });
  await expect(list).toContainText('Nenhum alerta aberto.');
  await expect(list.locator('.pa-issue')).toHaveCount(0);
  await expect(
    page.getByRole('region', { name: 'Histórico de alertas', exact: true }),
  ).toContainText('Nenhum alerta da reserva.');
});

test('a tenant owner never sees or requests the platform alerts', async ({ page }) => {
  const requests = await mockAlerts(page, { tenant: [], platform: platformAlerts });
  await signInOwner(page);
  await expect.poll(() => requests.tenant).toBeGreaterThan(0);

  await expect(page.getByRole('region', { name: 'Alertas', exact: true })).toHaveCount(0);
  await expect(page.getByText('Reserva vazia')).toHaveCount(0);
  expect(requests.platform).toBe(0);
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('four stacked banners keep the navigation reachable at 360px', async ({ page }) => {
    await mockAlerts(page, { tenant: tenantAlerts });
    await signInOwner(page);

    const banners = page.getByTestId('alert-banners').getByRole('status');
    await expect(banners).toHaveCount(4);
    for (const item of await banners.all()) await expect(item).toBeVisible();
    await expect(
      banner(page, 'connection_down').getByRole('link', { name: 'Reconectar', exact: true }),
    ).toBeVisible();

    const navigation = page.getByRole('navigation', { name: 'Navegação mobile', exact: true });
    await expect(navigation).toBeVisible();
    for (const button of await navigation.getByRole('button').all()) {
      await button.click({ trial: true });
    }
    await expectNoHorizontalOverflow(page);
  });

  test('the platform alerts list fits 360px and keeps the admin tabs reachable', async ({
    page,
  }) => {
    await mockAlerts(page, { platform: platformAlerts });
    await signInPlatform(page);
    await openKapsoPage(page);

    const list = page.getByRole('region', { name: 'Alertas', exact: true });
    await expect(list.locator('.pa-issue')).toHaveCount(3);
    const tabs = page.locator('.pa-mobile-navigation a');
    await expect(tabs).toHaveCount(4);
    for (const tab of await tabs.all()) await expect(tab).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
