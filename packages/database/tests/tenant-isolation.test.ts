import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '../src/bootstrap-pilot.js';
import { bootstrapPlatformAdmin } from '../src/bootstrap-platform-admin.js';
import { createDatabase, migrate } from '../src/index.js';
import { createInvitationStore } from '../src/invitations.js';
import { createPlatformStore } from '../src/platform.js';
import { createPrivacyStore } from '../src/privacy.js';
import { createSettingsStore } from '../src/settings.js';
import {
  createTenantTransaction,
  hasPermission,
  isOwner,
  readMembershipAccess,
  type TenantTransaction,
} from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const robinsonTenantId = '11111111-1111-4111-8111-111111111111';
const otherTenantId = '22222222-2222-4222-8222-222222222222';

describeWithDatabase('tenant membership resolution', () => {
  let admin: Pool;
  let rlsDatabaseUrl: string;
  let rlsPool: Pool;
  let tenantTransaction: TenantTransaction;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await bootstrapRobinsonOwner(databaseUrl!, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    await admin.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES
        ('auth-other', 'other@example.test', 'Outro Usuário'),
        ('auth-platform-admin', 'platform@example.test', 'Pulso Platform'),
        ('auth-platform-inactive', 'platform-inactive@example.test', 'Pulso Inativo'),
        ('auth-platform-second', 'platform-second@example.test', 'Pulso Segundo'),
        ('auth-single-membership', 'single-membership@example.test', 'Membership Única'),
        ('auth-second-owner', 'second-owner@example.test', 'Segundo Owner')
      ON CONFLICT (auth_subject) DO UPDATE
      SET email = EXCLUDED.email, display_name = EXCLUDED.display_name`);
    await admin.query(
      `INSERT INTO tenants (id, slug, name)
      VALUES ($1, 'outro-tenant', 'Outro Tenant')
      ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name`,
      [otherTenantId],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
      VALUES ($1, 'auth-other', 'OWNER')
      ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [otherTenantId],
    );
    await admin.query(`INSERT INTO platform_admins (auth_subject, is_active)
      VALUES ('auth-platform-admin', true), ('auth-platform-inactive', false)
      ON CONFLICT (auth_subject) DO UPDATE SET is_active = EXCLUDED.is_active`);

    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id)
      VALUES ($1, 'phone-rls-robinson'), ($2, 'phone-rls-other')
      ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [robinsonTenantId, otherTenantId],
    );
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
      VALUES
        ('44444444-4444-4444-8444-444444444441', $1, '5513000000011', 'Contato Robinson RLS'),
        ('44444444-4444-4444-8444-444444444442', $2, '5513000000022', 'Contato Outro RLS')
      ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [robinsonTenantId, otherTenantId],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
      VALUES
        ('33333333-3333-4333-8333-333333333331', $1, '44444444-4444-4444-8444-444444444441', 'phone-rls-robinson', 'AI_ACTIVE'),
        ('33333333-3333-4333-8333-333333333332', $2, '44444444-4444-4444-8444-444444444442', 'phone-rls-other', 'AI_ACTIVE')
      ON CONFLICT (id) DO UPDATE SET control_state = 'AI_ACTIVE'`,
      [robinsonTenantId, otherTenantId],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_rls_test') THEN
          CREATE ROLE pulso_rls_test LOGIN PASSWORD 'pulso-rls-test-password' NOBYPASSRLS;
        END IF;
      END
    $$`,
      `GRANT USAGE ON SCHEMA public TO pulso_rls_test`,
      `GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO pulso_rls_test`,
      `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_rls_test`,
    ]);

    const url = new URL(databaseUrl);
    url.username = 'pulso_rls_test';
    url.password = 'pulso-rls-test-password';
    rlsDatabaseUrl = url.toString();
    rlsPool = new Pool({ connectionString: rlsDatabaseUrl });
    tenantTransaction = createTenantTransaction(rlsPool);
  });

  afterAll(async () => {
    if (rlsPool) await rlsPool.end();
    if (admin) await admin.end();
  });

  async function visibleSeedConversationIds(input: {
    authSubject?: string;
    tenantId: string;
    worker?: string;
    platformSupport?: boolean;
  }) {
    const pool = new Pool({ connectionString: rlsDatabaseUrl });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      if (input.authSubject)
        await client.query(`SELECT set_config('app.auth_subject', $1, true)`, [input.authSubject]);
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [input.tenantId]);
      if (input.worker)
        await client.query(`SELECT set_config('app.worker', $1, true)`, [input.worker]);
      if (input.platformSupport)
        await client.query(`SELECT set_config('app.platform_support', 'true', true)`);
      const result = await client.query<{ id: string }>(
        `SELECT id
         FROM conversations
         WHERE id = ANY($1::uuid[])
         ORDER BY id`,
        [['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332']],
      );
      return result.rows.map((row) => row.id);
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await pool.end();
    }
  }

  it('resolves Daniel to Robinson & Robinson only', async () => {
    const db = createDatabase(databaseUrl!);
    await expect(db.resolveTenantForAuthSubject('auth-daniel')).resolves.toEqual({
      id: robinsonTenantId,
      slug: 'robinson-robinson',
      name: 'Robinson & Robinson Tapeçaria',
      role: 'OWNER',
      operationalStatus: 'ACTIVE',
    });
    await expect(db.listVisibleTenants('auth-daniel')).resolves.toHaveLength(1);
    await db.close();
  });

  it('migrates global platform admin authority outside tenant memberships', async () => {
    const result = await admin.query<{ relation: string | null }>(
      `SELECT to_regclass('public.platform_admins')::text AS relation`,
    );
    expect(result.rows[0]?.relation).toBe('platform_admins');
  });

  it('recognizes the platform admin without creating a tenant membership', async () => {
    const db = createDatabase(databaseUrl!);
    await expect(db.isPlatformAdmin('auth-platform-admin')).resolves.toBe(true);
    await expect(db.isPlatformAdmin('auth-platform-inactive')).resolves.toBe(false);
    await expect(db.listVisibleTenants('auth-platform-admin')).resolves.toEqual([]);
    await db.close();
  });

  it('limits platform support to the explicitly selected tenant', async () => {
    const db = createDatabase(databaseUrl!);
    const tenant = await db.getPlatformTenant('auth-platform-admin', robinsonTenantId);
    expect(tenant).toMatchObject({
      id: robinsonTenantId,
      slug: 'robinson-robinson',
      name: 'Robinson & Robinson Tapeçaria',
      operationalStatus: 'ACTIVE',
    });
    const conversations = await db.listConversations(
      'auth-platform-admin',
      robinsonTenantId,
      'PLATFORM_SUPPORT',
    );
    expect(conversations.some((item) => item.id === '33333333-3333-4333-8333-333333333331')).toBe(
      true,
    );
    expect(conversations.some((item) => item.id === '33333333-3333-4333-8333-333333333332')).toBe(
      false,
    );
    await db.close();
  });

  it('returns the latest 100 messages in conversation detail, matching the list preview', async () => {
    const contactId = '44444444-4444-4444-8444-444444444449';
    const conversationId = '33333333-3333-4333-8333-333333333339';
    await admin.query(
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, '5513000000099', 'Contato Janela Recente')
       ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
      [contactId, robinsonTenantId],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id, control_state)
       VALUES ($1, $2, $3, 'phone-rls-robinson', 'AI_ACTIVE')
       ON CONFLICT (id) DO UPDATE SET control_state = 'AI_ACTIVE'`,
      [conversationId, robinsonTenantId, contactId],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type,
         text_body, sent_at, received_at
       )
       SELECT $1, $2, 'wamid.latest-window.' || sequence, 'INBOUND', 'text',
              'Mensagem ' || lpad(sequence::text, 3, '0'),
              timestamptz '2026-09-23 10:00:00+00' + sequence * interval '1 minute',
              timestamptz '2026-09-23 10:00:00+00' + sequence * interval '1 minute'
       FROM generate_series(1, 105) AS sequence
       ON CONFLICT (tenant_id, external_message_id) DO UPDATE
       SET text_body = EXCLUDED.text_body,
           sent_at = EXCLUDED.sent_at,
           received_at = EXCLUDED.received_at`,
      [robinsonTenantId, conversationId],
    );

    const db = createDatabase(databaseUrl!);
    const list = await db.listConversations('auth-daniel', robinsonTenantId);
    const listed = list.find((conversation) => conversation.id === conversationId);
    expect(listed?.lastMessage?.body).toBe('Mensagem 105');

    const detail = await db.getConversation('auth-daniel', robinsonTenantId, conversationId);
    expect(detail?.messages).toHaveLength(100);
    expect(detail?.messages.at(0)?.body).toBe('Mensagem 006');
    expect(detail?.messages.at(-1)?.body).toBe('Mensagem 105');
    expect(detail?.messages.at(-1)?.id).toBe(listed?.lastMessage?.id);
    await db.close();
  });

  it('does not treat app.tenant_id alone as tenant authorization', async () => {
    await expect(visibleSeedConversationIds({ tenantId: robinsonTenantId })).resolves.toEqual([]);
  });

  it('keeps explicit internal workers tenant-scoped', async () => {
    await expect(
      visibleSeedConversationIds({ tenantId: robinsonTenantId, worker: 'sales' }),
    ).resolves.toEqual(['33333333-3333-4333-8333-333333333331']);
  });

  it('does not let a tenant owner forge platform support into another tenant', async () => {
    await expect(
      visibleSeedConversationIds({
        authSubject: 'auth-daniel',
        tenantId: otherTenantId,
        platformSupport: true,
      }),
    ).resolves.not.toContain('33333333-3333-4333-8333-333333333332');
  });

  it('requires an active platform admin for support RLS', async () => {
    await expect(
      visibleSeedConversationIds({
        authSubject: 'auth-platform-admin',
        tenantId: robinsonTenantId,
        platformSupport: true,
      }),
    ).resolves.toEqual(['33333333-3333-4333-8333-333333333331']);
    await expect(
      visibleSeedConversationIds({
        authSubject: 'auth-platform-inactive',
        tenantId: robinsonTenantId,
        platformSupport: true,
      }),
    ).resolves.toEqual([]);
  });

  describe('tenant transaction module', () => {
    it('reads only the acting tenant', async () => {
      const ids = await tenantTransaction.asTenantActor(
        { authSubject: 'auth-daniel', tenantId: robinsonTenantId },
        async (client) => {
          const result = await client.query<{ id: string }>(
            `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
            [['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332']],
          );
          return result.rows.map((row) => row.id);
        },
      );
      expect(ids).toEqual(['33333333-3333-4333-8333-333333333331']);
    });

    it('does not write another tenant', async () => {
      const updated = await tenantTransaction.asTenantActor(
        { authSubject: 'auth-daniel', tenantId: robinsonTenantId },
        (client) =>
          client.query(
            `UPDATE conversations SET control_state = 'HUMAN_ACTIVE' WHERE tenant_id = $1`,
            [otherTenantId],
          ),
      );
      expect(updated.rowCount).toBe(0);

      await expect(
        tenantTransaction.asTenantActor(
          { authSubject: 'auth-daniel', tenantId: robinsonTenantId },
          (client) =>
            client.query(
              `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
               VALUES ($1, '5513000000099', 'Intruso')`,
              [otherTenantId],
            ),
        ),
      ).rejects.toMatchObject({ code: '42501' });

      const unchanged = await admin.query<{ control_state: string }>(
        `SELECT control_state FROM conversations WHERE id = '33333333-3333-4333-8333-333333333332'`,
      );
      expect(unchanged.rows[0]?.control_state).toBe('AI_ACTIVE');
    });

    it('exposes the Membership role and permissions of the actor', async () => {
      const actor = { authSubject: 'auth-daniel', tenantId: robinsonTenantId };
      const access = await tenantTransaction.asTenantActor(actor, (client) =>
        readMembershipAccess(client, actor),
      );
      expect(access).toMatchObject({ role: 'OWNER', tenantActive: true });

      await expect(
        tenantTransaction.asTenantActor(actor, (client) =>
          hasPermission(client, actor, 'ASSUMIR_CHAT'),
        ),
      ).resolves.toBe(true);
      await expect(
        tenantTransaction.asTenantActor(actor, (client) => isOwner(client, actor)),
      ).resolves.toBe(true);
      await expect(
        tenantTransaction.asTenantActor(actor, (client) =>
          readMembershipAccess(client, { authSubject: 'auth-daniel', tenantId: otherTenantId }),
        ),
      ).resolves.toBeNull();
      await expect(
        tenantTransaction.asTenantActor(actor, (client) =>
          hasPermission(
            client,
            { authSubject: 'auth-daniel', tenantId: otherTenantId },
            'ASSUMIR_CHAT',
          ),
        ),
      ).resolves.toBe(false);
    });

    it('keeps Pulso operator support inside the selected tenant', async () => {
      const ids = await tenantTransaction.asPulsoSupport(
        'auth-platform-admin',
        robinsonTenantId,
        async (client) => {
          const result = await client.query<{ id: string }>(
            `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
            [['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332']],
          );
          return result.rows.map((row) => row.id);
        },
      );
      expect(ids).toEqual(['33333333-3333-4333-8333-333333333331']);

      const inactive = await tenantTransaction.asPulsoSupport(
        'auth-platform-inactive',
        robinsonTenantId,
        (client) =>
          readMembershipAccess(client, {
            authSubject: 'auth-platform-inactive',
            tenantId: robinsonTenantId,
            scope: 'PLATFORM_SUPPORT',
          }),
      );
      expect(inactive).toBeNull();
    });

    it('keeps a sales worker reading only the selected tenant', async () => {
      const visible = (client: PoolClient) =>
        client
          .query<{ id: string }>(
            `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
            [['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332']],
          )
          .then((result) => result.rows.map((row) => row.id));

      const actingTenant = await tenantTransaction.asWorker('sales', robinsonTenantId, visible);
      expect(actingTenant).toEqual(['33333333-3333-4333-8333-333333333331']);

      const otherTenant = await tenantTransaction.asWorker('sales', robinsonTenantId, (client) =>
        client
          .query<{ id: string }>(`SELECT id FROM conversations WHERE tenant_id = $1`, [
            otherTenantId,
          ])
          .then((result) => result.rows.map((row) => row.id)),
      );
      expect(otherTenant).toEqual([]);

      const withoutTenant = await tenantTransaction.asWorker('sales', null, visible);
      expect(withoutTenant).toEqual([]);
    });

    it('does not let a worker transaction write another tenant', async () => {
      const ownWrite = await tenantTransaction.asWorker('sales', robinsonTenantId, (client) =>
        client.query(
          `UPDATE conversations SET control_state = 'HUMAN_ACTIVE' WHERE id = '33333333-3333-4333-8333-333333333331'`,
        ),
      );
      expect(ownWrite.rowCount).toBe(1);
      await tenantTransaction.asWorker('sales', robinsonTenantId, (client) =>
        client.query(
          `UPDATE conversations SET control_state = 'AI_ACTIVE' WHERE id = '33333333-3333-4333-8333-333333333331'`,
        ),
      );

      const otherWrite = await tenantTransaction.asWorker('sales', robinsonTenantId, (client) =>
        client.query(
          `UPDATE conversations SET control_state = 'HUMAN_ACTIVE' WHERE tenant_id = $1`,
          [otherTenantId],
        ),
      );
      expect(otherWrite.rowCount).toBe(0);

      await expect(
        tenantTransaction.asWorker('sales', robinsonTenantId, (client) =>
          client.query(
            `INSERT INTO opportunities (
               tenant_id, conversation_id, contact_id, commercial_stage, temperature,
               signals, signal_history, classification_reason, next_best_action,
               proposed_action, summary
             ) VALUES (
               $1, '33333333-3333-4333-8333-333333333332',
               '44444444-4444-4444-8444-444444444442', 'NEW', 'FRIO',
               '[]'::jsonb, '[]'::jsonb, 'teste de isolamento', 'NONE', 'NONE', '{}'::jsonb
             )`,
            [otherTenantId],
          ),
        ),
      ).rejects.toMatchObject({ code: '42501' });

      const untouched = await admin.query<{ control_state: string; opportunities: number }>(
        `SELECT
           (SELECT control_state FROM conversations
            WHERE id = '33333333-3333-4333-8333-333333333332') AS control_state,
           (SELECT count(*)::int FROM opportunities WHERE tenant_id = $1) AS opportunities`,
        [otherTenantId],
      );
      expect(untouched.rows[0]).toEqual({ control_state: 'AI_ACTIVE', opportunities: 0 });
    });

    it('keeps a phone_number_id webhook transaction inside its tenant', async () => {
      const seedConversations = [
        '33333333-3333-4333-8333-333333333331',
        '33333333-3333-4333-8333-333333333332',
      ];
      const firstPhase = await tenantTransaction.asWebhookPhoneNumber(
        'phone-rls-robinson',
        async (client) => {
          const integrations = await client.query<{ phone_number_id: string }>(
            `SELECT phone_number_id FROM whatsapp_integrations ORDER BY phone_number_id`,
          );
          const conversations = await client.query<{ id: string }>(
            `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
            [seedConversations],
          );
          return {
            integrations: integrations.rows.map((row) => row.phone_number_id),
            conversations: conversations.rows.map((row) => row.id),
          };
        },
      );
      expect(firstPhase).toEqual({
        integrations: ['phone-rls-robinson'],
        conversations: [],
      });

      const resolvedTenant = await tenantTransaction.asWebhookPhoneNumber(
        'phone-rls-robinson',
        async (client) => {
          const integration = await client.query<{ tenant_id: string }>(
            `SELECT tenant_id FROM whatsapp_integrations WHERE phone_number_id = $1`,
            ['phone-rls-robinson'],
          );
          const tenantId = integration.rows[0]!.tenant_id;
          await client.query(`SELECT set_config('app.worker', 'ingest', true)`);
          await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenantId]);
          const visible = await client.query<{ id: string }>(
            `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
            [seedConversations],
          );
          const otherWrite = await client.query(
            `UPDATE conversations SET control_state = 'HUMAN_ACTIVE' WHERE tenant_id = $1`,
            [otherTenantId],
          );
          const otherInsert = await client
            .query(
              `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
               VALUES ($1, '5513000000077', 'Intruso Webhook')`,
              [otherTenantId],
            )
            .then(() => null)
            .catch((error: { code?: string }) => error.code);
          return {
            tenantId,
            visible: visible.rows.map((row) => row.id),
            otherWriteCount: otherWrite.rowCount,
            otherInsertCode: otherInsert,
          };
        },
      );
      expect(resolvedTenant).toEqual({
        tenantId: robinsonTenantId,
        visible: ['33333333-3333-4333-8333-333333333331'],
        otherWriteCount: 0,
        otherInsertCode: '42501',
      });

      const untouched = await admin.query<{ control_state: string }>(
        `SELECT control_state FROM conversations WHERE id = '33333333-3333-4333-8333-333333333332'`,
      );
      expect(untouched.rows[0]?.control_state).toBe('AI_ACTIVE');
    });

    it('keeps the legacy Pulso operator out of tenant data', async () => {
      const result = await tenantTransaction.asLegacyPulsoOperator(
        'auth-platform-admin',
        async (client) => {
          const settings = await client.query<{ operator: string; auth_subject: string }>(
            `SELECT current_setting('app.operator', true) AS operator,
                    current_setting('app.auth_subject', true) AS auth_subject`,
          );
          const visible = await client.query<{ id: string }>(
            `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
            [['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332']],
          );
          const write = await client
            .query(
              `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
               VALUES ($1, '5513000000088', 'Intruso Operador')`,
              [robinsonTenantId],
            )
            .then(() => null)
            .catch((error: { code?: string }) => error.code);
          return {
            settings: settings.rows[0],
            visible: visible.rows.map((row) => row.id),
            writeCode: write,
          };
        },
      );
      expect(result).toEqual({
        settings: { operator: 'pulso', auth_subject: 'auth-platform-admin' },
        visible: [],
        writeCode: '42501',
      });

      const anonymous = await tenantTransaction.asLegacyPulsoOperator(null, (client) =>
        client.query<{ operator: string; auth_subject: string }>(
          `SELECT current_setting('app.operator', true) AS operator,
                    current_setting('app.auth_subject', true) AS auth_subject`,
        ),
      );
      expect(anonymous.rows[0]).toEqual({ operator: 'pulso', auth_subject: '' });
    });

    it('opens a database setup transaction without a tenant principal', async () => {
      const result = await tenantTransaction.asDatabaseSetup(async (client) => {
        const settings = await client.query<{
          tenant_id: string;
          auth_subject: string;
          worker: string;
          operator: string;
        }>(`SELECT current_setting('app.tenant_id', true) AS tenant_id,
                   current_setting('app.auth_subject', true) AS auth_subject,
                   current_setting('app.worker', true) AS worker,
                   current_setting('app.operator', true) AS operator`);
        const visible = await client.query<{ id: string }>(
          `SELECT id FROM conversations WHERE id = ANY($1::uuid[]) ORDER BY id`,
          [['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332']],
        );
        const write = await client
          .query(
            `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
             VALUES ($1, '5513000000099', 'Intruso Setup')`,
            [robinsonTenantId],
          )
          .then(() => null)
          .catch((error: { code?: string }) => error.code);
        return {
          settings: settings.rows[0],
          visible: visible.rows.map((row) => row.id),
          writeCode: write,
        };
      });
      expect(result).toEqual({
        settings: { tenant_id: '', auth_subject: '', worker: '', operator: '' },
        visible: [],
        writeCode: '42501',
      });
    });
  });

  it('bootstraps the same platform admin idempotently', async () => {
    await bootstrapPlatformAdmin(databaseUrl!, {
      authSubject: 'auth-platform-admin',
      email: 'platform@example.test',
      displayName: 'Admin Pulso Atualizado',
    });
    const result = await admin.query<{ is_active: boolean; display_name: string | null }>(
      `SELECT platform_admins.is_active, admin_identities.display_name
       FROM platform_admins
       JOIN admin_identities USING (auth_subject)
       WHERE platform_admins.auth_subject = 'auth-platform-admin'`,
    );
    expect(result.rows).toEqual([{ is_active: true, display_name: 'Admin Pulso Atualizado' }]);
  });

  it('enforces one active platform admin', async () => {
    const client = await admin.connect();
    try {
      await client.query('BEGIN');
      await expect(
        client.query(
          `INSERT INTO platform_admins (auth_subject, is_active) VALUES ('auth-platform-second', true)`,
        ),
      ).rejects.toMatchObject({ code: '23505' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('enforces one active tenant membership per identity', async () => {
    const client = await admin.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES ($1, 'auth-single-membership', 'MEMBER', true)`,
        [robinsonTenantId],
      );
      await expect(
        client.query(
          `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES ($1, 'auth-single-membership', 'MEMBER', true)`,
          [otherTenantId],
        ),
      ).rejects.toMatchObject({ code: '23505' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('enforces one active owner per tenant', async () => {
    const client = await admin.connect();
    try {
      await client.query('BEGIN');
      await expect(
        client.query(
          `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES ($1, 'auth-second-owner', 'OWNER', true)`,
          [robinsonTenantId],
        ),
      ).rejects.toMatchObject({ code: '23505' });
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  });

  it('adds tenant suspension, invitation, and platform audit schema', async () => {
    const columns = await admin.query<{ table_name: string; column_name: string }>(`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND (
        (table_name = 'tenants' AND column_name = 'operational_status') OR
        (table_name = 'audit_events' AND column_name = 'actor_scope')
      ) ORDER BY table_name, column_name
    `);
    expect(columns.rows).toEqual([
      { table_name: 'audit_events', column_name: 'actor_scope' },
      { table_name: 'tenants', column_name: 'operational_status' },
    ]);
    const invitationTable = await admin.query<{ relation: string | null }>(
      `SELECT to_regclass('public.tenant_invitations')::text AS relation`,
    );
    expect(invitationTable.rows[0]?.relation).toBe('tenant_invitations');
  });

  describe('tenant stores on the tenant transaction module', () => {
    let settings: ReturnType<typeof createSettingsStore>;
    let privacy: ReturnType<typeof createPrivacyStore>;
    let platform: ReturnType<typeof createPlatformStore>;
    let invitations: ReturnType<typeof createInvitationStore>;

    beforeAll(() => {
      settings = createSettingsStore(rlsPool);
      privacy = createPrivacyStore(rlsPool);
      platform = createPlatformStore(rlsPool);
      invitations = createInvitationStore(rlsPool);
    });

    it('keeps settings writes inside the acting tenant', async () => {
      await expect(
        settings.syncAdminIdentity('auth-daniel', 'daniel@example.test', 'Daniel Prado'),
      ).resolves.toBeUndefined();
      const view = await settings.getTenantSettings('auth-daniel', robinsonTenantId);
      expect(view).toMatchObject({ canManageTeam: true, canManagePaymentMethods: true });
      const supportView = await settings.getTenantSettings(
        'auth-platform-admin',
        robinsonTenantId,
        'PLATFORM_SUPPORT',
      );
      expect(supportView).toMatchObject({ canManageTeam: true, canManagePaymentMethods: true });

      await expect(settings.getTenantSettings('auth-daniel', otherTenantId)).rejects.toThrow(
        'Settings membership was not found',
      );
      await expect(
        settings.replacePaymentMethods(
          'auth-daniel',
          robinsonTenantId,
          [
            {
              label: 'PIX Robinson',
              pixKeyType: 'EMAIL',
              pixKey: 'financeiro@robinson.example.test',
              recipientName: 'Robinson & Robinson',
              isDefault: true,
            },
          ],
          'test-320-settings',
        ),
      ).resolves.toMatchObject({ status: 'updated' });

      await expect(
        settings.replacePaymentMethods(
          'auth-daniel',
          otherTenantId,
          [
            {
              label: 'PIX invasor',
              pixKeyType: 'EMAIL',
              pixKey: 'invasor@example.test',
              recipientName: 'Invasor',
              isDefault: true,
            },
          ],
          'test-320-settings',
        ),
      ).resolves.toEqual({ status: 'forbidden' });
      await expect(
        settings.requestPlaybookChange('auth-daniel', otherTenantId, 'test-320-settings'),
      ).resolves.toEqual({ status: 'forbidden' });
      await expect(
        settings.setTeamMemberPermissions(
          'auth-daniel',
          otherTenantId,
          'auth-other',
          ['ASSUMIR_CHAT'],
          'test-320-settings',
        ),
      ).resolves.toEqual({ status: 'forbidden' });

      const otherPaymentMethods = await admin.query(
        `SELECT 1 FROM tenant_payment_methods WHERE tenant_id = $1`,
        [otherTenantId],
      );
      expect(otherPaymentMethods.rowCount).toBe(0);
      const otherPermissions = await admin.query(
        `SELECT 1 FROM membership_permissions WHERE tenant_id = $1`,
        [otherTenantId],
      );
      expect(otherPermissions.rowCount).toBe(0);
      const ownPaymentMethods = await admin.query<{ label: string }>(
        `SELECT label FROM tenant_payment_methods WHERE tenant_id = $1 AND is_active`,
        [robinsonTenantId],
      );
      expect(ownPaymentMethods.rows).toEqual([{ label: 'PIX Robinson' }]);
    });

    it('keeps privacy requests inside the acting tenant', async () => {
      const otherContactId = '44444444-4444-4444-8444-444444444443';
      await admin.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
         VALUES ($1, $2, '5513000000033', 'Contato Privacidade Outro')
         ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
        [otherContactId, otherTenantId],
      );
      const seeded = await admin.query<{ id: string }>(
        `INSERT INTO privacy_requests (tenant_id, contact_id, request_type)
         VALUES ($1, $2, 'CORRECTION') RETURNING id`,
        [otherTenantId, otherContactId],
      );
      const otherRequestId = seeded.rows[0]!.id;

      await expect(
        privacy.getPrivacyRequest('auth-daniel', otherTenantId, otherRequestId),
      ).resolves.toEqual({ status: 'forbidden' });
      await expect(
        privacy.resolvePrivacyRequest(
          'auth-daniel',
          otherTenantId,
          otherRequestId,
          { resolutionSummary: 'Invasão', correction: { displayName: 'Invadido' } },
          'test-320-privacy',
        ),
      ).resolves.toEqual({ status: 'forbidden' });

      const untouched = await admin.query<{ status: string; display_name: string }>(
        `SELECT privacy_requests.status, contacts.display_name
         FROM privacy_requests
         JOIN contacts
           ON contacts.tenant_id = privacy_requests.tenant_id
          AND contacts.id = privacy_requests.contact_id
         WHERE privacy_requests.id = $1`,
        [otherRequestId],
      );
      expect(untouched.rows[0]).toEqual({
        status: 'PENDING',
        display_name: 'Contato Privacidade Outro',
      });

      const ownContactId = '44444444-4444-4444-8444-444444444444';
      await admin.query(
        `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name)
         VALUES ($1, $2, '5513000000044', 'Contato Privacidade Robinson')
         ON CONFLICT (id) DO UPDATE SET display_name = EXCLUDED.display_name`,
        [ownContactId, robinsonTenantId],
      );
      const created = await privacy.createPrivacyRequest(
        'auth-daniel',
        robinsonTenantId,
        ownContactId,
        'ACCESS',
        'test-320-privacy',
      );
      if (created.status !== 'created') throw new Error('Privacy request was not created');
      await expect(
        privacy.getPrivacyRequest('auth-daniel', robinsonTenantId, created.request.id),
      ).resolves.toMatchObject({ status: 'ok' });
      await expect(
        privacy.resolvePrivacyRequest(
          'auth-daniel',
          robinsonTenantId,
          created.request.id,
          { resolutionSummary: 'Dados entregues', correction: null },
          'test-320-privacy',
        ),
      ).resolves.toMatchObject({ status: 'resolved' });
    });

    it('keeps platform operations inside the Pulso Operator authority', async () => {
      await expect(platform.isPlatformAdmin('auth-daniel')).resolves.toBe(false);
      const actorTenants = await platform.listPlatformTenants('auth-daniel');
      expect(actorTenants.map((tenant) => tenant.id)).not.toContain(otherTenantId);
      await expect(platform.getPlatformTenant('auth-daniel', otherTenantId)).resolves.toBeNull();
      await expect(
        platform.setTenantOperationalStatus('auth-daniel', otherTenantId, 'SUSPENDED'),
      ).resolves.toBe(false);
      await expect(
        platform.recordSupportEvent('auth-daniel', otherTenantId, 'PLATFORM_SUPPORT_ENTERED'),
      ).rejects.toMatchObject({ code: '42501' });

      const stillActive = await admin.query<{ operational_status: string }>(
        `SELECT operational_status FROM tenants WHERE id = $1`,
        [otherTenantId],
      );
      expect(stillActive.rows[0]?.operational_status).toBe('ACTIVE');

      await expect(platform.isPlatformAdmin('auth-platform-admin')).resolves.toBe(true);
      const tenants = await platform.listPlatformTenants('auth-platform-admin');
      expect(tenants.map((tenant) => tenant.id)).toEqual(
        expect.arrayContaining([robinsonTenantId, otherTenantId]),
      );
      await expect(
        platform.getPlatformTenant('auth-platform-admin', otherTenantId),
      ).resolves.toMatchObject({ operationalStatus: 'ACTIVE' });
      await expect(
        platform.setTenantOperationalStatus('auth-platform-admin', otherTenantId, 'ACTIVE'),
      ).resolves.toBe(true);
      await expect(
        platform.recordSupportEvent(
          'auth-platform-admin',
          otherTenantId,
          'PLATFORM_SUPPORT_ENTERED',
        ),
      ).resolves.toBeUndefined();
      const audit = await admin.query<{ actor_scope: string }>(
        `SELECT actor_scope FROM audit_events
         WHERE tenant_id = $1 AND action = 'PLATFORM_SUPPORT_ENTERED'
         ORDER BY created_at DESC LIMIT 1`,
        [otherTenantId],
      );
      expect(audit.rows[0]?.actor_scope).toBe('PLATFORM');
    });

    it('keeps invitation management inside the acting tenant', async () => {
      const robinsonToken = '1'.repeat(64);
      const otherToken = '2'.repeat(64);
      const operatorToken = '3'.repeat(64);
      const intruderToken = '4'.repeat(64);
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await admin.query(
        `INSERT INTO admin_identities (auth_subject, email, display_name)
         VALUES ('auth-invitee', 'invitee@example.test', 'Convidado')
         ON CONFLICT (auth_subject) DO UPDATE SET email = EXCLUDED.email`,
      );

      const ownInvitation = await invitations.createInvitation(
        { authSubject: 'auth-daniel', tenantId: robinsonTenantId, scope: 'TENANT' },
        {
          email: 'invitee@example.test',
          inviteeName: null,
          role: 'MEMBER',
          permissions: ['ASSUMIR_CHAT'],
          tokenSha256: robinsonToken,
          expiresAt,
        },
      );
      expect(ownInvitation).toMatchObject({
        tenantId: robinsonTenantId,
        email: 'invitee@example.test',
        status: 'PENDING',
      });
      await expect(invitations.inspectInvitation(robinsonToken)).resolves.toMatchObject({
        tenantName: 'Robinson & Robinson Tapeçaria',
      });
      await expect(
        invitations.getManagedInvitation(
          {
            authSubject: 'auth-platform-admin',
            tenantId: robinsonTenantId,
            scope: 'PLATFORM_SUPPORT',
          },
          ownInvitation!.id,
        ),
      ).resolves.toMatchObject({ id: ownInvitation!.id });

      const otherInvitation = await invitations.createInvitation(
        { authSubject: 'auth-other', tenantId: otherTenantId, scope: 'TENANT' },
        {
          email: 'other-invitee@example.test',
          inviteeName: null,
          role: 'MEMBER',
          permissions: [],
          tokenSha256: otherToken,
          expiresAt,
        },
      );
      const otherManager = {
        authSubject: 'auth-daniel',
        tenantId: otherTenantId,
        scope: 'TENANT' as const,
      };
      await expect(
        invitations.getManagedInvitation(otherManager, otherInvitation!.id),
      ).resolves.toBeNull();
      await expect(invitations.revokeInvitation(otherManager, otherInvitation!.id)).resolves.toBe(
        false,
      );
      await expect(
        invitations.createInvitation(otherManager, {
          email: 'intruder@example.test',
          inviteeName: null,
          role: 'MEMBER',
          permissions: [],
          tokenSha256: intruderToken,
          expiresAt,
        }),
      ).resolves.toBeNull();

      const otherRows = await admin.query<{ status: string }>(
        `SELECT status FROM tenant_invitations WHERE tenant_id = $1 ORDER BY created_at`,
        [otherTenantId],
      );
      expect(otherRows.rows).toEqual([{ status: 'PENDING' }]);
      const intruder = await admin.query(`SELECT 1 FROM tenant_invitations WHERE email = $1`, [
        'intruder@example.test',
      ]);
      expect(intruder.rowCount).toBe(0);

      const operatorInvitation = await invitations.createInvitation(
        { authSubject: 'auth-platform-admin', tenantId: otherTenantId, scope: 'PLATFORM' },
        {
          email: 'platform-created@example.test',
          inviteeName: null,
          role: 'MEMBER',
          permissions: [],
          tokenSha256: operatorToken,
          expiresAt,
        },
      );
      expect(operatorInvitation).toMatchObject({ tenantId: otherTenantId, status: 'PENDING' });
      await expect(
        invitations.revokeInvitation(
          { authSubject: 'auth-platform-admin', tenantId: otherTenantId, scope: 'PLATFORM' },
          operatorInvitation!.id,
        ),
      ).resolves.toBe(true);
    });

    it('accepts an invitation token for the invited identity only', async () => {
      await expect(
        invitations.acceptInvitation('1'.repeat(64), {
          authSubject: 'auth-invitee',
          email: 'invitee@example.test',
        }),
      ).resolves.toEqual({ status: 'accepted', tenantId: robinsonTenantId, role: 'MEMBER' });

      const membership = await admin.query<{ tenant_id: string; role: string }>(
        `SELECT tenant_id, role FROM memberships
         WHERE auth_subject = 'auth-invitee' AND is_active`,
      );
      expect(membership.rows).toEqual([{ tenant_id: robinsonTenantId, role: 'MEMBER' }]);
      const permissions = await admin.query<{ permission: string }>(
        `SELECT permission FROM membership_permissions
         WHERE auth_subject = 'auth-invitee' AND tenant_id = $1 AND is_active`,
        [robinsonTenantId],
      );
      expect(permissions.rows).toEqual([{ permission: 'ASSUMIR_CHAT' }]);
    });
  });
});
