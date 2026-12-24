import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, migrate } from '@pulso/database';
import { applyAgendaAction } from '../src/sales/agenda.js';
import { createCalendarReservations } from '../src/integrations/calendar-reservations.js';
import { createReservationExpirySweep } from '../src/integrations/reservation-expiry.js';
import { deliverReservationExpiryNotice } from '../src/sales/reservation-notice.js';
import {
  createGoogleCalendarOAuth,
  GOOGLE_CALENDAR_EVENTS_ENDPOINT,
  GOOGLE_CALENDAR_FREEBUSY_ENDPOINT,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';
import { encryptSecret } from '../src/kapso/crypto.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = 'e8000000-0000-4000-8000-000000000001';
const contactId = 'e8000000-0000-4000-8000-000000000011';
const conversationId = 'e8000000-0000-4000-8000-000000000021';
const phoneNumberId = 'phone-payment-confirm';
const owner = 'auth-payment-confirm-owner';
const encryptionKey = Buffer.from('66'.repeat(32), 'hex');
const serviceId = 'svc_pagamento_confirmado';
// Mesmo dia da semana e horário de 02/12/2026 14:00Z, sempre de 1 a 2 semanas no futuro.
const week = 7 * 86_400_000;
const firstStart = Date.parse('2026-12-02T14:00:00.000Z');
const startsAt = new Date(
  firstStart + Math.max(1, Math.ceil((Date.now() + week - firstStart) / week)) * week,
);
const endsAt = new Date(startsAt.getTime() + 30 * 60_000);
const slotDay = startsAt.toLocaleDateString('pt-BR', {
  timeZone: 'America/Sao_Paulo',
  day: '2-digit',
  month: '2-digit',
});

type GoogleCall = { url: string; method: string; body: string | undefined };
type Busy = { start: Date; end: Date };

function createFakeGoogle() {
  const state = {
    accesses: 0,
    patchStatus: 200,
    freeBusyStatus: 200,
    inserts: [] as GoogleCall[],
    patches: [] as GoogleCall[],
    busy: [] as Busy[],
  };
  const fetch: GoogleCalendarFetch = async (url, init) => {
    if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
      state.accesses += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: `access-${state.accesses}`, expires_in: 3600 }),
      };
    }
    if (url === GOOGLE_CALENDAR_FREEBUSY_ENDPOINT) {
      if (state.freeBusyStatus >= 400) {
        return {
          ok: false,
          status: state.freeBusyStatus,
          json: async () => ({ error: 'freebusy failed' }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          calendars: {
            primary: {
              busy: state.busy.map((item) => ({
                start: item.start.toISOString(),
                end: item.end.toISOString(),
              })),
            },
          },
        }),
      };
    }
    if (url.startsWith(GOOGLE_CALENDAR_EVENTS_ENDPOINT)) {
      const call = { url, method: init.method, body: init.body };
      if (init.method === 'PATCH') {
        state.patches.push(call);
        return { ok: state.patchStatus < 400, status: state.patchStatus, json: async () => ({}) };
      }
      if (init.method === 'POST') {
        state.inserts.push(call);
        return { ok: true, status: 201, json: async () => ({}) };
      }
    }
    throw new Error(`unexpected Google call: ${init.method} ${url}`);
  };
  return { fetch, state };
}

let database: ReturnType<typeof createDatabase>;
let admin: Pool;

async function createReservation() {
  const google = createFakeGoogle();
  const oauth = createGoogleCalendarOAuth({
    clientId: 'google-client-payment',
    clientSecret: 'google-secret-payment',
    fetch: google.fetch,
  });
  const calendar = createCalendarReservations({
    database,
    google: oauth,
    encryptionKey,
    request: google.fetch,
  });
  const reserved = await calendar.reserveSlot({
    tenantId,
    conversationId,
    catalogItemId: serviceId,
    start: startsAt,
    customerName: 'Cliente A',
    idempotencyKey: `reservation:${Math.random()}`,
  });
  if (!reserved.ok) throw new Error(`reservation failed: ${reserved.reason}`);
  return { calendar, google, reservation: reserved.reservation };
}

function expirySweep(google: ReturnType<typeof createFakeGoogle>) {
  const oauth = createGoogleCalendarOAuth({
    clientId: 'google-client-payment',
    clientSecret: 'google-secret-payment',
    fetch: google.fetch,
  });
  return createReservationExpirySweep({
    database,
    google: oauth,
    encryptionKey,
    request: google.fetch,
  });
}

