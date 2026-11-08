import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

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
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-header')).toBeVisible();
  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

test('Hoje keeps the approved desktop composition and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  const navigation = page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('link');
  await expect(navigation).toHaveText([
    'Atendimento',
    'Contatos',
    'CRM',
    'Assistente',
    'Relatórios',
  ]);
  await expect(page.getByText('Robinson & Robinson Tapeçaria', { exact: true })).toBeVisible();

  const pendingCards = page.getByTestId('pending-card');
  await expect(pendingCards).toHaveText([
    /Orçamentos aguardando valor/,
    /Pagamentos para confirmar/,
    /Atendimento humano/,
    /Leads quentes sem próximo passo/,
  ]);

  const quickStats = page.getByTestId('quick-stat');
  await expect(quickStats).toHaveCount(0);

  await expect(page.getByRole('heading', { name: 'Orçamento' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Pagamento aguardando confirmação' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Funil de oportunidades' })).toHaveCount(0);
  await expect(page.getByLabel('Valor do orçamento')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprovar e enviar orçamento' })).toBeVisible();
  await expect(page.getByLabel('Valor recebido')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirmar pagamento' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar divergência' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Marcar não localizado' })).toBeVisible();

  await page.getByRole('button', { name: 'Conversas', exact: true }).click();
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
  await expect(navigation.filter({ hasText: /^Contatos$/ })).toBeFocused();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

for (const width of [320, 360, 390, 430]) {
  test(`Hoje stays operable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    await expect(page.getByTestId('pending-card')).toHaveCount(4);
    await expect(page.getByLabel('Lista de conversas')).toHaveCount(0);

    const navButtons = page
      .getByRole('navigation', { name: 'Navegação mobile' })
      .getByRole('button');
    for (const button of await navButtons.all()) {
      const box = await button.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);
  });
}

test('mobile pending card opens the target conversation directly', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const quotePending = page
    .getByTestId('pending-card')
    .filter({ hasText: 'Orçamentos aguardando valor' });
  await expect(quotePending.locator('strong')).toHaveText('1');
  await quotePending.click();

  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();
  await expect(page.getByLabel('Conversa aberta')).toBeVisible();
  const back = page.getByRole('button', { name: 'Voltar para lista' });
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('commercial context presents AI facts as a readable summary', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento' }).click();

  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: 'Métrica Cliente 3' })
    .click();

  await page
    .getByLabel('Contexto comercial')
    .getByText('Detalhes comerciais', { exact: true })
    .click();
  const summary = page.getByLabel('Contexto comercial').locator('.context-summary');
  await expect(summary).toContainText('Resumo');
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
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('button', { name: 'Atendimento' })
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
  await page.getByRole('button', { name: 'Ver contato' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText(contactName);
  await page.getByRole('button', { name: 'Voltar para conversa' }).click();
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
      .getByRole('navigation', { name: 'Navegação mobile' })
      .getByRole('button', { name: 'Atendimento' })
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

test('Clientes preserves approved commercial history without reusing old value', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  await page.getByRole('link', { name: 'Contatos' }).click();
  await expect(page.getByRole('heading', { name: 'Contatos' })).toBeVisible();
  await expect(page.locator('.crm-contacts')).toHaveCSS('background-color', 'rgb(247, 248, 251)');
  const client = page.getByRole('button', { name: /Métrica Cliente 1/ });
  await expect(client).toBeVisible();
  await client.click();
  await expect(page.getByRole('region', { name: 'Histórico do cliente' })).toContainText('WON');
  await expect(page.getByRole('region', { name: 'Histórico do cliente' })).toContainText(
    /R\$\s*1\.200,00/,
  );
  await expect(page.getByLabel('Nova necessidade comercial')).toBeVisible();
  await page.getByLabel('Nome do contato').fill('Cliente revisado');
  await page.getByRole('button', { name: 'Salvar contato', exact: true }).click();
  await expect(page.getByText('Contato salvo.', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: 'Contatos' }).click();
  await page.getByLabel('Buscar contatos').fill('Cliente revisado');
  await page.getByRole('button', { name: /Cliente revisado/ }).click();
  await expect(page.getByRole('region', { name: 'Histórico do cliente' })).toContainText(
    /R\$\s*1\.200,00/,
  );
  await page.screenshot({ path: 'test-results/clientes-ficha.png', fullPage: true });
  await page.getByRole('button', { name: 'Abrir conversa do contato' }).click();
  await expect(page.getByRole('heading', { name: 'Cliente revisado' }).first()).toBeVisible();
});

test('company settings icon stays actionable by touch at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);
  const settings = page.getByRole('button', { name: 'Configurações da empresa', exact: true });
  await expectTouchTarget(settings);
  await settings.click();
  await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
  await expectNoGlobalOverflow(page);
});

test('Clientes stays actionable by touch at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile' });
  await mobileNavigation.getByRole('button', { name: 'Mais' }).click();
  await page
    .getByRole('dialog', { name: 'Mais opções' })
    .getByRole('button', { name: 'Contatos' })
    .click();

  const search = page.getByLabel('Buscar contatos');
  const searchBox = await search.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(searchBox!.height).toBeGreaterThanOrEqual(44);

  await search.fill('+55 (13) 00005-7001');
  const contacts = page.getByRole('region', { name: 'Contatos', exact: true }).getByRole('list');
  await expect(contacts.getByRole('button')).toHaveCount(1);
  const client = contacts.getByRole('button', { name: /5513000057001/ });
  await expect(client).toBeVisible();
  const clientBox = await client.boundingBox();
  expect(clientBox).not.toBeNull();
  expect(clientBox!.height).toBeGreaterThanOrEqual(44);
  await client.click();

  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history).toBeVisible();
  const need = page.getByLabel('Nova necessidade comercial');
  const create = page.getByRole('button', { name: 'Criar oportunidade' });
  const save = page.getByRole('button', { name: 'Salvar contato', exact: true });
  const conversation = page.getByRole('button', { name: 'Abrir conversa do contato' });
  for (const control of [need, create, save, conversation]) {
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

  const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile' });
  await expect(mobileNavigation).toBeVisible();
  await expect(mobileNavigation.getByRole('button')).toHaveText([
    'Atendimento',
    'Contatos',
    'CRM',
    'Mais',
  ]);

  await mobileNavigation.getByRole('button', { name: 'Mais' }).click();
  const more = page.getByRole('dialog', { name: 'Mais opções' });
  await expect(more).toBeVisible();
  await expect(more.getByRole('button')).toHaveText([
    'Contatos',
    'Relatórios',
    'Assistente',
    'Fechar',
  ]);
  await more.getByRole('button', { name: 'Fechar' }).click();

  await mobileNavigation.getByRole('button', { name: 'Atendimento' }).click();
  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toBeVisible();
  await expect(page.getByLabel('Lista de conversas')).toBeVisible();
  await page.getByLabel('Lista de conversas').locator('.conversation-card').first().click();
  await expect(page.getByLabel('Conversa aberta')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver contato' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver contato' }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Voltar para conversa' })).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

for (const width of [320, 360, 390, 430]) {
  test(`all panel areas avoid global overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile' });
    for (const button of await mobileNavigation.getByRole('button').all()) {
      await expectTouchTarget(button);
    }

    await expect(page.getByRole('region', { name: 'Pendências' })).toBeVisible();
    await expectNoGlobalOverflow(page);

    await mobileNavigation.getByRole('button', { name: 'Atendimento' }).click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();
    await expectNoGlobalOverflow(page);

    await mobileNavigation.getByRole('button', { name: 'CRM' }).click();
    await expect(page.locator('.crm')).toBeVisible();
    await expectNoGlobalOverflow(page);

    for (const destination of ['Contatos', 'Relatórios', 'Assistente'] as const) {
      await mobileNavigation.getByRole('button', { name: 'Mais' }).click();
      await page
        .getByRole('dialog', { name: 'Mais opções' })
        .getByRole('button', { name: destination })
        .click();

      if (destination === 'Contatos') {
        await expect(page.getByLabel('Buscar contatos')).toBeVisible();
      } else if (destination === 'Relatórios') {
        await expect(page.getByLabel('Período das métricas')).toBeVisible();
      } else if (destination === 'Assistente') {
        await expect(page.getByRole('heading', { name: 'Assistente', exact: true })).toBeVisible();
      }
      await expectNoGlobalOverflow(page);
    }
    const settings = page.getByRole('button', { name: 'Configurações da empresa', exact: true });
    await expectTouchTarget(settings);
    await settings.click();
    await expect(page.getByRole('heading', { name: 'Configurações' })).toBeVisible();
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
    await page.getByLabel('Senha').fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();
    await fetched;
    await conversationLoaded;
    // The conversation is ready, but the initial pending request is deliberately still held.
    await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
  } finally {
    release();
  }
  const pendingCards = page.getByTestId('pending-card');
  await expect(pendingCards).toHaveCount(4);
  await expect(pendingCards.first().locator('strong')).toHaveText('1');
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  const firstCardCountBeforeRefresh = await pendingCards.first().locator('strong').innerText();
  await page.unroute('**/api/action-center');

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' });
  });

  await refreshVisiblePanel(page);

  await expect(page.getByRole('alert')).toHaveText(
    'Não foi possível atualizar os dados. Tente novamente.',
    { timeout: 7_000 },
  );
  await expect(pendingCards).toHaveCount(4);
  await expect(pendingCards.first().locator('strong')).toHaveText(firstCardCountBeforeRefresh);
  await expectNoGlobalOverflow(page);
});

