import { expect, test } from '@playwright/test';
import { profileEntry } from './helpers/painel.js';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const apiBaseUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

async function expectNoGlobalOverflow(page: import('@playwright/test').Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

async function expectTouchTarget(locator: import('@playwright/test').Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function refreshVisiblePanel(page: import('@playwright/test').Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

async function signIn(page: import('@playwright/test').Page) {
  page.on('pageerror', (error) =>
    console.error(`[browser:pageerror] ${error.stack ?? error.message}`),
  );
  page.on('requestfailed', (request) =>
    console.error(
      `[browser:requestfailed] ${request.method()} ${request.url()} ${request.failure()?.errorText ?? ''}`,
    ),
  );
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) {
      console.error(`[browser:response] ${response.status()} ${response.url()}`);
    }
  });
  await page.goto('/#hoje');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

test('Hoje keeps the approved desktop composition and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  const navigation = page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link');
  await expect(navigation).toHaveText([
    'Hoje',
    'Atendimento',
    'Conversas',
    'Pendências',
    'CRM',
    'Meu Assistente',
    'Perfil da empresa',
  ]);
  await expect(navigation.filter({ hasText: /^(Contatos|Relatórios)$/ })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria', exact: true }),
  ).toBeVisible();

  await expect(page.getByRole('heading', { name: 'Hoje', exact: true })).toBeVisible();
  const metrics = page.getByTestId('today-metric');
  await expect(metrics).toHaveCount(5);
  await expect(page.locator('[data-metric="conversas"]')).toContainText('Conversas');
  await expect(page.locator('[data-metric="vendas"]')).toContainText('Comprou');
  await expect(page.locator('[data-metric="conversao"]')).toContainText('Comprou ÷ conversas');
  await expect(page.locator('[data-metric="tempo"]')).toContainText('Tempo de resposta');
  await expect(page.locator('[data-metric="pendencias"]')).toContainText('Pendências abertas');
  await expect(
    page.getByLabel('Período').getByRole('button', { name: 'Hoje', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  const queue = page.getByRole('region', { name: 'O que precisa de você agora', exact: true });
  await expect(queue.getByTestId('today-queue-item')).toHaveCount(4);
  await expect(queue).toContainText('Orçamento aguardando valor');
  await expect(queue).toContainText('Pagamento para confirmar');
  await expect(page.getByLabel('Valor do orçamento')).toHaveCount(0);
  await expect(page.getByLabel('Valor recebido')).toHaveCount(0);

  await page
    .getByRole('navigation', { name: 'Navegação principal', exact: true })
    .getByRole('link', { name: 'Atendimento', exact: true })
    .click();
  const list = page.getByLabel('Lista de conversas');
  const chat = page.getByLabel('Conversa aberta');
  const context = page.getByLabel('Contexto comercial');
  await expect(list).toBeVisible();
  await expect(chat).toBeVisible();
  await expect(context).toBeVisible();
  const [listBox, chatBox, contextBox] = await Promise.all([
    list.boundingBox(),
    chat.boundingBox(),
    context.boundingBox(),
  ]);
  expect(listBox).not.toBeNull();
  expect(chatBox).not.toBeNull();
  expect(contextBox).not.toBeNull();
  expect(listBox!.x).toBeLessThan(chatBox!.x);
  expect(chatBox!.x).toBeLessThan(contextBox!.x);

  await navigation.filter({ hasText: /^Atendimento$/ }).focus();
  await page.keyboard.press('Tab');
  await expect(navigation.filter({ hasText: /^Conversas$/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(navigation.filter({ hasText: /^Pendências$/ })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(navigation.filter({ hasText: /^CRM$/ })).toBeFocused();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

for (const width of [320, 360, 390, 430]) {
  test(`Hoje stays operable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    await expect(page.getByTestId('today-metric')).toHaveCount(5);
    await expect(page.getByTestId('today-queue-item')).toHaveCount(4);
    await expect(page.getByLabel('Lista de conversas')).toHaveCount(0);

    const navItems = page
      .getByRole('navigation', { name: 'Navegação mobile', exact: true })
      .locator('.mobile-nav-item');
    for (const item of await navItems.all()) {
      const box = await item.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);
  });
}

test('mobile pending item opens the target conversation directly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const quotePending = page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Orçamento aguardando valor' });
  await expect(quotePending).toContainText('Cliente Funil Orçamento');
  await quotePending.getByRole('button', { name: /^Definir valor/ }).click();

  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Orçamento');
  const back = page.getByRole('button', { name: 'Voltar para lista', exact: true });
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('commercial context presents AI facts as a readable summary', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();

  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: 'Métrica Cliente 3' })
    .click();

  const summary = page
    .getByLabel('Contexto comercial')
    .locator('.conv-kv')
    .filter({ hasText: 'Resumo da IA' });
  await expect(summary).toBeVisible();
  await expect(summary.locator('p')).toHaveCount(1);
  await expect(summary.locator('li')).toHaveCount(0);
  await expect(summary).toContainText('Sofá de 3 lugares');
  await expect(summary).toContainText('Trocar tecido e espuma');
  await expect(summary).toContainText('Assento afundado e tecido gasto');
  await expect(summary).not.toContainText('Maitinga, Bertioga');
  await expect(summary).not.toContainText('Aceitou visita sem custo');
  await expect(summary).not.toContainText('Fotos do sofá enviadas pelo WhatsApp');
  await expect(summary).not.toContainText('Ver mais');
  await expect(summary).not.toContainText('peca_reforma');
  await expect(summary).not.toContainText('objetivo_do_cliente');
  await expect(summary).not.toContainText('dor_principal');
});

test('mobile conversation list uses touch-sized controls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await page
    .getByRole('navigation', { name: 'Navegação mobile', exact: true })
    .getByRole('link', { name: 'Atendimento', exact: true })
    .click();

  const search = page.getByLabel('Buscar conversas');
  const searchBox = await search.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(searchBox!.height).toBeGreaterThanOrEqual(44);

  const filters = page.getByLabel('Filtros de conversas').getByRole('button');
  for (const filter of await filters.all()) {
    const box = await filter.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  const first = page.getByLabel('Lista de conversas').locator('.conversation-card').first();
  const contactName = (await first.locator('strong').innerText()).trim();
  await first.click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(contactName);
  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText(contactName);
  await page
    .getByRole('button', { name: 'Recolher painel de detalhes ( ] )', exact: true })
    .first()
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(contactName);

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('opening a conversation starts at the latest message and refresh does not hijack manual scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/conversations/*', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !/^\/api\/conversations\/[^/]+$/.test(url.pathname)) {
      await route.continue();
      return;
    }
    const response = await route.fetch();
    const detail = (await response.json()) as {
      messages: Array<{
        id: string;
        direction: 'INBOUND' | 'OUTBOUND';
        type: string;
        body: string | null;
        deliveryStatus: 'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null;
        deliveryErrorCodes: number[];
        media: null;
        sentAt: string;
      }>;
    };
    const baseTime = Date.now() - 40_000;
    detail.messages = Array.from({ length: 40 }, (_, index) => ({
      id: `scroll-message-${index}`,
      direction: index % 2 === 0 ? 'INBOUND' : 'OUTBOUND',
      type: 'text',
      body: `Mensagem de teste ${index + 1}`,
      deliveryStatus: index % 2 === 0 ? null : 'DELIVERED',
      deliveryErrorCodes: [],
      media: null,
      sentAt: new Date(baseTime + index * 1_000).toISOString(),
    }));
    await route.fulfill({ response, json: detail });
  });

  try {
    await signIn(page);
    await page
      .getByRole('navigation', { name: 'Navegação mobile', exact: true })
      .getByRole('link', { name: 'Atendimento', exact: true })
      .click();
    await page.getByLabel('Lista de conversas').locator('.conversation-card').first().click();

    const history = page.getByLabel('Histórico da conversa');
    await expect(history).toBeVisible();
    await expect
      .poll(() =>
        history.evaluate(
          (element) =>
            element.scrollHeight > element.clientHeight &&
            element.scrollTop + element.clientHeight >= element.scrollHeight - 2,
        ),
      )
      .toBe(true);

    await history.evaluate((element) => {
      element.scrollTop = 0;
    });
    const refreshedConversation = page.waitForResponse((response) =>
      /\/api\/conversations\/[^/?]+$/.test(new URL(response.url()).pathname),
    );
    await refreshVisiblePanel(page);
    await refreshedConversation;
    await expect.poll(() => history.evaluate((element) => element.scrollTop)).toBeLessThan(4);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('CRM contacts preserve the edited contact after reload', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Contatos', exact: true })).toBeVisible();
  await page.getByLabel('Buscar contatos').fill('5513000057001');
  const contact = page.getByRole('button', { name: /^.*5513000057001$/ });
  await expect(contact).toBeVisible();
  await contact.click();
  await page.getByLabel('Nome do contato').fill('Cliente revisado');
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByText('Contato salvo.', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();
  await page.getByLabel('Buscar contatos').fill('Cliente revisado');
  await page.getByRole('button', { name: /^Cliente revisado/ }).click();
  await expect(page.getByLabel('Nome do contato')).toHaveValue('Cliente revisado');
  await page.screenshot({ path: 'test-results/clientes-ficha.png', fullPage: true });
});

test('company settings icon stays actionable by touch at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);
  const settings = await profileEntry(page);
  await expectTouchTarget(settings);
  await settings.click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
  await expectNoGlobalOverflow(page);
});

test('CRM contacts stay actionable by touch at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile', exact: true });
  await mobileNavigation.getByRole('link', { name: 'CRM', exact: true }).click();
  await page.getByRole('button', { name: 'Contatos', exact: true }).click();

  const search = page.getByLabel('Buscar contatos');
  const searchBox = await search.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(searchBox!.height).toBeGreaterThanOrEqual(44);

  await search.fill('5513000057001');
  const contacts = page.getByRole('region', { name: 'Contatos', exact: true }).getByRole('list');
  await expect(contacts.getByRole('button')).toHaveCount(1);
  const client = contacts.getByRole('button', { name: /^.*5513000057001$/ });
  await expect(client).toBeVisible();
  const clientBox = await client.boundingBox();
  expect(clientBox).not.toBeNull();
  expect(clientBox!.height).toBeGreaterThanOrEqual(44);
  await client.click();

  const name = page.getByLabel('Nome do contato');
  const save = page.getByRole('button', { name: 'Salvar contato', exact: true });
  for (const control of [name, save]) {
    await expect(control).toBeVisible();
    const box = await control.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
});

test('mobile keeps full navigation and conversation/context parity at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile', exact: true });
  await expect(mobileNavigation).toBeVisible();
  await expect(mobileNavigation.locator('.mobile-nav-item')).toHaveText([
    'Hoje',
    'Atendimento',
    'CRM',
    'Assistente',
    'Mais',
  ]);

  await mobileNavigation.getByRole('button', { name: 'Mais', exact: true }).click();
  const more = page.getByRole('dialog', { name: 'Mais opções', exact: true });
  await expect(more).toBeVisible();
  await expect(more.getByRole('button')).toHaveText(['Fechar', 'Fazer o tour', 'Sair']);
  await expect(more.getByRole('link')).toHaveText([
    'Perfil da empresa',
    'Integrações',
    'Ativar notificações',
  ]);
  await more.getByRole('button', { name: 'Fechar', exact: true }).click();

  await mobileNavigation.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();
  await expect(page.getByLabel('Lista de conversas')).toBeVisible();
  await page.getByLabel('Lista de conversas').locator('.conversation-card').first().click();
  await expect(page.getByLabel('Conversa aberta')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver contato', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Recolher painel de detalhes ( ] )', exact: true }).first(),
  ).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

for (const width of [320, 360, 390, 430]) {
  test(`all panel areas avoid global overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    const mobileNavigation = page.getByRole('navigation', {
      name: 'Navegação mobile',
      exact: true,
    });
    for (const item of await mobileNavigation.locator('.mobile-nav-item').all()) {
      await expectTouchTarget(item);
    }

    await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toBeVisible();
    await expectNoGlobalOverflow(page);

    await mobileNavigation.getByRole('link', { name: 'Atendimento', exact: true }).click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();
    await expectNoGlobalOverflow(page);

    await mobileNavigation.getByRole('link', { name: 'CRM', exact: true }).click();
    await expect(page.locator('.crm')).toBeVisible();
    await page.getByRole('button', { name: 'Contatos', exact: true }).click();
    await expect(page.getByLabel('Buscar contatos')).toBeVisible();
    await expectNoGlobalOverflow(page);
    await page.getByRole('button', { name: 'Voltar ao CRM', exact: true }).click();

    await mobileNavigation.getByRole('link', { name: 'Assistente', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: 'Meu Assistente', exact: true, level: 1 }),
    ).toBeVisible();
    await expectNoGlobalOverflow(page);
    const settings = await profileEntry(page);
    await expectTouchTarget(settings);
    await settings.click();
    await expect(
      page.getByRole('heading', { name: 'Perfil da empresa', exact: true }),
    ).toBeVisible();
    await expectNoGlobalOverflow(page);
  });
}

test('a failed refresh keeps already loaded Today data visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let release!: () => void;
  let captured!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const fetched = new Promise<void>((resolve) => {
    captured = resolve;
  });
  const conversationLoaded = page.waitForResponse(
    (response) =>
      /^\/api\/conversations\/[0-9a-f-]+$/.test(new URL(response.url()).pathname) &&
      response.status() === 200,
  );
  await page.route('**/api/action-center', async (route) => {
    const response = await route.fetch();
    captured();
    await held;
    await route.fulfill({ response });
  });
  try {
    await page.goto('/#hoje');
    await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    await fetched;
    await conversationLoaded;
    // The conversation is ready, but the initial pending request is deliberately still held.
    await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  } finally {
    release();
  }
  const queueItems = page.getByTestId('today-queue-item');
  await expect(queueItems).toHaveCount(4);
  const quoteItem = queueItems.filter({ hasText: 'Orçamento aguardando valor' });
  await expect(quoteItem).toContainText('Cliente Funil Orçamento');
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await page.unroute('**/api/action-center');

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' });
  });

  await refreshVisiblePanel(page);

  await expect
    .poll(() => page.getByRole('alert').filter({ hasText: 'Não foi possível atualizar' }).count(), {
      timeout: 7_000,
    })
    .toBeGreaterThan(0);
  await expect(queueItems).toHaveCount(4);
  await expect(quoteItem).toContainText('Cliente Funil Orçamento');
  await expectNoGlobalOverflow(page);
});

test('an API error keeps the Today composition stable', async ({ page }) => {
  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' });
  });
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);
  await expect(page.getByRole('alert')).toContainText('Não foi possível carregar as pendências');
  await expect(page.getByRole('button', { name: 'Tentar de novo', exact: true })).toBeVisible();
  await expect(page.getByTestId('today-queue-item')).toHaveCount(0);
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('late conversation detail cannot overwrite a newer selection', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();

  const conversations = (await page.evaluate(async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/conversations', {
      credentials: 'include',
    });
    return response.json();
  }, apiBaseUrl)) as Array<{
    id: string;
    contact: { name: string | null; whatsappUserId: string };
  }>;
  expect(conversations.length).toBeGreaterThanOrEqual(2);
  const first = conversations[0]!;
  const second = conversations[1]!;
  const firstLabel = first.contact.name ?? first.contact.whatsappUserId;
  const secondLabel = second.contact.name ?? second.contact.whatsappUserId;

  let releaseSecond!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });
  let intercepted!: () => void;
  const interceptedRequest = new Promise<void>((resolve) => {
    intercepted = resolve;
  });
  let held = false;

  await page.route('**/api/conversations/' + second.id, async (route) => {
    if (route.request().method() === 'GET' && !held) {
      held = true;
      intercepted();
      await release;
    }
    await route.continue();
  });

  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: secondLabel })
    .click();
  await interceptedRequest;

  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: firstLabel })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(firstLabel);

  releaseSecond();
  await page.waitForTimeout(250);
  await expect(page.getByLabel('Conversa aberta')).toContainText(firstLabel);
  await expect(page.getByLabel('Conversa aberta')).not.toContainText(secondLabel);
});

