import { test as base, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

const api = 'http://localhost:3001/api';
const tenant = '60606060-6060-4060-8060-606060606060';
type Fixture = {
  conversation: string;
  second: string;
  contact: string;
  otherContact: string;
  media: string;
  name: string;
  otherName: string;
};
const test = base.extend<{ history: Fixture }>({
  history: async ({ page }, use) => {
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const h = {
      conversation: randomUUID(),
      second: randomUUID(),
      contact: randomUUID(),
      otherContact: randomUUID(),
      media: randomUUID(),
      name: 'Histórico ' + randomUUID().slice(0, 8),
      otherName: 'Outra conversa ' + randomUUID().slice(0, 8),
    };
    try {
      for (const [contact, name] of [
        [h.contact, h.name],
        [h.otherContact, h.otherName],
      ])
        await pool.query(
          'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name) VALUES($1,$2,$3,$4)',
          [contact, tenant, 'fixture:' + contact, name],
        );
      for (const [conversation, contact] of [
        [h.conversation, h.contact],
        [h.second, h.otherContact],
      ])
        await pool.query('INSERT INTO conversations(id,tenant_id,contact_id) VALUES($1,$2,$3)', [
          conversation,
          tenant,
          contact,
        ]);
      await pool.query(
        `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
        SELECT $1,$2,($2::uuid)::text||'-'||i,'INBOUND','text','Histórico '||i,'2026-10-01T12:00:00Z'::timestamptz+i*interval '1 second'
        FROM generate_series(1,205)i`,
        [tenant, h.conversation],
      );
      await pool.query(
        "INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at) VALUES($1,$2,($2::uuid)::text,'INBOUND','text','Mensagem da outra conversa',now())",
        [tenant, h.second],
      );
      await pool.query(
        `INSERT INTO message_media(id,tenant_id,message_id,external_media_id,kind,mime_type,filename,storage_key,storage_status,transcript)
        SELECT $1,$2,id,($1::uuid)::text,'IMAGE','image/png','histórico.png',($1::uuid)::text,'STORED','Trecho privado do histórico'
        FROM messages WHERE tenant_id=$2 AND conversation_id=$3 ORDER BY sent_at,id LIMIT1`.replace(
          'LIMIT1',
          'LIMIT 1',
        ),
        [h.media, tenant, h.conversation],
      );
      await page.addInitScript(() => {
        const original = URL.revokeObjectURL.bind(URL);
        (window as unknown as { historyRevocations: number }).historyRevocations = 0;
        URL.revokeObjectURL = (url) => {
          (window as unknown as { historyRevocations: number }).historyRevocations++;
          original(url);
        };
      });
      await page.route('**/api/conversations/' + h.conversation + '/media/' + h.media, (route) =>
        route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=',
            'base64',
          ),
        }),
      );
      await use(h);
    } finally {
      await page.unrouteAll({ behavior: 'wait' });
      await page.goto('about:blank');
      await pool.query(
        'DELETE FROM privacy_requests WHERE tenant_id=$1 AND contact_id=ANY($2::uuid[])',
        [tenant, [h.contact, h.otherContact]],
      );
      await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [
        tenant,
        [h.contact, h.otherContact],
      ]);
      await pool.end();
    }
  },
});
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and fake adapters');

async function signIn(page: Page, email = 'daniel-e2e@example.test') {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill(email);
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}
async function open(page: Page, h: Fixture) {
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: h.name })
    .click();
  await expect(
    page
      .getByRole('region', { name: 'Conversa aberta', exact: true })
      .getByRole('heading', { name: h.name, exact: true }),
  ).toBeVisible();
  const viewport = page.getByLabel('Histórico da conversa', { exact: true });
  await expect(viewport.locator('.conv-message')).toHaveCount(100);
  return viewport;
}
const pageResponse = (page: Page, id: string) =>
  page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === '/api/conversations/' + id + '/messages' &&
      r.request().method() === 'GET',
  );
