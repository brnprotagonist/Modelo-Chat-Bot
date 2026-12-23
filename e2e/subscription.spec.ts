import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/painel';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');
test.skip(
  process.env.E2E_BILLING_ENABLED !== '1',
  'cobrança desligada: o teste grátis segue sem pagamento (PM-20261116-073803ed)',
);

const tenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';
const checkoutUrl = 'https://checkout.example.test/pulso-assinatura';
const portalUrl = 'https://portal.example.test/pulso-gerenciar';

type SubscriptionState = 'active' | 'pending' | 'paused' | 'canceled';

type Subscription = {
  id: string;
  tenantId: string;
  status: SubscriptionState;
  method: 'pix' | 'card' | null;
  planId: string;
  amountCents: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: string | null;
  daysOfGraceLeft: number;
  banner: boolean;
  externalCustomerId: string | null;
};

type BillingCustomer = { name: string; email: string };

const activeSubscription: Subscription = {
  id: 'subscription-e2e',
  tenantId,
  status: 'active',
  method: 'card',
  planId: 'pulso-mensal',
  amountCents: 19_700,
  currentPeriodEnd: '2026-12-15T12:00:00.000Z',
  cancelAtPeriodEnd: false,
  graceEndsAt: null,
  daysOfGraceLeft: 0,
  banner: false,
  externalCustomerId: 'cus_e2e',
};

/**
 * A API de e2e sobe com a Stripe em modo fake, então as rotas de cobrança são
 * servidas aqui. O mesmo stub alimenta o painel e a faixa do shell.
 */
async function mockBilling(
  page: Page,
  options: {
    subscription: Subscription | null;
    checkoutAvailable?: boolean;
    introOffer?: { introCents: number; planCents: number };
  },
) {
  const state = {
    subscription: options.subscription ? structuredClone(options.subscription) : null,
    checkoutAvailable: options.checkoutAvailable ?? true,
    checkoutRequests: [] as BillingCustomer[],
    portalRequests: 0,
    legacyRequests: [] as string[],
    cancelRequests: 0,
  };

  await page.route('**/api/billing/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

    if (path === '/api/billing/subscription' && method === 'GET') {
      await json(200, {
        subscription: state.subscription,
        cardCheckoutAvailable: state.checkoutAvailable,
        checkoutAvailable: state.checkoutAvailable,
        billingEnabled: true,
        trial: { startedAt: null, endsAt: null, active: false, expired: false, exempt: false },
        introOffer: options.introOffer ?? null,
      });
      return;
    }

    if (path === '/api/billing/checkout' && method === 'POST') {
      state.checkoutRequests.push(request.postDataJSON() as BillingCustomer);
      state.subscription = {
        ...activeSubscription,
        status: 'pending',
        method: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        banner: false,
      };
      await json(201, { checkoutUrl });
      return;
    }

    if (path === '/api/billing/portal' && method === 'POST') {
      state.portalRequests += 1;
      await json(201, { portalUrl });
      return;
    }

    if (path === '/api/billing/cancel' && method === 'POST') {
      state.cancelRequests += 1;
      state.subscription = state.subscription
        ? { ...state.subscription, cancelAtPeriodEnd: true }
        : null;
      await json(200, { subscription: state.subscription });
      return;
    }

    if (path === '/api/billing/pix-subscription' || path === '/api/billing/card-checkout') {
      state.legacyRequests.push(path);
      await json(404, { error: 'not_found' });
      return;
    }

    await json(404, { error: 'not_found' });
  });

  return state;
}

async function mockHostedPage(page: Page, url: string, heading: string) {
  await page.route(`${new URL(url).origin}/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<main><h1>${heading}</h1></main>`,
    }),
  );
}

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openSettings(page: Page) {
  await openProfile(page);
  await page.getByRole('tab', { name: 'Assinatura', exact: true }).click();
}

