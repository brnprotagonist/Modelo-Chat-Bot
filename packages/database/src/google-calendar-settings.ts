import type { Pool } from 'pg';
import type { ActorScope } from './principal.js';
import { createTenantTransaction, isOwner } from './tenant-transaction.js';

/** Fuso único da agenda nesta atualização; o banco não guarda outro valor. */
export const AGENDA_TIME_ZONE = 'America/Sao_Paulo';
export type AgendaTimeZone = typeof AGENDA_TIME_ZONE;

export type AgendaBreak = {
  start: string;
  end: string;
};

export type AgendaWeeklyHours = {
  /** 0 = domingo, 6 = sábado. Dia ausente significa fechado. */
  weekday: number;
  open: string;
  close: string;
  breaks: AgendaBreak[];
};

export type AgendaService = {
  catalogItemId: string;
  name: string;
  durationMinutes: number;
  capacity: number;
};

export type AgendaSettings = {
  timeZone: AgendaTimeZone;
  pixHoldMinutes: 15 | 30 | 60;
  weeklyHours: AgendaWeeklyHours[];
  services: AgendaService[];
};

export const DEFAULT_AGENDA_SETTINGS: AgendaSettings = {
  timeZone: AGENDA_TIME_ZONE,
  pixHoldMinutes: 30,
  weeklyHours: [],
  services: [],
};

export function defaultAgendaSettings(): AgendaSettings {
  return { ...DEFAULT_AGENDA_SETTINGS, weeklyHours: [], services: [] };
}

type AgendaSettingsRow = {
  pix_hold_minutes: 15 | 30 | 60;
  weekly_hours: AgendaWeeklyHours[];
  services: AgendaService[];
};

export function createGoogleCalendarSettingsStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);

  return {
    /**
     * Leitura interna usada pela oferta de horários e pela reserva. A rota do
     * painel também lê por aqui, mas autoriza o Proprietário antes.
     */
    async getAgendaSettings(tenantId: string): Promise<AgendaSettings> {
      return transactions.asWorker('sales', tenantId, async (client) => {
        const result = await client.query<AgendaSettingsRow>(
          `SELECT pix_hold_minutes, weekly_hours, services
           FROM google_calendar_settings
           WHERE tenant_id = $1`,
          [tenantId],
        );
        const row = result.rows[0];
        if (!row) return defaultAgendaSettings();
        return {
          timeZone: AGENDA_TIME_ZONE,
          pixHoldMinutes: row.pix_hold_minutes,
          weeklyHours: row.weekly_hours,
          services: row.services,
        };
      });
    },

    async saveAgendaSettings(
      tenantId: string,
      settings: AgendaSettings,
      userId: string,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ): Promise<'saved' | 'forbidden'> {
      const actor = { authSubject: userId, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        if (!(await isOwner(client, actor))) return 'forbidden' as const;
        const saved = await client.query(
          `INSERT INTO google_calendar_settings (
             tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
           ) VALUES ($1, $2, $3::jsonb, $4::jsonb, now(), $5)
           ON CONFLICT (tenant_id) DO UPDATE
           SET pix_hold_minutes = EXCLUDED.pix_hold_minutes,
               weekly_hours = EXCLUDED.weekly_hours,
               services = EXCLUDED.services,
               updated_at = now(),
               updated_by = EXCLUDED.updated_by`,
          [
            tenantId,
            settings.pixHoldMinutes,
            JSON.stringify(settings.weeklyHours),
            JSON.stringify(settings.services),
            userId,
          ],
        );
        if (saved.rowCount !== 1) return 'forbidden' as const;
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'GOOGLE_CALENDAR_SETTINGS_UPDATED', 'INTEGRATION', $1, $3)`,
          [tenantId, userId, correlationId],
        );
        return 'saved' as const;
      });
    },
  };
}