async function older(page: Page, id: string) {
  const response = pageResponse(page, id);
  await page.getByRole('button', { name: 'Mensagens anteriores', exact: true }).click();
  expect((await response).status()).toBe(200);
}
const wake = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('history pages preserve reading, revalidate privacy and support mobile navigation', async ({
  page,
  history: h,
}) => {
  test.setTimeout(90_000);
  const viewport = await open(page, h);
  await expect(viewport).toContainText('Histórico 205');
  await expect(
    page.getByRole('button', { name: 'Mensagens anteriores', exact: true }),
  ).toBeVisible();
  await older(page, h.conversation);
  await expect(viewport.locator('.conv-message')).toHaveCount(100);
  await expect(viewport.locator('.conv-message').first()).toHaveText(/Histórico 6/);
  await expect(viewport.locator('.conv-message').last()).toHaveText(/Histórico 105/);
  await older(page, h.conversation);
  await expect(viewport.locator('.conv-message')).toHaveCount(5);
  let response = pageResponse(page, h.conversation);
  await page.getByRole('button', { name: 'Mensagens mais recentes', exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(viewport.locator('.conv-message')).toHaveCount(100);
  // As bolhas entram com 300 ms de translate de 6 px (conversations.css). No CI
  // a âncora foi medida no meio dessa animação e a diferença ficou em 4,57 px;
  // esperar o repouso mede a posição de leitura final e ela fica exata.
  await expect(viewport.locator('.conv-message').first()).toHaveCSS('translate', /^0px( 0px)?$/);
  await viewport.evaluate((el) => {
    el.scrollTop = 100;
  });
  const anchor = await viewport.evaluate((el) => {
    const top = el.getBoundingClientRect().top;
    const node = [...el.querySelectorAll<HTMLElement>('[data-message-id]')].find(
      (n) => n.getBoundingClientRect().top >= top + 80,
    )!;
    return { id: node.dataset.messageId!, offset: node.getBoundingClientRect().top - top };
  });
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await pool.query(
      "INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at) VALUES($1,$2,($2::uuid)::text||'-206','INBOUND','text','Histórico 206','2026-10-01T12:03:26Z')",
      [tenant, h.conversation],
    );
  } finally {
    await pool.end();
  }
  response = pageResponse(page, h.conversation);
  await wake(page);
  expect((await response).status()).toBe(200);
  await expect(viewport.locator('.conv-message').last()).toHaveText(/Histórico 105/);
  await expect
    .poll(() =>
      viewport.evaluate((el, a) => {
        const row = el.querySelector<HTMLElement>('[data-message-id="' + a.id + '"]');
        return row
          ? Math.abs(row.getBoundingClientRect().top - el.getBoundingClientRect().top - a.offset)
          : 1000;
      }, anchor),
    )
    .toBeLessThan(4);
  await page.screenshot({
    path: 'docs/engineering/evidence/conversation-history/desktop.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: 'Voltar às recentes', exact: true }).click();
  await expect(viewport.locator('.conv-message').last()).toHaveText(/Histórico 206/);
  await older(page, h.conversation);
  await older(page, h.conversation);
  await expect(viewport.locator('.conv-message')).toHaveCount(6);
  await expect(viewport.locator('img')).toBeVisible();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(viewport).toBeVisible();
  for (const button of await page
    .getByRole('navigation', { name: 'Navegação do histórico', exact: true })
    .getByRole('button')
    .all())
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
  await page.screenshot({
    path: 'docs/engineering/evidence/conversation-history/mobile.png',
    fullPage: true,
    animations: 'disabled',
  });
  const revoked = await page.evaluate(
    () => (window as unknown as { historyRevocations: number }).historyRevocations,
  );
  const created = await page.request.post(api + '/privacy-requests', {
    data: { contactId: h.contact, type: 'DELETION' },
  });
  expect(created.status()).toBe(201);
  const resolved = await page.request.post(
    api + '/privacy-requests/' + (await created.json()).id + '/resolve',
    { data: { resolutionSummary: 'Exclusão pedida na fixture de histórico.', correction: null } },
  );
  expect(resolved.status()).toBe(200);
  response = pageResponse(page, h.conversation);
  await wake(page);
  expect((await response).status()).toBe(200);
  await expect(viewport.locator('img')).toHaveCount(0);
  await expect(viewport).not.toContainText('Trecho privado do histórico');
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { historyRevocations: number }).historyRevocations),
    )
    .toBeGreaterThan(revoked);
});

