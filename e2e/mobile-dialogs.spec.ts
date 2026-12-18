import { expect, test, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenantId = '60606060-6060-4060-8060-606060606060';
const authSubject = 'auth-e2e-owner';
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow).toBe(false);
}

async function expectFullWidthSheet(locator: Locator, width: number) {
  await expect
    .poll(
      async () => {
        const box = await locator.boundingBox();
        if (!box) return 'missing';
        return Math.abs(box.x) <= 1.5 && Math.abs(box.width - width) <= 1.5 ? 'ok' : 'wait';
      },
      { timeout: 10_000 },
    )
    .toBe('ok');
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(Math.abs(box!.x + box!.width - width)).toBeLessThanOrEqual(1.5);
}

async function focusedOutline(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element) return { tag: '', style: '', width: '' };
    const style = getComputedStyle(element);
    return { tag: element.tagName, style: style.outlineStyle, width: style.outlineWidth };
  });
}

async function expectFocusedOutline(page: Page) {
  await expect
    .poll(async () => (await focusedOutline(page)).style, { timeout: 10_000 })
    .toBe('solid');
}

/** Folha de clientes esperando: mesma semente mínima de cliente-esperando.spec. */
async function seedWaiting(pool: Pool) {
  const suffix = randomUUID().slice(0, 6);
  const waiting = { conversation: randomUUID(), contact: randomUUID(), name: `Joana ${suffix}` };
  await pool.query(
    'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES($1,$2,$3,$4,$5)',
    [waiting.contact, tenantId, `fixture-dialogs-${suffix}`, waiting.name, 'Em atendimento'],
  );
  await pool.query(
    `INSERT INTO conversations(id,tenant_id,contact_id,control_state,control_updated_at)
     VALUES($1,$2,$3,'HUMAN_ACTIVE', now() - interval '6 minutes')`,
    [waiting.conversation, tenantId, waiting.contact],
  );
  await pool.query(
    `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
     VALUES($1,$2,$3,'INBOUND','text','Quanto custa o treinamento?', now() - interval '6 minutes')`,
    [tenantId, waiting.conversation, `wamid.dialogs.${waiting.conversation}`],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1,'HUMAN_REQUEST',$2,'CONVERSATION',$3,$3,'ASSUMIR_CHAT',
               'Cliente pediu para falar com uma pessoa', now() - interval '5 minutes')`,
    [tenantId, `dialogs-${waiting.conversation}`, waiting.conversation],
  );
  return waiting;
}

async function cleanupWaiting(pool: Pool, waiting: { conversation: string; contact: string }) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND conversation_id=$2', [
    tenantId,
    waiting.conversation,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [
    tenantId,
    waiting.contact,
  ]);
}

async function resetGoogleCalendar() {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(`DELETE FROM google_calendar_oauth_states WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM tenant_google_calendar_connections WHERE tenant_id = $1`, [
      tenantId,
    ]);
    await pool.query(`DELETE FROM google_calendar_settings WHERE tenant_id = $1`, [tenantId]);
  } finally {
    await pool.end();
  }
}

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

test('folha Clientes esperando: largura total em 360/390/430, sem anel ao toque, centrada no desktop', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const waiting = await seedWaiting(pool);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText('0 de 1 resolvido');

    // Abriu pelo toque em Entrar (e pelo aviso): nenhum controle com anel.
    expect((await focusedOutline(page)).style).not.toBe('solid');

    for (const width of [360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expectFullWidthSheet(popup, width);
      await expectNoHorizontalOverflow(page);
    }

    // Cabeçalho compacto em 390: fechar alinhado à linha do título.
    await page.setViewportSize({ width: 390, height: 844 });
    const titleBox = await popup.locator('h2').boundingBox();
    const closeBox = await popup
      .getByRole('button', { name: 'Fechar painel', exact: true })
      .boundingBox();
    expect(titleBox).not.toBeNull();
    expect(closeBox).not.toBeNull();
    expect(closeBox!.y).toBeLessThanOrEqual(titleBox!.y + titleBox!.height);
    expect(closeBox!.x).toBeGreaterThan(titleBox!.x);

    // Teclado continua com anel visível dentro do painel.
    await page.keyboard.press('Tab');
    await expectFocusedOutline(page);

    // Desktop: mesma moldura de antes, margens iguais dos dois lados.
    await page.setViewportSize({ width: 1280, height: 900 });
    const desktop = await popup.boundingBox();
    expect(desktop).not.toBeNull();
    expect(desktop!.width).toBeLessThan(1280);
    expect(Math.abs(desktop!.x - (1280 - desktop!.x - desktop!.width))).toBeLessThanOrEqual(2);
  } finally {
    await cleanupWaiting(pool, waiting);
    await pool.end();
  }
});

test('folha Mais do shell ocupa a largura toda em 390 e abre sem anel ao toque', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await page.getByRole('button', { name: 'Mais', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Mais opções', exact: true });
  await expect(sheet).toBeVisible();
  await expectFullWidthSheet(sheet, 390);
  await expectNoHorizontalOverflow(page);
  expect((await focusedOutline(page)).style).not.toBe('solid');

  await page.keyboard.press('Tab');
  await expectFocusedOutline(page);

  await sheet.getByRole('button', { name: 'Fechar', exact: true }).click();
  await expect(sheet).toBeHidden();
});

test('popover do perfil cabe em 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await page.getByRole('button', { name: /^Conta de / }).click();
  const popover = page.locator('.profile-menu-popover');
  await expect(popover).toBeVisible();
  const box = await popover.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await expectNoHorizontalOverflow(page);
});

test('confirmação de desconectar fica dentro da tela em 390, com margens iguais e anel só no teclado', async ({
  page,
}) => {
  await resetGoogleCalendar();
  await connectGoogleCalendar();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);

    await page.getByRole('button', { name: 'Mais', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Mais opções', exact: true });
    await sheet.getByRole('link', { name: 'Integrações', exact: true }).click();
    await expect(sheet).toBeHidden();
    const card = page.getByRole('region', { name: 'Google Agenda', exact: true });
    await expect(card).toBeVisible();

    await card.getByRole('button', { name: 'Desconectar', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Desconectar o Google Agenda?', exact: true });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(Math.abs(box!.x - (390 - box!.x - box!.width))).toBeLessThanOrEqual(2);
    await expectNoHorizontalOverflow(page);
    expect((await focusedOutline(page)).style).not.toBe('solid');

    await page.keyboard.press('Tab');
    await expectFocusedOutline(page);

    await dialog.getByRole('button', { name: 'Desconectar', exact: true }).click();
    await expect(card.getByText('Google Agenda desconectado.')).toBeVisible();
  } finally {
    await resetGoogleCalendar();
  }
});

test('passo a passo de notificações cabe em 390 px e abre sem anel no balão', async ({ page }) => {
  await page.addInitScript(() => {
    class FakeNotification {
      static permission = 'granted';
      static requestPermission = async () => 'granted';
    }
    Object.defineProperty(window, 'Notification', { configurable: true, value: FakeNotification });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (window as any).PushManager.prototype.subscribe = async () => ({
      endpoint: 'https://push.test/e2e-dialogs',
      options: { userVisibleOnly: true },
      getKey: () => null,
      toJSON() {
        return { endpoint: this.endpoint, expirationTime: null, keys: { p256dh: 'a', auth: 'b' } };
      },
    });
  });
  await page.route('**/api/push/public-key', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ enabled: true, publicKey: 'chave-publica-de-teste' }),
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.goto('/#notificacoes');
  await expect(
    page.getByRole('heading', { name: 'Ativar notificações', exact: true }),
  ).toBeVisible();

  await page.evaluate((ua) => {
    Object.defineProperty(window.navigator, 'userAgent', { configurable: true, value: ua });
    Object.defineProperty(window.navigator, 'maxTouchPoints', { configurable: true, value: 5 });
    Object.defineProperty(window.navigator, 'share', { configurable: true, value: undefined });
  }, IPHONE_UA);

  await page.getByRole('button', { name: 'Ativar notificações', exact: true }).click();
  const guide = page.getByTestId('notif-guide');
  await expect(guide).toBeVisible();
  const balloon = guide.locator('.notif-guide-balloon');
  const box = await balloon.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  expect(box!.y + box!.height).toBeLessThanOrEqual(844);
  await expectNoHorizontalOverflow(page);
  expect((await focusedOutline(page)).style).not.toBe('solid');

  await page.keyboard.press('Tab');
  await expectFocusedOutline(page);
  await page.keyboard.press('Escape');
  await expect(guide).toBeHidden();
});

test('tour cabe em 390 px e abre sem anel no balão', async ({ page }) => {
  await page.route('**/api/tour', (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set('real', '1');
    return route.continue({ url: url.toString() });
  });
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query('DELETE FROM tour_views WHERE tenant_id = $1 AND auth_subject = $2', [
      tenantId,
      authSubject,
    ]);
  } finally {
    await pool.end();
  }

  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    const tourOverlay = page.getByTestId('tour');
    await expect(tourOverlay).toBeVisible();
    const box = await tourOverlay.locator('.tour-balloon').boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);
    await expectNoHorizontalOverflow(page);
    expect((await focusedOutline(page)).style).not.toBe('solid');

    await page.keyboard.press('Tab');
    await expectFocusedOutline(page);
    await page.keyboard.press('Escape');
    await expect(tourOverlay).toBeHidden();
  } finally {
    const cleanup = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    try {
      await cleanup.query('DELETE FROM tour_views WHERE tenant_id = $1 AND auth_subject = $2', [
        tenantId,
        authSubject,
      ]);
    } finally {
      await cleanup.end();
    }
  }
});
