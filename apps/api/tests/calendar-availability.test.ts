import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import { createCalendarAvailability } from '../src/integrations/calendar-availability.js';
import type { CalendarAvailabilityRules } from '../src/integrations/calendar-availability.js';
import {
  createGoogleCalendarOAuth,
  GOOGLE_CALENDAR_FREEBUSY_ENDPOINT,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';
import { encryptSecret } from '../src/kapso/crypto.js';

const key = Buffer.from('33'.repeat(32), 'hex');
const tenantId = 'd6000000-0000-4000-8000-000000000001';
const refreshToken = 'refresh-439-secret';
const at = (value: string) => new Date(value);

const rules: CalendarAvailabilityRules = {
  timeZone: 'America/Sao_Paulo',
  weeklyHours: [{ weekday: 5, open: '09:00', close: '12:00', breaks: [] }],
  durationMinutes: 60,
  capacity: 1,
  stepMinutes: 60,
  horizonDays: 1,
};

type FreeBusyMode = 'ok' | 'http_500' | 'invalid_grant';

function createFakeGoogle(
  options: {
    mode?: FreeBusyMode;
    busy?: Array<{ start: string; end: string }>;
  } = {},
) {
  const calls: Array<{ url: string; body: string | undefined }> = [];
  const state = {
    mode: options.mode ?? ('ok' as FreeBusyMode),
    busy: options.busy ?? [],
    accessTokens: 0,
  };
  const fetch: GoogleCalendarFetch = async (url, init) => {
    calls.push({ url, body: init.body });
    if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
      if (state.mode === 'invalid_grant') {
        return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
      }
      state.accessTokens += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: `access-439-${state.accessTokens}`,
          expires_in: 3600,
          scope: 'https://www.googleapis.com/auth/calendar.freebusy',
        }),
      };
    }
    if (url === GOOGLE_CALENDAR_FREEBUSY_ENDPOINT) {
      if (state.mode === 'http_500') {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      const body = JSON.parse(init.body ?? '{}') as {
        timeMin: string;
        timeMax: string;
        items: Array<{ id: string }>;
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          kind: 'calendar#freeBusy',
          timeMin: body.timeMin,
          timeMax: body.timeMax,
          calendars: {
            primary: {
              busy: state.busy,
            },
          },
        }),
      };
    }
    throw new Error(`unexpected Google call: ${url}`);
  };
  return { calls, fetch, state };
}

function setup(
  options: { mode?: FreeBusyMode; busy?: Array<{ start: string; end: string }> } = {},
) {
  const google = createFakeGoogle(options);
  const warnings: Array<{ input: Record<string, unknown>; message: string }> = [];
  const oauth = createGoogleCalendarOAuth({
    clientId: 'google-client-439',
    clientSecret: 'google-client-secret-439',
    fetch: google.fetch,
    now: () => at('2026-11-27T12:00:00.000Z').getTime(),
  });
  const availability = createCalendarAvailability({
    loadRefreshTokenCiphertext: async () => encryptSecret(refreshToken, key),
    encryptionKey: key,
    google: oauth,
    // O token de teste expira às 13:00Z; o cache usa o mesmo relógio do OAuth.
    now: () => at('2026-11-27T12:00:00.000Z').getTime(),
    logger: {
      warn: (input, message) => warnings.push({ input, message }),
    },
  });
  return { availability, google, warnings };
}

const now = at('2026-11-27T11:00:00.000Z'); // 08:00 em São Paulo, sexta.