test('an API error keeps the Today composition stable', async ({ page }) => {
  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' });
  });
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);
  await expect(page.getByRole('alert')).toHaveText(
    'Não foi possível atualizar os dados. Tente novamente.',
  );
  await expect(page.getByTestId('pending-card')).toHaveCount(4);
  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('late conversation detail cannot overwrite a newer selection', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Atendimento' }).click();

  const conversations = (await page.evaluate(async () => {
    const response = await fetch('http://localhost:3001/api/conversations', {
      credentials: 'include',
    });
    return response.json();
  })) as Array<{ id: string; contact: { name: string | null; whatsappUserId: string } }>;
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

test('quote and payment drafts stay with the pending item identity', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  const quoteValue = page.getByLabel('Valor do orçamento');
  const paymentValue = page.getByLabel('Valor recebido');
  await quoteValue.fill('321.45');
  await paymentValue.fill('654.32');

  await refreshVisiblePanel(page);
  await expect(quoteValue).toHaveValue('321.45');
  await expect(paymentValue).toHaveValue('654.32');

  const currentCenter = (await page.evaluate(async () => {
    const response = await fetch('http://localhost:3001/api/action-center', {
      credentials: 'include',
    });
    return response.json();
  })) as {
    quotesAwaitingValue: { items: Array<{ id: string }> };
    paymentsAwaitingVerification: { items: Array<{ id: string }> };
  };

  expect(currentCenter.quotesAwaitingValue.items[0]).toBeTruthy();
  expect(currentCenter.paymentsAwaitingVerification.items[0]).toBeTruthy();
  currentCenter.quotesAwaitingValue.items[0]!.id = 'f1000000-0000-4000-8000-000000000001';
  currentCenter.paymentsAwaitingVerification.items[0]!.id = 'f2000000-0000-4000-8000-000000000001';

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(currentCenter),
    });
  });

  await refreshVisiblePanel(page);
  await expect(quoteValue).toHaveValue('', { timeout: 7_000 });
  await expect(paymentValue).not.toHaveValue('654.32', { timeout: 7_000 });
});

