import type { Pool, PoolClient } from 'pg';
import { setTenantPrincipal } from './principal.js';

export type AssistantDraftInput = {
  assistantName: string;
  personality: 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';
  objectiveText: string;
  revision: number;
};

export type AssistantDraft = AssistantDraftInput & { updatedAt: Date; state: 'DRAFT' };

const fields = `assistant_name AS "assistantName", personality,
  objective_text AS "objectiveText", revision, updated_at AS "updatedAt", state`;

export function createAssistantStore(pool: Pool) {
  async function transaction<T>(
    authSubject: string,
    tenantId: string,
    fn: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await setTenantPrincipal(client, authSubject, tenantId);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    async getAssistantDraft(authSubject: string, tenantId: string) {
      return transaction(authSubject, tenantId, async (client) => {
        const actor = await client.query<{ role: string }>(
          `SELECT memberships.role FROM memberships
          JOIN tenants ON tenants.id=memberships.tenant_id
          WHERE tenant_id=$1 AND auth_subject=$2 AND is_active AND tenants.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (!actor.rows[0]) return { status: 'forbidden' as const, draft: null, canEdit: false };
        const result = await client.query<AssistantDraft>(
          `SELECT ${fields} FROM assistant_drafts WHERE tenant_id=$1`,
          [tenantId],
        );
        return {
          status: 'ok' as const,
          draft: result.rows[0] ?? null,
          canEdit: actor.rows[0].role === 'OWNER',
        };
      });
    },
    async saveAssistantDraft(
      authSubject: string,
      tenantId: string,
      input: AssistantDraftInput,
      correlationId: string | null = null,
    ) {
      return transaction(authSubject, tenantId, async (client) => {
        // Do not row-lock membership/tenant here: PostgreSQL also applies their
        // UPDATE policies to locking SELECTs, which would deny ordinary owners.
        const actor = await client.query(
          `SELECT 1 FROM memberships
          JOIN tenants ON tenants.id=memberships.tenant_id
          WHERE tenant_id=$1 AND auth_subject=$2 AND is_active AND role='OWNER'
            AND tenants.operational_status='ACTIVE'`,
          [tenantId, authSubject],
        );
        if (actor.rowCount !== 1) return { status: 'forbidden' as const };
        // Recheck authority in the actual write statement, even for connections
        // with BYPASSRLS. No changes to membership or tenant policies are needed.
        const ownerAtWrite = `EXISTS (SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
          WHERE m.tenant_id=$1 AND m.auth_subject=$5 AND m.is_active AND m.role='OWNER'
            AND t.operational_status='ACTIVE')`;
        // INSERT revision=0 and UPDATE expected revision use one atomic statement;
        // a concurrent first save cannot overwrite the newly inserted revision.
        const result =
          input.revision === 0
            ? await client.query<AssistantDraft>(
                `INSERT INTO assistant_drafts
              (tenant_id,assistant_name,personality,objective_text,updated_by_auth_subject)
              SELECT $1,$2,$3,$4,$5 WHERE ${ownerAtWrite}
              ON CONFLICT (tenant_id) DO NOTHING RETURNING ${fields}`,
                [
                  tenantId,
                  input.assistantName,
                  input.personality,
                  input.objectiveText,
                  authSubject,
                ],
              )
            : await client.query<AssistantDraft>(
                `UPDATE assistant_drafts
              SET assistant_name=$2,personality=$3,objective_text=$4,updated_by_auth_subject=$5,
                revision=revision+1,updated_at=now()
              WHERE tenant_id=$1 AND revision=$6 AND ${ownerAtWrite} RETURNING ${fields}`,
                [
                  tenantId,
                  input.assistantName,
                  input.personality,
                  input.objectiveText,
                  authSubject,
                  input.revision,
                ],
              );
        if (!result.rows[0]) return { status: 'conflict' as const };
        await client.query(
          `INSERT INTO audit_events
          (tenant_id,actor_auth_subject,action,target_type,target_id,correlation_id)
          VALUES ($1,$2,'ASSISTANT_DRAFT_SAVED','ASSISTANT_DRAFT',$1,$3)`,
          [tenantId, authSubject, correlationId],
        );
        return { status: 'ok' as const, draft: result.rows[0] };
      });
    },
  };
}
