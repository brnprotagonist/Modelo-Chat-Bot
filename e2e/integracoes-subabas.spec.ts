import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';

const GOOGLE_STEPS = [
  'Conecte a agenda do Google onde você quer receber as reservas.',
  'A IA marca cada reserva nessa agenda.',
  'Você recebe o aviso no celular pelo app do Google Agenda.',
];
const HORARIOS_STEPS = [
  'Marque os dias e horários em que você atende.',
  'A IA só oferece horários dentro deles.',
];
const SERVICOS_STEPS = [
  'Escolha os serviços que precisam de horário marcado.',
  'Informe quanto tempo cada um dura.',
  'A IA oferece só horários livres na sua agenda.',
];

/** Cada sub-aba abre com os passos como lista ordenada, um item por passo. */
async function expectSteps(page: Page, panelName: string, steps: string[]) {
  const panel = page.getByRole('tabpanel', { name: panelName });
  await expect(panel.locator('ol.integracoes-explicacao')).toHaveCount(1);
  await expect(panel.locator('ol.integracoes-explicacao li')).toHaveText(steps);
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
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
  return page.getByRole('tablist', { name: 'Integrações', exact: true });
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

test.beforeEach(async () => {
  await resetGoogleCalendar();
});

test.afterEach(async () => {
  await resetGoogleCalendar();
});

// O seed não publica catálogo, então esta spec publica um serviço só para ela
// (como `integracoes-google-agenda.spec.ts`) e devolve o catálogo ao estado
// anterior ao final: rodar sozinha num banco novo não muda as outras specs.
let previousCatalogVersion: number | null = null;
let subabasCatalogVersion = 0;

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
    subabasCatalogVersion = latest.rows[0]!.version + 1;
    await pool.query(
      `INSERT INTO assistant_catalog_versions
         (tenant_id, version, entries, published_by_auth_subject)
       VALUES ($1, $2, $3::jsonb, 'auth-e2e-owner')`,
      [
        tenantId,
        subabasCatalogVersion,
        JSON.stringify([
          {
            kind: 'SERVICE',
            name: 'Reforma de sofá e2e sub-abas',
            priceCents: 15_000,
            currency: 'BRL',
            chargedBy: 'por sessão',
          },
        ]),
      ],
    );
    await pool.query(
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, $2)
       ON CONFLICT (tenant_id) DO UPDATE SET version = EXCLUDED.version`,
      [tenantId, subabasCatalogVersion],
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
      [tenantId, subabasCatalogVersion],
    );
  } finally {
    await pool.end();
  }
});

test('sub-abas navegam por clique e teclado e os dias são blocos separados', async ({ page }) => {
  await connectGoogleCalendar();
  await signIn(page);
  const tablist = await openIntegrations(page);

  await expect(tablist).toBeVisible();
  const labels = (await tablist.getByRole('tab').allInnerTexts()).map((text) => text.trim());
  expect(labels).toEqual(['Google Agenda', 'Horários', 'Serviços com horário']);
  await expect(tablist.getByRole('tab', { name: 'Google Agenda', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expectSteps(page, 'Google Agenda', GOOGLE_STEPS);
  await expect(page.getByRole('region', { name: 'Google Agenda', exact: true })).toBeVisible();

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width < 1000 ? 3200 : 2200 });

    await tablist.getByRole('tab', { name: 'Horários', exact: true }).click();
    await expect(tablist.getByRole('tab', { name: 'Horários', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expectSteps(page, 'Horários', HORARIOS_STEPS);
    await expect(
      page
        .getByRole('tabpanel', { name: 'Serviços com horário', exact: true })
        .locator('ol.integracoes-explicacao'),
    ).toBeHidden();

    const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
    await expect(agenda).toBeVisible();
    expect(await agenda.locator('[data-testid^="agenda-day-"]').count()).toBe(7);

    const monday = agenda.getByTestId('agenda-day-1');
    await monday.getByRole('checkbox', { name: 'Segunda aberto', exact: true }).check();

    // Nome do dia e "Aberto" na mesma linha: as caixas se sobrepõem na vertical.
    const nameBox = await monday.locator('.agenda-weekday-name').boundingBox();
    const toggleBox = await monday
      .getByRole('checkbox', { name: 'Segunda aberto', exact: true })
      .boundingBox();
    expect(nameBox).not.toBeNull();
    expect(toggleBox).not.toBeNull();
    expect(toggleBox!.y).toBeLessThan(nameBox!.y + nameBox!.height);
    expect(nameBox!.y).toBeLessThan(toggleBox!.y + toggleBox!.height);

    // "Abre" e "Fecha" alinhados na mesma linha, Fecha à direita de Abre.
    const abreBox = await monday.getByLabel('Segunda abre às').boundingBox();
    const fechaBox = await monday.getByLabel('Segunda fecha às').boundingBox();
    expect(abreBox).not.toBeNull();
    expect(fechaBox).not.toBeNull();
    expect(Math.abs(abreBox!.y - fechaBox!.y)).toBeLessThanOrEqual(2);
    expect(fechaBox!.x).toBeGreaterThan(abreBox!.x);

    // Divisória visível entre os dias e "Adicionar intervalo" dentro do bloco.
    const border = await monday.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.borderBottomWidth, borderStyle: style.borderBottomStyle };
    });
    expect(border.width).toBe('1px');
    expect(border.borderStyle).toBe('solid');

    const dayBox = await monday.boundingBox();
    const addBox = await monday
      .getByRole('button', { name: 'Adicionar intervalo', exact: true })
      .boundingBox();
    expect(dayBox).not.toBeNull();
    expect(addBox).not.toBeNull();
    expect(addBox!.y).toBeGreaterThan(fechaBox!.y);
    expect(addBox!.y).toBeGreaterThan(dayBox!.y);
    expect(addBox!.y + addBox!.height).toBeLessThanOrEqual(dayBox!.y + dayBox!.height + 1);

    await tablist.getByRole('tab', { name: 'Serviços com horário', exact: true }).click();
    await expectSteps(page, 'Serviços com horário', SERVICOS_STEPS);
    await expect(
      page
        .getByRole('tabpanel', { name: 'Horários', exact: true })
        .locator('ol.integracoes-explicacao'),
    ).toBeHidden();
    await expect(agenda.getByTestId('agenda-service').first()).toBeVisible();

    // Setas andam entre as sub-abas, com o foco acompanhando a seleção.
    await tablist.getByRole('tab', { name: 'Serviços com horário', exact: true }).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(tablist.getByRole('tab', { name: 'Horários', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(tablist.getByRole('tab', { name: 'Horários', exact: true })).toBeFocused();
    await page.keyboard.press('End');
    await expect(
      tablist.getByRole('tab', { name: 'Serviços com horário', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(tablist.getByRole('tab', { name: 'Google Agenda', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const sizes = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(sizes.document).toBeLessThanOrEqual(sizes.viewport + 1);
    expect(sizes.body).toBeLessThanOrEqual(sizes.viewport + 1);

    // Volta para Horários antes da foto: é o layout de dias que a evidência mostra.
    await tablist.getByRole('tab', { name: 'Horários', exact: true }).click();
    await expectSteps(page, 'Horários', HORARIOS_STEPS);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({
      path: `docs/engineering/evidence/integracoes-subabas-${width}.png`,
      fullPage: true,
      animations: 'disabled',
    });
  }
});

test('sem o Google conectado, Horários e Serviços apontam para a aba Google Agenda', async ({
  page,
}) => {
  await signIn(page);
  const tablist = await openIntegrations(page);

  await tablist.getByRole('tab', { name: 'Horários', exact: true }).click();
  const horariosPanel = page.getByRole('tabpanel', { name: 'Horários', exact: true });
  await expectSteps(page, 'Horários', HORARIOS_STEPS);
  await expect(horariosPanel.getByText(/Conecte o Google Agenda na aba/)).toBeVisible();
  await expect(page.getByText('Horário de funcionamento')).toHaveCount(0);

  await tablist.getByRole('tab', { name: 'Serviços com horário', exact: true }).click();
  const servicosPanel = page.getByRole('tabpanel', { name: 'Serviços com horário', exact: true });
  await expectSteps(page, 'Serviços com horário', SERVICOS_STEPS);
  await expect(servicosPanel.getByText(/Conecte o Google Agenda na aba/)).toBeVisible();

  await expect(page.getByRole('region', { name: 'Agenda', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Salvar agenda', exact: true })).toHaveCount(0);
});
