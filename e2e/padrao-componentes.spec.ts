import { expect, test, type Page } from '@playwright/test';
import { openProfile } from './helpers/painel.js';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires the disposable PostgreSQL and the API fixture');

const apiBaseUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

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
    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
  });
  await page.goto(hash);
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openPendencies(page: Page) {
  const tab = page.getByRole('button', { name: 'Pendências', exact: true });
  if ((await tab.count()) === 0) {
    await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
  }
  await tab.click();
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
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

type BoardContact = { contactId: string; name: string };

/** Um contato real do quadro, para o comprovante aparecer no card certo. */
async function firstBoardContact(page: Page): Promise<BoardContact> {
  const board = (await page.evaluate(async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/crm/board', { credentials: 'include' });
    return response.json();
  }, apiBaseUrl)) as { columns: Array<{ items: BoardContact[] }> };
  const contact = board.columns.flatMap((column) => column.items)[0];
  expect(contact).toBeDefined();
  return contact!;
}

async function mockPaymentCard(page: Page, receiptReceivedAt: string, contact: BoardContact) {
  await page.route('**/api/crm/payment-cards', (route) =>
    route.fulfill({
      json: {
        canDecide: true,
        defaultText: 'Não conseguimos identificar seu pagamento. Pode confirmar?',
        items: [
          {
            id: 'payment-card-e2e',
            conversationId: 'conversation-payment-card-e2e',
            contactId: contact.contactId,
            contactName: contact.name,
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

function receiptFor(page: Page, contact: BoardContact) {
  return page.locator(`[aria-label="Comprovante de ${contact.name}"]`);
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

  const empty = page
    .getByRole('region', { name: 'Assinatura', exact: true })
    .getByTestId('ui-empty-state');
  await expect(empty).toContainText('A assinatura ainda não está disponível nesta conta.');
  await expect(empty.locator('.ui-state-icon svg')).toHaveCount(1);
  await expect(empty.locator('.ui-state-icon')).not.toHaveText('·');
});

test('"Confirmar pagamento" tem o mesmo botão no CRM e em Pendências', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockActionCenter(page, { payments: 1 });
  await signIn(page);
  const contact = await firstBoardContact(page);
  await mockPaymentCard(page, new Date().toISOString(), contact);

  await openCrm(page);
  const crmButton = receiptFor(page, contact).getByRole('button', {
    name: 'Confirmar pagamento',
    exact: true,
  });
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
    .getByRole('button', { name: /^Confirmar pagamento/ });
  await expect(pendencyButton).toBeVisible();
  const pendencyLook = await pendencyButton.evaluate((element) => ({
    variant: element.getAttribute('data-variant'),
    isUiButton: element.classList.contains('ui-button'),
    background: window.getComputedStyle(element).backgroundColor,
  }));

  expect(crmLook).toEqual(pendencyLook);
  expect(crmLook.variant).toBe('success');
  expect(crmLook.isUiButton).toBe(true);
});

test('a data do comprovante e do card do CRM usa o formato único do painel', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  const contact = await firstBoardContact(page);
  await mockPaymentCard(page, new Date(Date.now() - 90 * 60_000).toISOString(), contact);

  await openCrm(page);
  const receipt = receiptFor(page, contact);
  await expect(receipt).toBeVisible();
  const card = page.locator('.crm-card').filter({ has: receipt });
  // O card com o comprovante usa o mesmo formato curto do rodapé: hora de hoje,
  // "Ontem" ou dia/mês. Nenhum texto para o dono mostra segundos nem o ano.
  await expect(card.locator('.crm-card-pending-time')).toHaveText(
    /^(\d{2}:\d{2}|Ontem|\d{2}\/\d{2})$/,
  );
  await expect(card.locator('.crm-card-meta .tnum')).toHaveText(
    /^(Sem atividade|\d{2}:\d{2}|Ontem|\d{2}\/\d{2})$/,
  );
  const cardTimes = await page.locator('.crm-card-meta .tnum').allTextContents();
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
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  const error = page.getByTestId('ui-error-state');
  await expect(error).toBeVisible();
  await expect(error).toContainText('Não foi possível carregar as pendências');
  await expect(page.locator('.today-inline-error')).toHaveCount(0);

  fail = false;
  await error.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(page.getByTestId('today-queue-item').first()).toBeVisible();
  await expect(page.getByTestId('ui-error-state')).toHaveCount(0);
  await page.unroute('**/api/action-center');
});

test('o tempo decorrido usa um único formato em toda a lista', async ({ page }) => {
  await mockActionCenter(page, { quoteCreatedMinutesAgo: [0, 45, 125] });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#pendencias');
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  const times = page.locator('.pend-card-age');
  // O agrupamento por idade põe os mais antigos primeiro; o formato é o mesmo
  // em todos: "agora", "45 min" e "2 h 5 min".
  await expect(times).toHaveText([/^2 h \d+ min$/, '45 min', 'agora']);
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).not.toContainText(
    /\d+h\d{2}/,
  );
  await page.unroute('**/api/action-center');
});

test('o simulador explica o rascunho salvo uma vez só', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await page.getByRole('link', { name: /^(Meu )?Assistente$/ }).click();
  await page.getByRole('button', { name: 'Etapa 2: Testar', exact: true }).click();
  const simulator = page.locator('.assistant-simulator');
  await expect(simulator.getByRole('heading', { name: 'Teste com IA', exact: true })).toBeVisible();

  // O design trocou o aviso de consumo pela legenda única que diz qual versão
  // o teste usa. Só um texto pode explicar o rascunho salvo.
  await expect(simulator.locator('.asst-sim-live')).toContainText('IA · rascunho salvo');
  await expect(simulator.getByText(/Teste usa o rascunho salvo/)).toHaveCount(1);
  await expect(simulator).not.toContainText('Suas edições salvam sozinhas');
  await expect(simulator).not.toContainText('Cada envio consulta a IA e consome créditos.');
});

test('a dica do CRM no celular fala das abas, não de deslizar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await openCrm(page);

  await expect(
    page.getByRole('region', { name: 'Quadro de contatos por Etapa', exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Etapas do funil', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.crm-board-note')).toContainText(
    'Só Confirmar pagamento leva um contato para Comprou',
  );
  await expect(page.locator('.crm-board-note')).not.toContainText('Deslize para o lado');
});