test('temporary failures preserve the page and revoked access clears private history', async ({
  page,
  history: h,
}) => {
  const viewport = await open(page, h);
  await older(page, h.conversation);
  const pattern = '**/api/conversations/' + h.conversation + '/messages**';
  await page.route(pattern, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
  let response = pageResponse(page, h.conversation);
  await wake(page);
  expect((await response).status()).toBe(503);
  await expect(page.getByRole('alert').filter({ hasText: 'histórico' })).toContainText(
    'preservada',
  );
  await expect(viewport.locator('.conv-message').last()).toHaveText(/Histórico 105/);
  await page.route(pattern, (route) => route.fulfill({ status: 403, json: {} }), { times: 1 });
  response = pageResponse(page, h.conversation);
  await wake(page);
  expect((await response).status()).toBe(403);
  await expect(page.getByRole('alert').filter({ hasText: 'histórico' })).toContainText('Acesso');
  const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
  // O contato continua identificado no cabeçalho, mas o histórico privado some da tela.
  await expect(chat.getByLabel('Histórico da conversa', { exact: true })).toHaveCount(0);
});

test('a delayed historical page cannot populate another selected conversation', async ({
  page,
  history: h,
}) => {
  await open(page, h);
  let release!: () => void, captured!: () => void, delivered!: () => void;
  const held = new Promise<void>((r) => {
      release = r;
    }),
    fetched = new Promise<void>((r) => {
      captured = r;
    }),
    done = new Promise<void>((r) => {
      delivered = r;
    });
  await page.route(
    '**/api/conversations/' + h.conversation + '/messages**',
    async (route) => {
      const response = await route.fetch();
      captured();
      await held;
      await route.fulfill({ response });
      delivered();
    },
    { times: 1 },
  );
  try {
    await page.getByRole('button', { name: 'Mensagens anteriores', exact: true }).click();
    await fetched;
    await page
      .getByLabel('Lista de conversas')
      .locator('.conversation-card')
      .filter({ hasText: h.otherName })
      .click();
    await expect(
      page
        .getByRole('region', { name: 'Conversa aberta', exact: true })
        .getByRole('heading', { name: h.otherName, exact: true }),
    ).toBeVisible();
    release();
    await done;
    await expect(page.getByLabel('Histórico da conversa', { exact: true })).toContainText(
      'Mensagem da outra conversa',
    );
    await expect(page.getByLabel('Histórico da conversa', { exact: true })).not.toContainText(
      'Histórico 105',
    );
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('a historical response from the old session is discarded after a new login', async ({
  page,
  history: h,
}) => {
  test.setTimeout(60_000);
  await open(page, h);
  let release!: () => void, captured!: () => void, delivered!: () => void;
  const held = new Promise<void>((r) => {
      release = r;
    }),
    fetched = new Promise<void>((r) => {
      captured = r;
    }),
    done = new Promise<void>((r) => {
      delivered = r;
    });
  await page.route(
    '**/api/conversations/' + h.conversation + '/messages**',
    async (route) => {
      const response = await route.fetch();
      captured();
      await held;
      await route.fulfill({ response });
      delivered();
    },
    { times: 1 },
  );
  try {
    await page.getByRole('button', { name: 'Mensagens anteriores', exact: true }).click();
    await fetched;
    await page.context().clearCookies();
    await wake(page);
    await expect(page.getByLabel('E-mail', { exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByLabel('E-mail', { exact: true }).fill('other@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    release();
    await done;
    await expect(page.getByRole('heading', { name: h.name, exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Histórico da conversa', { exact: true })).not.toContainText(
      'Histórico 105',
    );
  } finally {
    release();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('a failed detail refresh preserves history and a forbidden detail clears its private cache', async ({
  page,
  history: h,
}) => {
  const viewport = await open(page, h);
  await older(page, h.conversation);
  const pattern = '**/api/conversations/' + h.conversation;
  const refreshed = () =>
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === '/api/conversations/' + h.conversation,
    );
  await page.route(pattern, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 });
  let response = refreshed();
  await wake(page);
  expect((await response).status()).toBe(503);
  await expect(viewport.locator('.conv-message').last()).toHaveText(/Histórico 105/);
  await page.route(pattern, (route) => route.fulfill({ status: 403, json: {} }), { times: 1 });
  response = refreshed();
  await wake(page);
  expect((await response).status()).toBe(403);
  const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
  await expect(chat.getByRole('alert')).toContainText('Acesso');
  await expect(chat.getByRole('heading', { name: h.name, exact: true })).toHaveCount(0);
  await expect(chat.getByLabel('Histórico da conversa', { exact: true })).toHaveCount(0);
});