async function fillSubscribeForm(page: Page) {
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await panel.getByLabel('Nome', { exact: true }).fill('Daniel Prado');
  await panel.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  return panel;
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test('owner sees the subscription state in Portuguese', async ({ page }) => {
  await mockBilling(page, { subscription: activeSubscription });
  await signIn(page);
  await openSettings(page);

  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Assinatura ativa');
  await expect(panel).toContainText('R$ 197,00');
  await expect(panel).toContainText('15/12/2026');
  await expect(
    panel.getByRole('button', { name: 'Gerenciar pagamento', exact: true }),
  ).toBeVisible();
});

test('a member never sees the subscription section', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const previous = await pool.query(
    'SELECT role,is_active FROM memberships WHERE tenant_id=$1 AND auth_subject=$2',
    [tenantId, memberSubject],
  );
  await pool.query(
    "INSERT INTO memberships(tenant_id,auth_subject,role,is_active) VALUES ($1,$2,'MEMBER',true) ON CONFLICT(tenant_id,auth_subject) DO UPDATE SET role='MEMBER',is_active=true",
    [tenantId, memberSubject],
  );
  try {
    await mockBilling(page, { subscription: activeSubscription });
    await signIn(page, 'e2e-team-member@example.test');
    await openSettings(page);

    await expect(page.getByRole('region', { name: 'Assinatura', exact: true })).toHaveCount(0);
    await expect(page.getByText('Pagamento pendente', { exact: false })).toHaveCount(0);
  } finally {
    if (previous.rowCount) {
      await pool.query(
        'UPDATE memberships SET role=$3,is_active=$4 WHERE tenant_id=$1 AND auth_subject=$2',
        [tenantId, memberSubject, previous.rows[0].role, previous.rows[0].is_active],
      );
    } else {
      await pool.query('DELETE FROM memberships WHERE tenant_id=$1 AND auth_subject=$2', [
        tenantId,
        memberSubject,
      ]);
    }
    await pool.end();
  }
});

test('Assinar abre o Checkout da Stripe na mesma aba, sem rotas antigas', async ({ page }) => {
  const state = await mockBilling(page, { subscription: null });
  await mockHostedPage(page, checkoutUrl, 'Checkout');
  await signIn(page);
  await openSettings(page);
  const panel = await fillSubscribeForm(page);

  await panel.getByRole('button', { name: 'Assinar', exact: true }).click();

  await page.waitForURL(checkoutUrl);
  await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  expect(state.checkoutRequests).toEqual([
    { name: 'Daniel Prado', email: 'daniel-e2e@example.test' },
  ]);
  expect(state.legacyRequests).toEqual([]);
});

test('quem nunca assinou vê o preço de inauguração e o valor dos meses seguintes', async ({
  page,
}) => {
  await mockBilling(page, {
    subscription: null,
    introOffer: { introCents: 7_990, planCents: 19_700 },
  });
  await signIn(page);
  await openSettings(page);
  await fillSubscribeForm(page);

  await expect(page.getByTestId('intro-offer')).toHaveText(
    'Preço de inauguração: 1º mês por R$ 79,90. Depois, R$ 197,00 por mês.',
  );
});

test('Gerenciar pagamento abre o Portal da Stripe na mesma aba', async ({ page }) => {
  const state = await mockBilling(page, { subscription: activeSubscription });
  await mockHostedPage(page, portalUrl, 'Portal');
  await signIn(page);
  await openSettings(page);
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });

  await panel.getByRole('button', { name: 'Gerenciar pagamento', exact: true }).click();

  await page.waitForURL(portalUrl);
  await expect(page.getByRole('heading', { name: 'Portal', exact: true })).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
  expect(state.portalRequests).toBe(1);
  expect(state.legacyRequests).toEqual([]);
});

test('checkout indisponível mostra Pagamento em breve e não chama a Stripe', async ({ page }) => {
  const state = await mockBilling(page, { subscription: null, checkoutAvailable: false });
  await signIn(page);
  await openSettings(page);
  const panel = await fillSubscribeForm(page);

  const subscribe = panel.getByRole('button', { name: 'Assinar', exact: true });
  await expect(subscribe).toBeVisible();
  await expect(subscribe).toBeDisabled();
  await expect(panel.getByText('Pagamento em breve.')).toBeVisible();
  await expect(panel.locator('input[autocomplete="cc-number"]')).toHaveCount(0);
  await expect(panel.getByLabel(/número do cartão/i)).toHaveCount(0);
  expect(state.checkoutRequests).toHaveLength(0);
});

test('retorno ?checkout=success mostra a confirmação e recarrega a assinatura', async ({
  page,
}) => {
  await mockBilling(page, {
    subscription: {
      ...activeSubscription,
      status: 'pending',
      method: null,
      currentPeriodEnd: null,
    },
  });
  await signIn(page);
  await page.goto('/#perfil/assinatura?checkout=success');

  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(panel.getByText(/Pagamento recebido pela Stripe/)).toBeVisible();
  await expect(panel.getByText(/assinatura ativa quando o pagamento confirmar/)).toBeVisible();
  // A leitura recém-feita mostra o estado que o webhook ainda vai virar.
  await expect(panel).toContainText('Pagamento pendente');
});

