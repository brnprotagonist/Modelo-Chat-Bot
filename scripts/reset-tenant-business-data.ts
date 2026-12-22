/**
 * Resets ONE tenant to a "just signed up" state and renames it. Login, team, WhatsApp
 * connection and billing stay. The default run is a dry run that changes nothing.
 *
 *   --tenant-slug <slug> [--name <name> --segment <segment>]
 *   [--execute --confirm-slug <slug> [--delete-media]]
 *
 * DATABASE_URL (or TEST_DATABASE_URL) must be the database owner/migration role. Every
 * table has FORCE ROW LEVEL SECURITY, so the role needs SUPERUSER or BYPASSRLS.
 * --delete-media also needs OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_REGION,
 * OBJECT_STORAGE_ACCESS_KEY_ID, OBJECT_STORAGE_SECRET_ACCESS_KEY, OBJECT_STORAGE_BUCKET.
 *
 * Production (VM, after a verified backup). The migration role URL is `databaseUrl` in
 * /etc/pulso/production-database.json. It goes through the environment, never argv.
 * Run first without --execute, then with it:
 *
 *   sudo bash -c 'cd /opt/pulso/current && export DATABASE_URL="$(/opt/pulso/toolchain/bin/node -p \
 *     "require(\"/etc/pulso/production-database.json\").databaseUrl")" && \
 *     /opt/pulso/toolchain/bin/node --env-file=/etc/pulso/runtime.env --import tsx \
 *     scripts/reset-tenant-business-data.ts --tenant-slug <slug> --name "<name>" \
 *     --segment "<segment>" --execute --confirm-slug <slug> --delete-media'
 *
 * --env-file does not override the exported DATABASE_URL (runtime.env holds the RLS role).
 */
import { parseArgs } from 'node:util';
import { Pool, type PoolClient } from 'pg';

type Action = 'delete' | 'keep' | 'reset columns';
type Decision = readonly [table: string, action: Action, reason: string];

/** Every tenant-scoped table. Rows marked `delete` are deleted in this order (children first). */
const TABLE_DECISIONS: readonly Decision[] = [
  // table, action, reason
  [
    'tenants',
    'reset columns',
    'name, segment renamed; ai_enabled=false, ai_enabled_at=NULL; slug stays',
  ],
  ['crm_automation_events', 'delete', 'CRM history of contacts'],
  ['crm_contact_profiles', 'delete', 'contact tags and fields'],
  ['crm_opportunity_state', 'delete', 'CRM state of opportunities'],
  ['crm_assignment_rotation', 'delete', 'lead rotation state'],
  ['crm_demo_cards', 'delete', 'demo cards'],
  ['crm_settings', 'delete', 'holds only business pipeline customisation'],
  ['payment_verifications', 'delete', 'customer receipts'],
  ['quote_versions', 'delete', 'quotes'],
  ['quote_requests', 'delete', 'quotes'],
  ['notification_attempts', 'delete', 'notifications of pendencies'],
  ['actionable_pendencies', 'delete', 'customer pendencies'],
  ['human_message_attempts', 'delete', 'messages typed in the panel'],
  ['calendar_reservations', 'delete', 'customer bookings (Google events are not removed)'],
  ['privacy_requests', 'delete', 'requests of erased contacts'],
  ['conversation_jobs', 'delete', 'AI work queue'],
  ['message_media', 'delete', 'customer media (objects: see --delete-media)'],
  ['opportunities', 'delete', 'sales pipeline'],
  ['messages', 'delete', 'customer messages'],
  ['conversations', 'delete', 'customer conversations'],
  ['contacts', 'delete', 'customers'],
  ['active_playbooks', 'delete', 'published business rules'],
  ['playbook_versions', 'delete', 'published business rules (immutability trigger is paused)'],
  ['assistant_profile_active', 'delete', 'assistant configuration'],
  ['assistant_profile_versions', 'delete', 'assistant configuration'],
  ['assistant_catalog_active', 'delete', 'catalog'],
  ['assistant_catalog_versions', 'delete', 'catalog'],
  ['assistant_drafts', 'delete', 'assistant draft'],
  ['assistant_configurator_sessions', 'delete', 'configurator chat'],
  ['assistant_guidance_suggestions', 'delete', 'guidance learned from old business'],
  ['assistant_simulation_usage', 'delete', 'simulator progress (Primeiros passos)'],
  ['tenant_company_profiles', 'delete', 'company profile'],
  ['tour_views', 'delete', 'guided tour progress (onboarding)'],
  ['ai_usage_calls', 'delete', 'AI usage history of the old business'],
  ['memberships', 'keep', 'login and team'],
  ['membership_permissions', 'keep', 'team permissions'],
  ['tenant_invitations', 'keep', 'team'],
  ['whatsapp_integrations', 'keep', 'WhatsApp connection'],
  ['kapso_accounts', 'keep', 'Kapso connection'],
  ['whatsapp_connection_failures', 'keep', 'connection diagnostics'],
  ['operational_alerts', 'keep', 'platform operations; deleting would fire alerts again'],
  ['billing_subscriptions', 'keep', 'billing'],
  ['tenant_payment_methods', 'keep', 'payment methods'],
  ['tenant_payment_settings', 'keep', 'payment settings'],
  ['ai_usage_policies', 'keep', 'AI limit set by the platform'],
  ['push_subscriptions', 'keep', 'devices of the team'],
  ['tenant_google_calendar_connections', 'keep', 'Google Calendar connection'],
  ['google_calendar_oauth_states', 'keep', 'transient state of the connection flow'],
  ['google_calendar_settings', 'keep', 'calendar settings'],
  ['tenant_owner_notices', 'keep', 'platform record of notices sent to the owner'],
  ['audit_events', 'keep', 'append-only audit; one reset event is added'],
];

