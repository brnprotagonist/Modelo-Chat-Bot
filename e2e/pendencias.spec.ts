import { expect, test, type Page } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

async function signIn(page: Page, hash = '/') {
  await page.goto(hash);
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openPendencies(page: Page) {
  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

test('a aba Pendências abre a lista acionável, fica ativa e não mostra a Hoje', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  const pendenciesTab = page.getByRole('button', { name: 'Pendências', exact: true });
  await expect(pendenciesTab).toHaveAttribute('aria-pressed', 'false');

  await openPendencies(page);

  await expect(page).toHaveURL(/#pendencias$/);
  await expect(page.getByRole('heading', { name: 'Atendimento', exact: true })).toBeVisible();
  await expect(pendenciesTab).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Conversas', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await expect(page.getByRole('region', { name: 'Hoje' })).toHaveCount(0);
  await expect(page.getByTestId('today-metric')).toHaveCount(0);

  const queue = page.getByTestId('today-queue-item');
  await expect(queue).toHaveCount(4);
  await expect(page.locator('[data-testid="today-queue-item"][data-kind="quote"]')).toBeVisible();
  await expect(
    page
      .locator('[data-testid="today-queue-item"][data-kind="payment"]')
      .filter({ hasText: 'Cliente Funil' }),
  ).toHaveCount(2);
  await expectNoHorizontalOverflow(page);

  await page.screenshot({
    path: 'docs/engineering/evidence/pendencias-1440.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('cada pendência abre a conversa e o card que o item aponta', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openPendencies(page);

  await page
    .locator('[data-testid="today-queue-item"][data-kind="quote"]')
    .getByRole('button', { name: /Ver conversa/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Orçamento');
  await expect(page).toHaveURL(/#conversas$/);

  await openPendencies(page);
  await page
    .locator('[data-testid="today-queue-item"][data-kind="payment"]')
    .filter({ hasText: 'Cliente Funil Compra' })
    .getByRole('button', { name: /Ver conversa/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Compra');
});

test('a Hoje não marca Pendências e a fila continua abrindo o card certo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#hoje');
  await expect(page.getByRole('region', { name: 'Hoje' })).toHaveAttribute('aria-busy', 'false');

  await expect(page.getByRole('button', { name: 'Pendências', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveCount(0);
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);

  await page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Orçamento aguardando valor' })
    .getByRole('button', { name: /Definir valor/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Orçamento');
});

test('Pendências é alcançável pela barra inferior a 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await page
    .getByRole('navigation', { name: 'Navegação mobile' })
    .getByRole('link', { name: 'Atendimento', exact: true })
    .click();
  await openPendencies(page);
  const pendenciesTab = page.getByRole('button', { name: 'Pendências', exact: true });
  await expect(pendenciesTab).toBeVisible();
  const box = await pendenciesTab.boundingBox();
  expect(box).not.toBeNull();
  // O design pede abas de 40 px no celular (o mesmo alvo de toque do protótipo).
  expect(box!.height).toBeGreaterThanOrEqual(40);

  await expect(page).toHaveURL(/#pendencias$/);
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);
  await expectNoHorizontalOverflow(page);

  await page.screenshot({
    path: 'docs/engineering/evidence/pendencias-390.png',
    fullPage: true,
    animations: 'disabled',
  });
});

test('mostra o esqueleto enquanto as pendências carregam', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/action-center', async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, '/#pendencias');
    await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(page.locator('.today-queue-skeleton')).toBeVisible();
    await expect(page.getByTestId('ui-skeleton').first()).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);
  await page.unroute('**/api/action-center');
});

test('vazio que ensina quando não há pendência aberta', async ({ page }) => {
  await page.route('**/api/action-center', (route) =>
    route.fulfill({
      json: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: { count: 0, items: [] },
        hotLeadsWithoutNextStep: { count: 0, items: [] },
        confirmedValueCents: 0,
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/#pendencias');
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  const empty = page.getByTestId('ui-empty-state');
  await expect(empty).toContainText('Nenhuma pendência');
  await expect(empty).toContainText('precisar de uma decisão sua');
  await expect(empty.getByRole('button', { name: 'Ver conversas' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.unroute('**/api/action-center');
});

test('IA sem crédito no provedor aparece com o motivo e a ação do dono', async ({ page }) => {
  const returned: string[] = [];
  await page.route('**/api/conversations/conversation-budget/return-to-ai', async (route) => {
    returned.push(route.request().method());
    await route.fulfill({ json: { controlState: 'AI_ACTIVE', replyQueued: true } });
  });
  await page.route('**/api/action-center', (route) =>
    route.fulfill({
      json: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: {
          count: 1,
          items: [
            {
              id: 'budget-1',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-budget',
              reasonCode: 'AI_PROVIDER_BUDGET',
              openedAt: new Date().toISOString(),
            },
          ],
        },
        hotLeadsWithoutNextStep: { count: 0, items: [] },
        confirmedValueCents: 0,
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/#pendencias');
  const item = page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'A IA está sem crédito no provedor e parou de responder' });
  await expect(item).toBeVisible();
  await expect(item).toContainText('Responda os clientes pelo WhatsApp até o crédito voltar.');
  await expect(page.getByText('AI_PROVIDER_BUDGET')).toHaveCount(0);
  // O bloqueio da própria IA não cala a conversa, mas o dono encerra o alerta
  // e pede a resposta da IA pela própria linha, sem sair da lista.
  await item.getByRole('button', { name: /Devolver para a IA/ }).click();
  await expect.poll(() => returned).toEqual(['POST']);
  await expect(page).toHaveURL(/#pendencias$/);
  // A IA foi chamada para responder: nenhuma explicação de janela fechada.
  await expect(page.getByText('A última mensagem do cliente tem mais de 24 horas.')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await page.unroute('**/api/action-center');
  await page.unroute('**/api/conversations/conversation-budget/return-to-ai');
});

test('devolver sem resposta explica a janela de 24 horas do WhatsApp', async ({ page }) => {
  await page.route('**/api/conversations/conversation-window/return-to-ai', (route) =>
    route.fulfill({ json: { controlState: 'AI_ACTIVE', replyQueued: false } }),
  );
  await page.route('**/api/action-center', (route) =>
    route.fulfill({
      json: {
        quotesAwaitingValue: { count: 0, items: [] },
        paymentsAwaitingVerification: { count: 0, items: [] },
        humanAttention: {
          count: 1,
          items: [
            {
              id: 'window-1',
              kind: 'CRITICAL_BLOCK',
              conversationId: 'conversation-window',
              reasonCode: 'SALES_DECISION_REJECTED',
              openedAt: new Date().toISOString(),
            },
          ],
        },
        hotLeadsWithoutNextStep: { count: 0, items: [] },
        confirmedValueCents: 0,
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/#pendencias');
  const item = page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'A IA preparou uma resposta que não pôde ser enviada' });
  await expect(item).toBeVisible();

  // Fora da janela a IA não é chamada: o painel explica em vez de prometer
  // resposta, e continua sem caixa de envio livre.
  await item.getByRole('button', { name: /Devolver para a IA/ }).click();
  const notice = page.getByRole('status').filter({
    hasText: 'A última mensagem do cliente tem mais de 24 horas.',
  });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(
    'O WhatsApp só permite responder quando o cliente escrever de novo.',
  );
  await expect(page).toHaveURL(/#pendencias$/);
  await expectNoHorizontalOverflow(page);

  await page.screenshot({
    path: 'docs/engineering/evidence/pendencias-janela-24h-390.png',
    fullPage: true,
    animations: 'disabled',
  });
  await page.unroute('**/api/action-center');
  await page.unroute('**/api/conversations/conversation-window/return-to-ai');
});

test('erro na lista mostra "Tentar de novo" e recupera no clique', async ({ page }) => {
  let fail = true;
  await page.route('**/api/action-center', async (route) => {
    if (fail) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: '{"error":"test"}',
      });
      return;
    }
    await route.continue();
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, '/#pendencias');
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(page.getByText('Não foi possível carregar as pendências')).toBeVisible();
  await expect(page.getByTestId('today-queue-item')).toHaveCount(0);

  fail = false;
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);
  await expect(page.getByText('Não foi possível carregar as pendências')).toHaveCount(0);
  await page.unroute('**/api/action-center');
});
