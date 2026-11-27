import { expect, test, type Page } from '@playwright/test';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');

const paidReservationId = 'b3430000-0000-4000-8000-000000000006';
const busyReservationId = 'b3430000-0000-4000-8000-000000000016';

async function signIn(page: Page) {
  await page.goto('/');
  await page.getByLabel('E-mail').fill('daniel-e2e@example.test');
  await page.getByLabel('Senha').fill('segredo-teste');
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

async function reservation(page: Page, id: string) {
  const response = await page.request.get('http://localhost:3001/__e2e/reservations');
  expect(response.ok()).toBe(true);
  const rows = (await response.json()) as Array<{
    id: string;
    status: string;
    customer_confirmed_notified_at: string | null;
    google_event_id: string | null;
  }>;
  return rows.find((row) => row.id === id);
}

async function calendarEvents(page: Page) {
  const response = await page.request.get('http://localhost:3001/__e2e/calendar-events');
  expect(response.ok()).toBe(true);
  return (await response.json()) as Array<{ id: string; summary: string; status: string | null }>;
}

test('Confirmar pagamento confirma a reserva, o evento e avisa o cliente uma vez', async ({
  page,
}) => {
  await openCrm(page);

  const receipt = page.locator('[aria-label="Comprovante de Cliente Agenda Pago"]');
  await expect(receipt).toBeVisible({ timeout: 10_000 });
  await receipt.getByRole('button', { name: 'Confirmar pagamento', exact: true }).click();

  await expect(
    page.getByText('Pagamento confirmado. O contato foi para Comprou.', { exact: true }),
  ).toBeVisible();

  await expect
    .poll(async () => (await reservation(page, paidReservationId))?.status)
    .toBe('CONFIRMADA');
  await expect
    .poll(async () => (await reservation(page, paidReservationId))?.customer_confirmed_notified_at)
    .not.toBeNull();
  await expect
    .poll(async () => {
      const events = await calendarEvents(page);
      return events.find((event) => event.summary.includes('Cliente Agenda Pago'))?.summary;
    })
    .toBe('✅ Confirmado – Corte agenda – Cliente Agenda Pago');

  const confirmed = await reservation(page, paidReservationId);
  expect(confirmed?.google_event_id).toBe(`${paidReservationId.replaceAll('-', '')}r`);
});

test('Confirmar pagamento fora do prazo e com a vaga ocupada avisa o dono', async ({ page }) => {
  await openCrm(page);

  const receipt = page.locator('[aria-label="Comprovante de Cliente Agenda Ocupado"]');
  await expect(receipt).toBeVisible({ timeout: 10_000 });
  await receipt.getByRole('button', { name: 'Confirmar pagamento', exact: true }).click();

  await expect(
    page.getByText(/O horário de .+ não está mais livre\. Combine outro horário com o cliente\./),
  ).toBeVisible();
  await expect
    .poll(async () => (await reservation(page, busyReservationId))?.status)
    .toBe('EXPIRADA');
  const stored = await reservation(page, busyReservationId);
  expect(stored?.customer_confirmed_notified_at).toBeNull();
});
