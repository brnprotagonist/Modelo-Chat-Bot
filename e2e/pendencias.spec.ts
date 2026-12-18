import { expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

type SeededPendency = {
  name: string;
  phone: string;
  contactId: string;
  conversationId: string;
  opportunityId: string;
  quoteRequestId: string;
  paymentVerificationId: string | null;
};

/**
 * Cria a pendência que o teste vai resolver, no tenant semeado, para os botões
 * da aba Pendências exercitarem os endpoints reais sem consumir os cards do
 * Funil que as outras specs usam.
 */
async function seedPendency(
  pool: Pool,
  input: { kind: 'quote' | 'payment'; name: string; amountCents: number },
): Promise<SeededPendency> {
  const suffix = randomUUID().slice(0, 6);
  const phone = `5513988${suffix}`;
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const opportunityId = randomUUID();
  const quoteRequestId = randomUUID();
  const messageId = `wamid.pendencias.${suffix}`;
  const scope = {
    facts: [{ key: 'item', value: 'Sofá 2 lugares' }],
    updates: [],
  };
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      contactId,
      tenantId,
      phone,
      input.name,
      input.kind === 'quote' ? 'Aguardando orçamento' : 'Comprovante enviado',
    ],
  );
  await pool.query(
    `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
     VALUES ($1, $2, $3, 'phone-robinson-e2e', 'HUMAN_ACTIVE')`,
    [conversationId, tenantId, contactId],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body,
       sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', $4, now(), now())`,
    [
      tenantId,
      conversationId,
      messageId,
      input.kind === 'quote'
        ? 'Quero orçamento para reformar o sofá de 2 lugares.'
        : 'Paguei, segue o comprovante.',
    ],
  );
  await pool.query(
    `INSERT INTO opportunities (
       id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary
     ) VALUES ($1, $2, $3, $4, $5, 'QUENTE', '[]'::jsonb, '[]'::jsonb,
       $6, $7, $8, $9::jsonb)`,
    [
      opportunityId,
      tenantId,
      conversationId,
      contactId,
      input.kind === 'quote' ? 'OFFER' : 'PAYMENT_PENDING_VERIFICATION',
      'Pendência da aba Atendimento.',
      input.kind === 'quote' ? 'Enviar o orçamento.' : 'Conferir o pagamento.',
      input.kind === 'quote' ? 'REQUEST_QUOTE' : 'REPLY_ONLY',
      JSON.stringify(
        input.kind === 'quote'
          ? { ...scope, objection: null }
          : { facts: [], updates: [], objection: null },
      ),
    ],
  );
  await pool.query(
    `INSERT INTO quote_requests (
       id, tenant_id, contact_id, conversation_id, opportunity_id,
       source_external_message_id, scope_snapshot, scope_fingerprint, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
    [
      quoteRequestId,
      tenantId,
      contactId,
      conversationId,
      opportunityId,
      messageId,
      JSON.stringify(scope),
      createHash('sha256').update(JSON.stringify(scope)).digest('hex'),
      input.kind === 'quote' ? 'PENDING' : 'SENT',
    ],
  );
  let paymentVerificationId: string | null = null;
  if (input.kind === 'payment') {
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, approved_at, send_state, presented_at, expires_at
       ) VALUES ($1, $2, 1, 'FINAL', $3, 'auth-e2e-owner', now(), 'SENT',
         now(), now() + interval '7 days')`,
      [tenantId, quoteRequestId, input.amountCents],
    );
    paymentVerificationId = randomUUID();
    await pool.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
         quote_version, source_external_message_id, receipt_received_at, updated_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, now(), now())`,
      [
        paymentVerificationId,
        tenantId,
        contactId,
        conversationId,
        opportunityId,
        quoteRequestId,
        messageId,
      ],
    );
  }
  return {
    name: input.name,
    phone,
    contactId,
    conversationId,
    opportunityId,
    quoteRequestId,
    paymentVerificationId,
  };
}

async function cleanupPendency(pool: Pool, seeded: SeededPendency) {
  await pool.query(
    'DELETE FROM payment_verifications WHERE tenant_id = $1 AND conversation_id = $2',
    [tenantId, seeded.conversationId],
  );
  await pool.query('DELETE FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2', [
    tenantId,
    seeded.quoteRequestId,
  ]);
  await pool.query('DELETE FROM quote_requests WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.quoteRequestId,
  ]);
  await pool.query('DELETE FROM opportunities WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.opportunityId,
  ]);
  await pool.query('DELETE FROM messages WHERE tenant_id = $1 AND conversation_id = $2', [
    tenantId,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM conversations WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.contactId,
  ]);
}

type SeededQuestion = {
  name: string;
  phone: string;
  contactId: string;
  conversationId: string;
  pendencyId: string;
};

/**
 * Pendência de pedido de pessoa: o cartão humano "Cliente quer falar com você"
 * com a caixa de resposta do design. O pop-up mostra o mesmo item e a rota de
 * resposta é a de `clientes esperando você`.
 */
async function seedHumanRequest(
  pool: Pool,
  input: { name: string; text: string },
): Promise<SeededQuestion> {
  const suffix = randomUUID().slice(0, 6);
  const phone = `5513987${suffix}`;
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const pendencyId = randomUUID();
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, 'Em atendimento')`,
    [contactId, tenantId, phone, input.name],
  );
  await pool.query(
    `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
     VALUES ($1, $2, $3, 'phone-robinson-e2e', 'AI_ACTIVE')`,
    [conversationId, tenantId, contactId],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body,
       sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', $4, now() - interval '7 minutes',
       now() - interval '7 minutes')`,
    [tenantId, conversationId, `wamid.pendencias.pergunta.${suffix}`, input.text],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       id, tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at, request_text
     ) VALUES ($1, $2, 'HUMAN_REQUEST', $3, 'CONVERSATION', $4, $4, 'ASSUMIR_CHAT',
       'Cliente pediu para falar com uma pessoa', now() - interval '7 minutes', $5)`,
    [pendencyId, tenantId, `pendencias-pergunta-${suffix}`, conversationId, input.text],
  );
  return { name: input.name, phone, contactId, conversationId, pendencyId };
}

