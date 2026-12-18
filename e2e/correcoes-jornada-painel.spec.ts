import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenant = '60606060-6060-4060-8060-606060606060';

type Seeded = { conversation: string; contact: string; name: string };

async function seedWaiting(pool: Pool, stage = 'Orçamento enviado'): Promise<Seeded> {
  const suffix = randomUUID().slice(0, 6);
  const seeded = {
    conversation: randomUUID(),
    contact: randomUUID(),
    name: `Aline ${suffix}`,
  };
  await pool.query(
    'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES($1,$2,$3,$4,$5)',
    [seeded.contact, tenant, `fixture-jornada-${suffix}`, seeded.name, stage],
  );
  await pool.query(
    `INSERT INTO conversations(id,tenant_id,contact_id,control_state,control_updated_at)
     VALUES($1,$2,$3,'HUMAN_ACTIVE', now() - interval '4 minutes')`,
    [seeded.conversation, tenant, seeded.contact],
  );
  await pool.query(
    `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
     VALUES($1,$2,$3,'INBOUND','text','Quanto custa o treinamento?', now() - interval '5 minutes')`,
    [tenant, seeded.conversation, `wamid.jornada.${seeded.conversation}`],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1,'HUMAN_REQUEST',$2,'CONVERSATION',$3,$3,'ASSUMIR_CHAT',
               'Resposta automática bloqueada por regra comercial.', now() - interval '4 minutes')`,
    [tenant, `jornada-${seeded.conversation}`, seeded.conversation],
  );
  await pool.query(
    `INSERT INTO opportunities (
       tenant_id, conversation_id, contact_id, commercial_stage, temperature,
       signals, signal_history, classification_reason, next_best_action,
       proposed_action, summary
     ) VALUES ($1, $2, $3, 'DISCOVERY', 'QUENTE', '[]'::jsonb, '[]'::jsonb,
       'Motivo E2E da classificação.', 'Enviar o orçamento do treinamento.', 'REPLY_ONLY', $4::jsonb)`,
    [
      tenant,
      seeded.conversation,
      seeded.contact,
      JSON.stringify({ facts: [], updates: [], objection: null, ownerSummary: null }),
    ],
  );
  return seeded;
}

async function cleanup(pool: Pool, seeded: Seeded) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    seeded.conversation,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, seeded.contact]);
}

async function signIn(page: Page) {
  // A Pendência semeada abre o aviso de cliente esperando; esta spec testa Conversas.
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

function contactCard(page: Page, name: string) {
  return page.getByLabel('Lista de conversas').locator('.conversation-card').filter({
    hasText: name,
  });
}

async function openConversation(page: Page, name: string) {
  await contactCard(page, name).click();
  await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toContainText(
    name,
  );
}

test('devolve para a IA pelo detalhe e a lista muda sem recarregar a página', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedWaiting(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);

    const card = contactCard(page, seeded.name);
    await expect(card).toContainText('Pendência aberta');
    await openConversation(page, seeded.name);

    const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
    await expect(page.getByTestId('conversation-state-title')).toContainText(
      'Pendência aberta · responda pelo WhatsApp',
    );

    // Marca a página: se ela recarregar, o teste falha no fim.
    await page.evaluate(() => {
      (window as unknown as { __pulsoSemRecarregar?: boolean }).__pulsoSemRecarregar = true;
    });

    await chat.getByRole('button', { name: 'Devolver para a IA', exact: true }).click();

    await expect(page.getByTestId('conversation-state-title')).toHaveText('IA atendendo');
    await expect(chat.getByRole('button', { name: 'Devolver para a IA', exact: true })).toHaveCount(
      0,
    );
    await expect(card).toContainText('IA atendendo');
    await expect(card).not.toContainText('Pendência aberta');
    expect(
      await page.evaluate(
        () => (window as unknown as { __pulsoSemRecarregar?: boolean }).__pulsoSemRecarregar,
      ),
    ).toBe(true);

    const state = await pool.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id=$1 AND id=$2',
      [tenant, seeded.conversation],
    );
    expect(state.rows[0]?.control_state).toBe('AI_ACTIVE');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('devolve para a IA com orçamento aberto sem fechar o orçamento', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedWaiting(pool);
  // O orçamento espera o dono, mas não cala a IA: devolver coloca a conversa em
  // AI_ACTIVE e o orçamento continua aberto com a ação própria (achado G da
  // rodada 2, 02/12/2026).
  await pool.query(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1,'QUOTE_REQUEST',$2,'QUOTE_REQUEST',$3,$4,'APROVAR_REJEITAR_ORCAMENTOS',
               NULL, now() - interval '3 minutes')`,
    [tenant, `jornada-quote-${seeded.conversation}`, randomUUID(), seeded.conversation],
  );
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.name);

    const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
    await chat.getByRole('button', { name: 'Devolver para a IA', exact: true }).click();

    await expect
      .poll(async () => {
        const state = await pool.query<{ control_state: string }>(
          'SELECT control_state FROM conversations WHERE tenant_id=$1 AND id=$2',
          [tenant, seeded.conversation],
        );
        return state.rows[0]?.control_state;
      })
      .toBe('AI_ACTIVE');
    await expect(chat.getByText('Resolva o orçamento')).toHaveCount(0);
    await expect(page.getByTestId('conversation-state-title')).toContainText('Pendência aberta');
    await expect(page.getByLabel('Contexto comercial')).toContainText(
      'a IA continua atendendo o resto',
    );

    const quote = await pool.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id=$1 AND conversation_id=$2 AND kind='QUOTE_REQUEST'`,
      [tenant, seeded.conversation],
    );
    expect(quote.rows).toEqual([{ status: 'OPEN' }]);
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('devolver para a IA também funciona com a pessoa atendendo, sem pendência', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedWaiting(pool);
  await pool.query('DELETE FROM actionable_pendencies WHERE conversation_id=$1', [
    seeded.conversation,
  ]);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.name);

    await expect(page.getByTestId('conversation-state-title')).toContainText('Você está atendendo');
    const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
    await chat.getByRole('button', { name: 'Devolver para a IA', exact: true }).click();

    await expect(page.getByTestId('conversation-state-title')).toHaveText('IA atendendo');
    await expect(contactCard(page, seeded.name)).toContainText('IA atendendo');
    await expect(page.getByLabel('Contexto comercial')).not.toContainText('Abrir no CRM');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('nunca mostra o nome do enum do estado da conversa', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedWaiting(pool);
  // Sem pendência: a conversa está com a pessoa atendendo (HUMAN_ACTIVE).
  await pool.query('DELETE FROM actionable_pendencies WHERE conversation_id=$1', [
    seeded.conversation,
  ]);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.name);

    const screen = page.locator('.conversations-screen');
    await expect(page.getByTestId('conversation-state-title')).toContainText('Você está atendendo');
    await expect(
      page.getByLabel('Contexto comercial').locator('.conv-kv').filter({ hasText: 'Atendimento' }),
    ).toContainText('Você está atendendo');
    await expect(screen).toContainText('Você está atendendo');
    await expect(screen).not.toContainText('AI_ACTIVE');
    await expect(screen).not.toContainText('HUMAN_ACTIVE');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('no celular de 390 px todo selo da primeira conversa cabe no card', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  // A Etapa mais longa do funil é o pior caso da linha de selos no celular.
  const seeded = await seedWaiting(pool, 'Aguardando pagamento');
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);
    await page
      .getByRole('navigation', { name: 'Navegação mobile', exact: true })
      .getByRole('link', { name: 'Atendimento', exact: true })
      .click();
    await expect(page.getByLabel('Lista de conversas')).toBeVisible();

    const card = contactCard(page, seeded.name);
    await expect(card).toContainText(seeded.name);
    const cardBox = await card.boundingBox();
    expect(cardBox).not.toBeNull();
    // O selo de temperatura continua na linha de selos, que agora quebra em vez de cortar.
    await expect(card.locator('.conv-temperature')).toHaveText('Lead quente');
    // Nada é recortado dentro da linha de selos.
    expect(
      await card
        .locator('.conv-tags')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
    ).toBe(true);

    const badges = card.locator('.conv-tags > *');
    expect(await badges.count()).toBeGreaterThanOrEqual(3);
    for (let index = 0; index < (await badges.count()); index += 1) {
      const badgeBox = await badges.nth(index).boundingBox();
      expect(badgeBox).not.toBeNull();
      expect(badgeBox!.x).toBeGreaterThanOrEqual(cardBox!.x - 0.5);
      expect(badgeBox!.x + badgeBox!.width).toBeLessThanOrEqual(cardBox!.x + cardBox!.width + 0.5);
      expect(badgeBox!.y + badgeBox!.height).toBeLessThanOrEqual(
        cardBox!.y + cardBox!.height + 0.5,
      );
      // Sem texto recortado dentro do selo.
      const truncated = await badges
        .nth(index)
        .evaluate((element) => element.scrollWidth > element.clientWidth + 1);
      expect(truncated).toBe(false);
    }

    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      ),
    ).toBe(false);
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});
