import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenant = '60606060-6060-4060-8060-606060606060';

type Seeded = {
  ai: { conversation: string; name: string };
  human: { conversation: string; name: string };
  pendency: { conversation: string; name: string };
  contacts: string[];
};

async function seed(pool: Pool): Promise<Seeded> {
  const suffix = randomUUID().slice(0, 6);
  const seeded: Seeded = {
    ai: { conversation: randomUUID(), name: `ContatoA ${suffix}` },
    human: { conversation: randomUUID(), name: `ContatoB ${suffix}` },
    pendency: { conversation: randomUUID(), name: `ContatoC ${suffix}` },
    contacts: [],
  };
  for (const [index, entry] of [seeded.ai, seeded.human, seeded.pendency].entries()) {
    const contact = randomUUID();
    seeded.contacts.push(contact);
    await pool.query(
      'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES($1,$2,$3,$4,$5)',
      [contact, tenant, `fixture-385-${suffix}-${index}`, entry.name, 'Em atendimento'],
    );
    await pool.query(
      `INSERT INTO conversations(id,tenant_id,contact_id,control_state) VALUES($1,$2,$3,$4)`,
      [entry.conversation, tenant, contact, entry === seeded.ai ? 'AI_ACTIVE' : 'HUMAN_ACTIVE'],
    );
    await pool.query(
      `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
       VALUES($1,$2,$3,'INBOUND','text',$4, now())`,
      [tenant, entry.conversation, `wamid.385.${entry.conversation}`, `Mensagem de ${entry.name}`],
    );
  }
  await pool.query(
    `UPDATE conversations SET control_updated_at = now() - interval '12 minutes'
     WHERE id = ANY($1::uuid[])`,
    [[seeded.human.conversation, seeded.pendency.conversation]],
  );
  await pool.query(
    `INSERT INTO opportunities (
       tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary
     ) VALUES ($1, $2, $3, 'DISCOVERY', 'MORNO', '[]'::jsonb, '[]'::jsonb,
       'Motivo E2E da classificação.', 'Pedir a foto do sofá.', 'REPLY_ONLY', $4::jsonb)`,
    [
      tenant,
      seeded.ai.conversation,
      seeded.contacts[0]!,
      JSON.stringify({
        facts: [],
        updates: [],
        objection: null,
        ownerSummary:
          'Cliente quer reformar o sofá.\nAinda faltam fotos.\nPróximo passo: pedir a foto.',
      }),
    ],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, opened_at
     ) VALUES ($1,'HUMAN_REQUEST',$2,'CONVERSATION',$3,$3,'ASSUMIR_CHAT', now() - interval '4 minutes')`,
    [tenant, `fixture-385-${suffix}`, seeded.pendency.conversation],
  );
  return seeded;
}

async function cleanup(pool: Pool, seeded: Seeded) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    seeded.pendency.conversation,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=ANY($2::uuid[])', [
    tenant,
    seeded.contacts,
  ]);
}

async function signIn(page: Page) {
  // A Pendência semeada abre o aviso de cliente esperando; esta spec testa a tela Conversas.
  await page.addLocatorHandler(page.getByTestId('human-attention-list'), async () => {
    await page.getByRole('button', { name: 'Resolver depois', exact: true }).click();
  });
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function openConversations(page: Page) {
  await page.getByRole('button', { name: 'Conversas', exact: true }).click();
  await expect(page.getByLabel('Lista de conversas')).toBeVisible();
}

async function openConversation(page: Page, name: string) {
  await page
    .getByLabel('Lista de conversas')
    .locator('.conversation-card')
    .filter({ hasText: name })
    .click();
  await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toContainText(
    name,
  );
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

test('shows the three conversation states for seeded conversations', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seed(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);

    await openConversation(page, seeded.ai.name);
    await expect(page.getByTestId('conversation-state-title')).toHaveText('IA atendendo');
    await expect(page.locator('[data-testid="conversation-state-title"]')).toBeVisible();

    // O resumo do dono aparece e o motivo da classificação começa recolhido.
    const contextPane = page.getByRole('complementary', {
      name: 'Contexto comercial',
      exact: true,
    });
    await expect(contextPane).toContainText('Resumo');
    await expect(contextPane).toContainText('Cliente quer reformar o sofá.');
    const reason = contextPane.locator('details.conv-detail-reason');
    await expect(reason).toHaveJSProperty('open', false);
    await expect(contextPane.getByText('Motivo E2E da classificação.')).toBeHidden();
    await reason.locator('summary').click();
    await expect(contextPane.getByText('Motivo E2E da classificação.')).toBeVisible();

    await openConversation(page, seeded.human.name);
    await expect(page.getByTestId('conversation-state-title')).toContainText(
      'Você está atendendo · a IA volta em',
    );
    await expect(page.getByTestId('conversation-state-side')).toHaveText(/^[23]:\d{2}$/);

    await openConversation(page, seeded.pendency.name);
    await expect(page.getByTestId('conversation-state-title')).toHaveText(
      'Pendência aberta · responda pelo WhatsApp',
    );
    await expect(page.getByTestId('conversation-state-side')).toContainText(
      'Aguardando você há 4 min',
    );
    await expectNoOverflow(page);

    await page.screenshot({
      path: 'docs/engineering/evidence/conversas-1440.png',
      fullPage: true,
    });
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('the countdown drops by itself and turns into IA atendendo without reload', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seed(pool);
  try {
    // Este cenário prova a volta do controle para a IA, não o portão de
    // ativação: mantém os fatos reais e libera o Meu Assistente.
    await page.route('**/api/setup-assistant', async (route) => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        json: { ...(await response.json()), missingAssistantQuestions: [] },
      });
    });
    await page.clock.install({ time: new Date() });
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.human.name);

    await expect(page.getByTestId('conversation-state-title')).toContainText(
      'Você está atendendo · a IA volta em',
    );
    await expect(page.getByTestId('conversation-state-side')).toHaveText(/^[23]:\d{2}$/);
    await page.clock.fastForward(61_000);
    await expect(page.getByTestId('conversation-state-side')).toHaveText(/^1:\d{2}$/);
    await page.clock.fastForward(130_000);
    await expect(page.getByTestId('conversation-state-title')).toHaveText('IA atendendo');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('shortcuts and collapse buttons open and close both side panes', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seed(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.ai.name);

    const workspace = page.locator('.conv-workspace');
    await expect(workspace).toHaveAttribute('data-left', 'open');
    await expect(workspace).toHaveAttribute('data-right', 'open');

    const listToggle = page.getByRole('button', { name: 'Mostrar a lista', exact: true });
    await expect(listToggle).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('[');
    await expect(workspace).toHaveAttribute('data-left', 'closed');
    await expect(listToggle).toHaveAttribute('aria-pressed', 'false');
    await listToggle.click();
    await expect(workspace).toHaveAttribute('data-left', 'open');

    await listToggle.click();
    await expect(workspace).toHaveAttribute('data-left', 'closed');
    await page.keyboard.press('[');
    await expect(workspace).toHaveAttribute('data-left', 'open');

    await page.keyboard.press(']');
    await expect(workspace).toHaveAttribute('data-right', 'closed');
    await expect(page.getByLabel('Contexto comercial')).toBeHidden();
    await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
    await expect(workspace).toHaveAttribute('data-right', 'open');
    await expect(page.getByLabel('Contexto comercial')).toBeVisible();

    await page
      .getByRole('button', { name: 'Recolher painel de detalhes ( ] )', exact: true })
      .first()
      .click();
    await expect(workspace).toHaveAttribute('data-right', 'closed');
    await page.keyboard.press(']');
    await expect(workspace).toHaveAttribute('data-right', 'open');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('shows the state, never a send box and never assumir in the chat', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seed(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.pendency.name);

    const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
    await expect(chat.getByRole('textbox')).toHaveCount(0);
    await expect(chat.locator('textarea')).toHaveCount(0);
    // O painel nunca assume a conversa; devolver para a IA fica dentro do detalhe (#A4).
    await expect(chat.getByRole('button', { name: /assumir/i })).toHaveCount(0);
    await expect(
      chat.getByRole('button', { name: 'Devolver para a IA', exact: true }),
    ).toBeVisible();
    await expect(chat).toContainText('Você responde pelo WhatsApp Business.');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('stacks list, conversation and details with back navigation at 320px', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seed(pool);
  try {
    await page.setViewportSize({ width: 320, height: 812 });
    await signIn(page);
    await page
      .getByRole('navigation', { name: 'Navegação mobile', exact: true })
      .getByRole('link', { name: 'Atendimento', exact: true })
      .click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();
    await expectNoOverflow(page);

    const item = page
      .getByLabel('Lista de conversas')
      .locator('.conversation-card')
      .filter({ hasText: seeded.human.name });
    const itemBox = await item.boundingBox();
    expect(itemBox).not.toBeNull();
    expect(itemBox!.height).toBeGreaterThanOrEqual(44);
    await item.click();

    await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toBeVisible();
    await expect(page.getByTestId('conversation-state-title')).toContainText('Você está atendendo');
    await expect(page.getByLabel('Lista de conversas')).toBeHidden();
    await expectNoOverflow(page);

    await page.getByRole('button', { name: 'Ver contato', exact: true }).click();
    await expect(page.getByLabel('Contexto comercial')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toBeHidden();
    await expectNoOverflow(page);

    await page
      .getByRole('button', { name: 'Recolher painel de detalhes ( ] )', exact: true })
      .first()
      .click();
    await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Voltar para lista', exact: true }).click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();

    for (const control of [
      page.getByLabel('Buscar conversas'),
      page.getByLabel('Filtros de conversas').getByRole('button').first(),
    ]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: 'docs/engineering/evidence/conversas-390.png',
      fullPage: true,
    });
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('keeps the page usable when the conversations request fails', async ({ page }) => {
  await page.route('**/api/conversations', async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: '{"error":"test"}',
    });
  });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page);
  await openConversations(page).catch(() => undefined);
  await expect(
    page.getByRole('button', { name: 'Tentar de novo', exact: true }).first(),
  ).toBeVisible();
  await expectNoOverflow(page);
  await page.unrouteAll({ behavior: 'wait' });
});