test('retorno ?checkout=cancelled mostra o estado normal, sem alarme', async ({ page }) => {
  await mockBilling(page, { subscription: activeSubscription });
  await signIn(page);
  await page.goto('/#perfil/assinatura?checkout=cancelled');

  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  await expect(panel).toContainText('Assinatura ativa');
  await expect(panel.locator('.subscription-error')).toHaveCount(0);
  await expect(panel.getByText(/Pagamento recebido pela Stripe/)).toHaveCount(0);
});

test('cancel asks for confirmation and keeps the plan active until the paid month ends', async ({
  page,
}) => {
  const state = await mockBilling(page, { subscription: activeSubscription });
  await signIn(page);
  await openSettings(page);
  const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
  const cancel = panel.getByRole('button', { name: 'Cancelar assinatura', exact: true });

  await cancel.click();
  const cancelDialog = page.getByRole('dialog', { name: 'Cancelar a assinatura?', exact: true });
  await expect(cancelDialog).toContainText('O plano continua ativo até 15/12/2026');
  await cancelDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(cancelDialog).toHaveCount(0);
  await expect(cancel).toBeVisible();
  expect(state.cancelRequests).toBe(0);

  await cancel.click();
  await page
    .getByRole('dialog', { name: 'Cancelar a assinatura?', exact: true })
    .getByRole('button', { name: 'Cancelar assinatura', exact: true })
    .click();
  await expect(panel.getByText('Assinatura ativa até 15/12/2026.')).toBeVisible();
  expect(state.cancelRequests).toBe(1);
});

test('a late pending payment warns how many days the AI has left', async ({ page }) => {
  await mockBilling(page, {
    subscription: {
      ...activeSubscription,
      status: 'pending',
      banner: true,
      currentPeriodEnd: '2026-11-10T12:00:00.000Z',
      graceEndsAt: '2026-11-15T12:00:00.000Z',
      daysOfGraceLeft: 3,
    },
  });
  await signIn(page);

  await expect(page.getByTestId('subscription-banner')).toContainText(
    'Pagamento pendente: a IA pausa em 3 dias',
  );
});

test('a paused subscription explains the AI pause while an active one shows no banner', async ({
  page,
}) => {
  await mockBilling(page, {
    subscription: {
      ...activeSubscription,
      status: 'paused',
      banner: true,
      currentPeriodEnd: '2026-11-10T12:00:00.000Z',
      graceEndsAt: '2026-11-15T12:00:00.000Z',
      daysOfGraceLeft: 0,
    },
  });
  await signIn(page);

  await expect(page.getByTestId('subscription-banner')).toHaveText(
    /Atendimento automático pausado por falta de pagamento/,
  );

  await page.unrouteAll({ behavior: 'wait' });
  await mockBilling(page, { subscription: activeSubscription });
  await page.reload();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByTestId('subscription-banner')).toHaveCount(0);
});

