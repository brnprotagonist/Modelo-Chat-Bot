import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires PostgreSQL and fake providers');
const endpoint = 'http://localhost:3001/api/settings/ai-usage';
const tenantId = '60606060-6060-4060-8060-606060606060';
const otherTenantId = '60606060-6060-4060-8060-606060606061';

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}
async function openUsage(page: Page) {
  await openProfile(page);
  await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
  const card = page.getByRole('region', { name: 'Consumo de IA', exact: true });
  await expect(card.getByRole('heading', { name: 'Consumo de IA', exact: true })).toBeVisible();
  await expect(card.getByText(/^Gasto da IA neste mês:/)).toBeVisible();
  const details = card.locator('details.ai-usage-details');
  await expect(details).toHaveCount(1);
  await expect(details).not.toHaveAttribute('open', /./);
  await expect(card.getByText('Ver consumo técnico', { exact: true })).toBeVisible();
  await expect(card.getByText('Tokens de entrada informados', { exact: true })).toBeHidden();
  return card;
}
async function openTechnical(card: Awaited<ReturnType<typeof openUsage>>) {
  await card.getByText('Ver consumo técnico', { exact: true }).click();
  await expect(card.getByText('Consultas registradas no mês', { exact: true })).toBeVisible();
}

/** Gasto/teto absolutos da empresa neste mês, semeados direto no ledger. */
async function seedUsage(pool: Pool, id: string, spentMicroUsd: number, capMicroUsd: number) {
  await pool.query('DELETE FROM ai_usage_calls WHERE tenant_id=$1', [id]);
  await pool.query(
    `INSERT INTO ai_usage_policies(tenant_id,monthly_cap_micro_usd,revision) VALUES ($1,$2,1)
     ON CONFLICT (tenant_id) DO UPDATE
       SET monthly_cap_micro_usd=EXCLUDED.monthly_cap_micro_usd, revision=EXCLUDED.revision`,
    [id, capMicroUsd],
  );
  await pool.query(
    `INSERT INTO ai_usage_calls
       (id,tenant_id,period_start,source,model,status,started_at,finished_at,cost_micro_usd)
     VALUES (gen_random_uuid(),$1,
       (date_trunc('month', now() AT TIME ZONE 'America/Sao_Paulo'))::date,
       'SALES','e2e-model','SUCCEEDED',now(),now(),$2)`,
    [id, spentMicroUsd],
  );
}
async function cleanupUsage(pool: Pool, id: string) {
  await pool.query('DELETE FROM ai_usage_calls WHERE tenant_id=$1', [id]);
  await pool.query('DELETE FROM ai_usage_policies WHERE tenant_id=$1', [id]);
}

test('owner sees spend and cap read-only in US$ with the Brasília period and no edit control', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await seedUsage(pool, tenantId, 1_230_000, 10_000_000);
    await signIn(page);
    const card = await openUsage(page);
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 1,23 de US$ 10,00', { exact: true }),
    ).toBeVisible();
    const progress = card.getByRole('progressbar', { name: 'Uso do teto de IA', exact: true });
    await expect(progress).toHaveAttribute('data-tone', 'normal');
    await expect(progress).toHaveAttribute('aria-valuenow', '12');
    await expect(card.getByText(/^Período:/)).toContainText('horário de Brasília');
    await expect(card).not.toContainText('UTC');
    await expect(
      card.getByText('O teto é definido pela Pulso. Fale com a Pulso para ajustar.', {
        exact: true,
      }),
    ).toBeVisible();
    await openTechnical(card);
    await expect(card.getByText('Atendimento comercial', { exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Salvar limite', exact: true })).toHaveCount(0);
    await expect(card.getByLabel('Limite mensal de consultas', { exact: true })).toHaveCount(0);
    await expect(card.getByLabel('Sem limite mensal', { exact: true })).toHaveCount(0);
    await expect(card.locator('input')).toHaveCount(0);
    await expect(card.locator('form')).toHaveCount(0);
    const put = await page.request.put(endpoint, {
      data: { monthlyCapMicroUsd: 0, revision: 1, expectedTenantId: tenantId },
    });
    expect(put.status()).toBe(404);
    // Mobile: nenhum overflow horizontal com o resumo no ar.
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 1,23 de US$ 10,00', { exact: true }),
    ).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(
      false,
    );
  } finally {
    await cleanupUsage(pool, tenantId);
    await pool.end();
  }
});

test('owner at the cap sees the danger tone and the limit message on the card', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await seedUsage(pool, tenantId, 10_000_000, 10_000_000);
    await signIn(page);
    const card = await openUsage(page);
    await expect(
      card.getByRole('progressbar', { name: 'Uso do teto de IA', exact: true }),
    ).toHaveAttribute('data-tone', 'danger');
    await expect(
      card.getByText('A IA atingiu o limite de uso deste mês.', { exact: true }),
    ).toBeVisible();
  } finally {
    await cleanupUsage(pool, tenantId);
    await pool.end();
  }
});

