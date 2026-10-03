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
  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Hoje' })).toHaveAttribute('aria-busy', 'false');
}

test('Hoje keeps the approved desktop composition and keyboard navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  const navigation = page
    .getByRole('navigation', { name: 'Navegação principal' })
    .getByRole('link');
  await expect(navigation).toHaveText([
    'Hoje',
    'Conversas',
    'Oportunidades',
    'Clientes',
    'Métricas',
    'Configurações',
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
  await expect(quickStats).toHaveText([/Conversas/, /Oportunidades/, /Orçamentos/, /Vendas/]);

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

  await expect(page.getByRole('heading', { name: 'Orçamento' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Pagamento aguardando confirmação' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Funil de oportunidades' })).toBeVisible();
  await expect(page.getByLabel('Valor do orçamento')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Aprovar e enviar orçamento' })).toBeVisible();
  await expect(page.getByLabel('Valor recebido')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirmar pagamento' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Registrar divergência' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Marcar não localizado' })).toBeVisible();

  await navigation.filter({ hasText: /^Hoje$/ }).focus();
  await page.keyboard.press('Tab');
  await expect(navigation.filter({ hasText: /^Conversas$/ })).toBeFocused();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('header search opens Conversas already filtered by the searched contact', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  const firstCard = page.getByLabel('Lista de conversas').locator('.conversation-card').first();
  const contactName = (await firstCard.locator('strong').innerText()).trim();
  await page.getByRole('link', { name: 'Métricas' }).click();

  await page.getByLabel('Buscar no painel').fill(contactName);
  await page.getByLabel('Buscar no painel').press('Enter');

  await expect(
    page.locator('.page-title-row').getByRole('heading', { name: 'Conversas' }),
  ).toBeVisible();
  const visibleCards = page.getByLabel('Lista de conversas').locator('.conversation-card');
  await expect(visibleCards).toHaveCount(1);
  await expect(visibleCards.first()).toContainText(contactName);
});

test('notification bell opens the pending work on Hoje', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Métricas' }).click();

  await page.getByRole('button', { name: /notificações pendentes/ }).click();

  await expect(page.getByRole('region', { name: 'Hoje' })).toBeVisible();
  await expect(page.getByLabel('Pendências de hoje')).toBeVisible();
});

test('account menu exposes settings and signs out through the auth endpoint', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  let signOutCalls = 0;
  let signOutMethod = '';
  await page.route('**/api/auth/sign-out', async (route) => {
    signOutCalls += 1;
    signOutMethod = route.request().method();
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });

  await page.getByRole('button', { name: 'Abrir menu da conta' }).click();
  await expect(page.getByRole('menuitem', { name: 'Abrir configurações' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Sair da conta' }).click();

  await expect.poll(() => signOutCalls).toBe(1);
  expect(signOutMethod).toBe('POST');
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible();
});

test('account menu stays reachable and touch-sized at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  const accountButton = page.getByRole('button', { name: 'Abrir menu da conta' });
  await expect(accountButton).toBeVisible();
  await expectTouchTarget(accountButton);
  await accountButton.click();

  const settings = page.getByRole('menuitem', { name: 'Abrir configurações' });
  const signOut = page.getByRole('menuitem', { name: 'Sair da conta' });
  await expect(settings).toBeVisible();
  await expect(signOut).toBeVisible();
  await expectTouchTarget(settings);
  await expectTouchTarget(signOut);
  await expectNoGlobalOverflow(page);
});

for (const width of [320, 360, 390, 430]) {
  test(`Hoje stays operable at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    await expect(page.getByTestId('pending-card')).toHaveCount(4);
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();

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

  await page.getByTestId('pending-card').filter({ hasText: 'Orçamentos aguardando valor' }).click();

  await expect(
    page.locator('.page-title-row').getByRole('heading', { name: 'Conversas' }),
  ).toBeVisible();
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
  await page.getByRole('link', { name: 'Conversas' }).click();

  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: 'Métrica Cliente 3' })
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
    .getByRole('button', { name: 'Conversas' })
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
  await page.getByRole('button', { name: 'Ver contexto comercial' }).click();
  await expect(page.getByLabel('Contexto comercial')).toContainText(contactName);
  await page.getByRole('button', { name: 'Voltar para conversa' }).click();
  await expect(page.getByLabel('Conversa aberta')).toContainText(contactName);

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

test('opening a conversation starts at the latest message and polling does not hijack manual scroll', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let detailRequestCount = 0;
  await page.route('**/api/conversations/*', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !/^\/api\/conversations\/[^/]+$/.test(url.pathname)) {
      await route.continue();
      return;
    }
    detailRequestCount += 1;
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

  await signIn(page);
  await page
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('button', { name: 'Conversas' })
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
  const requestCountBeforePoll = detailRequestCount;
  await expect
    .poll(() => detailRequestCount, { timeout: 7_000 })
    .toBeGreaterThan(requestCountBeforePoll);
  expect(await history.evaluate((element) => element.scrollTop)).toBeLessThan(4);
});

test('conversation detail polling keeps only one request in flight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Conversas' }).click();

  let releaseFirst!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  let requestCount = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  await page.route('**/api/conversations/*', async (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !/^\/api\/conversations\/[^/]+$/.test(url.pathname)) {
      await route.continue();
      return;
    }
    requestCount += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    if (requestCount === 1) {
      firstStarted();
      await release;
    }
    await route.continue();
    inFlight -= 1;
  });

  await page.getByLabel('Lista de conversas').locator('.conversation-card').nth(1).click();
  await started;
  await page.waitForTimeout(3_250);
  expect(maxInFlight).toBe(1);
  releaseFirst();
});

test('metrics polling keeps only one request in flight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  let releaseFirst!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  let requestCount = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  await page.route('**/api/metrics**', async (route) => {
    requestCount += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    if (requestCount === 1) {
      firstStarted();
      await release;
    }
    await route.continue();
    inFlight -= 1;
  });

  await page.getByRole('link', { name: 'Métricas' }).click();
  await started;
  await page.waitForTimeout(3_250);
  expect(maxInFlight).toBe(1);
  releaseFirst();
});

test('settings polling keeps only one settings request in flight', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  let releaseFirst!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  let firstStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  let requestCount = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  await page.route('**/api/settings', async (route) => {
    requestCount += 1;
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    if (requestCount === 1) {
      firstStarted();
      await release;
    }
    await route.continue();
    inFlight -= 1;
  });

  await page.getByRole('link', { name: 'Configurações' }).click();
  await started;
  await page.waitForTimeout(3_250);
  expect(maxInFlight).toBe(1);
  releaseFirst();
});

test('an old collection poll cannot overwrite the state refreshed after takeover', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Conversas' }).click();
  await page
    .getByLabel('Filtros de conversas')
    .getByRole('button', { name: 'IA', exact: true })
    .click();
  const target = page.getByLabel('Lista de conversas').locator('.conversation-card').first();
  const contactName = (await target.locator('strong').innerText()).trim();
  await target.click();
  await expect(page.getByRole('button', { name: 'Assumir conversa' })).toBeVisible();
  await page.getByLabel('Filtros de conversas').getByRole('button', { name: 'Todos' }).click();

  let releaseOld!: () => void;
  const release = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  let oldCaptured!: () => void;
  const captured = new Promise<void>((resolve) => {
    oldCaptured = resolve;
  });
  let oldDelivered!: () => void;
  const delivered = new Promise<void>((resolve) => {
    oldDelivered = resolve;
  });
  let held = false;
  await page.route('**/api/conversations', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    if (!held) {
      held = true;
      const response = await route.fetch();
      const body = await response.body();
      oldCaptured();
      await release;
      await route.fulfill({ response, body });
      oldDelivered();
      return;
    }
    await route.continue();
  });

  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await captured;
  await page.getByRole('button', { name: 'Assumir conversa' }).click();
  const targetAfterTakeover = page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: contactName });
  await expect(targetAfterTakeover).toContainText('Humano');

  releaseOld();
  await delivered;
  await expect(targetAfterTakeover).toContainText('Humano');
});

test('Oportunidades and Clientes expose the approved commercial history without reusing old value', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);

  await page.getByRole('link', { name: 'Oportunidades' }).click();
  await expect(page.getByRole('heading', { name: 'Oportunidades' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Board de oportunidades' })).toBeVisible();
  await expect(page.getByText('Métrica Cliente 1', { exact: true })).toBeVisible();
  const wonCard = page.getByTestId('opportunity-card').filter({ hasText: 'Métrica Cliente 1' });
  await expect(wonCard).toContainText('Ganha');
  await expect(wonCard).toContainText(/R\$\s*1\.200,00/);
  await expect(page.getByRole('button', { name: 'Marcar como perdida' }).first()).toBeVisible();

  await page.getByRole('link', { name: 'Clientes' }).click();
  await expect(page.getByRole('heading', { name: 'Clientes' })).toBeVisible();
  const client = page.getByTestId('client-card').filter({ hasText: 'Métrica Cliente 1' });
  await expect(client).toBeVisible();
  await client.click();
  await expect(page.getByRole('region', { name: 'Histórico do cliente' })).toContainText('Ganha');
  await expect(page.getByRole('region', { name: 'Histórico do cliente' })).toContainText(
    /R\$\s*1\.200,00/,
  );
  await expect(page.getByLabel('Nova necessidade comercial')).toBeVisible();
});

test('Oportunidades stays actionable by touch at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  await page
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('button', { name: 'Oportunidades' })
    .click();

  const board = page.getByRole('region', { name: 'Board de oportunidades' });
  await expect(board).toBeVisible();
  await expect(page.getByTestId('opportunity-card').first()).toBeVisible();

  const filterButtons = page.getByLabel('Filtros de oportunidades').getByRole('button');
  for (const button of await filterButtons.all()) {
    const box = await button.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }

  const lost = page.getByRole('button', { name: 'Marcar como perdida' }).first();
  const lostBox = await lost.boundingBox();
  expect(lostBox).not.toBeNull();
  expect(lostBox!.height).toBeGreaterThanOrEqual(44);
  await lost.click();

  const form = page.locator('form.lost-form');
  await expect(form).toBeVisible();
  for (const control of [
    form.getByRole('combobox', { name: 'Motivo' }),
    form.getByRole('textbox', { name: 'Observação opcional' }),
    form.getByRole('button', { name: 'Confirmar perda' }),
    form.getByRole('button', { name: 'Cancelar' }),
  ]) {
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

test('Clientes stays actionable by touch at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 812 });
  await signIn(page);

  const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile' });
  await mobileNavigation.getByRole('button', { name: 'Mais' }).click();
  await page
    .getByRole('dialog', { name: 'Mais opções' })
    .getByRole('button', { name: 'Clientes' })
    .click();

  const search = page.getByLabel('Buscar clientes');
  const searchBox = await search.boundingBox();
  expect(searchBox).not.toBeNull();
  expect(searchBox!.height).toBeGreaterThanOrEqual(44);

  const client = page.getByTestId('client-card').first();
  await expect(client).toBeVisible();
  const clientBox = await client.boundingBox();
  expect(clientBox).not.toBeNull();
  expect(clientBox!.height).toBeGreaterThanOrEqual(44);
  await client.click();

  const history = page.getByRole('region', { name: 'Histórico do cliente' });
  await expect(history).toBeVisible();
  const need = page.getByLabel('Nova necessidade comercial');
  const create = page.getByRole('button', { name: 'Criar oportunidade' });
  for (const control of [need, create]) {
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
    'Hoje',
    'Conversas',
    'Oportunidades',
    'Mais',
  ]);

  await mobileNavigation.getByRole('button', { name: 'Mais' }).click();
  const more = page.getByRole('dialog', { name: 'Mais opções' });
  await expect(more).toBeVisible();
  await expect(more.getByRole('button')).toHaveText([
    'Clientes',
    'Métricas',
    'Configurações',
    'Fechar',
  ]);
  await more.getByRole('button', { name: 'Fechar' }).click();

  await mobileNavigation.getByRole('button', { name: 'Conversas' }).click();
  await expect(
    page.locator('.page-title-row').getByRole('heading', { name: 'Conversas' }),
  ).toBeVisible();
  await expect(page.getByLabel('Lista de conversas')).toBeVisible();
  await page.getByLabel('Lista de conversas').locator('.conversation-card').first().click();
  await expect(page.getByLabel('Conversa aberta')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver contexto comercial' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver contexto comercial' }).click();
  await expect(page.getByLabel('Contexto comercial')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Voltar para conversa' })).toBeVisible();

  const hasHorizontalOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(hasHorizontalOverflow).toBe(false);
});

for (const width of [320, 360, 390, 430]) {
  test(`all six panel areas avoid global overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);

    const mobileNavigation = page.getByRole('navigation', { name: 'Navegação mobile' });
    for (const button of await mobileNavigation.getByRole('button').all()) {
      await expectTouchTarget(button);
    }

    await expect(page.getByRole('region', { name: 'Hoje' })).toBeVisible();
    await expectNoGlobalOverflow(page);

    await mobileNavigation.getByRole('button', { name: 'Conversas' }).click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();
    await expectNoGlobalOverflow(page);

    await mobileNavigation.getByRole('button', { name: 'Oportunidades' }).click();
    await expect(page.getByRole('region', { name: 'Board de oportunidades' })).toBeVisible();
    await expectNoGlobalOverflow(page);

    for (const destination of ['Clientes', 'Métricas', 'Configurações'] as const) {
      await mobileNavigation.getByRole('button', { name: 'Mais' }).click();
      await page
        .getByRole('dialog', { name: 'Mais opções' })
        .getByRole('button', { name: destination })
        .click();

      if (destination === 'Clientes') {
        await expect(page.getByLabel('Buscar clientes')).toBeVisible();
      } else if (destination === 'Métricas') {
        await expect(page.getByLabel('Período das métricas')).toBeVisible();
      } else {
        await expect(page.getByLabel('Tema do painel')).toBeVisible();
      }
      await expectNoGlobalOverflow(page);
    }
  });
}

test('a failed refresh keeps already loaded Today data visible', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  const pendingCards = page.getByTestId('pending-card');
  await expect(pendingCards).toHaveCount(4);
  const firstCardCountBeforeRefresh = await pendingCards.first().locator('strong').innerText();

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' });
  });

  await expect(page.getByRole('region', { name: 'Hoje' }).getByRole('alert')).toHaveText(
    'Sem conexão com a API. Os dados exibidos podem estar desatualizados.',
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
  await expect(page.getByRole('region', { name: 'Hoje' }).getByRole('alert')).toHaveText(
    'Sem conexão com a API. Os dados exibidos podem estar desatualizados.',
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
  await page.getByRole('link', { name: 'Conversas' }).click();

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

  await page.waitForTimeout(3_300);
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

  await expect(page.getByRole('region', { name: 'Hoje' }).getByRole('alert')).toHaveText(
    'Sem conexão com a API. Os dados exibidos podem estar desatualizados.',
    {
      timeout: 7_000,
    },
  );
  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();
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

  await page.getByRole('link', { name: 'Métricas' }).click();
  await intercepted;

  await page.route('**/api/action-center', async (route) => {
    await route.fulfill({
      status: 401,
      contentType: 'application/json',
      body: '{"error":"session_expired"}',
    });
  });
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toBeVisible({
    timeout: 7_000,
  });
  await page.unroute('**/api/action-center');

  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();

  releaseOldMetrics();
  await page.waitForTimeout(400);

  await expect(page.getByRole('heading', { name: 'Painel ADM' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Entrar no painel' })).toHaveCount(0);
  await expect(page.getByText('Sua sessão expirou. Entre novamente.')).toHaveCount(0);
});
