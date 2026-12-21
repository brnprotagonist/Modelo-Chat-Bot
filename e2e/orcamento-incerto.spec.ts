import { expect, test, type Page } from '@playwright/test';
import { createHash, randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

const tenantId = '60606060-6060-4060-8060-606060606060';
const apiUrl = process.env.E2E_API_URL ?? 'http://localhost:3001';

type SeededUncertainQuote = {
  name: string;
  phone: string;
  contactId: string;
  conversationId: string;
  pendencyId: string;
  quoteRequestId: string;
};

/**
 * Orçamento aprovado cujo envio ficou incerto: versão `UNCERTAIN`, solicitação
 * `APPROVED` e a pendência `QUOTE_SEND_UNCERTAIN` aberta, com a IA ativa na
 * conversa — o estado que o dono encontrava sem nenhuma saída no painel.
 */
async function seedUncertainQuote(pool: Pool, name: string): Promise<SeededUncertainQuote> {
  const suffix = randomUUID().slice(0, 6);
  const phone = `5513986${suffix}`;
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const opportunityId = randomUUID();
  const quoteRequestId = randomUUID();
  const pendencyId = randomUUID();
  const messageId = `wamid.orcamento-incerto.${suffix}`;
  const scope = {
    facts: [{ key: 'item', value: 'Sofá 2 lugares' }],
    updates: [],
  };
  await pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, 'Aguardando orçamento')`,
    [contactId, tenantId, phone, name],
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
     ) VALUES ($1, $2, $3, 'INBOUND', 'text',
       'Quero orçamento para reformar o sofá de 2 lugares.', now() - interval '7 minutes', now() - interval '7 minutes')`,
    [tenantId, conversationId, messageId],
  );
  await pool.query(
    `INSERT INTO opportunities (
       id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary
     ) VALUES ($1, $2, $3, $4, 'OFFER', 'QUENTE', '[]'::jsonb, '[]'::jsonb,
       'Orçamento de envio incerto.', 'Conferir se o orçamento chegou.', 'REQUEST_QUOTE', $5::jsonb)`,
    [
      opportunityId,
      tenantId,
      conversationId,
      contactId,
      JSON.stringify({ ...scope, objection: null }),
    ],
  );
  await pool.query(
    `INSERT INTO quote_requests (
       id, tenant_id, contact_id, conversation_id, opportunity_id,
       source_external_message_id, scope_snapshot, scope_fingerprint, status
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'APPROVED')`,
    [
      quoteRequestId,
      tenantId,
      contactId,
      conversationId,
      opportunityId,
      messageId,
      JSON.stringify(scope),
      createHash('sha256').update(JSON.stringify(scope)).digest('hex'),
    ],
  );
  await pool.query(
    `INSERT INTO quote_versions (
       tenant_id, quote_request_id, version, value_type, amount_cents,
       approved_by_auth_subject, approved_at, send_state
     ) VALUES ($1, $2, 1, 'FINAL', 175000, 'auth-e2e-owner', now(), 'UNCERTAIN')`,
    [tenantId, quoteRequestId],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       id, tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1, $2, 'CRITICAL_BLOCK', $3, 'CONVERSATION', $4, $4, 'ASSUMIR_CHAT',
       'QUOTE_SEND_UNCERTAIN', now() - interval '7 minutes')`,
    [pendencyId, tenantId, `quote-send:${quoteRequestId}`, conversationId],
  );
  return { name, phone, contactId, conversationId, pendencyId, quoteRequestId };
}

async function cleanupUncertainQuote(pool: Pool, seeded: SeededUncertainQuote) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.pendencyId,
  ]);
  await pool.query('DELETE FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2', [
    tenantId,
    seeded.quoteRequestId,
  ]);
  await pool.query('DELETE FROM quote_requests WHERE tenant_id = $1 AND id = $2', [
    tenantId,
    seeded.quoteRequestId,
  ]);
  await pool.query('DELETE FROM opportunities WHERE tenant_id = $1 AND conversation_id = $2', [
    tenantId,
    seeded.conversationId,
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

async function signIn(page: Page) {
  await page.goto('/');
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

async function contactStage(page: Page, phone: string) {
  const response = await page.request.get(`${apiUrl}/api/crm/contacts?q=${phone}`);
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { items: Array<{ stage: string }> };
  return body.items[0]?.stage;
}

function uncertainCard(page: Page, name: string) {
  return page.getByTestId('today-queue-item').filter({ hasText: name });
}

test('envio incerto: textos verdadeiros, faixa com IA atendendo e "Chegou para o cliente" resolve', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedUncertainQuote(pool, 'Cliente Orçamento Incerto');
  const resolutions: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/quote-requests/*/send-resolution', async (route) => {
    resolutions.push({ url: route.request().url(), body: route.request().postData() });
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openPendencies(page);

    const card = uncertainCard(page, seeded.name);
    await expect(card).toBeVisible();
    await expect(card).toContainText('Não deu para confirmar se o orçamento saiu');
    await expect(card).toContainText(
      'A IA segue atendendo o resto da conversa. Confira no WhatsApp se o orçamento chegou para o cliente.',
    );
    await expect(card).not.toContainText('em silêncio');
    await expect(
      card.getByRole('button', { name: `Chegou para o cliente · ${seeded.name}`, exact: true }),
    ).toBeVisible();
    await expect(
      card.getByRole('button', { name: `Não chegou, reenviar · ${seeded.name}`, exact: true }),
    ).toBeVisible();

    // A faixa da conversa mantém "IA atendendo", avisa o orçamento em espera
    // e não oferece o "Devolver para a IA" que o backend sempre recusaria.
    await card.getByRole('button', { name: `Ver conversa · ${seeded.name}`, exact: true }).click();
    const chat = page.getByLabel('Conversa aberta');
    await expect(page.getByTestId('conversation-state-title')).toHaveText('IA atendendo');
    await expect(
      chat.getByText('Orçamento em espera: confirme se chegou para o cliente.', { exact: true }),
    ).toBeVisible();
    await expect(chat.getByRole('button', { name: 'Devolver para a IA', exact: true })).toHaveCount(
      0,
    );
    await expect(
      chat.getByRole('button', { name: `Chegou para o cliente · ${seeded.name}`, exact: true }),
    ).toBeVisible();

    await openPendencies(page);
    await uncertainCard(page, seeded.name)
      .getByRole('button', { name: `Chegou para o cliente · ${seeded.name}`, exact: true })
      .click();

    await expect(
      page.getByRole('status').filter({ hasText: 'Orçamento marcado como enviado.' }),
    ).toBeVisible();
    await expect(uncertainCard(page, seeded.name)).toHaveCount(0);
    expect(resolutions).toHaveLength(1);
    expect(resolutions[0]!.url).toContain(
      `/api/quote-requests/${seeded.quoteRequestId}/send-resolution`,
    );
    expect(JSON.parse(resolutions[0]!.body ?? '{}')).toEqual({ outcome: 'arrived' });

    const version = await pool.query<{ send_state: string }>(
      'SELECT send_state FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2',
      [tenantId, seeded.quoteRequestId],
    );
    expect(version.rows[0]?.send_state).toBe('SENT');
    const pendency = await pool.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenantId, seeded.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
    await expect.poll(() => contactStage(page, seeded.phone)).toBe('Orçamento enviado');
  } finally {
    await page.unroute('**/api/quote-requests/*/send-resolution');
    await cleanupUncertainQuote(pool, seeded);
    await pool.end();
  }
});

test('envio incerto: "Não chegou, reenviar" confirma, reenvia uma vez e fecha a pendência', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedUncertainQuote(pool, 'Cliente Orçamento Reenvio');
  const resolutions: Array<{ url: string; body: string | null }> = [];
  await page.route('**/api/quote-requests/*/send-resolution', async (route) => {
    resolutions.push({ url: route.request().url(), body: route.request().postData() });
    await route.continue();
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openPendencies(page);

    const card = uncertainCard(page, seeded.name);
    await expect(card).toBeVisible();
    await card
      .getByRole('button', { name: `Não chegou, reenviar · ${seeded.name}`, exact: true })
      .click();

    const dialog = page.getByRole('dialog', { name: 'Reenviar orçamento', exact: true });
    await expect(dialog).toContainText(
      `Reenviar o mesmo orçamento para ${seeded.name}? O valor e as condições não mudam.`,
    );
    await dialog.getByRole('button', { name: 'Reenviar orçamento', exact: true }).click();

    await expect(
      page.getByRole('status').filter({ hasText: 'Orçamento reenviado.' }),
    ).toBeVisible();
    await expect(uncertainCard(page, seeded.name)).toHaveCount(0);
    expect(resolutions).toHaveLength(1);
    expect(resolutions[0]!.url).toContain(
      `/api/quote-requests/${seeded.quoteRequestId}/send-resolution`,
    );
    expect(JSON.parse(resolutions[0]!.body ?? '{}')).toEqual({ outcome: 'resend' });

    const pendency = await pool.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenantId, seeded.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
    const version = await pool.query<{ send_state: string }>(
      'SELECT send_state FROM quote_versions WHERE tenant_id = $1 AND quote_request_id = $2',
      [tenantId, seeded.quoteRequestId],
    );
    expect(version.rows[0]?.send_state).toBe('SENT');
  } finally {
    await page.unroute('**/api/quote-requests/*/send-resolution');
    await cleanupUncertainQuote(pool, seeded);
    await pool.end();
  }
});