test('temporary read errors retain the last data with a warning; revoked access clears it', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await seedUsage(pool, tenantId, 1_230_000, 10_000_000);
    await signIn(page);
    const card = await openUsage(page);
    await page.route(
      '**/api/settings/ai-usage',
      (route) => route.fulfill({ status: 503, json: {} }),
      { times: 1 },
    );
    await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
    await expect(card.getByRole('alert')).toContainText('Últimos dados preservados');
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 1,23 de US$ 10,00', { exact: true }),
    ).toBeVisible();
    await page.route(
      '**/api/settings/ai-usage',
      (route) => route.fulfill({ status: 403, json: {} }),
      { times: 1 },
    );
    await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
    await expect(card.getByRole('alert')).toContainText('Acesso indisponível');
    await expect(card.getByText(/^Gasto da IA neste mês:/)).toHaveCount(0);
  } finally {
    await cleanupUsage(pool, tenantId);
    await pool.end();
  }
});

test('member can inspect usage without receiving budget controls', async ({ page }) => {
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
    await seedUsage(pool, tenantId, 1_230_000, 10_000_000);
    await signIn(page, 'e2e-team-member@example.test');
    const card = await openUsage(page);
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 1,23 de US$ 10,00', { exact: true }),
    ).toBeVisible();
    await expect(card).toContainText('O teto é definido pela Pulso.');
    await expect(card.getByRole('button', { name: 'Salvar limite', exact: true })).toHaveCount(0);
    await expect(card.locator('input')).toHaveCount(0);
  } finally {
    await cleanupUsage(pool, tenantId);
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

test('a delayed consumption response cannot populate a new company session', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  await signIn(page);
  let release!: () => void;
  let captured!: () => void;
  let delivered!: () => void;
  let hold = true;
  const waiting = new Promise<void>((r) => {
    release = r;
  });
  const fetched = new Promise<void>((r) => {
    captured = r;
  });
  const completed = new Promise<void>((r) => {
    delivered = r;
  });
  await seedUsage(pool, tenantId, 1_230_000, 10_000_000);
  await seedUsage(pool, otherTenantId, 4_560_000, 10_000_000);
  await page.route('**/api/settings/ai-usage', async (route) => {
    if (!hold || route.request().method() !== 'GET') return route.continue();
    hold = false;
    const response = await route.fetch();
    captured();
    await waiting;
    await route.fulfill({ response });
    delivered();
  });
  try {
    await openProfile(page);
    await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
    await fetched;
    await page.context().clearCookies();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(page.getByLabel('E-mail', { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('E-mail', { exact: true }).fill('other@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    const card = await openUsage(page);
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 4,56 de US$ 10,00', { exact: true }),
    ).toBeVisible();
    release();
    await completed;
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 4,56 de US$ 10,00', { exact: true }),
    ).toBeVisible();
    await expect(
      card.getByText('Gasto da IA neste mês: US$ 1,23 de US$ 10,00', { exact: true }),
    ).toHaveCount(0);
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
    await cleanupUsage(pool, tenantId);
    await cleanupUsage(pool, otherTenantId);
    await pool.end();
  }
});

test('an unavailable initial reading never invents zero consumption or a cap', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/settings/ai-usage', (route) => route.fulfill({ status: 503, json: {} }));
  await openProfile(page);
  await page.getByRole('tab', { name: 'Meu Assistente', exact: true }).click();
  const card = page.getByRole('region', { name: 'Consumo de IA', exact: true });
  await expect(card.getByRole('alert')).toContainText('Não foi possível atualizar');
  await expect(card.getByText(/^Gasto da IA neste mês:/)).toHaveCount(0);
  await expect(card.locator('input')).toHaveCount(0);
});

test('a login changed in another tab cannot replace consumption under the previous company header', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await seedUsage(pool, tenantId, 1_230_000, 10_000_000);
    await signIn(page);
    const original = await (await page.request.get('http://localhost:3001/api/me')).json();
    const card = await openUsage(page);
    await page.route('**/api/me', (route) => route.fulfill({ status: 200, json: original }));
    await page.context().clearCookies();
    const otherTab = await page.context().newPage();
    try {
      await signIn(otherTab, 'other@example.test');
      const other = await (await otherTab.request.get(endpoint)).json();
      expect(other.tenantId).not.toBe(original.tenant.id);
      await page.bringToFront();
      await expect(page.locator('.app-header')).toContainText(original.tenant.name);
      await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
      await expect(card.getByRole('alert')).toContainText('A empresa ativa mudou');
      await expect(card.getByText(/^Gasto da IA neste mês:/)).toHaveCount(0);
    } finally {
      await otherTab.close();
    }
  } finally {
    await cleanupUsage(pool, tenantId);
    await pool.end();
  }
});

test('a suspended company clears private metrics on refresh', async ({ page }) => {
  await signIn(page);
  const card = await openUsage(page);
  await page.route('**/api/settings/ai-usage', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return route.fulfill({ status: 423, json: { error: 'tenant_suspended' } });
  });
  await card.getByRole('button', { name: 'Atualizar consumo', exact: true }).click();
  await expect(card.getByRole('alert')).toContainText('suspensa');
  await expect(card.getByText(/^Gasto da IA neste mês:/)).toHaveCount(0);
});
