import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';
const apiOrigin = 'http://localhost:3001';

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openIntegrations(page: Page) {
  await page.getByRole('button', { name: 'Perfil da empresa', exact: true }).click();
  await page.getByRole('tab', { name: 'Integrações', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Integrações', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  return page.getByRole('region', { name: 'Google Agenda' });
}

async function resetGoogleCalendar() {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(`DELETE FROM google_calendar_oauth_states WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM tenant_google_calendar_connections WHERE tenant_id = $1`, [
      tenantId,
    ]);
    await pool.query(
      `DELETE FROM audit_events WHERE tenant_id = $1 AND target_type = 'INTEGRATION'`,
      [tenantId],
    );
  } finally {
    await pool.end();
  }
}

async function asMember(run: () => Promise<void>) {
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
    await run();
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
}

test.beforeEach(async () => {
  await resetGoogleCalendar();
});

test.afterEach(async () => {
  await resetGoogleCalendar();
});

test('conecta e desconecta o Google Agenda pela aba Integrações', async ({ page }) => {
  await page.route('https://accounts.google.com/**', (route) => {
    const authorize = new URL(route.request().url());
    expect(authorize.searchParams.get('access_type')).toBe('offline');
    expect(authorize.searchParams.get('prompt')).toBe('consent');
    expect(authorize.searchParams.get('include_granted_scopes')).toBe('true');
    expect(authorize.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorize.searchParams.get('redirect_uri')).toBe(
      'http://localhost:5173/api/integrations/google-calendar/callback',
    );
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
  const card = await openIntegrations(page);
  await expect(card).toContainText(
    'A IA consulta horários livres e cria reservas na sua agenda principal',
  );
  await card.getByRole('button', { name: 'Conectar', exact: true }).click();

  await page.waitForURL(/google=connected/);
  await expect(page.getByRole('tab', { name: 'Integrações', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(card.getByText('Google Agenda conectado.')).toBeVisible();
  await expect(card).toContainText('dono.e2e@example.test');
  await expect(card).toContainText('Conectado');

  const connected = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const row = await connected.query<{
      account_email: string;
      refresh_token_ciphertext: string;
      disconnected_at: Date | null;
    }>(
      `SELECT account_email, refresh_token_ciphertext, disconnected_at
       FROM tenant_google_calendar_connections WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(row.rows[0]?.account_email).toBe('dono.e2e@example.test');
    expect(row.rows[0]?.refresh_token_ciphertext).not.toBe('e2e-google-refresh-token');
    expect(row.rows[0]?.refresh_token_ciphertext).toMatch(/^v1\./);
    expect(row.rows[0]?.disconnected_at).toBeNull();
  } finally {
    await connected.end();
  }

  await card.getByRole('button', { name: 'Desconectar', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Desconectar o Google Agenda?' });
  await dialog.getByRole('button', { name: 'Desconectar', exact: true }).click();
  await expect(card.getByText('Google Agenda desconectado.')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();
  await expect(card).not.toContainText('dono.e2e@example.test');

  const disconnected = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const row = await disconnected.query<{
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
    await disconnected.end();
  }
});

test('a volta do Google com state inválido mostra o aviso e mantém a conexão desligada', async ({
  page,
}) => {
  await signIn(page);
  await page.goto(
    `${apiOrigin}/api/integrations/google-calendar/callback?code=e2e-google-code&state=invalido`,
  );
  await page.waitForURL(/google=error/);
  const card = page.getByRole('region', { name: 'Google Agenda' });
  await expect(
    card.getByText('Não foi possível conectar o Google Agenda. Tente de novo.'),
  ).toBeVisible();
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();
  await expect(card).not.toContainText('dono.e2e@example.test');
});

test('só o proprietário vê o controle da integração', async ({ page }) => {
  await signIn(page);
  await asMember(async () => {
    await page.context().clearCookies();
    await signIn(page, 'e2e-team-member@example.test');
    await openIntegrations(page);
    await expect(page.getByText('Somente o proprietário gerencia as integrações.')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Google Agenda' }).getByRole('button', { name: 'Conectar' }),
    ).toHaveCount(0);
  });
});

test('o card diz que a integração está indisponível sem as credenciais', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/integrations', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        googleCalendar: {
          available: false,
          connected: false,
          accountEmail: null,
          connectedAt: null,
        },
      }),
    }),
  );
  const card = await openIntegrations(page);
  await expect(
    card.getByText('A integração com o Google Agenda está indisponível no momento.'),
  ).toBeVisible();
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toHaveCount(0);
});
