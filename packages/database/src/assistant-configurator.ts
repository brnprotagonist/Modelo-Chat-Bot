import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { setTenantPrincipal } from './principal.js';

export function createConfiguratorStore(pool: Pool) {
  async function transaction<T>(
    subject: string,
    tenant: string,
    fn: (c: PoolClient) => Promise<T>,
  ) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await setTenantPrincipal(c, subject, tenant);
      const owner = await c.query(
        `SELECT 1 FROM memberships m JOIN tenants t ON t.id=m.tenant_id
        WHERE m.tenant_id=$1 AND m.auth_subject=$2 AND m.role='OWNER' AND m.is_active AND t.operational_status='ACTIVE'`,
        [tenant, subject],
      );
      if (owner.rowCount !== 1) throw new Error('configurator_forbidden');
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [tenant + ':configurator']);
      const result = await fn(c);
      await c.query('COMMIT');
      return result;
    } catch (e) {
      await c.query('ROLLBACK');
      throw e;
    } finally {
      c.release();
    }
  }
  async function row(c: PoolClient, tenant: string) {
    await c.query(
      'INSERT INTO assistant_configurator_sessions (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [tenant],
    );
    // Expiry discards conversation content, but never resets tenant billing counters.
    await c.query(
      `UPDATE assistant_configurator_sessions SET session=NULL, revision=revision+1,
      session_attempts=0, expires_at=now()+interval '7 days'
      WHERE tenant_id=$1 AND expires_at<now()`,
      [tenant],
    );
    const result = await c.query<{
      revision: number;
      session: unknown;
      usage: Record<string, unknown>;
    }>('SELECT revision,session,usage FROM assistant_configurator_sessions WHERE tenant_id=$1', [
      tenant,
    ]);
    return result.rows[0]!;
  }
  return {
    async getConfiguratorSession(subject: string, tenant: string) {
      return transaction(subject, tenant, (c) => row(c, tenant));
    },
    async resetConfiguratorSession(subject: string, tenant: string, revision: number) {
      return transaction(subject, tenant, async (c) => {
        await row(c, tenant);
        const r = await c.query<{ revision: number }>(
          `UPDATE assistant_configurator_sessions
          SET session=NULL,revision=revision+1,session_attempts=0,expires_at=now()+interval '7 days'
          WHERE tenant_id=$1 AND revision=$2 AND (active_run IS NULL OR lease_until<now()) RETURNING revision`,
          [tenant, revision],
        );
        return r.rows[0] ?? null;
      });
    },
    async reserveConfiguratorCall(
      subject: string,
      tenant: string,
      revision: number | null,
      audio: boolean,
    ) {
      return transaction(subject, tenant, async (c) => {
        const current = await row(c, tenant);
        if (revision !== null && current.revision !== revision)
          return { status: 'conflict' as const };
        await c.query(
          `UPDATE assistant_configurator_sessions SET quota_day=CURRENT_DATE,message_attempts=0,audio_attempts=0,reserved_micro_usd=0
          WHERE tenant_id=$1 AND quota_day<>CURRENT_DATE`,
          [tenant],
        );
        const run = randomUUID();
        const reserved = audio ? 50_000 : 10_000;
        const r = await c.query(
          `UPDATE assistant_configurator_sessions SET active_run=$2,lease_until=now()+interval '45 seconds',
          message_attempts=message_attempts+$3,audio_attempts=audio_attempts+$4,
          session_attempts=session_attempts+1,reserved_micro_usd=reserved_micro_usd+$5,last_attempt_at=now()
          WHERE tenant_id=$1 AND (active_run IS NULL OR lease_until<now())
          AND (last_attempt_at IS NULL OR last_attempt_at<now()-interval '1 second')
          AND session_attempts<40 AND message_attempts<100 AND audio_attempts<10 AND reserved_micro_usd+$5<=250000
          RETURNING tenant_id`,
          [tenant, run, audio ? 0 : 1, audio ? 1 : 0, reserved],
        );
        return r.rowCount ? { status: 'ok' as const, run, current } : { status: 'quota' as const };
      });
    },
    async finishConfiguratorCall(
      subject: string,
      tenant: string,
      run: string,
      session: unknown | null,
      increment: boolean,
    ) {
      return transaction(subject, tenant, async (c) => {
        const result = await c.query<{ revision: number }>(
          `UPDATE assistant_configurator_sessions SET
          session=COALESCE($3::jsonb,session),usage=COALESCE($3::jsonb->'usage',usage),revision=revision+$4,active_run=NULL,lease_until=NULL,updated_at=now(),expires_at=now()+interval '7 days'
          WHERE tenant_id=$1 AND active_run=$2 AND lease_until>now() RETURNING revision`,
          [tenant, run, session === null ? null : JSON.stringify(session), increment ? 1 : 0],
        );
        if (result.rowCount)
          await c.query(
            `INSERT INTO audit_events(tenant_id,actor_auth_subject,action,target_type,target_id)
          VALUES ($1,$2,$3,'ASSISTANT_CONFIGURATOR',$1)`,
            [
              tenant,
              subject,
              session === null ? 'CONFIGURATOR_CALL_FAILED' : 'CONFIGURATOR_CALL_COMPLETED',
            ],
          );
        return result.rows[0] ?? null;
      });
    },
  };
}
