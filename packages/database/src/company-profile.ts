import type { Pool } from 'pg';
import {
  whatsappConnectionStateSql,
  whatsappLiveSql,
  type WhatsAppConnectionState,
} from './kapso-connection.js';
import type { ActorScope } from './principal.js';
import { createTenantTransaction, readMembershipAccess } from './tenant-transaction.js';

export type BusinessHoursDay = {
  weekday: number;
  open: boolean;
  opensAt: string;
  closesAt: string;
};

export type CompanyProfileInput = {
  name: string;
  address: string;
  phone: string;
  businessHours: BusinessHoursDay[];
};

export type WhatsAppConnectionStatus = 'connected' | 'disconnected' | 'not_connected';

export type CompanyProfileView = CompanyProfileInput & {
  canEdit: boolean;
  whatsapp: {
    status: WhatsAppConnectionStatus;
    number: string | null;
    state: WhatsAppConnectionState;
    checkedAt: Date | null;
    reasonCode: string | null;
    sourceEvent: string | null;
    /** Chave do canal principal; a API usa para achar a hora em memória. */
    integrationId: string | null;
  };
};

export function createCompanyProfileStore(pool: Pool) {
  const transactions = createTenantTransaction(pool);
  return {
    async getCompanyProfile(
      authSubject: string,
      tenantId: string,
      scope: ActorScope = 'TENANT',
    ): Promise<CompanyProfileView | null> {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const access = await readMembershipAccess(client, actor);
        if (!access) return null;
        const profile = await client.query<{
          name: string;
          address: string | null;
          phone: string | null;
          business_hours: BusinessHoursDay[] | null;
        }>(
          `SELECT tenants.name, profile.address, profile.phone, profile.business_hours
           FROM tenants
           LEFT JOIN tenant_company_profiles profile ON profile.tenant_id = tenants.id
           WHERE tenants.id = $1`,
          [tenantId],
        );
        const row = profile.rows[0];
        if (!row) return null;
        const integration = await client.query<{
          phone_number_id: string;
          display_phone_number: string | null;
          state: WhatsAppConnectionState;
          health_checked_at: Date | null;
          health_reason_code: string | null;
          health_source_event: string | null;
        }>(
          `SELECT phone_number_id,
                  display_phone_number,
                  ${whatsappConnectionStateSql('whatsapp_integrations')} AS state,
                  health_checked_at,
                  health_reason_code,
                  health_source_event
           FROM whatsapp_integrations
           WHERE tenant_id = $1
             AND ${whatsappLiveSql('whatsapp_integrations')}
           ORDER BY connected_at DESC NULLS LAST, phone_number_id
           LIMIT 1`,
          [tenantId],
        );
        const number = integration.rows[0];
        const state: WhatsAppConnectionState = number?.state ?? 'never';
        return {
          name: row.name,
          address: row.address ?? '',
          phone: row.phone ?? '',
          businessHours: row.business_hours ?? [],
          canEdit: scope === 'TENANT' && access.role === 'OWNER',
          whatsapp: {
            status:
              state === 'never'
                ? 'not_connected'
                : state === 'disconnected'
                  ? 'disconnected'
                  : 'connected',
            number: number?.display_phone_number ?? null,
            state,
            checkedAt: number?.health_checked_at ?? null,
            reasonCode: number?.health_reason_code ?? null,
            sourceEvent: number?.health_source_event ?? null,
            integrationId: number?.phone_number_id ?? null,
          },
        };
      });
    },

    async updateCompanyProfile(
      authSubject: string,
      tenantId: string,
      input: CompanyProfileInput,
      correlationId: string | null = null,
      scope: ActorScope = 'TENANT',
    ) {
      const actor = { authSubject, tenantId, scope };
      return transactions.asTenantActor(actor, async (client) => {
        const access = await readMembershipAccess(client, actor);
        if (scope !== 'TENANT' || access?.role !== 'OWNER') {
          return { status: 'forbidden' as const };
        }
        const renamed = await client.query(`UPDATE tenants SET name = $2 WHERE id = $1`, [
          tenantId,
          input.name,
        ]);
        if (renamed.rowCount !== 1) return { status: 'forbidden' as const };
        await client.query(
          `INSERT INTO tenant_company_profiles (tenant_id, address, phone, business_hours)
           VALUES ($1, $2, $3, $4::jsonb)
           ON CONFLICT (tenant_id) DO UPDATE
           SET address = EXCLUDED.address,
               phone = EXCLUDED.phone,
               business_hours = EXCLUDED.business_hours,
               updated_at = now()`,
          [tenantId, input.address, input.phone, JSON.stringify(input.businessHours)],
        );
        await client.query(
          `INSERT INTO audit_events (
             tenant_id, actor_auth_subject, action, target_type, target_id, correlation_id
           ) VALUES ($1, $2, 'COMPANY_PROFILE_UPDATED', 'TENANT', $1, $3)`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'updated' as const };
      });
    },
  };
}
