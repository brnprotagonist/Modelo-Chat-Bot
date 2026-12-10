import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import type { CalendarReservation } from '@pulso/database';
import {
  createCalendarReservations,
  type ReserveSlotInput,
} from '../src/integrations/calendar-reservations.js';
import {
  createReservationExpirySweep,
  reservationExpiryDelay,
  startReservationExpiryWorker,
  wakeExpiryOnReservationChange,
  type ReservationExpiryDeps,
} from '../src/integrations/reservation-expiry.js';
import {
  createGoogleCalendarOAuth,
  GOOGLE_CALENDAR_EVENTS_ENDPOINT,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';
import { encryptSecret } from '../src/kapso/crypto.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = 'e7000000-0000-4000-8000-000000000001';
const tenantB = 'e7000000-0000-4000-8000-000000000002';
const contactA = 'e7000000-0000-4000-8000-000000000011';
const contactB = 'e7000000-0000-4000-8000-000000000012';
const conversationA = 'e7000000-0000-4000-8000-000000000021';
const conversationB = 'e7000000-0000-4000-8000-000000000022';
const phoneA = 'phone-reservation-a';
const phoneB = 'phone-reservation-b';
const externalMessageA = 'wamid.reservation-a';
const externalMessageB = 'wamid.reservation-b';
const ownerA = 'auth-reservation-event-owner-a';
const ownerB = 'auth-reservation-event-owner-b';

const encryptionKey = Buffer.from('55'.repeat(32), 'hex');
const serviceId = 'svc_corte_reserva';
const service = {
  catalogItemId: serviceId,
  name: 'Corte de cabelo',
  durationMinutes: 30,
  capacity: 1,
};
const otherService = {
  catalogItemId: 'svc_escova_reserva',
  name: 'Escova',
  durationMinutes: 45,
  capacity: 1,
};

const startsAt = new Date('2026-12-01T13:00:00.000Z');
const endsAt = new Date('2026-12-01T13:30:00.000Z');
const now = new Date('2026-11-27T12:00:00.000Z');

type GoogleCall = { url: string; method: string; body: string | undefined };

function createFakeGoogle() {
  const state = {
    insertStatus: 201,
    deleteStatuses: [] as number[],
    deleteStatusById: new Map<string, number>(),
    inserts: [] as GoogleCall[],
    deletes: [] as GoogleCall[],
    tokenCalls: 0,
  };
  const fetch: GoogleCalendarFetch = async (url, init) => {
    if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
      state.tokenCalls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: `access-reservation-${state.tokenCalls}`,
          expires_in: 3600,
        }),
      };
    }
    if (url.startsWith(GOOGLE_CALENDAR_EVENTS_ENDPOINT)) {
      const call = { url, method: init.method, body: init.body };
      if (init.method === 'POST') {
        state.inserts.push(call);
        return {
          ok: state.insertStatus < 400,
          status: state.insertStatus,
          json: async () => ({}),
        };
      }
      if (init.method === 'DELETE') {
        state.deletes.push(call);
        const eventId = decodeURIComponent(url.slice(GOOGLE_CALENDAR_EVENTS_ENDPOINT.length + 1));
        const status = state.deleteStatusById.get(eventId) ?? state.deleteStatuses.shift() ?? 204;
        return { ok: status < 400, status, json: async () => ({}) };
      }
    }
    throw new Error(`unexpected Google call: ${init.method} ${url}`);
  };
  return { fetch, state };
}

function makeCalendar(google: ReturnType<typeof createFakeGoogle>) {
  const oauth = createGoogleCalendarOAuth({
    clientId: 'google-client-reservation',
    clientSecret: 'google-client-secret-reservation',
    fetch: google.fetch,
    now: () => now.getTime(),
  });
  return createCalendarReservations({
    database: database,
    google: oauth,
    encryptionKey,
    request: google.fetch,
    now: () => now.getTime(),
  });
}

let database: ReturnType<typeof createDatabase>;
let admin: Pool;