test('protected 401 clears loaded panel state and returns to login', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"session_expired"}',
    });
  });

  await refreshVisiblePanel(page);
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible({
    timeout: 7_000,
  });
  await expect(page.getByRole('alert')).toContainText('Sua sessão expirou. Entre novamente.');
  await expect(page.getByTestId('today-queue-item')).toHaveCount(0);
  await expect(page.getByText('Robinson & Robinson Tapeçaria', { exact: true })).toHaveCount(0);
});

test('protected 403 keeps the authenticated panel and loaded data visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const queueItems = page.getByTestId('today-queue-item');
  await expect(queueItems).toHaveCount(4);

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: '{"error":"forbidden"}',
    });
  });

  await refreshVisiblePanel(page);
  await expect
    .poll(() => page.getByRole('alert').filter({ hasText: 'Não foi possível atualizar' }).count(), {
      timeout: 7_000,
    })
    .toBeGreaterThan(0);
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(queueItems).toHaveCount(4);
});

test('late 401 from an older session cannot expire a new login', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  let releaseOldCrm!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseOldCrm = resolve;
  });
  let oldCrmIntercepted!: () => void;
  const intercepted = new Promise<void>((resolve) => {
    oldCrmIntercepted = resolve;
  });
  let holdFirstCrm = true;

  await page.route('**/api/crm', async (route) => {
    if (holdFirstCrm) {
      holdFirstCrm = false;
      oldCrmIntercepted();
      await release;
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: '{"error":"session_expired"}',
      });
      return;
    }
    await route.continue();
  });

  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await intercepted;

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"session_expired"}',
    });
  });
  await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  await refreshVisiblePanel(page);
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toBeVisible({
    timeout: 7_000,
  });
  await page.unroute('**/api/action-center');

  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();

  releaseOldCrm();
  await page.waitForTimeout(400);

  await expect(page.locator('.app-header')).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Que bom te ver de novo', exact: true }),
  ).toHaveCount(0);
  await expect(page.getByText('Sua sessão expirou. Entre novamente.')).toHaveCount(0);
});