function noticeJob() {
  return {
    id: 'payment-confirm-job',
    tenantId,
    conversationId,
    phoneNumberId,
    latestExternalMessageId: 'wamid.payment-confirm',
    generation: 1,
    claimToken: 'claim-payment-confirm',
    decision: null,
    decisionGeneration: null,
    sendState: 'NONE' as const,
    sentReplyParts: 0,
  };
}

describeWithDatabase('payment confirmation of a calendar reservation (#442)', () => {
  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES ($1, 'payment-confirm@example.test', 'Dono Pagamento')
       ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      [owner],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'payment-confirm-tenant', 'Empresa Pagamento')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active)
       VALUES ($1, $2, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId, owner],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id)
       VALUES ($1, $2) ON CONFLICT (phone_number_id) DO NOTHING`,
      [phoneNumberId, tenantId],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5513990000111', 'Cliente A') ON CONFLICT (id) DO NOTHING`,
      [contactId, tenantId],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       VALUES ($1, $2, $3, $4) ON CONFLICT (id) DO NOTHING`,
      [conversationId, tenantId, contactId, phoneNumberId],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body,
         sent_at, direction
       ) VALUES ($1, $2, 'wamid.payment-confirm', 'text', 'Paguei o Pix', now(), 'INBOUND')
       ON CONFLICT (tenant_id, external_message_id) DO NOTHING`,
      [tenantId, conversationId],
    );
    await admin.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES ($1, 30, '[]', $2::jsonb, now(), $3)
       ON CONFLICT (tenant_id) DO UPDATE SET services = EXCLUDED.services`,
      [
        tenantId,
        JSON.stringify([
          { catalogItemId: serviceId, name: 'Corte de cabelo', durationMinutes: 30, capacity: 1 },
        ]),
        owner,
      ],
    );
    await admin.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
       ) VALUES ($1, 'dono@example.test', $2, '{}', now(), now())
       ON CONFLICT (tenant_id) DO UPDATE
       SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext,
           disconnected_at = NULL`,
      [tenantId, encryptSecret('refresh-payment-confirm', encryptionKey)],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM calendar_reservations WHERE tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await admin?.end();
  });

  async function stored(id: string) {
    const result = await admin.query<{
      status: string;
      confirmed_at: Date | null;
      customer_confirmed_notified_at: Date | null;
      google_event_id: string | null;
      google_event_confirmed_at: Date | null;
      payment_confirmed_at: Date | null;
    }>(
      `SELECT status, confirmed_at, customer_confirmed_notified_at,
              google_event_id, google_event_confirmed_at, payment_confirmed_at
       FROM calendar_reservations WHERE id = $1`,
      [id],
    );
    return result.rows[0]!;
  }

  it('confirms the reservation, patches the event and notifies the customer exactly once', async () => {
    const { calendar, google, reservation } = await createReservation();
    await admin.query(`DELETE FROM messages WHERE direction = 'OUTBOUND'`);
    const sender = vi.fn(async (input: { phoneNumberId: string; to: string; body: string }) => {
      void input;
      return { messageId: 'wamid.confirmed.notice' };
    });

    const first = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender,
    });
    expect(first.warning).toBeNull();
    expect(first.reservation?.status).toBe('CONFIRMADA');
    expect(first.customerNotice).toBe('sent');
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0]?.[0]).toMatchObject({
      phoneNumberId,
      to: '5513990000111',
      body: `Pagamento confirmado! Corte de cabelo agendado para quarta, ${slotDay} às 11:00. ✅ Se tiver alguma dúvida ou precisar de mais alguma coisa, é só me chamar por aqui.`,
    });
    expect(sender.mock.calls[0]?.[0]?.body).not.toContain('equipe');
    const patch = google.state.patches[0]!;
    expect(patch.method).toBe('PATCH');
    expect(JSON.parse(patch.body ?? '{}')).toEqual({
      summary: '✅ Confirmado – Corte de cabelo – Cliente A',
      status: 'confirmed',
    });

    const second = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender,
    });
    expect(second.warning).toBeNull();
    expect(second.customerNotice).toBe('already');
    expect(sender).toHaveBeenCalledTimes(1);
    const row = await stored(reservation.id);
    expect(row.status).toBe('CONFIRMADA');
    expect(row.confirmed_at).not.toBeNull();
    expect(row.customer_confirmed_notified_at).not.toBeNull();
    expect(row.google_event_confirmed_at).not.toBeNull();
  });

  it('restores an expired reservation while the slot is free and recreates a missing event', async () => {
    const { calendar, google, reservation } = await createReservation();
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), hold_expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [reservation.id],
    );
    google.state.patchStatus = 404;
    google.state.inserts.length = 0;
    const sender = vi.fn(async (input: { phoneNumberId: string; to: string; body: string }) => {
      void input;
      return { messageId: 'wamid.restored.notice' };
    });

    const result = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender,
    });

    expect(result.warning).toBeNull();
    expect(result.reservation?.status).toBe('CONFIRMADA');
    expect(google.state.inserts).toHaveLength(1);
    expect(JSON.parse(google.state.inserts[0]!.body ?? '{}')).toMatchObject({
      id: `${reservation.id.replaceAll('-', '')}r`,
      summary: '✅ Confirmado – Corte de cabelo – Cliente A',
    });
    const row = await stored(reservation.id);
    expect(row.status).toBe('CONFIRMADA');
    expect(row.google_event_id).toBe(`${reservation.id.replaceAll('-', '')}r`);
  });

  it('keeps the expired reservation unchanged and warns when the slot is taken', async () => {
    const { calendar, reservation } = await createReservation();
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), hold_expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [reservation.id],
    );
    await admin.query(
      `INSERT INTO calendar_reservations (
         tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key, confirmed_at
       ) VALUES ($1, $2, $3, 'Corte de cabelo', 'Outro Cliente', $4, $5,
         'CONFIRMADA', now(), 'other-confirmed', now())`,
      [tenantId, conversationId, serviceId, startsAt, endsAt],
    );
    await admin.query(
      `UPDATE calendar_reservations SET created_at = now() - interval '1 minute'
       WHERE idempotency_key = 'other-confirmed'`,
    );
    const sender = vi.fn(async (input: { phoneNumberId: string; to: string; body: string }) => {
      void input;
      return { messageId: 'wamid.never' };
    });

    const result = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender,
    });

    expect(result.warning).toBe('horario_indisponivel');
    expect(result.reservation?.status).toBe('EXPIRADA');
    expect(sender).not.toHaveBeenCalled();
    const row = await stored(reservation.id);
    expect(row.status).toBe('EXPIRADA');
    expect(row.customer_confirmed_notified_at).toBeNull();
  });

  it('does not undo the payment confirmation when Google fails', async () => {
    const { calendar, google, reservation } = await createReservation();
    google.state.patchStatus = 500;

    const result = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender: null,
    });

    expect(result.warning).toBeNull();
    expect(result.eventSynced).toBe(false);
    expect(result.reservation?.status).toBe('CONFIRMADA');
    const row = await stored(reservation.id);
    expect(row.status).toBe('CONFIRMADA');
    expect(row.google_event_confirmed_at).toBeNull();
  });

  it('never touches an old expired reservation whose slot is in the past', async () => {
    const { calendar, google, reservation } = await createReservation();
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), hold_expires_at = now() - interval '1 minute',
           cancel_reason = 'reservation_expired',
           starts_at = now() - interval '2 days',
           ends_at = now() - interval '2 days' + interval '30 minutes'
       WHERE id = $1`,
      [reservation.id],
    );
    google.state.patches.length = 0;
    google.state.inserts.length = 0;
    const sender = vi.fn(async () => ({ messageId: 'wamid.never.old' }));

    const result = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender,
    });

    expect(result).toEqual({
      reservation: null,
      warning: null,
      customerNotice: 'none',
      eventSynced: false,
    });
    expect(sender).not.toHaveBeenCalled();
    expect(google.state.patches).toEqual([]);
    expect(google.state.inserts).toEqual([]);
    await expect(
      database.listActiveReservations(tenantId, serviceId, startsAt, endsAt),
    ).resolves.toEqual([]);

    const row = await stored(reservation.id);
    expect(row.status).toBe('EXPIRADA');
    expect(row.payment_confirmed_at).toBeNull();
    expect(row.customer_confirmed_notified_at).toBeNull();
  });

  it('keeps a paid slot protected when Google fails and a later sweep finishes it', async () => {
    const { calendar, google, reservation } = await createReservation();
    await admin.query(
      `UPDATE calendar_reservations
       SET hold_expires_at = now() - interval '1 minute'
       WHERE id = $1`,
      [reservation.id],
    );
    google.state.freeBusyStatus = 500;
    google.state.patchStatus = 500;

    const first = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender: null,
    });
    expect(first.warning).toBeNull();
    expect(first.eventSynced).toBe(false);
    expect(first.reservation?.status).toBe('CONFIRMADA');
    let row = await stored(reservation.id);
    expect(row.status).toBe('CONFIRMADA');
    expect(row.payment_confirmed_at).not.toBeNull();
    expect(row.google_event_confirmed_at).toBeNull();

    // Google ainda fora: a varredura não expira a vaga paga, só tenta de novo.
    const sweep = expirySweep(google);
    const failed = await sweep.runReservationExpirySweep({ now: new Date() });
    expect(failed).toMatchObject({
      expired: 0,
      woken: 0,
      pendingConfirmed: 1,
      eventsConfirmed: 0,
    });
    row = await stored(reservation.id);
    expect(row.status).toBe('CONFIRMADA');
    expect(row.payment_confirmed_at).not.toBeNull();

    await expect(
      database.getLatestReservationForConversation(tenantId, conversationId),
    ).resolves.toMatchObject({ status: 'CONFIRMADA', paymentConfirmedAt: expect.any(Date) });
    const adapters = { sendWhatsAppText: vi.fn() } as never;
    await expect(
      deliverReservationExpiryNotice({
        database,
        agenda: {} as never,
        job: noticeJob(),
        adapters,
        round: {} as never,
      }),
    ).resolves.toEqual({ handled: false });
    await expect(
      database.listActiveReservations(tenantId, serviceId, startsAt, endsAt),
    ).resolves.toEqual([{ start: startsAt, end: endsAt }]);

    // Google volta: a varredura seguinte termina a confirmação e para.
    google.state.freeBusyStatus = 200;
    google.state.patchStatus = 200;
    const later = await sweep.runReservationExpirySweep({ now: new Date() });
    expect(later).toMatchObject({ pendingConfirmed: 1, eventsConfirmed: 1 });
    row = await stored(reservation.id);
    expect(row.google_event_confirmed_at).not.toBeNull();
  });

  it('never sends the expiry notice for an expired reservation with confirmed payment', async () => {
    const { calendar, google, reservation } = await createReservation();
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now(), hold_expires_at = now() - interval '1 minute',
           cancel_reason = 'reservation_expired'
       WHERE id = $1`,
      [reservation.id],
    );
    google.state.freeBusyStatus = 500;
    const sender = vi.fn(async () => ({ messageId: 'wamid.never.expiry' }));

    const result = await calendar.confirmReservationAfterPayment({
      tenantId,
      conversationId,
      sender,
    });
    expect(result.warning).toBe('horario_indisponivel');
    expect(sender).not.toHaveBeenCalled();
    const row = await stored(reservation.id);
    expect(row.status).toBe('EXPIRADA');
    expect(row.payment_confirmed_at).not.toBeNull();
    await expect(database.claimExpiredReservations(10)).resolves.toEqual([]);
    await expect(
      database.listActiveReservations(tenantId, serviceId, startsAt, endsAt),
    ).resolves.toEqual([{ start: startsAt, end: endsAt }]);

    const sendWhatsAppText = vi.fn(async () => ({ messageId: 'wamid.never.expiry' }));
    const adapters = { sendWhatsAppText } as never;
    await expect(
      deliverReservationExpiryNotice({
        database,
        agenda: {} as never,
        job: noticeJob(),
        adapters,
        round: {} as never,
      }),
    ).resolves.toEqual({ handled: false });
    expect(sendWhatsAppText).not.toHaveBeenCalled();
  });

  it('opens Handoff instead of cancelling or rescheduling a paid reservation', async () => {
    const cancel = vi.fn(async () => ({ status: 'cancelled' as const, eventRemoved: true }));
    const deps = {
      database: {
        getAgendaSettings: vi.fn(),
        listActiveReservations: vi.fn(),
        getOpenReservationForConversation: vi.fn(),
      },
      availability: { getFreeSlotsBatch: vi.fn() },
      reservations: { reserveSlot: vi.fn(), cancelProvisionalReservation: cancel },
    } as never;
    const agenda = {
      services: [],
      pixHoldMinutes: 30,
      pixKey: 'chave',
      openReservation: {
        id: 'paid-reservation',
        catalogItemId: serviceId,
        start: startsAt.toISOString(),
        label: `quarta, ${slotDay} às 11:00`,
        status: 'CONFIRMADA' as const,
        holdExpiresAt: startsAt.toISOString(),
      },
    };

    const cancelled = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente A',
      roundId: 'round-1',
      agenda,
      action: { type: 'cancel' },
    });
    expect(cancelled).toEqual({
      kind: 'handoff',
      reason: 'Cliente pediu para cancelar uma reserva já paga',
    });

    const rescheduled = await applyAgendaAction({
      deps,
      tenantId,
      conversationId,
      customerName: 'Cliente A',
      roundId: 'round-2',
      agenda,
      action: {
        type: 'reschedule',
        catalogItemId: serviceId,
        slotStart: startsAt.toISOString(),
      },
    });
    expect(rescheduled).toEqual({
      kind: 'handoff',
      reason: 'Cliente pediu para reagendar uma reserva já paga',
    });
    expect(cancel).not.toHaveBeenCalled();
  });
});
