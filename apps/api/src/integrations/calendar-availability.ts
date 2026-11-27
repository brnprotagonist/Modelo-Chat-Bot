import { decryptSecret } from '../kapso/crypto.js';
import {
  findFreeSlots,
  type CalendarInterval,
  type FreeSlot,
  type WeeklyHours,
} from './calendar-slots.js';
import {
  createGoogleCalendarAccessTokenCache,
  GoogleCalendarError,
  type GoogleCalendarBusyInterval,
  type GoogleCalendarOAuth,
} from './google-calendar.js';

/** Regras da agenda do tenant; o próximo passo mapeia o store de configurações para cá. */
export type CalendarAvailabilityRules = {
  timeZone: string;
  weeklyHours: WeeklyHours[];
  durationMinutes: number;
  capacity: number;
  limit?: number;
  horizonDays?: number;
  stepMinutes?: number;
};

export type CalendarAvailabilityFailureCode =
  | 'google_not_connected'
  | 'google_reconnect_required'
  | 'google_unavailable'
  | 'google_invalid_response';

export type CalendarAvailabilityFailure = {
  code: CalendarAvailabilityFailureCode;
  message: string;
};

export type CalendarAvailabilityResult =
  { slots: FreeSlot[]; failure: null } | { slots: []; failure: CalendarAvailabilityFailure };

/** Só o formato do log: `app.log` do Fastify e um coletor de teste servem. */
export type CalendarAvailabilityLogger = {
  warn(input: Record<string, unknown>, message: string): void;
};

export type CalendarAvailabilityDeps = {
  /**
   * Ciphertext do refresh token da empresa. O caller liga esta função ao
   * `createGoogleCalendarStore` do pacote de banco; nada de token em claro.
   */
  loadRefreshTokenCiphertext(tenantId: string): Promise<string | null>;
  /** Chave de 32 bytes derivada de `KAPSO_KEY_ENCRYPTION_KEY`. */
  encryptionKey: Buffer;
  /** OAuth já configurado com as credenciais do app Google. */
  google: Pick<GoogleCalendarOAuth, 'refreshAccessToken' | 'queryFreeBusy'>;
  now?: () => number;
  logger?: CalendarAvailabilityLogger;
};

export type GetFreeSlotsInput = {
  tenantId: string;
  now: Date;
  rules: CalendarAvailabilityRules;
  reservations: CalendarInterval[];
};

export type GetFreeSlotsBatchInput = {
  tenantId: string;
  now: Date;
  /** Um item por serviço; a busca de eventos do Google é única para todos. */
  services: Array<{
    catalogItemId: string;
    rules: CalendarAvailabilityRules;
    reservations: CalendarInterval[];
  }>;
};

export type CalendarAvailabilityBatchResult =
  | { slots: Record<string, FreeSlot[]>; failure: null }
  | { slots: Record<string, never>; failure: CalendarAvailabilityFailure };

const DAY_MS = 24 * 60 * 60 * 1000;

const FAILURE_MESSAGES: Record<CalendarAvailabilityFailureCode, string> = {
  google_not_connected: 'A agenda do Google não está conectada.',
  google_reconnect_required: 'A conexão com o Google precisa ser refeita.',
  google_unavailable: 'A agenda do Google não respondeu.',
  google_invalid_response: 'A agenda do Google devolveu uma resposta inesperada.',
};

function failureCodeFor(error: unknown): CalendarAvailabilityFailureCode {
  if (error instanceof GoogleCalendarError) {
    if (error.kind === 'invalid_grant') return 'google_reconnect_required';
    if (error.kind === 'invalid_response') return 'google_invalid_response';
  }
  return 'google_unavailable';
}

/**
 * Junta as regras da agenda, as reservas da Pulso e os eventos ocupados do
 * Google. Qualquer falha de token ou do Google devolve zero horários: a IA
 * nunca oferece um horário que não conseguiu confirmar.
 */
