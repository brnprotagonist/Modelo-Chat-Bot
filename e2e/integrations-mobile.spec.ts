import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const apiOrigin = 'http://localhost:3001';

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function resetGoogleCalendar() {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(`DELETE FROM google_calendar_oauth_states WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM tenant_google_calendar_connections WHERE tenant_id = $1`, [
      tenantId,
    ]);
    await pool.query(`DELETE FROM google_calendar_settings WHERE tenant_id = $1`, [tenantId]);
    await pool.query(
      `DELETE FROM audit_events WHERE tenant_id = $1 AND target_type = 'INTEGRATION'`,
      [tenantId],
    );
  } finally {
    await pool.end();
  }
}

/** O cartão da integração como o dono vê no celular, sem passar pelo computador. */
async function openIntegrationsFromMore(page: Page) {
  await page.getByRole('button', { name: 'Mais', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Mais opções', exact: true });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('link', { name: 'Integrações', exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/#perfil\/integracoes$/);
  const card = page.getByRole('region', { name: 'Google Agenda', exact: true });
  await expect(card).toBeVisible();
  return card;
}

async function expectNoHorizontalOverflow(page: Page) {
  const sizes = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(sizes.document).toBeLessThanOrEqual(sizes.viewport + 1);
  expect(sizes.body).toBeLessThanOrEqual(sizes.viewport + 1);
}

test.beforeEach(async () => {
  await resetGoogleCalendar();
});

test.afterEach(async () => {
  await resetGoogleCalendar();
});

test('Integrações abre pela folha Mais e pelo menu da conta em 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(
    page.getByRole('navigation', { name: 'Navegação mobile', exact: true }),
  ).toBeVisible();

  const card = await openIntegrationsFromMore(page);
  await expect(card.getByText('Google Agenda não conectado')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // O mesmo caminho pelo menu da conta, no topo direito.
  await page.goto('/#hoje');
  await page.getByRole('button', { name: /^Conta de / }).click();
  await page.getByRole('menuitem', { name: 'Integrações', exact: true }).click();
  await expect(page).toHaveURL(/#perfil\/integracoes$/);
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('conecta e desconecta o Google Agenda pelo celular', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('https://accounts.google.com/**', (route) => {
    const authorize = new URL(route.request().url());
    expect(authorize.searchParams.get('access_type')).toBe('offline');
    expect(authorize.searchParams.get('prompt')).toBe('consent');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    const state = authorize.searchParams.get('state') ?? '';
    return route.fulfill({
      status: 302,
      headers: {
        location: `${apiOrigin}/api/integrations/google-calendar/callback?code=e2e-google-code&state=${encodeURIComponent(
          state,
        )}`,
      },
    });
  });

  await signIn(page);
  const card = await openIntegrationsFromMore(page);
  await card.getByRole('button', { name: 'Conectar', exact: true }).click();

  await page.waitForURL(/google=connected/);
  await expect(card.getByText('Google Agenda conectado.')).toBeVisible();
  await expect(card).toContainText('dono.e2e@example.test');
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);

  await card.getByRole('button', { name: 'Desconectar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Desconectar o Google Agenda?', exact: true });
  await dialog.getByRole('button', { name: 'Desconectar', exact: true }).click();
  await expect(card.getByText('Google Agenda desconectado.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();

  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const row = await pool.query<{
      refresh_token_ciphertext: string | null;
      disconnected_at: Date | null;
    }>(
      `SELECT refresh_token_ciphertext, disconnected_at
       FROM tenant_google_calendar_connections WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(row.rows[0]?.refresh_token_ciphertext).toBeNull();
    expect(row.rows[0]?.disconnected_at).not.toBeNull();
  } finally {
    await pool.end();
  }
});
