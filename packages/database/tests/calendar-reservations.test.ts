import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createCalendarReservationsStore } from '../src/calendar-reservations.js';
import { migrate } from '../src/index.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'a5000000-0000-4000-8000-000000000001';
const tenantB = 'a5000000-0000-4000-8000-000000000002';
const ownerA = 'auth-calendar-reservation-owner-a';
const ownerB = 'auth-calendar-reservation-owner-b';
const contactA = 'a5000000-0000-4000-8000-000000000011';
const conversationA = 'a5000000-0000-4000-8000-000000000021';
const contactB = 'a5000000-0000-4000-8000-000000000012';
const conversationB = 'a5000000-0000-4000-8000-000000000022';
const password = 'calendar-reservation-rls-test';

const service = {
  catalogItemId: 'svc_corte',
  name: 'Corte de cabelo',
  durationMinutes: 30,
  capacity: 1,
};

const settings = {
  timeZone: 'America/Sao_Paulo' as const,
  pixHoldMinutes: 30 as const,
  weeklyHours: [],
  services: [service],
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// A vaga nasce do relógio real: `confirmReservationForPayment` recusa reserva
// com `starts_at` no passado, então uma data fixa no arquivo vence e o teste
// passa a falhar sem nenhuma mudança no produto. As quatro bordas saem do mesmo
// instante, dois dias à frente, e a ordem entre elas é a única coisa que os
// testes observam.
const slotStartAt = new Date(Math.floor(Date.now() / MINUTE) * MINUTE + 2 * DAY);
const startsAt = slotStartAt;
const endsAt = new Date(slotStartAt.getTime() + 30 * MINUTE);
const overlappingStartsAt = new Date(slotStartAt.getTime() + 15 * MINUTE);
const overlappingEndsAt = new Date(slotStartAt.getTime() + 45 * MINUTE);

describeWithDatabase('Calendar provisional reservations', () => {
  let admin: Pool;
  let rlsPool: Pool;
  let concurrencyPool: Pool;
  let store: ReturnType<typeof createCalendarReservationsStore>;
  let concurrencyStore: ReturnType<typeof createCalendarReservationsStore>;
  let transactions: ReturnType<typeof createTenantTransaction>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'reservation-owner-a@example.test', 'Dono A'),
         ($2, 'reservation-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'calendar-reservation-tenant-a', 'Empresa Reserva A'),
         ($2, 'calendar-reservation-tenant-b', 'Empresa Reserva B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($3, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE
       SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, tenantB, ownerB],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, $2, 'reservation-contact-a', 'Cliente A'),
         ($3, $4, 'reservation-contact-b', 'Cliente B')
       ON CONFLICT (id) DO NOTHING`,
      [contactA, tenantA, contactB, tenantB],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id) VALUES
         ($1, $2, $3),
         ($4, $5, $6)
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, tenantA, contactA, conversationB, tenantB, contactB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_calendar_reservation_rls_test') THEN
          CREATE ROLE pulso_calendar_reservation_rls_test LOGIN PASSWORD '${password}' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_calendar_reservation_rls_test`,
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public
         TO pulso_calendar_reservation_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public
         TO pulso_calendar_reservation_rls_test`,
    ]);
    const url = new URL(databaseUrl);
    url.username = 'pulso_calendar_reservation_rls_test';
    url.password = password;
    const rlsUrl = url.toString();
    rlsPool = new Pool({ connectionString: rlsUrl });
    concurrencyPool = new Pool({ connectionString: rlsUrl, max: 12 });
    store = createCalendarReservationsStore(rlsPool);
    concurrencyStore = createCalendarReservationsStore(concurrencyPool);
    transactions = createTenantTransaction(rlsPool);
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM calendar_reservations WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
    await admin.query(`DELETE FROM google_calendar_settings WHERE tenant_id = ANY($1::uuid[])`, [
      [tenantA, tenantB],
    ]);
    await admin.query(
      `DELETE FROM tenant_google_calendar_connections WHERE tenant_id = ANY($1::uuid[])`,
      [[tenantA, tenantB]],
    );
    await admin.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES ($1, $2, $3::jsonb, $4::jsonb, now(), $5)`,
      [tenantA, settings.pixHoldMinutes, '[]', JSON.stringify(settings.services), ownerA],
    );
  });

  afterAll(async () => {
    if (concurrencyPool) await concurrencyPool.end();
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  function createInput(idempotencyKey: string) {
    return {
      tenantId: tenantA,
      conversationId: conversationA,
      catalogItemId: service.catalogItemId,
      customerName: 'Cliente A',
      startsAt,
      endsAt,
      idempotencyKey,
    };
  }

  it('blocks the slot up to capacity and frees it when the hold expires', async () => {
    const first = await store.createProvisionalReservation(createInput('hold-1'));
    expect(first).toMatchObject({
      ok: true,
      created: true,
      reservation: { status: 'AGUARDANDO_PIX', serviceName: 'Corte de cabelo' },
    });

    const second = await store.createProvisionalReservation(createInput('hold-2'));
    expect(second).toEqual({ ok: false, reason: 'sem_vaga' });

    await store.setReservationGoogleEvent(
      first.ok ? first.reservation.id : '00000000-0000-0000-0000-000000000000',
      'google-event-1',
    );
    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'`,
    );

    const third = await store.createProvisionalReservation({
      ...createInput('hold-3'),
      startsAt: overlappingStartsAt,
      endsAt: overlappingEndsAt,
    });
    expect(third).toMatchObject({ ok: true, created: true });

    await expect(
      store.listActiveReservations(tenantA, service.catalogItemId, startsAt, overlappingEndsAt),
    ).resolves.toEqual([{ start: overlappingStartsAt, end: overlappingEndsAt }]);

    await expect(store.claimExpiredReservations(10)).resolves.toMatchObject([
      { idempotencyKey: 'hold-1', status: 'EXPIRADA' },
    ]);
    await expect(
      store.listActiveReservations(tenantA, service.catalogItemId, startsAt, overlappingEndsAt),
    ).resolves.toEqual([{ start: overlappingStartsAt, end: overlappingEndsAt }]);
  });

  it('keeps a paused hold blocked and confirms it as a protected slot', async () => {
    const created = await store.createProvisionalReservation(createInput('paused-hold'));
    if (!created.ok) throw new Error('expected a reservation');
    await admin.query(
      `UPDATE calendar_reservations
       SET hold_paused_at = now(), hold_expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [created.reservation.id],
    );

    // O prazo original passou, mas o comprovante pausou a reserva: a
    // varredura não expira e a vaga continua presa (#462).
    await expect(store.claimExpiredReservations(10)).resolves.toEqual([]);
    await expect(
      store.listActiveReservations(tenantA, service.catalogItemId, startsAt, endsAt),
    ).resolves.toEqual([{ start: startsAt, end: endsAt }]);

    // O pagamento confirmado pelo dono aceita a reserva pausada e limpa a pausa.
    await expect(store.confirmReservationForPayment(tenantA, conversationA)).resolves.toMatchObject(
      {
        outcome: 'confirmed',
        reservation: { status: 'CONFIRMADA', paymentConfirmedAt: expect.any(Date) },
      },
    );
    const row = await admin.query<{ hold_paused_at: Date | null }>(
      `SELECT hold_paused_at FROM calendar_reservations WHERE id = $1`,
      [created.reservation.id],
    );
    expect(row.rows[0]!.hold_paused_at).toBeNull();
  });

  it('expires a paused reservation again after the owner resumes the hold', async () => {
    const created = await store.createProvisionalReservation(createInput('resumed-hold'));
    if (!created.ok) throw new Error('expected a reservation');
    await admin.query(
      `UPDATE calendar_reservations
       SET hold_paused_at = now(), hold_expires_at = now() + interval '30 minutes'
       WHERE id = $1`,
      [created.reservation.id],
    );
    await expect(store.claimExpiredReservations(10)).resolves.toEqual([]);

    // "Pagamento não identificado" devolve o prazo e limpa a pausa.
    await admin.query(
      `UPDATE calendar_reservations
       SET hold_paused_at = NULL, hold_expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [created.reservation.id],
    );
    await expect(store.claimExpiredReservations(10)).resolves.toMatchObject([
      { id: created.reservation.id, status: 'EXPIRADA' },
    ]);
  });

  it('marks payment confirmation before the Google work and never expires the paid slot', async () => {
    const created = await store.createProvisionalReservation(createInput('paid-hold'));
    if (!created.ok) throw new Error('expected a reservation');
    // O prazo do Pix segue aberto no instante do pagamento. O prazo padrão vem
    // do `now()` do banco e a vaga do relógio do Node; prendê-lo à vaga deixa o
    // teste indiferente a qualquer diferença entre os dois relógios.
    await admin.query(`UPDATE calendar_reservations SET hold_expires_at = $2 WHERE id = $1`, [
      created.reservation.id,
      startsAt,
    ]);

    const confirmed = await store.confirmReservationForPayment(tenantA, conversationA);
    expect(confirmed).toMatchObject({
      outcome: 'confirmed',
      reservation: { status: 'CONFIRMADA', paymentConfirmedAt: expect.any(Date) },
    });

    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'`,
    );
    await expect(store.claimExpiredReservations(10)).resolves.toEqual([]);
    await expect(
      store.listActiveReservations(tenantA, service.catalogItemId, startsAt, endsAt),
    ).resolves.toEqual([{ start: startsAt, end: endsAt }]);
    await expect(store.listReservationsPendingEventConfirmation(10)).resolves.toMatchObject([
      { id: created.reservation.id, status: 'CONFIRMADA', paymentConfirmedAt: expect.any(Date) },
    ]);
  });

  it('never touches an expired reservation whose slot is in the past', async () => {
    const created = await store.createProvisionalReservation(createInput('past-expired'));
    if (!created.ok) throw new Error('expected a reservation');
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), hold_expires_at = now() - interval '1 minute',
           cancel_reason = 'reservation_expired',
           starts_at = now() - interval '2 days',
           ends_at = now() - interval '2 days' + interval '30 minutes'
       WHERE id = $1`,
      [created.reservation.id],
    );

    await expect(store.confirmReservationForPayment(tenantA, conversationA)).resolves.toEqual({
      outcome: 'not_found',
    });
    const row = await admin.query<{ status: string; payment_confirmed_at: Date | null }>(
      `SELECT status, payment_confirmed_at FROM calendar_reservations WHERE id = $1`,
      [created.reservation.id],
    );
    expect(row.rows[0]).toEqual({ status: 'EXPIRADA', payment_confirmed_at: null });
    await expect(
      store.listActiveReservations(tenantA, service.catalogItemId, startsAt, endsAt),
    ).resolves.toEqual([]);
  });

  it('counts a paid expired reservation as an active slot until the sweep confirms it', async () => {
    const created = await store.createProvisionalReservation(createInput('paid-expired'));
    if (!created.ok) throw new Error('expected a reservation');
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), hold_expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [created.reservation.id],
    );

    await expect(store.confirmReservationForPayment(tenantA, conversationA)).resolves.toMatchObject(
      {
        outcome: 'restorable',
        reservation: { status: 'EXPIRADA', paymentConfirmedAt: expect.any(Date) },
      },
    );
    await expect(
      store.createProvisionalReservation({
        ...createInput('paid-expired-other'),
        startsAt: overlappingStartsAt,
        endsAt: overlappingEndsAt,
      }),
    ).resolves.toEqual({ ok: false, reason: 'sem_vaga' });
    await expect(store.claimExpiredReservations(10)).resolves.toEqual([]);
    await expect(
      store.listActiveReservations(tenantA, service.catalogItemId, startsAt, overlappingEndsAt),
    ).resolves.toEqual([{ start: startsAt, end: endsAt }]);
  });

  it('never exceeds capacity with ten parallel creations on separate connections', async () => {
    await admin.query(
      `UPDATE google_calendar_settings SET services = $2::jsonb WHERE tenant_id = $1`,
      [tenantA, JSON.stringify([{ ...service, capacity: 3 }])],
    );

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        concurrencyStore.createProvisionalReservation(createInput(`parallel-${index}`)),
      ),
    );

    expect(results.filter((result) => result.ok && result.created)).toHaveLength(3);
    expect(results.filter((result) => !result.ok && result.reason === 'sem_vaga')).toHaveLength(7);

    const stored = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(stored.rows[0]?.count).toBe(3);
  });

  it('returns the same reservation for a repeated idempotency key', async () => {
    const first = await store.createProvisionalReservation(createInput('same-key'));
    const second = await store.createProvisionalReservation(createInput('same-key'));

    expect(first).toMatchObject({ ok: true, created: true });
    expect(second).toMatchObject({ ok: true, created: false });
    if (!first.ok || !second.ok) throw new Error('expected two reservations');
    expect(second.reservation.id).toBe(first.reservation.id);
    expect(second.reservation.startsAt).toEqual(first.reservation.startsAt);

    const stored = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantA],
    );
    expect(stored.rows[0]?.count).toBe(1);
  });

  it('claims each expired hold once even with parallel claims', async () => {
    await admin.query(
      `UPDATE google_calendar_settings SET services = $2::jsonb WHERE tenant_id = $1`,
      [tenantA, JSON.stringify([{ ...service, capacity: 3 }])],
    );
    for (const key of ['expired-1', 'expired-2', 'expired-3']) {
      await expect(store.createProvisionalReservation(createInput(key))).resolves.toMatchObject({
        ok: true,
        created: true,
      });
    }
    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'`,
    );

    const [first, second] = await Promise.all([
      concurrencyStore.claimExpiredReservations(10),
      concurrencyStore.claimExpiredReservations(10),
    ]);
    const claimed = [...first, ...second].map((reservation) => reservation.id);
    expect(claimed).toHaveLength(3);
    expect(new Set(claimed).size).toBe(3);
    expect(first.concat(second).every((reservation) => reservation.status === 'EXPIRADA')).toBe(
      true,
    );

    await expect(store.claimExpiredReservations(10)).resolves.toEqual([]);
    const stored = await admin.query<{ status: string; expired_at: Date | null }>(
      `SELECT status, expired_at FROM calendar_reservations ORDER BY idempotency_key`,
    );
    expect(stored.rows.map((row) => row.status)).toEqual(['EXPIRADA', 'EXPIRADA', 'EXPIRADA']);
    expect(stored.rows.every((row) => row.expired_at instanceof Date)).toBe(true);
  });

  it('cancels once and queues the Google event for removal', async () => {
    const created = await store.createProvisionalReservation(createInput('cancel-1'));
    if (!created.ok) throw new Error('expected a reservation');

    await expect(
      store.setReservationGoogleEvent(created.reservation.id, 'google-cancel-1'),
    ).resolves.toBe(true);
    await expect(store.cancelReservation(created.reservation.id, 'Reagendado')).resolves.toBe(
      'cancelled',
    );
    await expect(store.cancelReservation(created.reservation.id, 'Reagendado')).resolves.toBe(
      'already_cancelled',
    );
    await expect(
      store.getOpenReservationForConversation(tenantA, conversationA),
    ).resolves.toBeNull();

    const pending = await store.listReservationsPendingEventRemoval(10);
    expect(pending).toMatchObject([
      { id: created.reservation.id, status: 'CANCELADA', cancelReason: 'Reagendado' },
    ]);
    await expect(store.markGoogleEventRemoved(created.reservation.id)).resolves.toBe(true);
    await expect(store.listReservationsPendingEventRemoval(10)).resolves.toEqual([]);
  });

  it('keeps reservations and the token ciphertext inside the tenant and the worker', async () => {
    await admin.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
       ) VALUES ($1, 'dono@example.test', 'v1.worker.cipher', '{}', now(), now())`,
      [tenantA],
    );
    const created = await store.createProvisionalReservation(createInput('rls-1'));
    if (!created.ok) throw new Error('expected a reservation');

    const ownRows = await transactions.asTenantActor(
      { authSubject: ownerA, tenantId: tenantA },
      async (client) =>
        (await client.query<{ tenant_id: string }>('SELECT tenant_id FROM calendar_reservations'))
          .rows,
    );
    expect(ownRows).toEqual([{ tenant_id: tenantA }]);

    const otherRows = await transactions.asTenantActor(
      { authSubject: ownerB, tenantId: tenantB },
      async (client) =>
        (await client.query<{ tenant_id: string }>('SELECT tenant_id FROM calendar_reservations'))
          .rows,
    );
    expect(otherRows).toEqual([]);

    await expect(store.loadGoogleRefreshTokenCiphertextForWorker(tenantA)).resolves.toBe(
      'v1.worker.cipher',
    );
    const otherConnection = await transactions.asTenantActor(
      { authSubject: ownerB, tenantId: tenantB },
      async (client) =>
        (
          await client.query<{ refresh_token_ciphertext: string | null }>(
            'SELECT refresh_token_ciphertext FROM tenant_google_calendar_connections',
          )
        ).rows,
    );
    expect(otherConnection).toEqual([]);

    const workerWithoutTenant = await transactions.asWorker(
      'sales',
      null,
      async (client) =>
        (
          await client.query<{ refresh_token_ciphertext: string | null }>(
            'SELECT refresh_token_ciphertext FROM tenant_google_calendar_connections',
          )
        ).rows,
    );
    expect(workerWithoutTenant).toEqual([]);

    const noPrincipal = await rlsPool.query<{ refresh_token_ciphertext: string | null }>(
      'SELECT refresh_token_ciphertext FROM tenant_google_calendar_connections',
    );
    expect(noPrincipal.rows).toEqual([]);
  });
});