describe('calendar availability orchestration', () => {
  it('refreshes the token, queries freeBusy and caches the access token per tenant', async () => {
    const { availability, google } = setup();
    const first = await availability.getFreeSlots({ tenantId, now, rules, reservations: [] });
    expect(first.failure).toBeNull();
    expect(first.slots.map((slot) => slot.start.toISOString())).toEqual([
      '2026-11-27T12:00:00.000Z',
      '2026-11-27T13:00:00.000Z',
      '2026-11-27T14:00:00.000Z',
    ]);

    const second = await availability.getFreeSlots({ tenantId, now, rules, reservations: [] });
    expect(second.slots).toHaveLength(3);
    const tokenCalls = google.calls.filter((call) => call.url === GOOGLE_CALENDAR_TOKEN_ENDPOINT);
    expect(tokenCalls).toHaveLength(1);
    expect(tokenCalls[0]?.body).toContain('grant_type=refresh_token');
    expect(tokenCalls[0]?.body).toContain(encodeURIComponent(refreshToken));
    const freeBusyCalls = google.calls.filter(
      (call) => call.url === GOOGLE_CALENDAR_FREEBUSY_ENDPOINT,
    );
    expect(freeBusyCalls).toHaveLength(2);
    expect(freeBusyCalls[0]?.body).toContain('"id":"primary"');
  });

  it('blocks every slot that overlaps a Google busy interval', async () => {
    const { availability } = setup({
      busy: [{ start: '2026-11-27T12:00:00.000Z', end: '2026-11-27T13:00:00.000Z' }],
    });
    const result = await availability.getFreeSlots({ tenantId, now, rules, reservations: [] });
    expect(result.failure).toBeNull();
    expect(result.slots.map((slot) => slot.start.toISOString())).toEqual([
      '2026-11-27T13:00:00.000Z',
      '2026-11-27T14:00:00.000Z',
    ]);
  });

  it('returns no slots and a failure code when Google answers 500, logging no token', async () => {
    const { availability, warnings } = setup({ mode: 'http_500' });
    const result = await availability.getFreeSlots({ tenantId, now, rules, reservations: [] });
    expect(result.slots).toEqual([]);
    expect(result.failure?.code).toBe('google_unavailable');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.input).toMatchObject({ tenantId, code: 'google_unavailable' });
    const logged = JSON.stringify(warnings);
    expect(logged).not.toContain(refreshToken);
    expect(logged).not.toContain('access-439');
  });

  it('returns reconnect_required on invalid_grant, logging no token', async () => {
    const { availability, warnings } = setup({ mode: 'invalid_grant' });
    const result = await availability.getFreeSlots({ tenantId, now, rules, reservations: [] });
    expect(result.slots).toEqual([]);
    expect(result.failure?.code).toBe('google_reconnect_required');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.input).toMatchObject({ tenantId, code: 'google_reconnect_required' });
    const logged = JSON.stringify(warnings);
    expect(logged).not.toContain(refreshToken);
  });

  it('offers nothing when the tenant has no Google connection', async () => {
    const google = createFakeGoogle();
    const oauth = createGoogleCalendarOAuth({
      clientId: 'google-client-439',
      clientSecret: 'google-client-secret-439',
      fetch: google.fetch,
    });
    const warn = vi.fn();
    const availability = createCalendarAvailability({
      loadRefreshTokenCiphertext: async () => null,
      encryptionKey: key,
      google: oauth,
      logger: { warn },
    });
    const result = await availability.getFreeSlots({ tenantId, now, rules, reservations: [] });
    expect(result).toEqual({
      slots: [],
      failure: {
        code: 'google_not_connected',
        message: 'A agenda do Google não está conectada.',
      },
    });
    expect(google.calls).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('counts Pulso reservations against capacity, not through freeBusy', async () => {
    const { availability, google } = setup();
    const result = await availability.getFreeSlots({
      tenantId,
      now,
      rules,
      reservations: [
        { start: at('2026-11-27T12:00:00.000Z'), end: at('2026-11-27T13:00:00.000Z') },
      ],
    });
    expect(result.slots.map((slot) => slot.start.toISOString())).toEqual([
      '2026-11-27T13:00:00.000Z',
      '2026-11-27T14:00:00.000Z',
    ]);
    expect(google.state.busy).toEqual([]);
  });
});