export function createCalendarAvailability(deps: CalendarAvailabilityDeps) {
  const tokenCache = createGoogleCalendarAccessTokenCache(deps.google, {
    ...(deps.now ? { now: deps.now } : {}),
  });

  function failed(
    tenantId: string,
    code: CalendarAvailabilityFailureCode,
    cause?: unknown,
  ): CalendarAvailabilityFailure {
    deps.logger?.warn(
      {
        tenantId,
        code,
        ...(cause instanceof GoogleCalendarError ? { kind: cause.kind, status: cause.status } : {}),
      },
      'calendar_availability_failed',
    );
    return { code, message: FAILURE_MESSAGES[code] };
  }

  /** Uma consulta de eventos ocupados serve todos os serviços do turno. */
  async function loadBusy(
    tenantId: string,
    now: Date,
    horizonDays: number,
  ): Promise<{ busy: GoogleCalendarBusyInterval[]; failure: null } | CalendarAvailabilityFailure> {
    let ciphertext: string | null;
    try {
      ciphertext = await deps.loadRefreshTokenCiphertext(tenantId);
    } catch {
      return failed(tenantId, 'google_unavailable');
    }
    if (!ciphertext) return failed(tenantId, 'google_not_connected');

    let refreshToken: string;
    try {
      refreshToken = decryptSecret(ciphertext, deps.encryptionKey);
    } catch {
      // Cifra ilegível equivale a conexão perdida: o dono reconecta.
      return failed(tenantId, 'google_reconnect_required');
    }

    try {
      const accessToken = await tokenCache.get(tenantId, refreshToken);
      const busy = await deps.google.queryFreeBusy({
        accessToken,
        timeMin: now,
        timeMax: new Date(now.getTime() + horizonDays * DAY_MS),
      });
      return { busy, failure: null };
    } catch (error) {
      return failed(tenantId, failureCodeFor(error), error);
    }
  }

  async function getFreeSlots(input: GetFreeSlotsInput): Promise<CalendarAvailabilityResult> {
    const loaded = await loadBusy(input.tenantId, input.now, input.rules.horizonDays ?? 14);
    if ('code' in loaded) return { slots: [], failure: loaded };

    return {
      slots: findFreeSlots({
        now: input.now,
        timeZone: input.rules.timeZone,
        weeklyHours: input.rules.weeklyHours,
        durationMinutes: input.rules.durationMinutes,
        capacity: input.rules.capacity,
        reservations: input.reservations,
        busy: loaded.busy,
        ...(input.rules.limit === undefined ? {} : { limit: input.rules.limit }),
        ...(input.rules.horizonDays === undefined ? {} : { horizonDays: input.rules.horizonDays }),
        ...(input.rules.stepMinutes === undefined ? {} : { stepMinutes: input.rules.stepMinutes }),
      }),
      failure: null,
    };
  }

  async function getFreeSlotsBatch(
    input: GetFreeSlotsBatchInput,
  ): Promise<CalendarAvailabilityBatchResult> {
    const horizonDays = Math.max(
      1,
      ...input.services.map((service) => service.rules.horizonDays ?? 14),
    );
    const loaded = await loadBusy(input.tenantId, input.now, horizonDays);
    if ('code' in loaded) return { slots: {}, failure: loaded };

    const slots: Record<string, FreeSlot[]> = {};
    for (const service of input.services) {
      slots[service.catalogItemId] = findFreeSlots({
        now: input.now,
        timeZone: service.rules.timeZone,
        weeklyHours: service.rules.weeklyHours,
        durationMinutes: service.rules.durationMinutes,
        capacity: service.rules.capacity,
        reservations: service.reservations,
        busy: loaded.busy,
        ...(service.rules.limit === undefined ? {} : { limit: service.rules.limit }),
        ...(service.rules.horizonDays === undefined
          ? {}
          : { horizonDays: service.rules.horizonDays }),
        ...(service.rules.stepMinutes === undefined
          ? {}
          : { stepMinutes: service.rules.stepMinutes }),
      });
    }
    return { slots, failure: null };
  }

  return { getFreeSlots, getFreeSlotsBatch };
}

export type CalendarAvailability = ReturnType<typeof createCalendarAvailability>;

export type WorkerCalendarAvailabilityDeps = Omit<
  CalendarAvailabilityDeps,
  'loadRefreshTokenCiphertext'
> & {
  /** Ligado em `createDatabase(...).loadGoogleRefreshTokenCiphertextForWorker`. */
  loadGoogleRefreshTokenCiphertextForWorker(tenantId: string): Promise<string | null>;
};

/** Rodada do worker comercial: a leitura do token cifrado já vem do banco. */
export function createWorkerCalendarAvailability(deps: WorkerCalendarAvailabilityDeps) {
  const { loadGoogleRefreshTokenCiphertextForWorker, ...rest } = deps;
  return createCalendarAvailability({
    ...rest,
    loadRefreshTokenCiphertext: (tenantId) => loadGoogleRefreshTokenCiphertextForWorker(tenantId),
  });
}
