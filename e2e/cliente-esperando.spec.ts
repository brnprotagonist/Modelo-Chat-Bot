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
               'Cliente pediu para falar com uma pessoa',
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
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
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

test('avisa no acesso quem está esperando, fecha e volta pela faixa', async ({ page }) => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  const waiting = await seedWaiting(pool);
  try {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await signIn(page);

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    const item = popup.getByTestId('waiting-customer-item');
    await expect(item).toContainText(waiting.name);
    await expect(item).toContainText('quer falar com você');
    await expect(item).toContainText('há 5 min');
    await expect(popup).toContainText('0 de 1 resolvido');
    await page.screenshot({
      path: 'docs/engineering/evidence/clientes-esperando-1440.png',
      animations: 'disabled',
    });

    await popup.getByRole('button', { name: 'Resolver depois', exact: true }).click();
    await expect(popup).toBeHidden();
    const banner = page.getByTestId('human-attention-banner');
    await expect(banner).toContainText(`${waiting.name} está esperando você`);

    // A faixa continua em outra tela do painel.
    await page.getByRole('button', { name: 'Conversas', exact: true }).click();
    await expect(banner).toBeVisible();

    await banner.getByRole('button', { name: 'Atender agora', exact: true }).click();
    await expect(popup).toBeVisible();
    await item.getByRole('button', { name: 'Ver conversa', exact: true }).click();
    await expect(popup).toBeHidden();
    await expect(page).toHaveURL(/#conversas/);
    await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toContainText(
      waiting.name,
    );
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

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    await expect(popup).toContainText(waiting.name);
    await expect(popup).toContainText('há 2 h 30 min');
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

    const popup = page.getByRole('dialog', { name: 'Clientes esperando você', exact: true });
    await expect(popup).toBeVisible();
    await expectNoOverflow(page);
    await page.screenshot({
      path: 'docs/engineering/evidence/clientes-esperando-390.png',
      animations: 'disabled',
    });
    await popup.getByRole('button', { name: 'Ver conversa', exact: true }).click();

    await expect(popup).toBeHidden();
    await expect(page).toHaveURL(/#conversas/);
    await expect(page.getByRole('region', { name: 'Conversa aberta', exact: true })).toContainText(
      waiting.name,
    );
    await expect(page.getByTestId('human-attention-banner')).toBeVisible();
    await expectNoOverflow(page);
  } finally {
    await cleanup(pool, waiting);
    await pool.end();
  }
});