test('protected 401 clears loaded panel state and returns to login', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.getByTestId('pending-card')).toHaveCount(4);

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"session_expired"}',
    });
  });

  await refreshVisiblePanel(page);
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible({
    timeout: 7_000,
  });
  await expect(page.getByRole('alert')).toContainText('Sua sessão expirou. Entre novamente.');
  await expect(page.getByTestId('pending-card')).toHaveCount(0);
  await expect(page.getByText('Robinson & Robinson Tapeçaria', { exact: true })).toHaveCount(0);
});

test('protected 403 keeps the authenticated panel and loaded data visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const pendingCards = page.getByTestId('pending-card');
  await expect(pendingCards).toHaveCount(4);

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: '{"error":"forbidden"}',
    });
  });

  await refreshVisiblePanel(page);
  await expect(page.getByRole('alert')).toHaveText(
    'Não foi possível atualizar os dados. Tente novamente.',
    {
      timeout: 7_000,
    },
  );
  await expect(page.locator('.app-header')).toBeVisible();
  await expect(pendingCards).toHaveCount(4);
});

test('late 401 from an older session cannot expire a new login', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  let releaseOldMetrics!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseOldMetrics = resolve;
  });
  let oldMetricsIntercepted!: () => void;
  const intercepted = new Promise<void>((resolve) => {
    oldMetricsIntercepted = resolve;
  });
  let holdFirstMetrics = true;

  await page.route('**/api/metrics**', async (route) => {
    if (holdFirstMetrics) {
      holdFirstMetrics = false;
      oldMetricsIntercepted();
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

  await page.getByRole('link', { name: 'Relatórios' }).click();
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
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible({
    timeout: 7_000,
  });
  await page.unroute('**/api/action-center');

  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.locator('.app-header')).toBeVisible();

  releaseOldMetrics();
  await page.waitForTimeout(400);

  await expect(page.locator('.app-header')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toHaveCount(0);
  await expect(page.getByText('Sua sessão expirou. Entre novamente.')).toHaveCount(0);
});
