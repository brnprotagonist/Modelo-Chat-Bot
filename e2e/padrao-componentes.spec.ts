import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires the disposable PostgreSQL and the API fixture');

type ActionCenterMock = {
  quotes?: number;
  payments?: number;
  paymentReceivedMinutesAgo?: number;
  quoteCreatedMinutesAgo?: number[];
};

const emptyActionCenter = {
  quotesAwaitingValue: { count: 0, items: [] },
  paymentsAwaitingVerification: { count: 0, items: [] },
  humanAttention: { count: 0, items: [] },
  hotLeadsWithoutNextStep: { count: 0, items: [] },
  confirmedValueCents: 0,
};

async function signIn(page: Page, hash = '/') {
  // A Pendência do seed abre o aviso de cliente esperando; esta spec olha as telas.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Resolver depois' }).click();
  });
  await page.goto(hash);
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openPendencies(page: Page) {
  const tab = page.getByRole('button', { name: 'Pendências', exact: true });
  if ((await tab.count()) === 0) {
    await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  }
  await tab.click();
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );
}

async function openCrm(page: Page) {
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
}

/** Resposta de /api/action-center montada pelo teste, com tempos relativos a agora. */
function actionCenterBody(mock: ActionCenterMock) {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000 - 20_000).toISOString();
  const quotes = (mock.quoteCreatedMinutesAgo ?? []).map((minutes, index) => ({
    id: `quote-${index}`,
    conversationId: `conversation-quote-${index}`,
    contact: { name: `Cliente Orçamento ${index}`, whatsappUserId: `55119000000${index}` },
    scope: { facts: [{ key: 'servico', value: 'Sofá 3 lugares' }] },
    createdAt: minutesAgo(minutes),
  }));
  const payments =
    mock.payments && mock.payments > 0
      ? Array.from({ length: mock.payments }, (_, index) => ({
          id: `payment-${index}`,
          conversationId: `conversation-payment-${index}`,
          contact: { name: 'Cliente Compra', whatsappUserId: `55119111111${index}` },
          quoteAmountCents: 250000,
          expectedAmountCents: 250000,
          receiptReceivedAt: minutesAgo(mock.paymentReceivedMinutesAgo ?? 30),
        }))
      : [];
  return {
    ...emptyActionCenter,
    quotesAwaitingValue: { count: quotes.length, items: quotes },
    paymentsAwaitingVerification: { count: payments.length, items: payments },
  };
}

async function mockActionCenter(page: Page, mock: ActionCenterMock) {
  await page.route('**/api/action-center', (route) =>
    route.fulfill({ json: actionCenterBody(mock) }),
  );
}

async function mockPaymentCard(page: Page, receiptReceivedAt: string) {
  await page.route('**/api/crm/payment-cards', (route) =>
    route.fulfill({
      json: {
        canDecide: true,
        defaultText: 'Não conseguimos identificar seu pagamento. Pode confirmar?',
        items: [
          {
            id: 'payment-card-e2e',
            conversationId: 'conversation-payment-card-e2e',
            contactName: 'Cliente Comprovante',
            whatsappUserId: '5511922223333',
            contactStage: 'Comprovante enviado',
            quoteAmountCents: 180000,
            expectedAmountCents: 180000,
            receiptReceivedAt,
          },
        ],
      },
    }),
  );
}

