import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/painel';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');
test.skip(
  process.env.E2E_BILLING_ENABLED !== '1',
  'pagamento fora do fluxo até a AmploPay voltar (PM-20261116-073803ed)',
);

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const tenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';
const pixCode = '00020126580014BR.GOV.BCB.PIX0136pulso-assinatura-e2e-3505204000053039865802BR';
const onePixelPng =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

type SubscriptionState = 'active' | 'pending' | 'paused' | 'canceled';

type Subscription = {
  id: string;
  tenantId: string;
  status: SubscriptionState;
  method: 'pix' | 'card';
  planId: string;
  amountCents: number;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  graceEndsAt: string | null;
  daysOfGraceLeft: number;
  banner: boolean;
  pix: { code: string; image: string | null } | null;
};

type BillingCustomer = { name: string; email: string; phone: string; document: string };

const activeSubscription: Subscription = {
  id: 'subscription-e2e',
  tenantId,
  status: 'active',
  method: 'pix',
  planId: 'pulso-mensal',
  amountCents: 19_900,
  currentPeriodEnd: '2026-12-15T12:00:00.000Z',
  cancelAtPeriodEnd: false,
  graceEndsAt: null,
  daysOfGraceLeft: 0,
  banner: false,
  pix: null,
};

/**
 * The Playwright API fixture does not configure the AmploPay client, so the billing
 * endpoints are served here. The same stub feeds the panel and the shell banner.
 */
async function mockBilling(
  page: Page,
  options: {
    subscription: Subscription | null;
    cardMode?: 'unavailable' | 'checkout';
    cardCheckoutAvailable?: boolean;
  },
) {
  const state = {
    subscription: options.subscription ? structuredClone(options.subscription) : null,
    cardMode: options.cardMode ?? 'unavailable',
    cardCheckoutAvailable: options.cardCheckoutAvailable ?? false,
    pixRequests: [] as BillingCustomer[],
    cardRequests: [] as BillingCustomer[],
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
        cardCheckoutAvailable: state.cardCheckoutAvailable,
      });
      return;
    }

    if (path === '/api/billing/pix-subscription' && method === 'POST') {
      const customer = request.postDataJSON() as BillingCustomer;
      state.pixRequests.push(customer);
      const pix = { code: pixCode, image: onePixelPng };
      state.subscription = {
        ...activeSubscription,
        status: 'pending',
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        banner: false,
        pix,
      };
      await json(201, {
        subscription: state.subscription,
        pix,
      });
      return;
    }

    if (path === '/api/billing/card-checkout' && method === 'POST') {
      state.cardRequests.push(request.postDataJSON() as BillingCustomer);
      if (state.cardMode === 'unavailable') {
        await json(503, { error: 'card_checkout_not_available' });
        return;
      }
      await json(201, { checkoutUrl: 'https://checkout.example.test/pulso-assinatura' });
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

    await json(404, { error: 'not_found' });
  });

  return state;
}

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openSettings(page: Page) {
  await openProfile(page);
  await page.getByRole('tab', { name: 'Assinatura', exact: true }).click();
}

