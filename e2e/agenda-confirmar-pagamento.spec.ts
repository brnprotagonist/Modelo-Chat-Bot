import { expect, test, type Page } from '@playwright/test';
import { Pool } from 'pg';
import { encryptSecret } from '../apps/api/src/kapso/crypto.js';

test.describe.configure({ retries: 0 });
test.skip(!process.env.TEST_DATABASE_URL, 'requires disposable PostgreSQL');

const tenantId = '60606060-6060-4060-8060-606060606060';
const service = {
  catalogItemId: 'svc_agenda_e2e_442',
  name: 'Corte agenda',
  durationMinutes: 30,
  capacity: 1,
};
const googleKey = Buffer.from(
  '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  'hex',
);

const paid = {
  suffix: 'paid',
  contactId: 'b3430000-0000-4000-8000-000000000001',
  conversationId: 'b3430000-0000-4000-8000-000000000002',
  opportunityId: 'b3430000-0000-4000-8000-000000000003',
  quoteRequestId: 'b3430000-0000-4000-8000-000000000004',
  verificationId: 'b3430000-0000-4000-8000-000000000005',
  reservationId: 'b3430000-0000-4000-8000-000000000006',
  contactName: 'Cliente Agenda Pago',
  phone: '5513993430001',
  externalMessageId: 'wamid.e2e.agenda.paid.in',
} as const;

const busy = {
  suffix: 'busy',
  contactId: 'b3430000-0000-4000-8000-000000000011',
  conversationId: 'b3430000-0000-4000-8000-000000000012',
  opportunityId: 'b3430000-0000-4000-8000-000000000013',
  quoteRequestId: 'b3430000-0000-4000-8000-000000000014',
  verificationId: 'b3430000-0000-4000-8000-000000000015',
  reservationId: 'b3430000-0000-4000-8000-000000000016',
  contactName: 'Cliente Agenda Ocupado',
  phone: '5513993430002',
  externalMessageId: 'wamid.e2e.agenda.busy.in',
} as const;

async function withPool(run: (pool: Pool) => Promise<void>) {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL });
  try {
    await run(pool);
  } finally {
    await pool.end();
  }
}