const DELETE_TABLES = TABLE_DECISIONS.filter(([, action]) => action === 'delete').map(
  ([table]) => table,
);
const SCOPED_TABLES = TABLE_DECISIONS.map(([table]) => table).filter(
  (table) => table !== 'tenants',
);

const STORAGE_ENV = [
  'OBJECT_STORAGE_ENDPOINT',
  'OBJECT_STORAGE_REGION',
  'OBJECT_STORAGE_ACCESS_KEY_ID',
  'OBJECT_STORAGE_SECRET_ACCESS_KEY',
  'OBJECT_STORAGE_BUCKET',
] as const;

async function countRows(client: PoolClient, tenantId: string) {
  const counts = new Map<string, number>();
  for (const table of SCOPED_TABLES) {
    const result = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM ${table} WHERE tenant_id = $1`,
      [tenantId],
    );
    counts.set(table, result.rows[0]!.count);
  }
  return counts;
}

async function assertSafeDatabase(client: PoolClient) {
  const role = await client.query<{ bypasses: boolean }>(
    `SELECT rolsuper OR rolbypassrls AS bypasses FROM pg_roles WHERE rolname = current_user`,
  );
  if (!role.rows[0]?.bypasses) {
    throw new Error('The database role must bypass RLS (use the owner/migration role)');
  }
  const unknown = await client.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.columns
     WHERE table_schema = current_schema() AND column_name = 'tenant_id'
       AND table_name <> ALL($1::text[])`,
    [SCOPED_TABLES],
  );
  if (unknown.rows.length > 0) {
    const names = unknown.rows.map((row) => row.table_name).join(', ');
    throw new Error(`The database has tenant tables without a decision: ${names}`);
  }
}

async function deleteBusinessData(client: PoolClient, tenantId: string) {
  await client.query('ALTER TABLE playbook_versions DISABLE TRIGGER playbook_versions_immutable');
  for (const table of DELETE_TABLES) {
    await client.query(`DELETE FROM ${table} WHERE tenant_id = $1`, [tenantId]);
  }
  await client.query('ALTER TABLE playbook_versions ENABLE TRIGGER playbook_versions_immutable');
}

async function deleteMediaObjects(tenantId: string, keys: readonly string[]) {
  const { createProductionMediaAdapters } = await import('../apps/api/src/media-providers.js');
  // Only deleteRawMedia is used; the Meta and AI settings are never called.
  const adapters = createProductionMediaAdapters({
    metaAccessToken: 'unused',
    metaGraphApiVersion: 'unused',
    aiGatewayApiKey: 'unused',
    aiGatewayBaseUrl: 'http://unused.invalid',
    aiGatewayModel: 'unused',
    transcriptionModel: 'unused',
    objectStorageEndpoint: process.env.OBJECT_STORAGE_ENDPOINT!,
    objectStorageRegion: process.env.OBJECT_STORAGE_REGION!,
    objectStorageAccessKeyId: process.env.OBJECT_STORAGE_ACCESS_KEY_ID!,
    objectStorageSecretAccessKey: process.env.OBJECT_STORAGE_SECRET_ACCESS_KEY!,
    objectStorageBucket: process.env.OBJECT_STORAGE_BUCKET!,
  });
  let failed = 0;
  for (const key of keys) {
    try {
      await adapters.deleteRawMedia({ tenantId, key });
    } catch (error) {
      failed += 1;
      console.error(`media delete failed: ${key}: ${(error as Error).message}`);
    }
  }
  console.log(`media objects deleted: ${keys.length - failed}; failed: ${failed}`);
  if (failed > 0) process.exitCode = 1;
}