async function cleanupQuestion(pool: Pool, seeded: SeededQuestion) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.pendencyId,
  ]);
  await pool.query('DELETE FROM messages WHERE tenant_id = $1 AND conversation_id = $2', [
    tenantId,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM conversations WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.contactId,
  ]);
}

async function contactStage(page: Page, phone: string) {
  const response = await page.request.get(`${apiUrl}/api/crm/contacts?q=${phone}`);
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { items: Array<{ stage: string }> };
  return body.items[0]?.stage;
}

async function signIn(page: Page, hash = '/') {
  await page.goto(hash);
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openPendencies(page: Page) {
  await page.getByRole('button', { name: 'Pendências', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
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
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveCount(0);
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
    .getByRole('button', { name: /^Ver conversa/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Orçamento');
  await expect(page).toHaveURL(/#conversas$/);

  await openPendencies(page);
  await page
    .locator('[data-testid="today-queue-item"][data-kind="payment"]')
    .filter({ hasText: 'Cliente Funil Compra' })
    .getByRole('button', { name: /^Ver conversa/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Compra');
});

test('a Hoje não marca Pendências e a fila continua abrindo o card certo', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, '/#hoje');
  await expect(page.getByRole('region', { name: 'Hoje', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  await expect(page.getByRole('button', { name: 'Pendências', exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);

  await page
    .getByTestId('today-queue-item')
    .filter({ hasText: 'Orçamento aguardando valor' })
    .getByRole('button', { name: /^Definir valor/ })
    .click();
  await expect(page.getByLabel('Conversa aberta')).toContainText('Cliente Funil Orçamento');
});

test('Pendências é alcançável pela barra inferior a 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);

  await page
    .getByRole('navigation', { name: 'Navegação mobile', exact: true })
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
    await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(page.locator('.today-queue-skeleton')).toBeVisible();
    await expect(page.getByTestId('ui-skeleton').first()).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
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
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );

  const empty = page.getByTestId('ui-empty-state');
  await expect(empty).toContainText('Nenhuma pendência');
  await expect(empty).toContainText('precisar de uma decisão sua');
  await expect(empty.getByRole('button', { name: 'Ver conversas', exact: true })).toBeVisible();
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
  await item.getByRole('button', { name: /^Devolver para a IA/ }).click();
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
  await item.getByRole('button', { name: /^Devolver para a IA/ }).click();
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
  await expect(page.getByRole('region', { name: 'Pendências', exact: true })).toHaveAttribute(
    'aria-busy',
    'false',
  );
  await expect(page.getByText('Não foi possível carregar as pendências')).toBeVisible();
  await expect(page.getByTestId('today-queue-item')).toHaveCount(0);

  fail = false;
  await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
  await expect(page.getByTestId('today-queue-item')).toHaveCount(4);
  await expect(page.getByText('Não foi possível carregar as pendências')).toHaveCount(0);
  await page.unroute('**/api/action-center');
});

test('a lista recebe uma pendência nova sem recarregar a página', async ({ page }) => {
  let waiting: { canAnswer: boolean; items: unknown[] } = { canAnswer: true, items: [] };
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
  await page.route('**/api/waiting-customers', (route) => route.fulfill({ json: waiting }));
  // O pop-up abre quando a pendência aparece; fecha para ler a lista atrás.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page, '/#pendencias');
    await expect(page.getByTestId('ui-empty-state')).toContainText('Nenhuma pendência');

    waiting = {
      canAnswer: true,
      items: [
        {
          id: 'pendency-live',
          kind: 'UNANSWERED_QUESTION',
          pendencyId: 'pendency-live',
          conversationId: 'conversation-live',
          contact: { name: 'Cliente Novo', whatsappUserId: '5513999990099' },
          openedAt: new Date().toISOString(),
          reasonCode: 'Pergunta sem resposta',
          quote: null,
          payment: null,
          requestText: 'Vocês atendem no domingo?',
          requestSubject: 'pergunta',
          requestedCondition: null,
          policyLimit: null,
        },
      ],
    };
    // O foco da janela é um dos gatilhos do pop-up; nenhum reload acontece.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    const card = page.getByTestId('today-queue-item').filter({ hasText: 'Cliente Novo' });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Vocês atendem no domingo?');
    await expect(page.getByTestId('ui-empty-state')).toHaveCount(0);
    await expect(page).toHaveURL(/#pendencias$/);
  } finally {
    await page.unroute('**/api/action-center');
    await page.unroute('**/api/waiting-customers');
  }
});

test('Confirmar pagamento na aba Pendências decide uma vez, com o valor do comprovante', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const payment = await seedPendency(pool, {
    kind: 'payment',
    name: 'Cliente Pendência Pagamento',
    amountCents: 145_000,
  });
  const decisions: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/payment-verifications/*/decision', async (route) => {
    decisions.push({ url: route.request().url(), body: route.request().postData() });
    // Só observa: a decisão vai para o backend real e a autorização é dele.
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openPendencies(page);

    const card = page.getByTestId('today-queue-item').filter({ hasText: payment.name });
    await expect(card).toBeVisible();
    await expect(card).toContainText('R$ 1.450,00');
    await card
      .getByRole('button', { name: `Confirmar pagamento · ${payment.name}`, exact: true })
      .click();

    // O card sai da fila: a pendência decidida deixou de existir.
    await expect(card).toHaveCount(0);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]!.url).toContain(
      `/api/payment-verifications/${payment.paymentVerificationId}/decision`,
    );
    expect(JSON.parse(decisions[0]!.body ?? '{}')).toEqual({
      result: 'CONFIRMED',
      amountCents: 145_000,
    });

    // O backend autorizou e gravou a decisão; o contato foi para Comprou.
    const verification = await page.request.get(
      `${apiUrl}/api/payment-verifications/${payment.paymentVerificationId}`,
    );
    expect(verification.ok()).toBe(true);
    const saved = (await verification.json()) as {
      status: string;
      confirmedAmountCents: number | null;
    };
    expect(saved.status).toBe('CONFIRMED');
    expect(saved.confirmedAmountCents).toBe(145_000);
    await expect.poll(() => contactStage(page, payment.phone)).toBe('Comprou');
  } finally {
    await page.unroute('**/api/payment-verifications/*/decision');
    await cleanupPendency(pool, payment);
    await pool.end();
  }
});

test('Enviar orçamento na aba Pendências aprova uma vez, com o valor digitado', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const quote = await seedPendency(pool, {
    kind: 'quote',
    name: 'Cliente Pendência Orçamento',
    amountCents: 175_000,
  });
  const approvals: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/quote-requests/*/approve', async (route) => {
    approvals.push({ url: route.request().url(), body: route.request().postData() });
    // Só observa: a aprovação vai para o backend real e a autorização é dele.
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openPendencies(page);

    const card = page.getByTestId('today-queue-item').filter({ hasText: quote.name });
    await expect(card).toBeVisible();
    await card.getByLabel('Valor', { exact: true }).fill('1.750,00');
    await card
      .getByRole('button', { name: `Enviar orçamento · ${quote.name}`, exact: true })
      .click();

    // O card sai da fila: o orçamento foi enviado e a pendência fechou.
    await expect(card).toHaveCount(0);
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.url).toContain(`/api/quote-requests/${quote.quoteRequestId}/approve`);
    expect(JSON.parse(approvals[0]!.body ?? '{}')).toEqual({
      valueType: 'FINAL',
      amountCents: 175_000,
      conditions: null,
    });

    // O backend autorizou e gravou o orçamento enviado.
    const request = await page.request.get(`${apiUrl}/api/quote-requests/${quote.quoteRequestId}`);
    expect(request.ok()).toBe(true);
    const saved = (await request.json()) as {
      status: string;
      versions: Array<{ amountCents: number; sendState: string }>;
    };
    expect(saved.status).toBe('SENT');
    expect(saved.versions).toEqual([
      expect.objectContaining({ amountCents: 175_000, sendState: 'SENT' }),
    ]);
    await expect.poll(() => contactStage(page, quote.phone)).toBe('Orçamento enviado');
  } finally {
    await page.unroute('**/api/quote-requests/*/approve');
    await cleanupPendency(pool, quote);
    await pool.end();
  }
});

test('Pagamento não identificado na aba Pendências envia uma vez e o item sai', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const payment = await seedPendency(pool, {
    kind: 'payment',
    name: 'Cliente Pendência Não Identificado',
    amountCents: 98_000,
  });
  const settings = await pool.query<{ not_identified_message: string }>(
    'SELECT not_identified_message FROM tenant_payment_settings WHERE tenant_id = $1',
    [tenantId],
  );
  const expectedMessage =
    settings.rows[0]?.not_identified_message ??
    'Ainda não identificamos seu pagamento. Pode conferir o comprovante?';
  const notices: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/payment-verifications/*/not-identified', async (route) => {
    notices.push({ url: route.request().url(), body: route.request().postData() });
    // Só observa: a recusa vai para o backend real e a autorização é dele.
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openPendencies(page);

    const card = page.getByTestId('today-queue-item').filter({ hasText: payment.name });
    await expect(card).toBeVisible();
    await expect(card).toContainText('R$ 980,00');
    await card
      .getByRole('button', {
        name: `Pagamento não identificado · ${payment.name}`,
        exact: true,
      })
      .click();

    // O card sai da fila e o comprovante não foi confirmado: só a recusa saiu.
    await expect(card).toHaveCount(0);
    expect(notices).toHaveLength(1);
    expect(notices[0]!.url).toContain(
      `/api/payment-verifications/${payment.paymentVerificationId}/not-identified`,
    );
    expect(JSON.parse(notices[0]!.body ?? '{}')).toEqual({
      reason: 'Pagamento não identificado pela aba Pendências',
      message: expectedMessage,
    });

    const verification = await page.request.get(
      `${apiUrl}/api/payment-verifications/${payment.paymentVerificationId}`,
    );
    expect(verification.ok()).toBe(true);
    expect(((await verification.json()) as { status: string }).status).toBe('NOT_FOUND');
    await expect.poll(() => contactStage(page, payment.phone)).toBe('Aguardando pagamento');
  } finally {
    await page.unroute('**/api/payment-verifications/*/not-identified');
    await cleanupPendency(pool, payment);
    await pool.end();
  }
});

test('Responder o pedido de pessoa no cartão humano envia uma vez e o item sai', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const question = await seedHumanRequest(pool, {
    name: 'Cliente Pendência Humano',
    text: 'Queria falar com uma pessoa sobre a data do treinamento.',
  });
  const answers: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/waiting-customers/*/answer', async (route) => {
    answers.push({ url: route.request().url(), body: route.request().postData() });
    // Só observa: a resposta vai para o backend real e a autorização é dele.
    await route.continue();
  });
  // A pergunta abre o aviso "Clientes esperando você" no login; fecha para ver a aba.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openPendencies(page);

    const card = page.getByTestId('today-queue-item').filter({ hasText: question.name });
    await expect(card).toBeVisible();
    await expect(card).toContainText('Queria falar com uma pessoa sobre a data do treinamento.');
    await page.screenshot({
      path: 'docs/engineering/evidence/pendencias-humano-1440.png',
      fullPage: true,
      animations: 'disabled',
    });
    const answer = 'Entregamos sim, no mesmo dia do treinamento.';
    await card.getByLabel('Sua resposta').fill(answer);
    await card
      .getByRole('button', { name: `Enviar resposta · ${question.name}`, exact: true })
      .click();

    // A resposta saiu uma vez e a Pendência deixou a lista.
    await expect(card).toHaveCount(0);
    expect(answers).toHaveLength(1);
    expect(answers[0]!.url).toContain(`/api/waiting-customers/${question.pendencyId}/answer`);
    expect(JSON.parse(answers[0]!.body ?? '{}')).toEqual({
      message: answer,
      saveToAssistant: false,
    });

    const pendency = await pool.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenantId, question.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
  } finally {
    await page.unroute('**/api/waiting-customers/*/answer');
    await cleanupQuestion(pool, question);
    await pool.end();
  }
});