/** Fixture da agenda: uma reserva a confirmar e outra vencida com a vaga ocupada. */
async function seedAgendaFixture() {
  const startsAt = new Date(Date.now() + 3 * 24 * 60 * 60_000);
  startsAt.setUTCHours(14, 0, 0, 0);
  const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
  const payments = [
    {
      ...paid,
      status: 'AGUARDANDO_PIX',
      holdExpiresAt: new Date(Date.now() + 5 * 60_000),
    },
    { ...busy, status: 'EXPIRADA', holdExpiresAt: new Date(Date.now() - 60 * 60_000) },
  ];

  await withPool(async (pool) => {
    await pool.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES ($1, 30, '[]', $2::jsonb, now(), 'auth-e2e-owner')
       ON CONFLICT (tenant_id) DO UPDATE SET services = EXCLUDED.services`,
      [tenantId, JSON.stringify([service])],
    );
    await pool.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
       ) VALUES ($1, 'dono.e2e@example.test', $2, '{}', now(), now())
       ON CONFLICT (tenant_id) DO UPDATE
       SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
           disconnected_at = NULL`,
      [tenantId, encryptSecret('e2e-google-refresh-token', googleKey)],
    );
    await pool.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, 'Pix e2e', 'EMAIL', 'pix@e2e.test', 'Empresa E2E', true, true)
       ON CONFLICT (tenant_id, pix_key) DO NOTHING`,
      [tenantId],
    );

    for (const payment of payments) {
      await pool.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
         VALUES ($1, $2, $3, $4, 'Comprovante enviado')
         ON CONFLICT (id) DO UPDATE
         SET display_name = EXCLUDED.display_name, stage = EXCLUDED.stage`,
        [payment.contactId, tenantId, payment.phone, payment.contactName],
      );
      await pool.query(
        `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
         VALUES ($1, $2, $3, 'phone-robinson-e2e', 'HUMAN_ACTIVE')
         ON CONFLICT (id) DO UPDATE SET contact_id = EXCLUDED.contact_id`,
        [payment.conversationId, tenantId, payment.contactId],
      );
      await pool.query(
        `INSERT INTO messages (
           tenant_id, conversation_id, external_message_id, direction, message_type, text_body,
           sent_at, received_at
         ) VALUES ($1, $2, $3, 'INBOUND', 'text', 'Paguei o Pix da agenda.', now(), now())
         ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
        [tenantId, payment.conversationId, payment.externalMessageId],
      );
      await pool.query(
        `INSERT INTO opportunities (
           id, tenant_id, conversation_id, contact_id, commercial_stage, temperature,
           signals, signal_history, classification_reason, next_best_action,
           proposed_action, summary
         ) VALUES ($1, $2, $3, $4, 'PAYMENT_PENDING_VERIFICATION', 'QUENTE',
           '[]'::jsonb, '[]'::jsonb, 'Pagamento da agenda aguardando conferência.',
           'Conferir o pagamento.', 'REPLY_ONLY',
           '{"facts":[],"updates":[],"objection":null}'::jsonb)
         ON CONFLICT (id) DO UPDATE SET
           commercial_stage = EXCLUDED.commercial_stage,
           next_best_action = EXCLUDED.next_best_action`,
        [payment.opportunityId, tenantId, payment.conversationId, payment.contactId],
      );
      await pool.query(
        `INSERT INTO quote_requests (
           id, tenant_id, contact_id, conversation_id, opportunity_id,
           source_external_message_id, scope_snapshot, scope_fingerprint, status
         ) VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb, $7, 'SENT')
         ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status`,
        [
          payment.quoteRequestId,
          tenantId,
          payment.contactId,
          payment.conversationId,
          payment.opportunityId,
          payment.externalMessageId,
          `e2e-agenda-${payment.suffix}`,
        ],
      );
      await pool.query(
        `INSERT INTO quote_versions (
           tenant_id, quote_request_id, version, value_type, amount_cents, conditions,
           approved_by_auth_subject, approved_at, send_state, presented_at, expires_at
         ) VALUES ($1, $2, 1, 'FINAL', 9000, NULL, 'auth-e2e-owner', now(), 'SENT',
           now(), now() + interval '7 days')
         ON CONFLICT (tenant_id, quote_request_id, version) DO UPDATE SET
           amount_cents = EXCLUDED.amount_cents,
           send_state = EXCLUDED.send_state`,
        [tenantId, payment.quoteRequestId],
      );
      await pool.query(
        `INSERT INTO calendar_reservations (
           id, tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
           starts_at, ends_at, status, hold_expires_at, idempotency_key,
           google_event_id, cancel_reason, expired_at, confirmed_at
         ) VALUES (
           $1, $2, $3, $4, 'Corte agenda', $5, $6, $7, $8, $9, $10, $11,
           $12, $13, $14
         )
         ON CONFLICT (id) DO UPDATE SET
           status = EXCLUDED.status,
           hold_expires_at = EXCLUDED.hold_expires_at,
           hold_paused_at = NULL,
           google_event_id = EXCLUDED.google_event_id,
           cancel_reason = EXCLUDED.cancel_reason,
           expired_at = EXCLUDED.expired_at,
           confirmed_at = EXCLUDED.confirmed_at,
           customer_confirmed_notified_at = NULL,
           google_event_confirmed_at = NULL`,
        [
          payment.reservationId,
          tenantId,
          payment.conversationId,
          service.catalogItemId,
          payment.contactName,
          startsAt,
          endsAt,
          payment.status,
          payment.holdExpiresAt,
          `e2e-agenda-${payment.suffix}`,
          payment.reservationId.replaceAll('-', ''),
          payment.status === 'EXPIRADA' ? 'reservation_expired' : null,
          payment.status === 'EXPIRADA' ? new Date() : null,
          null,
        ],
      );
      await pool.query(
        `INSERT INTO payment_verifications (
           id, tenant_id, contact_id, conversation_id, opportunity_id, quote_request_id,
           quote_version, calendar_reservation_id, source_external_message_id,
           receipt_received_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $8, now(), now())
         ON CONFLICT (id) DO UPDATE SET
           status = 'PENDING_VERIFICATION',
           calendar_reservation_id = EXCLUDED.calendar_reservation_id,
           receipt_received_at = EXCLUDED.receipt_received_at,
           updated_at = EXCLUDED.updated_at`,
        [
          payment.verificationId,
          tenantId,
          payment.contactId,
          payment.conversationId,
          payment.opportunityId,
          payment.quoteRequestId,
          payment.reservationId,
          payment.externalMessageId,
        ],
      );
    }

    // A vaga da segunda conversa está ocupada por outra reserva confirmada.
    await pool.query(
      `INSERT INTO calendar_reservations (
         tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key, confirmed_at, created_at
       ) VALUES ($1, $2, $3, 'Corte agenda', 'Outro Cliente', $4, $5, 'CONFIRMADA', $4,
         'e2e-agenda-busy-other', now(), now() - interval '1 minute')
       ON CONFLICT (tenant_id, idempotency_key) DO UPDATE
       SET status = 'CONFIRMADA', confirmed_at = now(), created_at = now() - interval '1 minute'`,
      [tenantId, busy.conversationId, service.catalogItemId, startsAt, endsAt],
    );
  });
}

/** Remove tudo que o fixture criou para a suíte compartilhada continuar igual. */
async function cleanupAgendaFixture() {
  await withPool(async (pool) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const conversations = [paid.conversationId, busy.conversationId];
      const contacts = [paid.contactId, busy.contactId];
      const verifications = [paid.verificationId, busy.verificationId];
      await client.query(
        `DELETE FROM notification_attempts
         WHERE pendency_id IN (
           SELECT id FROM actionable_pendencies WHERE conversation_id = ANY($1::uuid[])
         )`,
        [conversations],
      );
      await client.query(
        `DELETE FROM actionable_pendencies
         WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[])`,
        [tenantId, conversations],
      );
      await client.query('DELETE FROM conversation_jobs WHERE conversation_id = ANY($1::uuid[])', [
        conversations,
      ]);
      await client.query(
        'DELETE FROM human_message_attempts WHERE conversation_id = ANY($1::uuid[])',
        [conversations],
      );
      await client.query(
        `DELETE FROM message_media
         WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ANY($1::uuid[]))`,
        [conversations],
      );
      await client.query(
        `DELETE FROM payment_verifications WHERE conversation_id = ANY($1::uuid[])`,
        [conversations],
      );
      await client.query(
        `DELETE FROM calendar_reservations
         WHERE tenant_id = $1 AND conversation_id = ANY($2::uuid[])`,
        [tenantId, conversations],
      );
      await client.query(
        `DELETE FROM quote_versions
         WHERE quote_request_id IN (
           SELECT id FROM quote_requests WHERE conversation_id = ANY($1::uuid[])
         )`,
        [conversations],
      );
      await client.query('DELETE FROM quote_requests WHERE conversation_id = ANY($1::uuid[])', [
        conversations,
      ]);
      await client.query(
        `DELETE FROM crm_opportunity_state
         WHERE opportunity_id IN (
           SELECT id FROM opportunities WHERE conversation_id = ANY($1::uuid[])
         )`,
        [conversations],
      );
      await client.query('DELETE FROM opportunities WHERE conversation_id = ANY($1::uuid[])', [
        conversations,
      ]);
      await client.query('DELETE FROM messages WHERE conversation_id = ANY($1::uuid[])', [
        conversations,
      ]);
      await client.query('DELETE FROM conversations WHERE id = ANY($1::uuid[])', [conversations]);
      await client.query('DELETE FROM crm_automation_events WHERE contact_id = ANY($1::uuid[])', [
        contacts,
      ]);
      await client.query('DELETE FROM crm_contact_profiles WHERE contact_id = ANY($1::uuid[])', [
        contacts,
      ]);
      await client.query('DELETE FROM privacy_requests WHERE contact_id = ANY($1::uuid[])', [
        contacts,
      ]);
      await client.query('DELETE FROM contacts WHERE id = ANY($1::uuid[])', [contacts]);
      await client.query(
        `DELETE FROM audit_events
         WHERE tenant_id = $1 AND target_type = 'PAYMENT_VERIFICATION'
           AND target_id = ANY($2::uuid[])`,
        [tenantId, verifications],
      );
      await client.query('DELETE FROM google_calendar_oauth_states WHERE tenant_id = $1', [
        tenantId,
      ]);
      await client.query('DELETE FROM google_calendar_settings WHERE tenant_id = $1', [tenantId]);
      await client.query('DELETE FROM tenant_payment_methods WHERE tenant_id = $1', [tenantId]);
      await client.query('DELETE FROM tenant_google_calendar_connections WHERE tenant_id = $1', [
        tenantId,
      ]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}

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

async function reservation(page: Page, id: string) {
  const response = await page.request.get('http://localhost:3001/__e2e/reservations');
  expect(response.ok()).toBe(true);
  const rows = (await response.json()) as Array<{
    id: string;
    status: string;
    customer_confirmed_notified_at: string | null;
    google_event_id: string | null;
    hold_expires_at: string;
    hold_paused_at: string | null;
  }>;
  return rows.find((row) => row.id === id);
}

async function sentMessages(page: Page) {
  const response = await page.request.get('http://localhost:3001/__e2e/sent-messages');
  expect(response.ok()).toBe(true);
  return (await response.json()) as Array<{ to: string; body: string; sentAt: string }>;
}

function normalized(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

async function calendarEvents(page: Page) {
  const response = await page.request.get('http://localhost:3001/__e2e/calendar-events');
  expect(response.ok()).toBe(true);
  return (await response.json()) as Array<{ id: string; summary: string; status: string | null }>;
}

test.beforeEach(async () => {
  await seedAgendaFixture();
});

test.afterEach(async () => {
  await cleanupAgendaFixture();
});

test.afterAll(async () => {
  await cleanupAgendaFixture();
});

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
    .poll(async () => (await reservation(page, paid.reservationId))?.status)
    .toBe('CONFIRMADA');
  await expect
    .poll(async () => (await reservation(page, paid.reservationId))?.customer_confirmed_notified_at)
    .not.toBeNull();
  await expect
    .poll(async () => {
      const events = await calendarEvents(page);
      return events.find((event) => event.summary.includes('Cliente Agenda Pago'))?.summary;
    })
    .toBe('✅ Confirmado – Corte agenda – Cliente Agenda Pago');

  const confirmed = await reservation(page, paid.reservationId);
  expect(confirmed?.google_event_id).toBe(`${paid.reservationId.replaceAll('-', '')}r`);

  await expect
    .poll(async () => {
      const messages = await sentMessages(page);
      return [...messages].reverse().find((message) => message.to === paid.phone)?.body;
    })
    .toContain('Pagamento confirmado! Corte agenda agendado para');
});

test('Pagamento não identificado envia o texto fixo e devolve 30 minutos à reserva', async ({
  page,
}) => {
  await openCrm(page);

  const receipt = page.locator('[aria-label="Comprovante de Cliente Agenda Pago"]');
  await expect(receipt).toBeVisible({ timeout: 10_000 });
  await receipt.getByRole('button', { name: 'Pagamento não identificado', exact: true }).click();
  await receipt.getByLabel('Motivo obrigatório').fill('Pix não localizado na conta da empresa.');

  const expected =
    'Ainda não localizamos seu Pix de R$ 90,00. Pode conferir se foi para a chave pix@e2e.test? Se já enviou, me manda o comprovante de novo.';
  await expect
    .poll(async () => normalized(await receipt.getByLabel('Mensagem para o cliente').inputValue()))
    .toBe(normalized(expected));

  await receipt.getByRole('button', { name: 'Enviar mensagem', exact: true }).click();
  await expect(
    page.getByText('Mensagem enviada. O contato foi para Aguardando pagamento.', { exact: true }),
  ).toBeVisible();

  await expect
    .poll(async () => {
      const messages = await sentMessages(page);
      return normalized(
        [...messages].reverse().find((message) => message.to === paid.phone)?.body ?? '',
      );
    })
    .toBe(normalized(expected));

  const resumed = await reservation(page, paid.reservationId);
  expect(resumed?.status).toBe('AGUARDANDO_PIX');
  expect(resumed?.hold_paused_at).toBeNull();
  expect(new Date(resumed!.hold_expires_at).getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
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
    .poll(async () => (await reservation(page, busy.reservationId))?.status)
    .toBe('EXPIRADA');
  const stored = await reservation(page, busy.reservationId);
  expect(stored?.customer_confirmed_notified_at).toBeNull();
});