async function main() {
  const { values } = parseArgs({
    options: {
      'tenant-slug': { type: 'string' },
      name: { type: 'string' },
      segment: { type: 'string' },
      execute: { type: 'boolean', default: false },
      'confirm-slug': { type: 'string' },
      'delete-media': { type: 'boolean', default: false },
      'list-tables': { type: 'boolean', default: false },
    },
  });
  if (values['list-tables']) {
    console.log(JSON.stringify(TABLE_DECISIONS));
    return;
  }

  const slug = values['tenant-slug'];
  const name = values.name?.trim();
  const segment = values.segment?.trim();
  if (!slug) throw new Error('--tenant-slug is required');
  if (values.execute) {
    if (values['confirm-slug'] !== slug) {
      throw new Error('--execute requires --confirm-slug equal to --tenant-slug');
    }
    if (!name || !segment) throw new Error('--execute requires --name and --segment');
  } else if (values['delete-media']) {
    throw new Error('--delete-media requires --execute');
  }
  if (values['delete-media']) {
    const missing = STORAGE_ENV.filter((key) => !process.env[key]);
    if (missing.length > 0) throw new Error(`--delete-media requires ${missing.join(', ')}`);
  }
  const databaseUrl = process.env.DATABASE_URL ?? process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL or TEST_DATABASE_URL is required');

  const pool = new Pool({ connectionString: databaseUrl });
  let tenantId: string;
  let mediaKeys: string[];
  try {
    const client = await pool.connect();
    try {
      await client.query(
        values.execute ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
      );
      await client.query(`SET LOCAL lock_timeout = '10s'`);
      await assertSafeDatabase(client);
      // FOR UPDATE blocks concurrent inserts that reference this tenant until COMMIT.
      const tenants = await client.query<{ id: string; name: string; segment: string | null }>(
        `SELECT id, name, segment FROM tenants WHERE slug = $1 ${values.execute ? 'FOR UPDATE' : ''}`,
        [slug],
      );
      if (tenants.rows.length !== 1) {
        throw new Error(`Expected 1 tenant with slug ${slug}, found ${tenants.rows.length}`);
      }
      const tenant = tenants.rows[0]!;
      tenantId = tenant.id;

      console.log(`${values.execute ? 'EXECUTE' : 'DRY RUN'}: ${slug} (${tenant.name})`);
      const before = await countRows(client, tenantId);
      for (const [table, action] of TABLE_DECISIONS) {
        if (table !== 'tenants') console.log(`${table}\t${action}\t${before.get(table)}`);
      }
      const media = await client.query<{ storage_key: string }>(
        `SELECT storage_key FROM message_media
         WHERE tenant_id = $1 AND storage_status <> 'DELETED' ORDER BY storage_key`,
        [tenantId],
      );
      mediaKeys = media.rows.map((row) => row.storage_key);
      console.log(`media object keys to delete: ${mediaKeys.length}`);
      for (const key of mediaKeys) console.log(`media-key\t${key}`);

      if (!values.execute) {
        await client.query('ROLLBACK');
        console.log('Nothing changed. Use --execute --confirm-slug to apply.');
        return;
      }

      await deleteBusinessData(client, tenantId);
      await client.query(
        `UPDATE tenants SET name = $2, segment = $3, ai_enabled = false, ai_enabled_at = NULL
         WHERE id = $1`,
        [tenantId, name, segment],
      );
      await client.query(
        `INSERT INTO audit_events
           (tenant_id, actor_auth_subject, action, target_type, target_id, actor_scope)
         VALUES ($1, NULL, 'TENANT_BUSINESS_DATA_RESET', 'TENANT', $1, 'PLATFORM')`,
        [tenantId],
      );
      const after = await countRows(client, tenantId);
      const left = DELETE_TABLES.filter((table) => after.get(table) !== 0);
      if (left.length > 0) throw new Error(`Rows remain after delete: ${left.join(', ')}`);
      await client.query('COMMIT');
      console.log(`Committed: tenant renamed to "${name}" (${segment}); AI is off.`);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }

  // Objects cannot be rolled back, so they are deleted only after COMMIT.
  if (values['delete-media']) await deleteMediaObjects(tenantId, mediaKeys);
}

try {
  await main();
} catch (error) {
  console.error(`reset-tenant-business-data: ${(error as Error).message}`);
  process.exitCode = 1;
}
