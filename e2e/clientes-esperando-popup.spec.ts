import { expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { createDatabase, EMERGENCY_REASON_CODE } from '@pulso/database';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenant = '60606060-6060-4060-8060-606060606060';
const API_URL = process.env.E2E_API_URL ?? 'http://localhost:3001';

type Seeded = {
  conversationId: string;
  contactId: string;
  pendencyId: string;
  name: string;
  quoteRequestId?: string;
  verificationId?: string;
  mediaId?: string;
  phone: string;
};

type Kind =
  | 'HUMAN_REQUEST'
  | 'UNANSWERED_QUESTION'
  | 'QUOTE_REQUEST'
  | 'PAYMENT_VERIFICATION'
  | 'CRITICAL_BLOCK';

async function seed(
  pool: Pool,
  input: {
    kind: Kind;
    name: string;
    text: string;
    minutesAgo: number;
    summary?: string;
    requestText?: string;
    requestDetail?: string;
    laterText?: string;
    reasonCode?: string;
  },
): Promise<Seeded> {
  const suffix = randomUUID().slice(0, 6);
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const phone = `5513977${suffix}`;
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, 'Em atendimento')`,
    [contactId, tenant, phone, input.name],
  );
  await pool.query(
    `INSERT INTO conversations (
       id, tenant_id, contact_id, phone_number_id, control_state, control_mode
     ) VALUES ($1, $2, $3, 'phone-robinson-e2e', 'AI_ACTIVE', 'AI')`,
    [conversationId, tenant, contactId],
  );
  await pool.query(
    `INSERT INTO messages (
       tenant_id, conversation_id, external_message_id, direction, message_type, text_body,
       sent_at, received_at
     ) VALUES ($1, $2, $3, 'INBOUND', 'text', $4, now() - ($5 * interval '1 minute'),
       now() - ($5 * interval '1 minute'))`,
    [tenant, conversationId, `wamid.popup.in.${suffix}`, input.text, input.minutesAgo],
  );
  if (input.laterText) {
    await pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body,
         sent_at, received_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', $4, now(), now())`,
      [tenant, conversationId, `wamid.popup.in.${suffix}.later`, input.laterText],
    );
  }
  let targetId = conversationId;
  let quoteRequestId: string | undefined;
  if (input.kind === 'QUOTE_REQUEST') {
    const scope = {
      facts: [
        { key: 'item', value: input.summary ?? 'Sofá 3 lugares' },
        { key: 'medidas', value: '2,10 m' },
      ],
      updates: [],
    };
    const opportunityId = randomUUID();
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'OFFER', 'QUENTE', '[]', '[]', 'Orçamento pedido',
         'Enviar valor', 'REQUEST_QUOTE', $5::jsonb)`,
      [opportunityId, tenant, conversationId, contactId, JSON.stringify(scope)],
    );
    const quote = await pool.query<{ id: string }>(
      `INSERT INTO quote_requests (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'PENDING',
         now() - ($9 * interval '1 minute'))
       RETURNING id`,
      [
        randomUUID(),
        tenant,
        contactId,
        conversationId,
        opportunityId,
        `wamid.popup.in.${suffix}`,
        JSON.stringify(scope),
        createHash('sha256').update(JSON.stringify(scope)).digest('hex'),
        input.minutesAgo,
      ],
    );
    quoteRequestId = quote.rows[0]!.id;
    targetId = quoteRequestId;
  }
  let verificationId: string | undefined;
  let mediaId: string | undefined;
  if (input.kind === 'PAYMENT_VERIFICATION') {
    // Preço publicado: o cliente pagou sem orçamento e sem reserva.
    verificationId = randomUUID();
    mediaId = randomUUID();
    const opportunityId = randomUUID();
    await pool.query(
      `INSERT INTO message_media (
         id, tenant_id, message_id, external_media_id, kind, mime_type, filename, storage_key,
         storage_status
       ) SELECT $1, tenant_id, id, $3, 'IMAGE', 'image/png', 'comprovante.png', $3, 'STORED'
         FROM messages WHERE tenant_id = $2 AND external_message_id = $4`,
      [mediaId, tenant, `popup-media-${suffix}`, `wamid.popup.in.${suffix}`],
    );
    await pool.query(
      `INSERT INTO opportunities (
         id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, $4, 'CLOSING', 'QUENTE', '[]', '[]', 'Comprovante enviado',
         'Conferir pagamento', 'REPLY_ONLY', '{"facts":[],"updates":[],"objection":null}')`,
      [opportunityId, tenant, conversationId, contactId],
    );
    await pool.query(
      `INSERT INTO payment_verifications (
         id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, receipt_received_at
       ) VALUES ($1, $2, $3, $4, $5, $6, now() - ($7 * interval '1 minute'))`,
      [
        verificationId,
        tenant,
        contactId,
        conversationId,
        opportunityId,
        `wamid.popup.in.${suffix}`,
        input.minutesAgo,
      ],
    );
    targetId = verificationId;
  }
  const pendency = await pool.query<{ id: string }>(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at, request_text, request_detail
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8,
       now() - ($9 * interval '1 minute'), $10, $11)
     RETURNING id`,
    [
      tenant,
      input.kind,
      `popup-${suffix}`,
      input.kind === 'QUOTE_REQUEST' || input.kind === 'PAYMENT_VERIFICATION'
        ? input.kind
        : 'CONVERSATION',
      targetId,
      conversationId,
      input.kind === 'QUOTE_REQUEST'
        ? 'APROVAR_REJEITAR_ORCAMENTOS'
        : input.kind === 'PAYMENT_VERIFICATION'
          ? 'APROVAR_PAGAMENTOS'
          : 'ASSUMIR_CHAT',
      input.reasonCode ??
        (input.kind === 'QUOTE_REQUEST'
          ? 'Orçamento fora do catálogo'
          : input.kind === 'PAYMENT_VERIFICATION'
            ? 'Cliente enviou comprovante para conferir'
            : input.kind === 'UNANSWERED_QUESTION'
              ? 'Pergunta sem resposta'
              : 'Cliente pediu para falar com uma pessoa'),
      input.minutesAgo,
      input.requestText ?? input.text,
      input.requestDetail ?? null,
    ],
  );
  return {
    conversationId,
    contactId,
    pendencyId: pendency.rows[0]!.id,
    name: input.name,
    quoteRequestId,
    verificationId,
    mediaId,
    phone,
  };
}

