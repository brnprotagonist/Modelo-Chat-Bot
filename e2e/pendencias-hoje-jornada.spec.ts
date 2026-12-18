import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenant = '60606060-6060-4060-8060-606060606060';
const apiBaseUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

type Seeded = { conversation: string; contact: string; name: string; pendency: string };

/** Pendência de conhecimento aberta: o dono precisa ver o motivo, não o código. */
async function seedKnowledgeGap(pool: Pool): Promise<Seeded> {
  const suffix = randomUUID().slice(0, 6);
  const seeded = {
    conversation: randomUUID(),
    contact: randomUUID(),
    pendency: randomUUID(),
    name: `Cliente Dúvida ${suffix}`,
  };
  await pool.query(
    'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES($1,$2,$3,$4,$5)',
    [seeded.contact, tenant, `fixture-duvida-${suffix}`, seeded.name, 'Em atendimento'],
  );
  await pool.query(
    `INSERT INTO conversations(id,tenant_id,contact_id,control_state,control_updated_at)
     VALUES($1,$2,$3,'HUMAN_ACTIVE', now() - interval '6 minutes')`,
    [seeded.conversation, tenant, seeded.contact],
  );
  await pool.query(
    `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
     VALUES($1,$2,$3,'INBOUND','text','Vocês atendem em Bertioga?', now() - interval '7 minutes')`,
    [tenant, seeded.conversation, `wamid.duvida.${seeded.conversation}`],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       id, tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1,$2,'CRITICAL_BLOCK',$3,'CONVERSATION',$4,$4,'ASSUMIR_CHAT','KNOWLEDGE_GAP',
               now() - interval '6 minutes')`,
    [seeded.pendency, tenant, `duvida-${seeded.conversation}`, seeded.conversation],
  );
  return seeded;
}

async function cleanup(pool: Pool, seeded: Seeded) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND id=$2', [
    tenant,
    seeded.pendency,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, seeded.contact]);
}

async function signIn(page: Page, hash = '/') {
  // Uma Pendência de humano abre o aviso de cliente esperando: fecha para ver as telas.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
  });
  await page.goto(hash);
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

function metric(page: Page, key: string) {
  return page.locator(`[data-testid="today-metric"][data-metric="${key}"] .today-metric-value`);
}

type ActionCenterCounts = {
  quotesAwaitingValue: { count: number };
  paymentsAwaitingVerification: { count: number };
  humanAttention: { count: number };
};

async function actionCenterCount(page: Page): Promise<number> {
  const response = await page.request.get('http://localhost:3001/api/action-center');
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as ActionCenterCounts;
  return (
    body.quotesAwaitingValue.count +
    body.paymentsAwaitingVerification.count +
    body.humanAttention.count
  );
}

test('Hoje abre no dia e o número de conversas é o da API do mesmo período', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#hoje');
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(
    page.getByLabel('Período').getByRole('button', { name: 'Hoje', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');

  const response = await page.request.get('http://localhost:3001/api/today?period=hoje');
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { conversations: number };
  await expect(metric(page, 'conversas')).toHaveText(String(body.conversations));
});

test('a resposta da IA de 44 s aparece em segundos e não inventa resposta humana', async ({
  page,
}) => {
  await page.route('**/api/today?*', (route) =>
    route.fulfill({
      json: {
        conversations: 1,
        sales: 0,
        conversionRate: 0,
        aiResponseSeconds: 44.37,
        humanResponseSeconds: null,
        openPendencies: 0,
      },
    }),
  );
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#hoje');
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  await expect(metric(page, 'conversas')).toHaveText('1');
  await expect(metric(page, 'tempo')).toContainText('44 s');
  await expect(page.locator('[data-testid="today-metric"][data-metric="tempo"]')).toContainText(
    'Você: Sem dado',
  );
  await page.unroute('**/api/today?*');
});

test('pendência mostra motivo em português e todos os contadores batem', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedKnowledgeGap(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, '/#hoje');
    await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
      'aria-busy',
      'false',
    );

    const count = await actionCenterCount(page);
    expect(count).toBeGreaterThan(0);

    // Hoje e menu lateral (o selo é um `aria-hidden` com o número no CSS).
    await expect(metric(page, 'pendencias')).toHaveText(String(count));
    const menuBadge = page.getByTestId('nav-pendency-count');
    await expect(menuBadge).toHaveAttribute('data-badge', String(count));
    expect(
      await menuBadge.evaluate((element) => getComputedStyle(element, '::before').content),
    ).toBe(`"${count}"`);

    // Atendimento: subtítulo e aba Pendências.
    await page.getByRole('link', { name: 'Atendimento', exact: true }).click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();
    await expect(
      page.getByText(`${count} ${count === 1 ? 'pendência aberta' : 'pendências abertas'}`),
    ).toBeVisible();
    await expect(page.getByTestId('pendencies-tab-count')).toHaveText(String(count));

    await page.getByRole('button', { name: 'Pendências', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
      'aria-busy',
      'false',
    );
    await expect(
      page.getByText(
        `Você tem ${count} ${count === 1 ? 'cliente esperando' : 'clientes esperando'}.`,
      ),
    ).toBeVisible();
    await expect(
      page
        .getByTestId('today-queue-item')
        .filter({ hasText: seeded.name })
        .getByText('Dúvida que a IA não soube responder'),
    ).toBeVisible();
    await expect(page.locator('body')).not.toContainText('KNOWLEDGE_GAP');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

const emptyCards = {
  canDecide: true,
  defaultText: 'Não conseguimos identificar seu pagamento. Pode confirmar?',
};

type BoardContact = { contactId: string; name: string };

/** Um contato real do quadro: o comprovante só aparece no card que combina. */
async function firstBoardContact(page: Page): Promise<BoardContact> {
  const board = (await page.evaluate(async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/crm/board', { credentials: 'include' });
    return response.json();
  }, apiBaseUrl)) as { columns: Array<{ items: BoardContact[] }> };
  const contact = board.columns.flatMap((column) => column.items)[0];
  expect(contact).toBeDefined();
  return contact!;
}

function paymentReceipt(contact: BoardContact) {
  return {
    id: 'payment-card-jornada',
    conversationId: 'conversation-payment-card-jornada',
    contactId: contact.contactId,
    contactName: contact.name,
    whatsappUserId: '5511922224444',
    contactStage: 'Comprovante enviado',
    quoteAmountCents: 180000,
    expectedAmountCents: 180000,
    receiptReceivedAt: new Date().toISOString(),
  };
}

function receiptFor(page: Page, contact: BoardContact) {
  return page.locator(`[aria-label="Comprovante de ${contact.name}"]`);
}

async function openCrm(page: Page) {
  await page.getByRole('link', { name: 'CRM', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible();
}

test('Confirmar pagamento recarrega a lista, o card sai e a decisão aparece', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  const contact = await firstBoardContact(page);
  let reads = 0;
  await page.route('**/api/crm/payment-cards', (route) => {
    reads += 1;
    route.fulfill({
      json: { ...emptyCards, items: reads === 1 ? [paymentReceipt(contact)] : [] },
    });
  });
  await page.route('**/api/payment-verifications/*/decision', (route) =>
    route.fulfill({ json: {} }),
  );
  await openCrm(page);

  const card = receiptFor(page, contact);
  await expect(card).toBeVisible({ timeout: 10_000 });
  await card.getByRole('button', { name: 'Confirmar pagamento', exact: true }).click();

  await expect(
    page.getByText('Pagamento confirmado. O contato foi para Comprou.', { exact: true }),
  ).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(reads).toBeGreaterThanOrEqual(2);
});

test('quando a decisão falha, o card continua e o erro aparece', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  const contact = await firstBoardContact(page);
  await page.route('**/api/crm/payment-cards', (route) =>
    route.fulfill({ json: { ...emptyCards, items: [paymentReceipt(contact)] } }),
  );
  await page.route('**/api/payment-verifications/*/decision', (route) =>
    route.fulfill({ status: 500, json: { error: 'test' } }),
  );
  await openCrm(page);

  const card = receiptFor(page, contact);
  await expect(card).toBeVisible({ timeout: 10_000 });
  await card.getByRole('button', { name: 'Confirmar pagamento', exact: true }).click();

  await expect(
    page.getByText('Não foi possível concluir a decisão. Recarregue antes de tentar novamente.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(card).toBeVisible();
});
