import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantId = '8f5e8848-234e-4cf9-9db1-2d24a23ce001';
const targetId = '8f5e8848-234e-4cf9-9db1-2d24a23ce002';

describeWithDatabase('notification attempt recovery', () => {
  let admin: Pool;
  let cluster: Pool;
  const isolatedName = `notification_recovery_${randomUUID().replaceAll('-', '')}`;
  let isolatedUrl: string;

  beforeAll(async () => {
    if (!databaseUrl) return;
    // Claims span all tenants. Keep this scheduler fixture independent of other suites' queues.
    cluster = new Pool({ connectionString: databaseUrl });
    await cluster.query(`CREATE DATABASE ${isolatedName}`);
    const url = new URL(databaseUrl);
    url.pathname = `/${isolatedName}`;
    isolatedUrl = url.toString();
    await migrate(isolatedUrl);
    admin = new Pool({ connectionString: isolatedUrl });
    await admin.query(`INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
      ('auth-notification-recovery-owner', 'notification-recovery-owner@example.test', 'Recovery Owner'),
      ('auth-notification-recovery-member', 'notification-recovery-member@example.test', 'Recovery Member')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await admin.query(
      `INSERT INTO tenants (id, slug, name)
       VALUES ($1, 'notification-recovery-test', 'Notification Recovery Test')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-notification-recovery-owner', 'OWNER'),
       ($1, 'auth-notification-recovery-member', 'MEMBER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET is_active = true`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission)
       VALUES ($1, 'auth-notification-recovery-member', 'ASSUMIR_CHAT')
       ON CONFLICT (tenant_id, auth_subject, permission) DO UPDATE SET is_active = true`,
      [tenantId],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await admin.query(`DELETE FROM actionable_pendencies WHERE tenant_id = $1`, [tenantId]);
  });

  afterAll(async () => {
    if (admin) await admin.end();
    if (cluster) {
      try {
        await cluster.query(`DROP DATABASE IF EXISTS ${isolatedName}`);
      } finally {
        await cluster.end();
      }
    }
  });

  it('marks an interrupted claim uncertain and keeps the next regular reminder on the next sequence', async () => {
    const database = createDatabase(isolatedUrl);
    try {
      const pendencyId = await database.ensureActionablePendency({
        tenantId,
        kind: 'HUMAN_REQUEST',
        dedupeKey: 'notification-recovery-crash',
        targetType: 'RECOVERY_TEST',
        targetId,
        conversationId: null,
        requiredPermission: 'ASSUMIR_CHAT',
      });

      const first = await database.claimNotificationDispatches();
      expect(first).toHaveLength(2);
      expect(first.map((dispatch) => dispatch.attemptNumber)).toEqual([1, 1]);
      expect(first.map((dispatch) => dispatch.recipientAuthSubject).sort()).toEqual([
        'auth-notification-recovery-member',
        'auth-notification-recovery-owner',
      ]);
      expect(first.every((dispatch) => dispatch.tenantId === tenantId)).toBe(true);
      const firstCadence = await admin.query<{ delay_seconds: number }>(
        `SELECT extract(epoch FROM (next_notification_at - opened_at))::int AS delay_seconds
         FROM actionable_pendencies
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, pendencyId],
      );
      expect(firstCadence.rows[0]?.delay_seconds).toBe(180);

      await admin.query(
        `UPDATE notification_attempts
         SET attempted_at = now() - interval '10 minutes'
         WHERE tenant_id = $1 AND pendency_id = $2`,
        [tenantId, pendencyId],
      );
      await admin.query(
        `UPDATE actionable_pendencies
         SET next_notification_at = now()
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, pendencyId],
      );

      const second = await database.claimNotificationDispatches();
      expect(second).toHaveLength(2);
      expect(second.map((dispatch) => dispatch.attemptNumber)).toEqual([2, 2]);
      expect(second.map((dispatch) => dispatch.recipientAuthSubject).sort()).toEqual([
        'auth-notification-recovery-member',
        'auth-notification-recovery-owner',
      ]);
      expect(second.every((dispatch) => dispatch.tenantId === tenantId)).toBe(true);
      const secondCadence = await admin.query<{ delay_seconds: number }>(
        `SELECT extract(epoch FROM (next_notification_at - opened_at))::int AS delay_seconds
         FROM actionable_pendencies
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, pendencyId],
      );
      expect(secondCadence.rows[0]?.delay_seconds).toBe(600);

      const attempts = await admin.query<{
        sequence: number;
        recipient_auth_subject: string;
        status: string;
      }>(
        `SELECT sequence, recipient_auth_subject, status
         FROM notification_attempts
         WHERE tenant_id = $1 AND pendency_id = $2
         ORDER BY sequence, recipient_auth_subject`,
        [tenantId, pendencyId],
      );
      expect(attempts.rows).toEqual([
        {
          sequence: 1,
          recipient_auth_subject: 'auth-notification-recovery-member',
          status: 'UNCERTAIN',
        },
        {
          sequence: 1,
          recipient_auth_subject: 'auth-notification-recovery-owner',
          status: 'UNCERTAIN',
        },
        {
          sequence: 2,
          recipient_auth_subject: 'auth-notification-recovery-member',
          status: 'SENDING',
        },
        {
          sequence: 2,
          recipient_auth_subject: 'auth-notification-recovery-owner',
          status: 'SENDING',
        },
      ]);
    } finally {
      await database.close();
    }
  });

  it('does not duplicate a sequence when notification claims overlap', async () => {
    const database = createDatabase(isolatedUrl);
    try {
      const pendencyId = await database.ensureActionablePendency({
        tenantId,
        kind: 'HUMAN_REQUEST',
        dedupeKey: 'notification-recovery-overlap',
        targetType: 'RECOVERY_TEST',
        targetId,
        conversationId: null,
        requiredPermission: 'ASSUMIR_CHAT',
      });

      const claims = await Promise.all([
        database.claimNotificationDispatches(),
        database.claimNotificationDispatches(),
      ]);
      const dispatches = claims.flat();
      expect(dispatches).toHaveLength(2);
      expect(dispatches.map((dispatch) => dispatch.attemptNumber)).toEqual([1, 1]);
      expect(dispatches.map((dispatch) => dispatch.recipientAuthSubject).sort()).toEqual([
        'auth-notification-recovery-member',
        'auth-notification-recovery-owner',
      ]);

      const attempts = await admin.query<{ sequence: number; count: string }>(
        `SELECT sequence, count(*)::text AS count
         FROM notification_attempts
         WHERE tenant_id = $1 AND pendency_id = $2
         GROUP BY sequence
         ORDER BY sequence`,
        [tenantId, pendencyId],
      );
      expect(attempts.rows).toEqual([{ sequence: 1, count: '2' }]);
    } finally {
      await database.close();
    }
  });

  it('keeps a timed-out result uncertain when completion arrives late and the pendency is closed', async () => {
    const database = createDatabase(isolatedUrl);
    try {
      const pendencyId = await database.ensureActionablePendency({
        tenantId,
        kind: 'HUMAN_REQUEST',
        dedupeKey: 'notification-recovery-late-completion',
        targetType: 'RECOVERY_TEST',
        targetId,
        conversationId: null,
        requiredPermission: 'ASSUMIR_CHAT',
      });
      const first = await database.claimNotificationDispatches();
      expect(first).toHaveLength(2);

      await admin.query(
        `UPDATE notification_attempts
         SET attempted_at = now() - interval '10 minutes'
         WHERE tenant_id = $1 AND pendency_id = $2`,
        [tenantId, pendencyId],
      );
      await database.closeActionablePendencies({
        tenantId,
        status: 'ASSUMED',
        kind: 'HUMAN_REQUEST',
        targetId,
      });

      expect(await database.claimNotificationDispatches()).toEqual([]);
      await database.completeNotificationAttempt(first[0]!.attemptId, 'SENT', null);

      const pendency = await admin.query<{ status: string; notification_sequence: number }>(
        `SELECT status, notification_sequence
         FROM actionable_pendencies
         WHERE tenant_id = $1 AND id = $2`,
        [tenantId, pendencyId],
      );
      expect(pendency.rows[0]).toEqual({ status: 'ASSUMED', notification_sequence: 1 });

      const attempts = await admin.query<{ status: string }>(
        `SELECT status
         FROM notification_attempts
         WHERE tenant_id = $1 AND pendency_id = $2
         ORDER BY recipient_auth_subject`,
        [tenantId, pendencyId],
      );
      expect(attempts.rows).toEqual([{ status: 'UNCERTAIN' }, { status: 'UNCERTAIN' }]);
    } finally {
      await database.close();
    }
  });
});