async function cleanup(pool: Pool, seeded: Seeded) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND id=$2', [
    tenant,
    seeded.pendencyId,
  ]);
  if (seeded.quoteRequestId) {
    await pool.query('DELETE FROM quote_versions WHERE tenant_id=$1 AND quote_request_id=$2', [
      tenant,
      seeded.quoteRequestId,
    ]);
    await pool.query('DELETE FROM quote_requests WHERE tenant_id=$1 AND id=$2', [
      tenant,
      seeded.quoteRequestId,
    ]);
  }
  await pool.query('DELETE FROM payment_verifications WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM opportunities WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM messages WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, seeded.contactId]);
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function sentMessages() {
  const response = await fetch(`${API_URL}/__e2e/sent-messages`);
  return (await response.json()) as Array<{ to: string; body: string }>;
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

test('abre o pop-up com todos os clientes, do mais antigo, e envia o valor do orçamento', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const oldest = await seed(pool, {
    kind: 'HUMAN_REQUEST',
    name: 'Talita Reclamação',
    text: 'Quero falar com uma pessoa.',
    minutesAgo: 12,
  });
  const question = await seed(pool, {
    kind: 'UNANSWERED_QUESTION',
    name: 'Brian Pergunta',
    text: 'Vocês trabalham com couro legítimo?',
    minutesAgo: 5,
  });
  const quote = await seed(pool, {
    kind: 'QUOTE_REQUEST',
    name: 'Bryan Orçamento',
    text: 'Quero orçamento para reformar o sofá.',
    minutesAgo: 2,
    summary: 'Sofá 3 lugares',
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    const items = popup.getByTestId('waiting-customer-item');
    await expect(items).toHaveCount(3);

    // Ordem: o mais antigo primeiro.
    await expect(items.nth(0)).toContainText('Talita Reclamação');
    await expect(items.nth(0)).toContainText('quer falar com você');
    await expect(items.nth(1)).toContainText('Brian Pergunta');
    await expect(items.nth(1)).toContainText('Brian perguntou');
    await expect(items.nth(1)).toContainText('Vocês trabalham com couro legítimo?');
    await expect(items.nth(2)).toContainText('Bryan Orçamento');
    await expect(items.nth(2)).toContainText('Orçamento de Sofá 3 lugares');
    await expect(items.nth(2)).toContainText('há 2 min');

    const line = items.filter({ hasText: 'Bryan Orçamento' });
    await line.getByLabel('Valor', { exact: true }).fill('1.500,00');
    await line.getByLabel('Observação').fill('Inclui retirada');
    await line.getByRole('button', { name: 'Enviar orçamento', exact: true }).click();

    await expect(items).toHaveCount(2);
    await expect(popup).not.toContainText('Bryan Orçamento');
    await expect.poll(async () => (await sentMessages()).length).toBeGreaterThan(0);
    const sent = (await sentMessages()).find((message) =>
      message.body.includes('Posso fechar pra você?'),
    );
    expect(sent?.body.replace(/\u00a0/g, ' ')).toContain('R$ 1.500,00');
    expect(sent?.body).toContain('Inclui retirada');

    const state = await pool.query<{ status: string }>(
      'SELECT status FROM quote_requests WHERE tenant_id=$1 AND id=$2',
      [tenant, quote.quoteRequestId],
    );
    expect(state.rows[0]?.status).toBe('SENT');

    // O item some para todos: uma nova abertura do painel não o mostra.
    await page.reload();
    const reopened = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(reopened).toBeVisible();
    await expect(reopened.getByTestId('waiting-customer-item')).toHaveCount(2);
    await expect(reopened).not.toContainText('Bryan Orçamento');
  } finally {
    await cleanup(pool, oldest);
    await cleanup(pool, question);
    await cleanup(pool, quote);
    await pool.end();
  }
});

test('abre no celular, destaca a conversa do aviso e responde a pergunta', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const waiting = await seed(pool, {
    kind: 'UNANSWERED_QUESTION',
    name: 'Joana Celular',
    text: 'Vocês entregam no sábado?',
    minutesAgo: 4,
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/?conversa=${waiting.conversationId}`);
    await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
    await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(page.locator('.app-header')).toBeVisible();

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    const item = popup.getByTestId('waiting-customer-item');
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute('aria-current', 'true');
    await expectNoOverflow(page);

    await item.getByLabel('Sua resposta').fill('Entregamos sim, no sábado até as 12h.');
    await item.getByLabel('Ensinar a IA a responder isso das próximas vezes').check();
    await item.getByRole('button', { name: 'Enviar resposta', exact: true }).click();

    await expect(item).toHaveCount(0);
    await expect(popup).toBeHidden();
    await expectNoOverflow(page);
    await expect
      .poll(async () =>
        (await sentMessages()).some(
          (message) => message.body === 'Entregamos sim, no sábado até as 12h.',
        ),
      )
      .toBe(true);

    const pendency = await pool.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id=$1 AND id=$2',
      [tenant, waiting.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
    const control = await pool.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id=$1 AND id=$2',
      [tenant, waiting.conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
  } finally {
    await cleanup(pool, waiting);
    await pool.end();
  }
});

test('mostra o pedido e o assunto que abriram cada Pendência, com o limite da política', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const condition = await seed(pool, {
    kind: 'HUMAN_REQUEST',
    name: 'Carla Condição',
    text: 'Consigo parcelar em 6x no cartão?',
    laterText: 'Alguém pode me responder?',
    minutesAgo: 9,
    requestText: 'Consigo parcelar em 6x no cartão?',
    reasonCode: 'Condição fora da política comercial',
  });
  const quote = await seed(pool, {
    kind: 'QUOTE_REQUEST',
    name: 'Paulo PGR',
    text: 'Vocês também fazem o PGR? Quanto fica?',
    laterText: 'Alguém pode me responder?',
    minutesAgo: 4,
    summary: 'Parcelamento no cartão acima do máximo da política, em avaliação',
    requestText: 'Vocês também fazem o PGR? Quanto fica?',
    requestDetail: 'PGR (NR-35)',
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();

    const conditionItem = popup
      .getByTestId('waiting-customer-item')
      .filter({ hasText: 'Carla Condição' });
    await expect(conditionItem).toContainText('Consigo parcelar em 6x');
    await expect(conditionItem).toContainText('6x');
    await expect(conditionItem).toContainText('3x');

    const quoteItem = popup.getByTestId('waiting-customer-item').filter({ hasText: 'Paulo PGR' });
    await expect(quoteItem).toContainText('Vocês também fazem o PGR? Quanto fica?');
    await expect(quoteItem).toContainText('PGR (NR-35)');
    await expect(quoteItem).not.toContainText('Parcelamento no cartão acima do máximo');
  } finally {
    await cleanup(pool, condition);
    await cleanup(pool, quote);
    await pool.end();
  }
});

test('responde a pergunta do cartão humano e o contador de resolvidos sobe', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const first = await seed(pool, {
    kind: 'CRITICAL_BLOCK',
    name: 'Ana Pergunta',
    text: 'Vocês entregam no sábado?',
    minutesAgo: 6,
    reasonCode: 'KNOWLEDGE_GAP',
  });
  const second = await seed(pool, {
    kind: 'CRITICAL_BLOCK',
    name: 'Bruno Pergunta',
    text: 'O certificado sai na hora?',
    minutesAgo: 4,
    reasonCode: 'KNOWLEDGE_GAP',
  });
  const answers: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/waiting-customers/*/answer', async (route) => {
    answers.push({ url: route.request().url(), body: route.request().postData() });
    // Só observa: a resposta vai para o backend real e a autorização é dele.
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    const items = popup.getByTestId('waiting-customer-item');
    await expect(items).toHaveCount(2);
    await expect(popup.locator('.human-attention-progress')).toContainText('0 de 2 resolvidos');

    const card = items.filter({ hasText: first.name });
    await expect(card).toContainText('Ana perguntou');
    await expect(card).toContainText('Vocês entregam no sábado?');
    const answer = 'Entregamos sim, no sábado pela manhã.';
    await card.getByLabel('Sua resposta').fill(answer);
    await card.getByRole('button', { name: 'Enviar resposta', exact: true }).click();

    // A mesma Pendência que a aba mostra como cartão humano saiu da lista uma vez.
    await expect(items).toHaveCount(1);
    await expect(popup).not.toContainText(first.name);
    await expect(popup.locator('.human-attention-progress')).toContainText('1 de 2 resolvidos');
    expect(answers).toHaveLength(1);
    expect(answers[0]!.url).toContain(`/api/waiting-customers/${first.pendencyId}/answer`);
    expect(JSON.parse(answers[0]!.body ?? '{}')).toEqual({
      message: answer,
      saveToAssistant: false,
    });

    const pendency = await pool.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id=$1 AND id=$2',
      [tenant, first.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
  } finally {
    await page.unroute('**/api/waiting-customers/*/answer');
    await cleanup(pool, first);
    await cleanup(pool, second);
    await pool.end();
  }
});

test('a emergência com o pet atualiza a pergunta de ontem e aparece como Urgente, primeiro e com a hora dela', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const database = createDatabase(process.env.TEST_DATABASE_URL!);
  const waiting = await seed(pool, {
    kind: 'HUMAN_REQUEST',
    name: 'Carlos Espera',
    text: 'Quero falar com uma pessoa.',
    minutesAgo: 45,
  });
  const emergency = await seed(pool, {
    kind: 'UNANSWERED_QUESTION',
    name: 'Ana Emergência',
    text: 'Vocês atendem coelho?',
    minutesAgo: 700,
  });
  const report = 'socorro, o Thor comeu uma barra de chocolate agora!!';
  const opened = await pool.query<{ dedupe_key: string }>(
    'SELECT dedupe_key FROM actionable_pendencies WHERE tenant_id=$1 AND id=$2',
    [tenant, emergency.pendencyId],
  );
  await database.ensureActionablePendency({
    tenantId: tenant,
    kind: 'UNANSWERED_QUESTION',
    dedupeKey: opened.rows[0]!.dedupe_key,
    targetType: 'CONVERSATION',
    targetId: emergency.conversationId,
    conversationId: emergency.conversationId,
    requiredPermission: 'ASSUMIR_CHAT',
    reasonCode: EMERGENCY_REASON_CODE,
    requestText: report,
    replaceRequest: true,
    replaceReason: true,
    openedAt: new Date(Date.now() - 2.5 * 60_000),
  });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    const items = popup.getByTestId('waiting-customer-item');
    await expect(items).toHaveCount(2);
    const first = items.nth(0);
    await expect(first).toContainText('Ana Emergência');
    await expect(first.getByText('Urgente', { exact: true })).toBeVisible();
    await expect(first).toContainText('há 2 min');
    await expect(first).toContainText('Emergência: fale com o cliente agora');
    await expect(first).toContainText(report);
    await expect(first.getByText('Pergunta', { exact: true })).toHaveCount(0);
    await expect(items.nth(1)).toContainText('Carlos Espera');
    await expect(items.nth(1).getByText('Urgente', { exact: true })).toHaveCount(0);
    await expectNoOverflow(page);

    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Pendências', exact: true }).click();
    const cards = page.getByTestId('today-queue-item');
    await expect(cards.nth(0)).toContainText('Ana Emergência');
    await expect(cards.nth(0).getByText('Urgente', { exact: true })).toBeVisible();
    await expect(cards.nth(0)).toContainText(report);
    await expect(cards.nth(0).locator('.pend-card-age')).toHaveText(/^[23] min$/);
    await expect(cards.filter({ hasText: 'Carlos Espera' })).toContainText(/4[56] min/);
    await expectNoOverflow(page);
  } finally {
    await cleanup(pool, waiting);
    await cleanup(pool, emergency);
    await database.close();
    await pool.end();
  }
});

const receiptPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=',
  'base64',
);

for (const surface of ['pop-up', 'Pendências'] as const) {
  test(`comprovante de preço publicado: vê o arquivo, confirma e a IA avisa o cliente (${surface})`, async ({
    page,
  }) => {
    const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
    const name = surface === 'pop-up' ? 'Clara Comprovante' : 'Paula Comprovante';
    const receipt = await seed(pool, {
      kind: 'PAYMENT_VERIFICATION',
      name,
      text: 'Paguei, segue o comprovante.',
      minutesAgo: 6,
    });
    try {
      await page.route(
        `**/api/conversations/${receipt.conversationId}/media/${receipt.mediaId}`,
        (route) => route.fulfill({ status: 200, contentType: 'image/png', body: receiptPng }),
      );
      await page.setViewportSize(
        surface === 'pop-up' ? { width: 390, height: 844 } : { width: 1440, height: 1000 },
      );
      await signIn(page);
      const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
      await expect(popup).toBeVisible();
      if (surface === 'Pendências') {
        await popup.getByRole('button', { name: 'Resolver depois', exact: true }).click();
        await page.getByRole('button', { name: 'Pendências', exact: true }).click();
      }
      const item = (
        surface === 'pop-up'
          ? popup.getByTestId('waiting-customer-item')
          : page.getByTestId('today-queue-item')
      ).filter({ hasText: name });
      await expect(item).toContainText('Paguei, segue o comprovante.');
      await expect(item).not.toContainText('R$ 0,00');
      // Conferir pagamento é ver e confirmar, não escrever uma resposta.
      await expect(item.getByLabel('Sua resposta')).toHaveCount(0);

      await item.getByRole('button', { name: `Ver comprovante · ${name}`, exact: true }).click();
      const viewer = page.getByRole('dialog', { name: `Comprovante de ${name}`, exact: true });
      await expect(viewer.getByRole('img')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(viewer).toHaveCount(0);
      // O Esc fecha só o comprovante; o item continua aberto para decidir.
      if (surface === 'pop-up') await expect(popup).not.toHaveAttribute('data-closing', 'true');
      await expect(item).toBeVisible();

      const confirm = item.getByRole('button', { name: /^Confirmar pagamento/ });
      await expect(confirm).toBeDisabled();
      await item.getByLabel('Valor recebido (R$)').fill('189,90');
      await expectNoOverflow(page);
      await confirm.click();
      await expect(item).toHaveCount(0);

      const notices = async () =>
        (await sentMessages()).filter((message) => message.to === receipt.phone);
      await expect.poll(async () => (await notices()).length).toBe(1);
      expect((await notices())[0]!.body).toContain('Seu pagamento de R$ 189,90 foi confirmado.');
      const saved = await pool.query(
        `SELECT payment_verifications.status, confirmed_amount_cents, stage, control_state
         FROM payment_verifications
         JOIN contacts ON contacts.tenant_id = payment_verifications.tenant_id
          AND contacts.id = payment_verifications.contact_id
         JOIN conversations ON conversations.tenant_id = payment_verifications.tenant_id
          AND conversations.id = payment_verifications.conversation_id
         WHERE payment_verifications.id = $1`,
        [receipt.verificationId],
      );
      expect(saved.rows).toEqual([
        {
          status: 'CONFIRMED',
          confirmed_amount_cents: '18990',
          stage: 'Comprou',
          control_state: 'AI_ACTIVE',
        },
      ]);
    } finally {
      await cleanup(pool, receipt);
      await pool.end();
    }
  });
}
