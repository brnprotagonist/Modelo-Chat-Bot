import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenant = '60606060-6060-4060-8060-606060606060';

type SeedMessage = { type: string; body?: string | null };
type Seeded = {
  conversationId: string;
  contactId: string;
  name: string;
  phone: string;
};

type SeedOptions = {
  controlState?: 'AI_ACTIVE' | 'HUMAN_ACTIVE';
  messages?: SeedMessage[];
  opportunity?: boolean;
};

function digitsOf(value: string) {
  return [...value.replace(/-/g, '')].map((character) => parseInt(character, 16) % 10).join('');
}

async function seedConversation(pool: Pool, options: SeedOptions = {}): Promise<Seeded> {
  const suffix = randomUUID().slice(0, 6);
  const seeded: Seeded = {
    conversationId: randomUUID(),
    contactId: randomUUID(),
    name: `Contato ${suffix}`,
    phone: `5511${digitsOf(randomUUID()).slice(0, 9)}`,
  };
  await pool.query(
    'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES($1,$2,$3,$4,$5)',
    [seeded.contactId, tenant, seeded.phone, seeded.name, 'Em atendimento'],
  );
  const controlState = options.controlState ?? 'AI_ACTIVE';
  await pool.query(
    `INSERT INTO conversations(id,tenant_id,contact_id,control_state,control_updated_at)
     VALUES($1,$2,$3,$4, now() - interval '2 minutes')`,
    [seeded.conversationId, tenant, seeded.contactId, controlState],
  );

  const messages = options.messages ?? [{ type: 'text', body: `Mensagem de ${seeded.name}` }];
  for (const [index, message] of messages.entries()) {
    await pool.query(
      `INSERT INTO messages(
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES($1,$2,$3,'INBOUND',$4,$5,$6)`,
      [
        tenant,
        seeded.conversationId,
        `wamid.padrao.${seeded.conversationId}.${index}`,
        message.type,
        message.body ?? null,
        new Date(Date.now() - (messages.length - index) * 60_000),
      ],
    );
  }

  if (options.opportunity !== false) {
    await pool.query(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, 'DISCOVERY', 'QUENTE', '[]'::jsonb, '[]'::jsonb,
         'Motivo E2E da classificação.', 'Enviar o orçamento do treinamento.', 'REPLY_ONLY', $4::jsonb)`,
      [
        tenant,
        seeded.conversationId,
        seeded.contactId,
        JSON.stringify({
          facts: [],
          updates: [],
          objection: null,
          ownerSummary: 'Cliente pediu o orçamento do treinamento.',
        }),
      ],
    );
  }
  return seeded;
}

async function cleanup(pool: Pool, seeded: Seeded) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    seeded.conversationId,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, seeded.contactId]);
}

async function signIn(page: Page) {
  // A Pendência do seed abre o aviso de cliente esperando; esta spec testa as telas.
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

test('figurinha, foto e documento aparecem pelo nome, nunca pelo tipo cru', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedConversation(pool, {
    messages: [{ type: 'sticker' }, { type: 'image' }, { type: 'document' }],
  });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);

    await expect(contactCard(page, seeded.name).locator('.conv-preview')).toHaveText('Documento');
    await openConversation(page, seeded.name);

    const chat = page.getByRole('region', { name: 'Conversa aberta', exact: true });
    await expect(chat.locator('.conv-message-kind')).toHaveText(['Figurinha', 'Foto', 'Documento']);
    await expect(page.locator('.conversations-screen')).not.toContainText('Mensagem sticker');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('abre o mesmo contato no CRM, com o aviso de quem está atendendo e sem "Próximo passo"', async ({
  page,
}) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedConversation(pool, { controlState: 'HUMAN_ACTIVE' });
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);
    await openConversation(page, seeded.name);

    const details = page.getByLabel('Contexto comercial');
    await expect(details).toContainText(
      'Você está atendendo esta conversa. A IA volta 15 minutos depois da sua última resposta.',
    );
    await expect(details).not.toContainText(
      'A IA fica silenciosa enquanto a pendência está aberta.',
    );
    await expect(details).not.toContainText('Próximo passo');
    await expect(details).toContainText('Próxima ação');

    await details.getByRole('button', { name: 'Abrir no CRM', exact: true }).click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: seeded.name })).toBeVisible();
    await expect(dialog).toContainText(seeded.phone);
    await expect(dialog).toContainText('Próxima ação');
    await expect(dialog).not.toContainText('Próximo passo');
  } finally {
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('a falha da lista de conversas aparece uma vez só', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const seeded = await seedConversation(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);
    await openConversations(page);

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

    const tabs = page.locator('.attendance-tabs');
    await tabs.getByRole('button', { name: 'Pendências', exact: true }).click();
    await tabs.getByRole('button', { name: 'Conversas', exact: true }).click();

    const error = page.getByText('Não foi possível atualizar os dados. Tente novamente.');
    await expect(error).toHaveCount(1);
    await expect(page.locator('.page-feedback.error')).toHaveCount(0);
  } finally {
    await page.unrouteAll({ behavior: 'wait' });
    await cleanup(pool, seeded);
    await pool.end();
  }
});

test('os links do login têm a mesma cor e o mesmo sublinhado', async ({ page }) => {
  await page.goto('/');
  const links = [
    page.getByRole('button', { name: 'Esqueci a senha', exact: true }),
    page.getByRole('button', { name: 'Criar conta', exact: true }),
    page.getByRole('link', { name: 'Política de privacidade', exact: true }),
  ];
  const styles = await Promise.all(
    links.map((link) =>
      link.evaluate((element) => {
        const style = window.getComputedStyle(element);
        return { color: style.color, decoration: style.textDecorationLine };
      }),
    ),
  );
  expect(styles[0]?.decoration).toBe('underline');
  expect(styles[1]).toEqual(styles[0]);
  expect(styles[2]).toEqual(styles[0]);
});