async function openProfile(page: Page) {
  await page.getByRole('button', { name: 'Perfil da empresa', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Perfil da empresa', exact: true })).toBeVisible();
}

test('o estado vazio mostra um ícone de verdade no lugar de um ponto', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openProfile(page);
  await page.getByRole('tab', { name: 'Assinatura', exact: true }).click();
  await expect(page.getByRole('tab', { name: 'Assinatura', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  const empty = page.getByRole('region', { name: 'Assinatura' }).getByTestId('ui-empty-state');
  await expect(empty).toContainText('A assinatura ainda não está disponível nesta conta.');
  await expect(empty.locator('.ui-state-icon svg')).toHaveCount(1);
  await expect(empty.locator('.ui-state-icon')).not.toHaveText('·');
});

test('"Confirmar pagamento" tem o mesmo botão no CRM e em Pendências', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockPaymentCard(page, new Date().toISOString());
  await mockActionCenter(page, { payments: 1 });
  await signIn(page);

  await openCrm(page);
  const crmButton = page
    .locator('[aria-label="Comprovante de Cliente Comprovante"]')
    .getByRole('button', { name: 'Confirmar pagamento', exact: true });
  await expect(crmButton).toBeVisible();
  const crmLook = await crmButton.evaluate((element) => ({
    variant: element.getAttribute('data-variant'),
    isUiButton: element.classList.contains('ui-button'),
    background: window.getComputedStyle(element).backgroundColor,
  }));

  await openPendencies(page);
  const pendencyButton = page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Pagamento para confirmar' })
    .getByRole('button', { name: /Confirmar pagamento/ });
  await expect(pendencyButton).toBeVisible();
  const pendencyLook = await pendencyButton.evaluate((element) => ({
    variant: element.getAttribute('data-variant'),
    isUiButton: element.classList.contains('ui-button'),
    background: window.getComputedStyle(element).backgroundColor,
  }));

  expect(crmLook).toEqual(pendencyLook);
  expect(crmLook.variant).toBe('primary');
  expect(crmLook.isUiButton).toBe(true);
});

test('a data do comprovante e do card do CRM usa o formato único do painel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockPaymentCard(page, new Date(Date.now() - 90 * 60_000).toISOString());
  await signIn(page);

  await openCrm(page);
  const receipt = page.locator('[aria-label="Comprovante de Cliente Comprovante"]');
  const received = receipt.getByText(/Recebido em/);
  await expect(received).toHaveText(/^Recebido em \d{2}\/\d{2} às \d{2}:\d{2}$/);
  await expect(receipt).toContainText('Valor previsto');
  await expect(receipt).not.toContainText(/\d{2}:\d{2}:\d{2}/);

  const cardTime = page.locator('.crm-card-footer > span').first();
  await expect(cardTime).toBeVisible();
  await expect(cardTime).toHaveText(/(Sem atividade|\d{2}\/\d{2} às \d{2}:\d{2})$/);
  const cardTimes = await page.locator('.crm-card-footer > span').allTextContents();
  expect(cardTimes.length).toBeGreaterThan(0);
  for (const text of cardTimes) {
    expect(text).not.toMatch(/\d{2}\/\d{2}\/\d{4}/);
    expect(text).not.toMatch(/\d{2}:\d{2}:\d{2}/);
  }
});

test('o erro das Pendências usa o bloco padrão do painel e recupera no clique', async ({
  page,
}) => {
  let fail = true;
  await page.route('**/api/action-center', async (route) => {
    if (!fail) {
      await route.continue();
      return;
    }
    await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"test"}' });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#pendencias');
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  const error = page.getByTestId('ui-error-state');
  await expect(error).toBeVisible();
  await expect(error).toContainText('Não foi possível carregar as pendências');
  await expect(page.locator('.today-inline-error')).toHaveCount(0);

  fail = false;
  await error.getByRole('button', { name: 'Tentar de novo' }).click();
  await expect(page.getByTestId('today-queue-item').first()).toBeVisible();
  await expect(page.getByTestId('ui-error-state')).toHaveCount(0);
  await page.unroute('**/api/action-center');
});

test('o tempo decorrido usa um único formato em toda a lista', async ({ page }) => {
  await mockActionCenter(page, { quoteCreatedMinutesAgo: [0, 45, 125] });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#pendencias');
  await expect(page.getByRole('region', { name: 'Pendências' })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  const times = page.locator('.pend-card-age');
  // O agrupamento por idade põe os mais antigos primeiro; o formato é o mesmo
  // em todos: "agora", "45 min" e "2 h 5 min".
  await expect(times).toHaveText([/^2 h \d+ min$/, '45 min', 'agora']);
  await expect(page.getByRole('region', { name: 'Pendências' })).not.toContainText(/\d+h\d{2}/);
  await page.unroute('**/api/action-center');
});

test('o simulador explica o rascunho salvo uma vez só', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: 'Assistente' }).click();
  const simulator = page.locator('.assistant-simulator');
  await expect(simulator.getByRole('heading', { name: 'Teste com IA' })).toBeVisible();

  await expect(
    simulator.getByText('Cada envio consulta a IA e consome créditos.', { exact: true }),
  ).toHaveCount(1);
  expect(await page.getByText(/O teste usa o rascunho salvo/).count()).toBeLessThanOrEqual(1);
  await expect(simulator).not.toContainText('Suas edições salvam sozinhas');
});

test('a dica do CRM no celular fala das abas, não de deslizar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openCrm(page);

  await expect(page.getByRole('region', { name: 'Quadro de contatos por Etapa' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Etapas do funil' })).toBeVisible();
  await expect(page.getByText('Use as abas para ver as outras Etapas.')).toBeVisible();
  await expect(page.locator('.crm-board-hint')).not.toContainText('Deslize para o lado');
});
