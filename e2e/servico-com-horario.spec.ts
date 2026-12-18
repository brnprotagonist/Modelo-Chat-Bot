import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const apiOrigin = 'http://localhost:3001';
const CLIENTES_HELP =
  'Quase sempre 1: quando um cliente reserva, o horário fica ocupado, venha 1 pessoa ou 30. Aumente só se você atende clientes diferentes ao mesmo tempo, como um lava-jato com 3 boxes.';

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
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

async function openAssistantPublishStep(page: Page) {
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  const advanced = page.getByRole('button', { name: 'Mais ajustes', exact: true });
  await expect(advanced).toBeVisible();
  const form = page.getByRole('form', { name: 'Rascunho do assistente', exact: true });
  if (!(await form.isVisible())) await advanced.click();
  const closePanel = page.getByRole('button', { name: 'Fechar painel', exact: true });
  if (await closePanel.isVisible().catch(() => false)) await closePanel.click();
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
}

/**
 * Publica o rascunho completo (com o serviço novo) pela Etapa 3, como o dono
 * faz no painel. A publicação avulsa do catálogo é recusada quando há
 * configuração integrada publicada (`assistant_catalog_conflict`).
 */
async function publishDraftWithService(page: Page, name: string) {
  // O "Adicionar serviço" só mexe no rascunho; espera o salvamento automático.
  await expect
    .poll(
      async () => {
        const assistant = await (
          await page.request.get(`${apiOrigin}/api/settings/assistant`)
        ).json();
        const entries = assistant.draft?.companyConfiguration?.catalogEntries ?? [];
        return entries.some((entry: { name: string }) => entry.name === name);
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Etapa 3: Publicar', exact: true }).click();
  await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).click();
  const publication = page.getByRole('region', { name: 'Publicação do perfil', exact: true });
  await expect(publication).toBeVisible();
  await publication.getByRole('checkbox', { name: /^Conferi o rascunho salvo/ }).check();
  await page
    .getByRole('dialog', { name: 'Revisar e publicar', exact: true })
    .getByRole('button', { name: 'Publicar perfil no WhatsApp', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Publicar esta configuração no WhatsApp agora?', exact: true })
    .getByRole('button', { name: 'Publicar', exact: true })
    .click();
  await expect(publication).toContainText('publicada para o atendimento.');
  await page.keyboard.press('Escape');
}

test.beforeEach(async () => {
  await resetGoogleCalendar();
});

test.afterEach(async () => {
  await resetGoogleCalendar();
});

test('serviço criado com horário marcado aparece em Integrações com 60 min e Clientes por horário 1', async ({
  page,
}) => {
  await connectGoogleCalendar();
  await signIn(page);

  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    const run = Date.now();
    const name = `Aula com horário ${run} ${width}`;

    await openAssistantPublishStep(page);
    await page.getByRole('button', { name: /^Adicionar serviço$/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Adicionar serviço', exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Nome do serviço').fill(name);
    await dialog.getByLabel('Preço em reais').fill('2000');
    await dialog.getByLabel('Precisa de horário marcado').check();
    await dialog.getByLabel('Duração (minutos)').fill('60');
    await dialog.getByLabel('Clientes por horário').fill('1');
    await expect(dialog).toContainText(CLIENTES_HELP);
    await dialog.getByRole('button', { name: 'Salvar serviço', exact: true }).click();
    await expect(dialog).toHaveCount(0);

    await publishDraftWithService(page, name);

    await openProfile(page);
    await page.getByRole('tab', { name: 'Integrações', exact: true }).click();
    await page
      .getByRole('tablist', { name: 'Integrações', exact: true })
      .getByRole('tab', { name: 'Serviços com horário', exact: true })
      .click();
    const agenda = page.getByRole('region', { name: 'Agenda', exact: true });
    await expect(agenda).toBeVisible();
    const service = agenda.getByTestId('agenda-service').filter({ hasText: name });
    await expect(
      service.getByRole('checkbox', { name: `Precisa de horário para ${name}`, exact: true }),
    ).toBeChecked();
    await expect(service.getByLabel('Duração (min)')).toHaveValue('60');
    await expect(service.getByLabel('Clientes por horário')).toHaveValue('1');
    await expect(service).toContainText(CLIENTES_HELP);

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  }
});