async function fillCustomer(page: Page) {
  const panel = page.getByRole('region', { name: 'Assinatura' });
  await panel.getByLabel('Nome', { exact: true }).fill('Daniel Prado');
  await panel.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await panel.getByLabel('Telefone', { exact: true }).fill('11999990000');
  await panel.getByLabel('CPF ou CNPJ', { exact: true }).fill('12345678901');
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

  const panel = page.getByRole('region', { name: 'Assinatura' });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Assinatura ativa');
  await expect(panel).toContainText('R$ 199,00');
  await expect(panel).toContainText('15/12/2026');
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

    await expect(page.getByRole('region', { name: 'Assinatura' })).toHaveCount(0);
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

test('Pix shows the QR code and the copy-and-paste code', async ({ page }) => {
  const state = await mockBilling(page, { subscription: null });
  await signIn(page);
  await openSettings(page);
  const panel = await fillCustomer(page);

  await panel.getByRole('button', { name: 'Gerar Pix' }).click();

  await expect(panel.getByRole('img', { name: 'QR code do Pix da assinatura' })).toBeVisible();
  const code = panel.getByLabel('Código copia e cola');
  await expect(code).toHaveValue(pixCode);
  await expect(panel.getByText(/recebe por e-mail o link para renovar/)).toBeVisible();

  await panel.getByRole('button', { name: 'Copiar', exact: true }).click();
  await expect(panel.getByText('Código Pix copiado.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(pixCode);
  expect(state.pixRequests).toEqual([
    {
      name: 'Daniel Prado',
      email: 'daniel-e2e@example.test',
      phone: '11999990000',
      document: '12345678901',
    },
  ]);
});

test('card checkout disabled shows Cartão em breve before any click and never renders card fields', async ({
  page,
}) => {
  const state = await mockBilling(page, { subscription: null, cardMode: 'unavailable' });
  await signIn(page);
  await openSettings(page);
  const panel = await fillCustomer(page);

  const unavailable = panel.getByRole('button', { name: 'Cartão em breve' });
  await expect(unavailable).toBeVisible();
  await expect(unavailable).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Pagar com cartão de crédito' })).toHaveCount(0);
  expect(page.url()).toContain('#perfil');
  await expect(panel.locator('input[autocomplete="cc-number"]')).toHaveCount(0);
  await expect(panel.getByLabel(/número do cartão/i)).toHaveCount(0);
  // The disabled button never calls the checkout endpoint.
  expect(state.cardRequests).toHaveLength(0);
});

test('an available card checkout navigates in the same tab', async ({ page }) => {
  await mockBilling(page, {
    subscription: null,
    cardMode: 'checkout',
    cardCheckoutAvailable: true,
  });
  await page.route('https://checkout.example.test/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<main><h1>Checkout</h1></main>',
    }),
  );
  await signIn(page);
  await openSettings(page);
  const panel = await fillCustomer(page);

  await panel.getByRole('button', { name: 'Pagar com cartão de crédito' }).click();

  await page.waitForURL('https://checkout.example.test/pulso-assinatura');
  await expect(page.getByRole('heading', { name: 'Checkout' })).toBeVisible();
  expect(page.context().pages()).toHaveLength(1);
});

test('cancel asks for confirmation and keeps the plan active until the paid month ends', async ({
  page,
}) => {
  const state = await mockBilling(page, { subscription: activeSubscription });
  await signIn(page);
  await openSettings(page);
  const panel = page.getByRole('region', { name: 'Assinatura' });
  const cancel = panel.getByRole('button', { name: 'Cancelar assinatura' });

  await cancel.click();
  const cancelDialog = page.getByRole('dialog', { name: 'Cancelar a assinatura?' });
  await expect(cancelDialog).toContainText('O plano continua ativo até 15/12/2026');
  await cancelDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(cancelDialog).toHaveCount(0);
  await expect(cancel).toBeVisible();
  expect(state.cancelRequests).toBe(0);

  await cancel.click();
  await page
    .getByRole('dialog', { name: 'Cancelar a assinatura?' })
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

    const panel = page.getByRole('region', { name: 'Assinatura' });
    const endsAt = new Date(startedAt.getTime() + 7 * 24 * 60 * 60 * 1000).toLocaleDateString(
      'pt-BR',
    );
    await expect(panel.getByTestId('trial-status')).toContainText(`Teste grátis até ${endsAt}.`);
    await expect(panel).not.toContainText('Nenhuma assinatura ativa');
    await expect(panel.getByRole('button', { name: 'Gerar Pix' })).toHaveCount(0);
    await expect(panel.getByLabel('Nome', { exact: true })).toHaveCount(0);

    // Assinar continua possível, como ação secundária.
    await panel.getByRole('button', { name: 'Assinar agora' }).click();
    await expect(panel.getByRole('button', { name: 'Agora não' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Gerar Pix' })).toBeVisible();
  });

  test('o teste grátis vencido mantém o Assinar e o Pix funcionando', async ({ page }) => {
    await seedTrialTenant(8);
    const state = await mockBilling(page, { subscription: null });
    await signIn(page, 'daniel@example.test');
    await openSettings(page);

    const panel = page.getByRole('region', { name: 'Assinatura' });
    await expect(panel.getByTestId('trial-status')).toContainText(
      'Seu teste grátis acabou. A IA está pausada.',
    );
    await expect(panel.getByRole('button', { name: 'Assinar', exact: true })).toHaveCount(0);

    // O checkout é o caminho principal: o formulário já está aberto.
    await fillCustomer(page);
    await panel.getByRole('button', { name: 'Gerar Pix' }).click();

    await expect(panel.getByRole('img', { name: 'QR code do Pix da assinatura' })).toBeVisible();
    expect(state.pixRequests).toHaveLength(1);
  });
});

test.describe('mobile', () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test('the subscription panel stays usable at 360px', async ({ page }) => {
    await mockBilling(page, { subscription: null });
    await signIn(page);
    await openSettings(page);
    const panel = await fillCustomer(page);
    await panel.getByRole('button', { name: 'Gerar Pix' }).click();

    await expect(panel.getByRole('img', { name: 'QR code do Pix da assinatura' })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Copiar', exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);
  });
});
