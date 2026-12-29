import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';
const apiOrigin = 'http://localhost:3001';

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openIntegrations(page: Page) {
  await openProfile(page);
  await page.getByRole('tab', { name: 'Integrações', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Integrações', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  return page.getByRole('region', { name: 'Google Agenda', exact: true });
}

/** As configurações da agenda moram nas sub-abas Horários e Serviços com horário. */
async function openSubtab(page: Page, name: string) {
  const tab = page
    .getByRole('tablist', { name: 'Integrações', exact: true })
    .getByRole('tab', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

const agendaServices = [
  {
    kind: 'SERVICE',
    name: 'Reforma de sofá e2e agenda',
    priceCents: 15_000,
    currency: 'BRL',
    chargedBy: 'por sessão',
  },
  {
    kind: 'SERVICE',
    name: 'Limpeza de tapete e2e agenda',
    priceCents: 8_000,
    currency: 'BRL',
    chargedBy: 'por unidade',
  },
];

let previousCatalogVersion: number | null = null;
let agendaCatalogVersion = 0;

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

/** Fixture da conexão: o painel só precisa do estado salvo, nunca do token real. */
async function connectGoogleCalendar() {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(
      `INSERT INTO tenant_google_calendar_connections
         (tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, disconnected_at)
       VALUES ($1, 'dono.e2e@example.test', 'e2e-agenda-refresh-token',
         ARRAY['https://www.googleapis.com/auth/calendar'], now(), NULL)
       ON CONFLICT (tenant_id) DO UPDATE SET
         account_email = EXCLUDED.account_email,
         refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
         scopes = EXCLUDED.scopes,
         connected_at = EXCLUDED.connected_at,
         disconnected_at = NULL`,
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

test.beforeAll(async () => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const active = await pool.query<{ version: number }>(
      'SELECT version FROM assistant_catalog_active WHERE tenant_id = $1',
      [tenantId],
    );
    previousCatalogVersion = active.rows[0]?.version ?? null;
    const latest = await pool.query<{ version: number }>(
      'SELECT COALESCE(MAX(version), 0) AS version FROM assistant_catalog_versions WHERE tenant_id = $1',
      [tenantId],
    );
    agendaCatalogVersion = latest.rows[0]!.version + 1;
    await pool.query(
      `INSERT INTO assistant_catalog_versions
         (tenant_id, version, entries, published_by_auth_subject)
       VALUES ($1, $2, $3::jsonb, 'auth-e2e-owner')`,
      [tenantId, agendaCatalogVersion, JSON.stringify(agendaServices)],
    );
    await pool.query(
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET version = EXCLUDED.version`,
      [tenantId, agendaCatalogVersion],
    );
  } finally {
    await pool.end();
  }
});

test.afterAll(async () => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    if (previousCatalogVersion === null) {
      await pool.query('DELETE FROM assistant_catalog_active WHERE tenant_id = $1', [tenantId]);
    } else {
      await pool.query('UPDATE assistant_catalog_active SET version = $2 WHERE tenant_id = $1', [
        tenantId,
        previousCatalogVersion,
      ]);
    }
    await pool.query(
      'DELETE FROM assistant_catalog_versions WHERE tenant_id = $1 AND version = $2',
      [tenantId, agendaCatalogVersion],
    );
  } finally {
    await pool.end();
  }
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
  await expect(card).toContainText('A IA consulta vagas e marca turmas e visitas.');
  // O aviso vem antes do CTA: sem ele, o "app não verificado" do Google
  // pareceria uma conexão quebrada ou insegura.
  await expect(card.getByTestId('google-agenda-guidance')).toBeVisible();
  await card.getByRole('button', { name: 'Conectar', exact: true }).click();

  await page.waitForURL(/google=connected/);
  await expect(page.getByRole('tab', { name: 'Integrações', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(card.getByText('Google Agenda conectado.')).toBeVisible();
  await expect(card).toContainText('dono.e2e@example.test');
  await expect(card).toContainText('Conectado');
  await expect(card.getByTestId('google-agenda-guidance')).toHaveCount(0);
  await expect(
    card.getByRole('link', { name: 'myaccount.google.com/permissions', exact: true }),
  ).toHaveAttribute('href', 'https://myaccount.google.com/permissions');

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
  const dialog = page.getByRole('dialog', { name: 'Desconectar o Google Agenda?', exact: true });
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
  const card = page.getByRole('region', { name: 'Google Agenda', exact: true });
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
      page
        .getByRole('region', { name: 'Google Agenda', exact: true })
        .getByRole('button', { name: 'Conectar', exact: true }),
    ).toHaveCount(0);
  });
});

test('sem o Google conectado, a configuração da agenda não aparece', async ({ page }) => {
  await signIn(page);
  const card = await openIntegrations(page);
  await expect(card.getByRole('button', { name: 'Conectar', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Agenda', exact: true })).toHaveCount(0);
  await expect(page.getByText('Horário de funcionamento')).toHaveCount(0);
  await expect(page.getByText('Prazo para o Pix')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Salvar agenda', exact: true })).toHaveCount(0);
  // As sub-abas existem, mas Horários e Serviços só apontam para o Google.
  await openSubtab(page, 'Horários');
  // A dica de Serviços tem o mesmo texto; mira só o painel aberto.
  await expect(
    page
      .getByRole('tabpanel', { name: 'Horários', exact: true })
      .getByText(/Conecte o Google Agenda na aba/),
  ).toBeVisible();
  await expect(page.getByText('Horário de funcionamento')).toHaveCount(0);
});

test('explica o aviso do Google antes de conectar', async ({ page }) => {
  await signIn(page);
  const card = await openIntegrations(page);

  const guidance = card.getByTestId('google-agenda-guidance');
  await expect(guidance).toBeVisible();
  await expect(
    guidance.getByRole('heading', { name: 'Antes de conectar', exact: true }),
  ).toBeVisible();
  await expect(guidance).toContainText('O Google não verificou este app');
  await expect(guidance).toContainText('Avançado');
  await expect(guidance).toContainText('Acessar Pulso (não seguro)');
  await expect(guidance).toContainText('Não pede acesso a e-mails, Drive ou contatos.');
  await expect(
    guidance.getByRole('link', { name: 'myaccount.google.com/permissions', exact: true }),
  ).toHaveAttribute('href', 'https://myaccount.google.com/permissions');

  // O aviso termina antes do botão: quem conecta lê o caminho primeiro.
  const connect = card.getByRole('button', { name: 'Conectar', exact: true });
  const guidanceBox = await guidance.boundingBox();
  const connectBox = await connect.boundingBox();
  expect(guidanceBox!.y + guidanceBox!.height).toBeLessThanOrEqual(connectBox!.y);

  await page.setViewportSize({ width: 320, height: 900 });
  await expect(guidance).toBeVisible();
  const sizes = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(sizes.document).toBeLessThanOrEqual(sizes.viewport + 1);
  expect(sizes.body).toBeLessThanOrEqual(sizes.viewport + 1);
});

test('edita e salva a agenda com o Google conectado', async ({ page }) => {
  await connectGoogleCalendar();
  await signIn(page);
  await openIntegrations(page);
  await openSubtab(page, 'Serviços com horário');

  const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
  await expect(agenda).toBeVisible();
  const service = agenda
    .getByTestId('agenda-service')
    .filter({ hasText: 'Reforma de sofá e2e agenda' });
  const needsSlot = service.getByRole('checkbox', {
    name: 'Precisa de horário para Reforma de sofá e2e agenda',
    exact: true,
  });
  // Sem serviço marcado a IA não oferece horário: o painel avisa o dono.
  const noServiceWarning = agenda.getByText('Nenhum serviço tem horário marcado.');
  await needsSlot.uncheck();
  await expect(noServiceWarning).toBeVisible();
  await needsSlot.check();
  await expect(noServiceWarning).toBeHidden();
  await service.getByLabel('Duração (min)').fill('45');
  await service.getByLabel('Clientes por horário').fill('3');

  await openSubtab(page, 'Horários');
  const monday = agenda.getByTestId('agenda-day-1');
  await monday.getByRole('checkbox', { name: 'Segunda aberto', exact: true }).check();
  await monday.getByLabel('Segunda abre às').fill('08:00');
  await monday.getByLabel('Segunda fecha às').fill('18:00');
  await monday.getByRole('button', { name: 'Adicionar intervalo', exact: true }).click();
  await monday.getByLabel('Segunda intervalo 1 início').fill('12:00');
  await monday.getByLabel('Segunda intervalo 1 fim').fill('13:00');

  await openSubtab(page, 'Serviços com horário');
  await agenda.getByLabel('Prazo', { exact: true }).selectOption('60');

  await agenda.getByRole('button', { name: 'Salvar agenda', exact: true }).click();
  await expect(agenda.getByText('Agenda salva.')).toBeVisible();

  await page.goto('/#perfil/integracoes');
  await openSubtab(page, 'Horários');
  await expect(page.getByRole('region', { name: 'Agenda', exact: true })).toBeVisible();
  const reloaded = page.getByRole('region', { name: 'Agenda', exact: true });
  const reloadedMonday = reloaded.getByTestId('agenda-day-1');
  await expect(
    reloadedMonday.getByRole('checkbox', { name: 'Segunda aberto', exact: true }),
  ).toBeChecked();
  await expect(reloadedMonday.getByLabel('Segunda abre às')).toHaveValue('08:00');
  await expect(reloadedMonday.getByLabel('Segunda fecha às')).toHaveValue('18:00');
  await expect(reloadedMonday.getByLabel('Segunda intervalo 1 início')).toHaveValue('12:00');
  await expect(reloadedMonday.getByLabel('Segunda intervalo 1 fim')).toHaveValue('13:00');

  await openSubtab(page, 'Serviços com horário');
  const reloadedService = reloaded
    .getByTestId('agenda-service')
    .filter({ hasText: 'Reforma de sofá e2e agenda' });
  await expect(
    reloadedService.getByRole('checkbox', {
      name: 'Precisa de horário para Reforma de sofá e2e agenda',
      exact: true,
    }),
  ).toBeChecked();
  await expect(reloadedService.getByLabel('Duração (min)')).toHaveValue('45');
  await expect(reloadedService.getByLabel('Clientes por horário')).toHaveValue('3');
  await expect(reloaded.getByLabel('Prazo', { exact: true })).toHaveValue('60');
});

test('valor inválido mostra o erro no campo e não salva', async ({ page }) => {
  await connectGoogleCalendar();
  await signIn(page);
  await openIntegrations(page);
  await openSubtab(page, 'Serviços com horário');

  const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
  const service = agenda
    .getByTestId('agenda-service')
    .filter({ hasText: 'Reforma de sofá e2e agenda' });
  await service
    .getByRole('checkbox', {
      name: 'Precisa de horário para Reforma de sofá e2e agenda',
      exact: true,
    })
    .check();
  await service.getByLabel('Duração (min)').fill('0');

  await openSubtab(page, 'Horários');
  const monday = agenda.getByTestId('agenda-day-1');
  await monday.getByRole('checkbox', { name: 'Segunda aberto', exact: true }).check();
  await monday.getByLabel('Segunda abre às').fill('08:00');
  await monday.getByLabel('Segunda fecha às').fill('18:00');
  await monday.getByRole('button', { name: 'Adicionar intervalo', exact: true }).click();
  await monday.getByLabel('Segunda intervalo 1 início').fill('07:00');
  await monday.getByLabel('Segunda intervalo 1 fim').fill('08:00');

  await agenda.getByRole('button', { name: 'Salvar agenda', exact: true }).click();
  await expect(monday.getByText('O intervalo deve ficar dentro do funcionamento.')).toBeVisible();
  await openSubtab(page, 'Serviços com horário');
  await expect(service.getByText('A duração deve ser entre 5 e 720 minutos.')).toBeVisible();
  await expect(agenda.getByText('Agenda salva.')).toHaveCount(0);

  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    const saved = await pool.query('SELECT 1 FROM google_calendar_settings WHERE tenant_id = $1', [
      tenantId,
    ]);
    expect(saved.rowCount).toBe(0);
  } finally {
    await pool.end();
  }
});

test('a agenda cabe em 390 e 1440 px', async ({ page }) => {
  await connectGoogleCalendar();
  await signIn(page);
  await openIntegrations(page);
  await openSubtab(page, 'Serviços com horário');

  const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
  await expect(agenda).toBeVisible();
  const service = agenda
    .getByTestId('agenda-service')
    .filter({ hasText: 'Reforma de sofá e2e agenda' });
  await expect(service).toBeVisible();
  await service
    .getByRole('checkbox', {
      name: 'Precisa de horário para Reforma de sofá e2e agenda',
      exact: true,
    })
    .check();
  await openSubtab(page, 'Horários');
  const monday = agenda.getByTestId('agenda-day-1');
  await monday.getByRole('checkbox', { name: 'Segunda aberto', exact: true }).check();
  await monday.getByRole('button', { name: 'Adicionar intervalo', exact: true }).click();

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width < 1000 ? 3200 : 2200 });
    await expect(agenda).toBeVisible();
    const sizes = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(sizes.document).toBeLessThanOrEqual(sizes.viewport + 1);
    expect(sizes.body).toBeLessThanOrEqual(sizes.viewport + 1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `docs/engineering/evidence/perfil-integracoes-agenda-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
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