describeWithDatabase('calendar reservation Google events and expiry', () => {
  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
         ($1, 'reservation-event-owner-a@example.test', 'Dono A'),
         ($2, 'reservation-event-owner-b@example.test', 'Dono B')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [ownerA, ownerB],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'calendar-event-tenant-a', 'Empresa Evento A'),
         ($2, 'calendar-event-tenant-b', 'Empresa Evento B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $3, 'OWNER', true),
         ($2, $4, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE
       SET role = EXCLUDED.role, is_active = true`,
      [tenantA, tenantB, ownerA, ownerB],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES
         ($1, $3),
         ($2, $4)
       ON CONFLICT (phone_number_id) DO NOTHING`,
      [phoneA, phoneB, tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, $2, 'reservation-event-contact-a', 'Cliente A'),
         ($3, $4, 'reservation-event-contact-b', 'Cliente B')
       ON CONFLICT (id) DO NOTHING`,
      [contactA, tenantA, contactB, tenantB],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id) VALUES
         ($1, $2, $3, $4),
         ($5, $6, $7, $8)
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, tenantA, contactA, phoneA, conversationB, tenantB, contactB, phoneB],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES
         ($1, $2, $3, 'text', 'Quero agendar', now(), 'INBOUND'),
         ($4, $5, $6, 'text', 'Quero agendar', now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantA, conversationA, externalMessageA, tenantB, conversationB, externalMessageB],
    );
    await admin.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES
         ($1, 30, '[]', $3::jsonb, now(), $5),
         ($2, 30, '[]', $4::jsonb, now(), $6)
       ON CONFLICT (tenant_id) DO UPDATE
       SET services = EXCLUDED.services, pix_hold_minutes = EXCLUDED.pix_hold_minutes`,
      [
        tenantA,
        tenantB,
        JSON.stringify([service, otherService]),
        JSON.stringify([service, otherService]),
        ownerA,
        ownerB,
      ],
    );
    await admin.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
       ) VALUES
         ($1, 'dono-a@example.test', $3, '{}', now(), now()),
         ($2, 'dono-b@example.test', $4, '{}', now(), now())
       ON CONFLICT (tenant_id) DO UPDATE
       SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
           connected_at = EXCLUDED.connected_at,
           disconnected_at = NULL`,
      [
        tenantA,
        tenantB,
        encryptSecret('refresh-reservation-a', encryptionKey),
        encryptSecret('refresh-reservation-b', encryptionKey),
      ],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM calendar_reservations`);
    await admin.query(`DELETE FROM conversation_jobs`);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await admin?.end();
  });

  function reserveInput(overrides: Partial<ReserveSlotInput> = {}): ReserveSlotInput {
    return {
      tenantId: tenantA,
      conversationId: conversationA,
      catalogItemId: serviceId,
      start: startsAt,
      customerName: 'Cliente A',
      idempotencyKey: 'reservation-key',
      ...overrides,
    };
  }

  async function expireAllReservations() {
    await admin.query(
      `UPDATE calendar_reservations SET hold_expires_at = now() - interval '1 minute'`,
    );
  }

  function expirySweep(
    google: ReturnType<typeof createFakeGoogle>,
    onExpired?: (reservation: CalendarReservation) => void,
  ) {
    const oauth = createGoogleCalendarOAuth({
      clientId: 'google-client-reservation',
      clientSecret: 'google-client-secret-reservation',
      fetch: google.fetch,
      now: () => now.getTime(),
    });
    return createReservationExpirySweep({
      database,
      google: oauth,
      encryptionKey,
      request: google.fetch,
      now: () => now.getTime(),
      ...(onExpired ? { onExpired } : {}),
    });
  }

  it('creates the reservation and one transparent event with the derived id and summary', async () => {
    const google = createFakeGoogle();
    const calendar = makeCalendar(google);
    const result = await calendar.reserveSlot(reserveInput());

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const eventId = result.reservation.id.replaceAll('-', '');
    expect(result.reservation.googleEventId).toBe(eventId);
    expect(google.state.inserts).toHaveLength(1);

    const insert = google.state.inserts[0]!;
    expect(insert.url).toBe(`${GOOGLE_CALENDAR_EVENTS_ENDPOINT}?sendUpdates=none`);
    expect(insert.method).toBe('POST');
    expect(JSON.parse(insert.body ?? '{}')).toEqual({
      id: eventId,
      summary: '⏳ Aguardando Pix – Corte de cabelo – Cliente A',
      start: { dateTime: '2026-12-01T13:00:00.000Z', timeZone: 'America/Sao_Paulo' },
      end: { dateTime: '2026-12-01T13:30:00.000Z', timeZone: 'America/Sao_Paulo' },
      transparency: 'transparent',
      reminders: { useDefault: true },
    });

    const stored = await admin.query<{ google_event_id: string; status: string }>(
      `SELECT google_event_id, status FROM calendar_reservations WHERE id = $1`,
      [result.reservation.id],
    );
    expect(stored.rows[0]).toEqual({ google_event_id: eventId, status: 'AGUARDANDO_PIX' });
  });

  it('cancels the reservation and frees the slot when Google fails the insert', async () => {
    const google = createFakeGoogle();
    google.state.insertStatus = 500;
    const calendar = makeCalendar(google);

    const result = await calendar.reserveSlot(reserveInput({ idempotencyKey: 'google-fail' }));

    expect(result).toEqual({ ok: false, reason: 'google_error' });
    expect(google.state.inserts).toHaveLength(1);
    const stored = await admin.query<{ status: string; cancel_reason: string | null }>(
      `SELECT status, cancel_reason FROM calendar_reservations`,
    );
    expect(stored.rows).toEqual([{ status: 'CANCELADA', cancel_reason: 'google_error' }]);
    await expect(
      database.listActiveReservations(tenantA, serviceId, startsAt, endsAt),
    ).resolves.toEqual([]);
  });

  it('repeating the idempotency key creates no second reservation and no second event', async () => {
    const google = createFakeGoogle();
    const calendar = makeCalendar(google);
    const first = await calendar.reserveSlot(reserveInput({ idempotencyKey: 'same-key' }));
    const second = await calendar.reserveSlot(reserveInput({ idempotencyKey: 'same-key' }));

    expect(first).toMatchObject({ ok: true, created: true });
    expect(second).toMatchObject({ ok: true, created: false });
    if (!first.ok || !second.ok) return;
    expect(second.reservation.id).toBe(first.reservation.id);
    expect(google.state.inserts).toHaveLength(1);
    const stored = await admin.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM calendar_reservations`,
    );
    expect(stored.rows[0]?.count).toBe(1);
  });

  it('cancels before payment, removes the event and leaves a failed removal pending', async () => {
    const google = createFakeGoogle();
    const calendar = makeCalendar(google);
    const reserved = await calendar.reserveSlot(
      reserveInput({ idempotencyKey: 'cancel-before-pix' }),
    );
    if (!reserved.ok) throw new Error('expected a reservation');

    google.state.deleteStatuses.push(500);
    const failed = await calendar.cancelProvisionalReservation({
      tenantId: tenantA,
      reservationId: reserved.reservation.id,
      reason: 'Reagendado',
    });
    expect(failed).toEqual({ status: 'cancelled', eventRemoved: false });
    await expect(
      database.listActiveReservations(tenantA, serviceId, startsAt, endsAt),
    ).resolves.toEqual([]);
    await expect(database.listReservationsPendingEventRemoval(10)).resolves.toMatchObject([
      { id: reserved.reservation.id, status: 'CANCELADA', googleEventRemovedAt: null },
    ]);

    google.state.deleteStatuses.push(204);
    const retried = await calendar.cancelProvisionalReservation({
      tenantId: tenantA,
      reservationId: reserved.reservation.id,
      reason: 'Reagendado',
    });
    expect(retried).toEqual({ status: 'already_cancelled', eventRemoved: true });
    await expect(database.listReservationsPendingEventRemoval(10)).resolves.toEqual([]);
  });

  it('expires the hold, removes the event and wakes the conversation once', async () => {
    const google = createFakeGoogle();
    const calendar = makeCalendar(google);
    const reserved = await calendar.reserveSlot(reserveInput({ idempotencyKey: 'expiry-once' }));
    if (!reserved.ok) throw new Error('expected a reservation');
    const eventId = reserved.reservation.googleEventId!;
    await expireAllReservations();

    const onExpired = vi.fn();
    const sweep = expirySweep(google, onExpired);
    const first = await sweep.runReservationExpirySweep({ now });
    expect(first).toMatchObject({ expired: 1, eventsRemoved: 1, woken: 1 });
    expect(onExpired).toHaveBeenCalledTimes(1);

    const stored = await admin.query<{
      status: string;
      google_event_removed_at: Date | null;
      expired_at: Date | null;
    }>(`SELECT status, google_event_removed_at, expired_at FROM calendar_reservations`);
    expect(stored.rows[0]?.status).toBe('EXPIRADA');
    expect(stored.rows[0]?.google_event_removed_at).toBeInstanceOf(Date);
    expect(stored.rows[0]?.expired_at).toBeInstanceOf(Date);
    expect(google.state.deletes).toEqual([
      {
        url: `${GOOGLE_CALENDAR_EVENTS_ENDPOINT}/${eventId}`,
        method: 'DELETE',
        body: undefined,
      },
    ]);

    const jobs = await admin.query<{ generation: number; processed_generation: number }>(
      `SELECT generation::int AS generation, processed_generation::int AS processed_generation
       FROM conversation_jobs WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantA, conversationA],
    );
    expect(jobs.rows).toEqual([{ generation: 1, processed_generation: 0 }]);

    const second = await sweep.runReservationExpirySweep({ now });
    expect(second).toMatchObject({ expired: 0, eventsRemoved: 0, woken: 0 });
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(google.state.deletes).toHaveLength(1);
    const jobsAfter = await admin.query<{ generation: number }>(
      `SELECT generation::int AS generation FROM conversation_jobs
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantA, conversationA],
    );
    expect(jobsAfter.rows).toEqual([{ generation: 1 }]);

    await expect(
      database.getLatestReservationForConversation(tenantA, conversationA),
    ).resolves.toMatchObject({
      status: 'EXPIRADA',
      cancelReason: 'reservation_expired',
      expiredAt: expect.any(Date),
    });
  });

  it('retries a failed event removal on a later sweep without waking again', async () => {
    const google = createFakeGoogle();
    google.state.deleteStatuses.push(500, 500);
    const calendar = makeCalendar(google);
    const reserved = await calendar.reserveSlot(reserveInput({ idempotencyKey: 'retry-delete' }));
    if (!reserved.ok) throw new Error('expected a reservation');
    await expireAllReservations();

    const onExpired = vi.fn();
    const sweep = expirySweep(google, onExpired);
    const first = await sweep.runReservationExpirySweep({ now });
    expect(first).toMatchObject({ expired: 1, eventsRemoved: 0, woken: 1, pendingRetried: 1 });
    expect(onExpired).toHaveBeenCalledTimes(1);
    const pendingRow = await admin.query<{ google_event_removed_at: Date | null }>(
      `SELECT google_event_removed_at FROM calendar_reservations`,
    );
    expect(pendingRow.rows[0]?.google_event_removed_at).toBeNull();

    const second = await sweep.runReservationExpirySweep({ now });
    expect(second).toMatchObject({
      expired: 0,
      eventsRemoved: 0,
      woken: 0,
      pendingRetried: 1,
      pendingRemoved: 1,
    });
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(google.state.deletes).toHaveLength(3);
    const removed = await admin.query<{ google_event_removed_at: Date | null }>(
      `SELECT google_event_removed_at FROM calendar_reservations`,
    );
    expect(removed.rows[0]?.google_event_removed_at).toBeInstanceOf(Date);
  });

  it('keeps expiring other tenants when one tenant Google delete fails', async () => {
    const google = createFakeGoogle();
    const calendar = makeCalendar(google);
    const reservedA = await calendar.reserveSlot(reserveInput({ idempotencyKey: 'tenant-a' }));
    const reservedB = await calendar.reserveSlot(
      reserveInput({
        tenantId: tenantB,
        conversationId: conversationB,
        customerName: 'Cliente B',
        idempotencyKey: 'tenant-b',
      }),
    );
    if (!reservedA.ok || !reservedB.ok) throw new Error('expected two reservations');
    google.state.deleteStatusById.set(reservedA.reservation.googleEventId!, 500);
    await expireAllReservations();

    const onExpired = vi.fn();
    const sweep = expirySweep(google, onExpired);
    const result = await sweep.runReservationExpirySweep({ now });

    expect(result).toMatchObject({ expired: 2, eventsRemoved: 1, woken: 2 });
    expect(onExpired).toHaveBeenCalledTimes(2);
    const stored = await admin.query<{ tenant_id: string; google_event_removed_at: Date | null }>(
      `SELECT tenant_id, google_event_removed_at FROM calendar_reservations ORDER BY tenant_id`,
    );
    expect(stored.rows).toEqual([
      { tenant_id: tenantA, google_event_removed_at: null },
      { tenant_id: tenantB, google_event_removed_at: expect.any(Date) },
    ]);
  });
});

describe('reservation expiry schedule', () => {
  // O worker dorme até o vencimento, mas nunca além do slot ocioso de 3 h
  // alinhado ao topo do bloco. Estes testes fixam o relógio para não depender
  // de onde o CI cai em relação ao slot.
  /** 12:07Z: faltam 173 min para o slot das 15:00Z, longe da janela avançada. */
  const FAR_FROM_SLOT = Date.UTC(2026, 10, 23, 12, 7);
  /** 20:59Z: falta 1 min para o slot das 21:00Z. */
  const BEFORE_SLOT = Date.UTC(2026, 10, 23, 20, 59);

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function startStubWorker(input: {
    nextReservationExpiryAt: () => Promise<Date | null>;
    claimExpiredReservations?: () => Promise<CalendarReservation[]>;
  }) {
    const claimExpiredReservations = vi.fn(
      input.claimExpiredReservations ?? (async () => [] as CalendarReservation[]),
    );
    const listReservationsPendingEventRemoval = vi.fn(async () => []);
    const listReservationsPendingEventConfirmation = vi.fn(async () => []);
    const nextReservationExpiryAt = vi.fn(input.nextReservationExpiryAt);
    const wakeSalesWorkerForConversation = vi.fn().mockResolvedValue(true);
    const worker = startReservationExpiryWorker({
      database: {
        claimExpiredReservations,
        listReservationsPendingEventRemoval,
        listReservationsPendingEventConfirmation,
        nextReservationExpiryAt,
        wakeSalesWorkerForConversation,
      } as unknown as ReservationExpiryDeps['database'],
      google: null,
      encryptionKey: null,
    });
    return { worker, claimExpiredReservations, nextReservationExpiryAt };
  }

  it('does not poll the database while nothing is due', async () => {
    // Fixa o relógio longe do slot de 3 h: sem isso, o teto do slot entra na
    // janela avançada e a varredura do slot aparece como consulta extra.
    vi.setSystemTime(FAR_FROM_SLOT);
    const dueAt = new Date(Date.now() + 45 * 60_000);
    const { worker, claimExpiredReservations, nextReservationExpiryAt } = startStubWorker({
      nextReservationExpiryAt: async () => dueAt,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(1);
    expect(nextReservationExpiryAt).toHaveBeenCalledTimes(1);

    // Nada vence em 44 minutos: nenhuma consulta extra, ao contrário do poll de 60 s.
    await vi.advanceTimersByTimeAsync(44 * 60_000);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(1);
    expect(nextReservationExpiryAt).toHaveBeenCalledTimes(1);
    worker.stop();
  });

  it('queries once more at the shared idle slot when it comes before the due time', async () => {
    vi.setSystemTime(BEFORE_SLOT);
    // O vencimento está a 45 min, mas o slot das 21:00Z chega em 1 min e é o teto.
    expect(reservationExpiryDelay(null, BEFORE_SLOT)).toBe(60_000);
    const dueAt = new Date(BEFORE_SLOT + 45 * 60_000);
    const { worker, claimExpiredReservations, nextReservationExpiryAt } = startStubWorker({
      nextReservationExpiryAt: async () => dueAt,
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(1);

    // Até 1 ms antes do slot nada vence e nada é consultado.
    await vi.advanceTimersByTimeAsync(59_999);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(1);

    // No slot a varredura de recuperação roda mesmo sem vencimento: é intencional.
    await vi.advanceTimersByTimeAsync(1);
    expect(Date.now()).toBe(BEFORE_SLOT + 60_000);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(2);
    expect(nextReservationExpiryAt).toHaveBeenCalledTimes(2);

    // O slot seguinte só chega 3 h depois; o vencimento de 45 min não antecipa nada.
    await vi.advanceTimersByTimeAsync(44 * 60_000);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(2);
    worker.stop();
  });

  it('expires a due reservation within 5 s of the due time', async () => {
    vi.setSystemTime(FAR_FROM_SLOT);
    const dueAt = Date.now() + 20_000;
    const claimed = {
      id: 'e7000000-0000-4000-8000-00000000ffff',
      tenantId: tenantA,
      conversationId: conversationA,
      googleEventId: null,
      googleEventRemovedAt: null,
    } as unknown as CalendarReservation;
    const claimExpiredReservations = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([claimed]);
    const { worker } = startStubWorker({
      nextReservationExpiryAt: vi
        .fn()
        .mockResolvedValueOnce(new Date(dueAt))
        .mockResolvedValue(null),
      claimExpiredReservations,
    });

    await vi.advanceTimersByTimeAsync(19_999);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(5_000);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(2);
    expect(Date.now() - dueAt).toBeLessThanOrEqual(5_000);
    worker.stop();
  });

  it('caps a far due time at the shared idle slot and honors wake()', async () => {
    const nextReservationExpiryAt = vi.fn(async () => null);
    const clock = FAR_FROM_SLOT;
    vi.setSystemTime(clock);
    expect(reservationExpiryDelay(null, clock)).toBe(173 * 60_000);
    expect(reservationExpiryDelay(new Date(clock + 10 * 60_000), clock)).toBe(10 * 60_000 + 1_000);

    const { worker, claimExpiredReservations } = startStubWorker({ nextReservationExpiryAt });
    await vi.advanceTimersByTimeAsync(0);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(1);
    worker.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(claimExpiredReservations).toHaveBeenCalledTimes(2);
    worker.stop();
  });
});

describe('wake on reservation change', () => {
  it('calls wake() when a reservation is created, cancelled or confirmed', async () => {
    const wake = vi.fn();
    const reserveSlot = vi.fn(async () => ({ ok: true }) as { ok: boolean });
    const cancelProvisionalReservation = vi.fn(async () => ({ status: 'cancelled' }));
    const confirmReservationAfterPayment = vi.fn(async () => ({ reservation: null }));
    const reservations = {
      reserveSlot,
      cancelProvisionalReservation,
      confirmReservationAfterPayment,
      finishPaymentConfirmation: vi.fn(),
    };

    const wrapped = wakeExpiryOnReservationChange(reservations, wake);
    await wrapped.reserveSlot();
    expect(wake).toHaveBeenCalledTimes(1);
    await wrapped.cancelProvisionalReservation();
    expect(wake).toHaveBeenCalledTimes(2);
    await wrapped.confirmReservationAfterPayment();
    expect(wake).toHaveBeenCalledTimes(3);
    // O resto da agenda continua igual: mesmo objeto de origem, mesmas funções.
    expect(wrapped.finishPaymentConfirmation).toBe(reservations.finishPaymentConfirmation);
    expect(reserveSlot).toHaveBeenCalledTimes(1);
  });

  it('wakes even when the mutation throws, so a half-applied change is swept', async () => {
    const wake = vi.fn();
    const wrapped = wakeExpiryOnReservationChange(
      {
        async reserveSlot() {
          throw new Error('google indisponivel');
        },
      },
      wake,
    );

    await expect(wrapped.reserveSlot()).rejects.toThrow('google indisponivel');
    expect(wake).toHaveBeenCalledTimes(1);
  });
});