test.describe('teste grátis com a cobrança ligada', () => {
  const trialTenantId = '60606060-6060-4060-8060-6060606060e1';
  const trialOwner = 'auth-daniel';

  /** Empresa do cadastro público com o teste grátis começado há N dias. */
  async function seedTrialTenant(startedDaysAgo: number) {
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      await pool.query(
        `INSERT INTO admin_identities (auth_subject, email, display_name)
         VALUES ($1, 'daniel@example.test', 'Daniel Prado') ON CONFLICT DO NOTHING`,
        [trialOwner],
      );
      await pool.query(
        `INSERT INTO tenants (
           id, slug, name, created_by_auth_subject, trial_started_at, ai_enabled, ai_enabled_at
         ) VALUES ($1, 'e2e-trial-visible', 'Empresa Teste Grátis E2E', $2, now() - ($3 || ' days')::interval, true, now())
         ON CONFLICT (id) DO UPDATE
         SET created_by_auth_subject = EXCLUDED.created_by_auth_subject,
             trial_started_at = EXCLUDED.trial_started_at,
             ai_enabled = true`,
        [trialTenantId, trialOwner, String(startedDaysAgo)],
      );
      await pool.query(
        `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
         VALUES ($1, $2, 'OWNER', true)
         ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
        [trialTenantId, trialOwner],
      );
      const trial = await pool.query<{ trial_started_at: Date }>(
        `SELECT trial_started_at FROM tenants WHERE id = $1`,
        [trialTenantId],
      );
      return trial.rows[0]!.trial_started_at;
    } finally {
      await pool.end();
    }
  }

  test.afterAll(async () => {
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await pool.query(`DELETE FROM billing_subscriptions WHERE tenant_id = $1`, [trialTenantId]);
    await pool.query(`DELETE FROM memberships WHERE tenant_id = $1`, [trialTenantId]);
    await pool.query(`DELETE FROM tenants WHERE id = $1`, [trialTenantId]);
    await pool.end();
  });

  test('o teste grátis ativo mostra a data e não abre o checkout por padrão', async ({ page }) => {
    const startedAt = await seedTrialTenant(1);
    await mockBilling(page, { subscription: null });
    await signIn(page, 'daniel@example.test');
    await openSettings(page);

    const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
    const endsAt = new Date(startedAt.getTime() + 7 * 24 * 60 * 60 * 1000).toLocaleDateString(
      'pt-BR',
    );
    await expect(panel.getByTestId('trial-status')).toContainText(`Teste grátis até ${endsAt}.`);
    await expect(panel).not.toContainText('Nenhuma assinatura ativa');
    await expect(panel.getByRole('button', { name: 'Assinar', exact: true })).toHaveCount(0);
    await expect(panel.getByLabel('Nome', { exact: true })).toHaveCount(0);

    // Assinar continua possível, como ação secundária — sem QR de Pix.
    await panel.getByRole('button', { name: 'Assinar agora', exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Agora não', exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Assinar', exact: true })).toBeVisible();
    await expect(
      panel.getByRole('img', { name: 'QR code do Pix da assinatura', exact: true }),
    ).toHaveCount(0);
    await expect(panel.getByLabel('Código copia e cola')).toHaveCount(0);
  });

  test('o teste grátis vencido mantém o Assinar abrindo o Checkout da Stripe', async ({ page }) => {
    await seedTrialTenant(8);
    const state = await mockBilling(page, { subscription: null });
    await mockHostedPage(page, checkoutUrl, 'Checkout');
    await signIn(page, 'daniel@example.test');
    await openSettings(page);

    const panel = page.getByRole('region', { name: 'Assinatura', exact: true });
    await expect(panel.getByTestId('trial-status')).toContainText(
      'Seu teste grátis acabou. A IA está pausada.',
    );

    // O checkout é o caminho principal: o formulário já está aberto.
    await fillSubscribeForm(page);
    await panel.getByRole('button', { name: 'Assinar', exact: true }).click();

    await page.waitForURL(checkoutUrl);
    await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
    expect(state.checkoutRequests).toHaveLength(1);
    expect(state.legacyRequests).toEqual([]);
  });
});

test.describe('desktop 1440px', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('assinar e gerenciar funcionam em 1440px', async ({ page }) => {
    const state = await mockBilling(page, { subscription: null });
    await mockHostedPage(page, checkoutUrl, 'Checkout');
    await signIn(page);
    await openSettings(page);
    const panel = await fillSubscribeForm(page);
    await expectNoHorizontalOverflow(page);

    await panel.getByRole('button', { name: 'Assinar', exact: true }).click();
    await page.waitForURL(checkoutUrl);
    expect(state.checkoutRequests).toHaveLength(1);
  });
});

test.describe('mobile 390px', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('o painel de assinatura assina pela Stripe em 390px sem QR de Pix', async ({ page }) => {
    const state = await mockBilling(page, { subscription: null });
    await mockHostedPage(page, checkoutUrl, 'Checkout');
    await signIn(page);
    await openSettings(page);
    const panel = await fillSubscribeForm(page);
    await expectNoHorizontalOverflow(page);
    await expect(
      panel.getByRole('img', { name: 'QR code do Pix da assinatura', exact: true }),
    ).toHaveCount(0);

    await panel.getByRole('button', { name: 'Assinar', exact: true }).click();

    await page.waitForURL(checkoutUrl);
    await expect(page.getByRole('heading', { name: 'Checkout', exact: true })).toBeVisible();
    expect(state.checkoutRequests).toEqual([
      { name: 'Daniel Prado', email: 'daniel-e2e@example.test' },
    ]);
    expect(state.legacyRequests).toEqual([]);
  });
});
