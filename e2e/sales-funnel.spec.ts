import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');

const api = 'http://localhost:3001/api';
const quoteContactId = 'b3420000-0000-4000-8000-000000000001';
const quoteRequestId = 'b3420000-0000-4000-8000-000000000004';

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha', { exact: true }).fill('segredo-teste');
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await expect(page.locator('.app-header')).toBeVisible({ timeout: 15_000 });
}

async function openCrm(page: Page) {
  await signIn(page);
  const crm = page.getByRole('link', { name: 'CRM', exact: true });
  await expect(crm).toBeVisible();
  await crm.click();
  await expect(page.getByRole('heading', { name: 'CRM', exact: true })).toBeVisible({
    timeout: 15_000,
  });
}

async function contactStage(page: Page, phone: string) {
  const response = await page.request.get(`${api}/crm/contacts?q=${phone}`);
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { items: Array<{ stage: string }> };
  return body.items[0]?.stage;
}

test('o card Aguardando orçamento envia o valor e move o contato para Orçamento enviado', async ({
  page,
}) => {
  await openCrm(page);

  const card = page.locator(`[data-card-id="${quoteContactId}"]`);
  await expect(card).toBeVisible({ timeout: 10_000 });
  // O card mostra a ação; o formulário do valor abre no pop-up, como no design.
  await card.getByRole('button', { name: 'Enviar orçamento', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Enviar orçamento', exact: true });
  const form = sheet.locator('form.crm-quote-card');
  await expect(form).toBeVisible({ timeout: 10_000 });
  await expect(form.getByText('Aguardando orçamento', { exact: true })).toBeVisible();
  await expect(form).toContainText('Sofá 3 lugares');
  await expect(form.getByText('2,10 m')).toBeVisible();

  await form.getByLabel('Valor (R$)', { exact: true }).fill('2.500,00');
  const sent = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/quote-requests/${quoteRequestId}/approve`) &&
      response.request().method() === 'POST',
  );
  await form.getByRole('button', { name: 'Enviar orçamento', exact: true }).click();
  expect((await sent).status()).toBe(201);

  // O valor saiu uma vez e o card deixa de pedir orçamento.
  await expect(card.getByRole('button', { name: 'Enviar orçamento', exact: true })).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(async () => {
      const response = await page.request.get(`${api}/crm/quotes`);
      const body = (await response.json()) as { items: Array<{ id: string }> };
      return body.items.some((item) => item.id === quoteRequestId);
    })
    .toBe(false);

  // O contato do painel aparece na Etapa seguinte.
  await expect.poll(() => contactStage(page, '5513993420001')).toBe('Orçamento enviado');
});

test('o card Comprovante enviado confirma o pagamento e move o contato para Comprou', async ({
  page,
}) => {
  await openCrm(page);

  const receipt = page.locator('[aria-label="Comprovante de Cliente Funil Compra"]');
  await expect(receipt).toBeVisible({ timeout: 10_000 });
  const card = page.locator('article.crm-card').filter({ has: receipt });
  await expect(card.locator('.crm-card-pending')).toContainText('Comprovante para conferir');

  await receipt.getByRole('button', { name: 'Confirmar pagamento', exact: true }).click();

  await expect(
    page.getByText('Pagamento confirmado. O contato foi para Comprou.', { exact: true }),
  ).toBeVisible();
  await expect(receipt).toHaveCount(0);
  await expect.poll(() => contactStage(page, '5513993420003')).toBe('Comprou');
});

test('Pagamento não identificado com motivo devolve o contato para Aguardando pagamento', async ({
  page,
}) => {
  await openCrm(page);

  const receipt = page.locator('[aria-label="Comprovante de Cliente Funil Comprovante"]');
  await expect(receipt).toBeVisible({ timeout: 10_000 });

  await receipt.getByRole('button', { name: 'Pagamento não identificado', exact: true }).click();
  await receipt
    .getByRole('textbox', { name: 'Motivo obrigatório', exact: true })
    .fill('Pix não localizado.');
  await receipt
    .getByRole('textbox', { name: 'Mensagem para o cliente', exact: true })
    .fill('Ainda não identificamos seu pagamento. Pode conferir o comprovante?');

  const sent = page.waitForResponse(
    (response) =>
      response.url().endsWith('/not-identified') && response.request().method() === 'POST',
  );
  await receipt.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  expect((await sent).status()).toBe(200);

  await expect(
    page.getByText('Mensagem enviada. O contato foi para Aguardando pagamento.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(receipt).toHaveCount(0);
  await expect.poll(() => contactStage(page, '5513993420002')).toBe('Aguardando pagamento');
});
