import { expect, test, type Page, type Route } from '@playwright/test';
import { Pool } from 'pg';
import { openProfile } from './helpers/perfil.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const memberSubject = 'auth-e2e-team-member';
const number = '+55 13 99999-0352';

type NumberState = 'connected' | 'attention' | 'never';

/** O que a API responde na aba e no rodapé; os testes mudam depois da troca. */
type Channel = { state: NumberState; number: string | null; canEdit: boolean };

type DisconnectAnswer = { status: number; body: Record<string, string>; delayMs?: number };

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openWhatsAppTab(page: Page) {
  await page.getByRole('tab', { name: 'WhatsApp', exact: true }).click();
  // No celular a lista de seções some quando o painel abre; o painel aberto é
  // o mesmo sinal de aba escolhida que o aria-selected no computador.
  await expect(page.getByRole('tabpanel')).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

function fulfillJson(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });
}

/**
 * Mocks the WhatsApp channel at the API seam: the panel-open probe, the profile
 * the tab and the footer read, and the disconnect route. Every handler reads
 * `channel` at request time, so a swap changes what the next load returns.
 */
async function mockChannel(
  page: Page,
  channel: Channel,
  answers: DisconnectAnswer[],
  posts: string[],
) {
  await page.route('**/api/company-profile', (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    return fulfillJson(route, 200, {
      name: 'Robinson & Robinson Tapeçaria',
      address: '',
      phone: '',
      businessHours: [],
      canEdit: channel.canEdit,
      whatsapp: {
        status: channel.state === 'never' ? 'not_connected' : 'connected',
        number: channel.number,
        state: channel.state,
        checkedAt: null,
        reason: null,
      },
    });
  });
  await page.route('**/api/whatsapp/health-check', (route) =>
    fulfillJson(route, 200, { state: channel.state, checkedAt: null, reason: null }),
  );
  await page.route('**/api/onboarding/whatsapp/disconnect', async (route) => {
    posts.push(route.request().method());
    const answer = answers.shift() ?? { status: 500, body: { error: 'unexpected' } };
    if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
    if (answer.status === 200) {
      channel.state = 'never';
      channel.number = null;
    }
    return fulfillJson(route, answer.status, answer.body);
  });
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

test('OWNER troca o número: a aba e o rodapé mostram Nenhum número conectado', async ({ page }) => {
  const channel: Channel = { state: 'connected', number, canEdit: true };
  const posts: string[] = [];
  await mockChannel(
    page,
    channel,
    [{ status: 200, body: { status: 'disconnected' }, delayMs: 600 }],
    posts,
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await openProfile(page);
  await openWhatsAppTab(page);

  const tab = page.getByRole('tabpanel');
  const footer = page.getByTestId('whatsapp-footer');
  await expect(tab).toContainText(number);
  await expect(tab.getByRole('button', { name: 'Reconectar', exact: true })).toBeVisible();
  await expect(footer).toContainText('Conectado');

  await tab.getByRole('button', { name: 'Trocar número', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Trocar o número do WhatsApp?', exact: true });
  await expect(dialog).toContainText(
    'A IA para de responder neste número até você conectar o novo.',
  );
  await expect(dialog).toContainText('As conversas e os contatos continuam no painel.');
  await expect(dialog.getByRole('button', { name: 'Cancelar', exact: true })).toBeVisible();

  await dialog.getByRole('button', { name: 'Desconectar número', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Aguarde…$/ })).toBeVisible();

  // O painel recarrega depois da troca: aba e rodapé leem o mesmo perfil.
  await expect(tab).toContainText('Nenhum número conectado');
  await expect(tab.getByTestId('ui-badge')).toHaveText('Nenhum número conectado');
  await expect(tab.getByRole('button', { name: 'Conectar o WhatsApp', exact: true })).toBeVisible();
  await expect(tab.getByRole('button', { name: 'Trocar número', exact: true })).toHaveCount(0);
  await expect(footer).toContainText('Nenhum número conectado');
  await expect(footer).toHaveAttribute('data-tone', 'neutral');
  await expect(tab).not.toContainText('Desconectado');
  expect(posts).toEqual(['POST']);
});

test('Cancelar e Esc deixam a troca como estava', async ({ page }) => {
  const channel: Channel = { state: 'connected', number, canEdit: true };
  const posts: string[] = [];
  await mockChannel(page, channel, [], posts);

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openProfile(page);
  await openWhatsAppTab(page);

  const tab = page.getByRole('tabpanel');
  const swapButton = tab.getByRole('button', { name: 'Trocar número', exact: true });
  await expect(swapButton).toBeVisible();
  await expectNoHorizontalOverflow(page);

  await swapButton.click();
  const dialog = page.getByRole('dialog', { name: 'Trocar o número do WhatsApp?', exact: true });
  await expect(dialog).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await expect(dialog).toBeHidden();

  await swapButton.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await expect(tab).toContainText(number);
  await expect(tab.getByTestId('ui-badge')).toHaveText('Conectado');
  await expect(tab.getByRole('button', { name: 'Reconectar', exact: true })).toBeVisible();
  await expect(page.getByTestId('whatsapp-footer')).toContainText('Conectado');
  expect(posts).toEqual([]);
});

test('erro da Kapso mostra a mensagem com Tentar de novo e nada muda até a nova tentativa', async ({
  page,
}) => {
  const channel: Channel = { state: 'connected', number, canEdit: true };
  const posts: string[] = [];
  await mockChannel(
    page,
    channel,
    [
      { status: 502, body: { error: 'kapso_error' } },
      { status: 200, body: { status: 'disconnected' }, delayMs: 300 },
    ],
    posts,
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page);
  await openProfile(page);
  await openWhatsAppTab(page);

  const tab = page.getByRole('tabpanel');
  await tab.getByRole('button', { name: 'Trocar número', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Trocar o número do WhatsApp?', exact: true });
  await dialog.getByRole('button', { name: 'Desconectar número', exact: true }).click();

  await expect(dialog.getByRole('alert')).toContainText(
    'Não foi possível desconectar agora. Tente de novo em alguns minutos.',
  );
  await expect(dialog.getByRole('button', { name: 'Tentar de novo', exact: true })).toBeVisible();
  await expect(dialog).toBeVisible();
  await expect(tab).toContainText(number);
  await expect(tab.getByTestId('ui-badge')).toHaveText('Conectado');
  await expect(page.getByTestId('whatsapp-footer')).toContainText('Conectado');
  expect(posts).toEqual(['POST']);

  await dialog.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(tab).toContainText('Nenhum número conectado');
  await expect(tab.getByRole('button', { name: 'Conectar o WhatsApp', exact: true })).toBeVisible();
  expect(posts).toEqual(['POST', 'POST']);
});

test('MEMBER não vê Trocar número', async ({ page }) => {
  const channel: Channel = { state: 'connected', number, canEdit: false };
  const posts: string[] = [];
  await mockChannel(page, channel, [], posts);

  await signIn(page);
  await page.context().clearCookies();
  await asMember(async () => {
    await signIn(page, 'e2e-team-member@example.test');
    await openProfile(page);
    await openWhatsAppTab(page);
    const tab = page.getByRole('tabpanel');
    await expect(tab).toContainText(number);
    await expect(tab.getByRole('button', { name: 'Trocar número', exact: true })).toHaveCount(0);
    await expect(tab).toContainText('Somente o proprietário pode reconectar o WhatsApp.');
  });
  expect(posts).toEqual([]);
});
