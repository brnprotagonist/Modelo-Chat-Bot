import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL and the API fixture');

const tenant = '60606060-6060-4060-8060-606060606060';

type Waiting = { conversation: string; contact: string; name: string };

async function seedWaiting(pool: Pool, waitedMinutes = 5): Promise<Waiting> {
  const suffix = randomUUID().slice(0, 6);
  const waiting = { conversation: randomUUID(), contact: randomUUID(), name: `Joana ${suffix}` };
  await pool.query(
    'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES($1,$2,$3,$4,$5)',
    [waiting.contact, tenant, `fixture-espera-${suffix}`, waiting.name, 'Em atendimento'],
  );
  await pool.query(
    `INSERT INTO conversations(id,tenant_id,contact_id,control_state,control_updated_at)
     VALUES($1,$2,$3,'HUMAN_ACTIVE', now() - ($4 * interval '1 minute'))`,
    [waiting.conversation, tenant, waiting.contact, waitedMinutes + 1],
  );
  await pool.query(
    `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
     VALUES($1,$2,$3,'INBOUND','text','Quanto custa o treinamento?',
            now() - ($4 * interval '1 minute'))`,
    [tenant, waiting.conversation, `wamid.espera.${waiting.conversation}`, waitedMinutes + 1],
  );
  await pool.query(
    `INSERT INTO actionable_pendencies (
       tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
       required_permission, reason_code, opened_at
     ) VALUES ($1,'HUMAN_REQUEST',$2,'CONVERSATION',$3,$3,'ASSUMIR_CHAT',
               'Resposta automática bloqueada por regra comercial.',
               now() - ($4 * interval '1 minute'))`,
    [tenant, `espera-${waiting.conversation}`, waiting.conversation, waitedMinutes],
  );
  return waiting;
}

async function cleanup(pool: Pool, waiting: Waiting) {
  await pool.query('DELETE FROM actionable_pendencies WHERE tenant_id=$1 AND conversation_id=$2', [
    tenant,
    waiting.conversation,
  ]);
  await pool.query('DELETE FROM contacts WHERE tenant_id=$1 AND id=$2', [tenant, waiting.contact]);
}

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail', { exact: true }).fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    ),
  ).toBe(false);
}

test('avisa no acesso quem está esperando e devolve a conversa para a IA', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const waiting = await seedWaiting(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Cliente esperando você' });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(waiting.name);
    await expect(popup).toContainText('Esperando há 5 min');
    await expect(popup).toContainText('A IA volta sozinha 15 minutos depois');

    await popup.getByRole('button', { name: 'Ver depois' }).click();
    await expect(popup).toBeHidden();
    const banner = page.getByTestId('human-attention-banner');
    await expect(banner).toContainText(`${waiting.name} está esperando você`);
    await expect(banner).toContainText('A IA parou de responder');

    // A faixa continua em outra tela do painel.
    await page.getByRole('button', { name: 'Conversas', exact: true }).click();
    await expect(banner).toBeVisible();

    await banner.getByRole('button', { name: 'Atender agora' }).click();
    await expect(popup).toBeVisible();
    await popup.getByRole('button', { name: 'Devolver para a IA' }).click();
    await expect(banner).toBeHidden();
    await expect(popup).toBeHidden();

    const state = await pool.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id=$1 AND id=$2',
      [tenant, waiting.conversation],
    );
    expect(state.rows[0]?.control_state).toBe('AI_ACTIVE');
  } finally {
    await cleanup(pool, waiting);
    await pool.end();
  }
});

test('mostra a espera longa em duração de relógio no aviso', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const waiting = await seedWaiting(pool, 150);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Cliente esperando você' });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(waiting.name);
    await expect(popup).toContainText('Esperando há 2 h 30 min');
  } finally {
    await cleanup(pool, waiting);
    await pool.end();
  }
});

test('abre a conversa de quem está esperando direto do aviso, no celular', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const waiting = await seedWaiting(pool);
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Cliente esperando você' });
    await expect(popup).toBeVisible();
    await expectNoOverflow(page);
    await popup.getByRole('button', { name: 'Abrir conversa' }).click();

    await expect(popup).toBeHidden();
    await expect(page).toHaveURL(/#conversas/);
    await expect(page.getByRole('region', { name: 'Conversa aberta' })).toContainText(waiting.name);
    await expect(page.getByTestId('human-attention-banner')).toBeVisible();
    await expectNoOverflow(page);
  } finally {
    await cleanup(pool, waiting);
    await pool.end();
  }
});
