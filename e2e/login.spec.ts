import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';

test.skip(!process.env.TEST_DATABASE_URL, 'requires the real PostgreSQL integration seam');

async function signIn(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Robinson & Robinson Tapeçaria' })).toBeVisible();
}

test('Daniel signs in and sees only Robinson & Robinson', async ({ page }) => {
  await signIn(page);
  await expect(page.getByText('Daniel Prado')).toBeVisible();
  await expect(page.getByText('Outro Tenant')).toHaveCount(0);
});

test('a new WhatsApp message appears in Conversas through polling', async ({ page, request }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Conversas' }).click();
  await expect(page.getByRole('heading', { name: 'Conversas' })).toBeVisible();

  const body = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-e2e',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: {
                display_phone_number: '5513000000000',
                phone_number_id: 'phone-robinson-e2e',
              },
              contacts: [{ profile: { name: 'Ana E2E' }, wa_id: '5513777777777' }],
              messages: [
                {
                  from: '5513777777777',
                  id: 'wamid.e2e.ticket48',
                  timestamp: '1725000200',
                  type: 'text',
                  text: { body: 'Mensagem nova sem recarregar a página' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const signature = createHmac('sha256', 'e2e-meta-app-secret').update(body).digest('hex');
  const webhook = await request.post('http://localhost:3001/webhooks/meta/whatsapp', {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${signature}`,
    },
  });
  expect(webhook.ok()).toBeTruthy();

  await expect(page.getByText('Ana E2E')).toBeVisible({ timeout: 8_000 });
  await expect(page.getByText('Mensagem nova sem recarregar a página')).toBeVisible();
});
