import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../src/index.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;
const root = fileURLToPath(new URL('../../../', import.meta.url));

type Run = { code: number; stdout: string; stderr: string };
type Decision = [table: string, action: 'delete' | 'keep' | 'reset columns', reason: string];

function runScript(args: string[], env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', 'scripts/reset-tenant-business-data.ts', ...args],
      { cwd: root, env: { ...process.env, ...env } },
      (error, stdout, stderr) => {
        resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr });
      },
    );
  });
}

async function listDecisions(): Promise<Decision[]> {
  const result = await runScript(['--list-tables']);
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as Decision[];
}

function tenantTablesInMigrations(sql: string): Set<string> {
  const source = sql.replace(/--.*$/gm, '');
  const tables = new Set<string>();
  for (const match of source.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(/gi)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    for (; end < source.length && depth > 0; end += 1) {
      if (source[end] === '(') depth += 1;
      if (source[end] === ')') depth -= 1;
    }
    if (/(?:^|,)\s*tenant_id\s+\w/i.test(source.slice(start, end))) tables.add(match[1]!);
  }
  for (const match of source.matchAll(/ALTER\s+TABLE\s+(?:ONLY\s+)?(\w+)[^;]*;/gi)) {
    if (/ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?tenant_id\b/i.test(match[0])) {
      tables.add(match[1]!);
    }
  }
  return tables;
}

describe('reset-tenant-business-data decisions', () => {
  it('has a decision for every tenant-scoped table in the migrations', async () => {
    const directory = new URL('../migrations/', import.meta.url);
    const files = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
    const sql = await Promise.all(files.map((name) => readFile(new URL(name, directory), 'utf8')));
    const inMigrations = tenantTablesInMigrations(sql.join('\n'));
    const listed = (await listDecisions()).map(([table]) => table);

    expect(inMigrations.size).toBeGreaterThan(40);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.filter((table) => table !== 'tenants').sort()).toEqual([...inMigrations].sort());
  });
});

describeWithDatabase('reset-tenant-business-data', () => {
  const schema = `reset_tenant_${randomUUID().replaceAll('-', '')}`;
  const noBypassRole = `reset_rls_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
  const target = { id: randomUUID(), slug: 'reset-target', key: 'target' };
  const other = { id: randomUUID(), slug: 'reset-other', key: 'other' };
  const executeArgs = [
    '--tenant-slug',
    target.slug,
    '--name',
    'Patinhas Pet Shop',
    '--segment',
    'Pet shop',
    '--execute',
    '--confirm-slug',
    target.slug,
  ];
  let admin: Pool;
  let scopedUrl: string;
  let decisions: Decision[];

  const tablesWith = (action: Decision[1]) =>
    decisions.filter((decision) => decision[1] === action).map(([table]) => table);

  async function seed(tenant: typeof target) {
    const { id, slug, key } = tenant;
    const owner = `auth-reset-${key}`;
    const phone = `phone-reset-${key}`;
    const ids = Object.fromEntries(
      [
        'contact',
        'conversation',
        'message',
        'job',
        'opportunity',
        'quote',
        'pendency',
        'playbook',
        'kapso',
      ].map((name) => [name, randomUUID()]),
    ) as Record<string, string>;
    const values: Record<string, string> = {
      t: id,
      owner,
      phone,
      slug,
      key,
      ...ids,
    };
    const insert = async (statement: string) => {
      const parameters: string[] = [];
      // `:name` is a seed value; `::type` casts and the `:1` inside event_key are not.
      const text = statement.replace(/(?<!:):([a-z]\w*)/g, (_, name: string) => {
        parameters.push(values[name]!);
        return `$${parameters.length}`;
      });
      await admin.query(text, parameters);
    };
    const statements = [
      `INSERT INTO admin_identities (auth_subject, email, display_name)
       VALUES (:owner, :owner || '@example.test', :key)`,
      `INSERT INTO tenants (id, slug, name, segment, ai_enabled, ai_enabled_at, trial_started_at)
       VALUES (:t, :slug, 'Empresa ' || :key, 'Consultoria', true, now(), now())`,
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES (:t, :owner, 'OWNER')`,
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission)
       VALUES (:t, :owner, 'ASSUMIR_CHAT')`,
      `INSERT INTO kapso_accounts (id, label, api_key_ciphertext, api_key_last4,
         webhook_secret_ciphertext, created_by_auth_subject, status, tenant_id, reserved_at)
       VALUES (:kapso, :key, 'cipher', 'abcd', 'secret', :owner, 'in_use', :t, now())`,
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES (:phone, :t)`,
      `INSERT INTO billing_subscriptions (tenant_id, status, plan_id, amount_cents, provider_identifier)
       VALUES (:t, 'pending', 'pro', 100, 'sub-' || :key)`,
      `INSERT INTO ai_usage_policies (tenant_id) VALUES (:t)`,
      `INSERT INTO contacts (id, tenant_id, whatsapp_user_id) VALUES (:contact, :t, 'wa-' || :key)`,
      `INSERT INTO conversations (id, tenant_id, contact_id) VALUES (:conversation, :t, :contact)`,
      `INSERT INTO messages (id, tenant_id, conversation_id, external_message_id, message_type, sent_at)
       VALUES (:message, :t, :conversation, 'wamid-' || :key, 'image', now())`,
      `INSERT INTO message_media (tenant_id, message_id, external_media_id, kind, storage_key,
         storage_status)
       VALUES (:t, :message, 'media-' || :key, 'IMAGE', :t || '/photo-' || :key, 'STORED')`,
      `INSERT INTO conversation_jobs (id, tenant_id, conversation_id, phone_number_id,
         latest_external_message_id)
       VALUES (:job, :t, :conversation, :phone, 'wamid-' || :key)`,
      `INSERT INTO opportunities (id, tenant_id, conversation_id, contact_id, commercial_stage,
         temperature, signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary)
       VALUES (:opportunity, :t, :conversation, :contact, 'Novo', 'FRIO', '[]', '[]', 'r', 'n',
         'NONE', '{}')`,
      `INSERT INTO quote_requests (id, tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint)
       VALUES (:quote, :t, :contact, :conversation, :opportunity, 'wamid-' || :key, '{}', 'f')`,
      `INSERT INTO quote_versions (tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject)
       VALUES (:t, :quote, 1, 'FINAL', 100, :owner)`,
      `INSERT INTO payment_verifications (tenant_id, contact_id, conversation_id, opportunity_id,
         quote_request_id, quote_version, source_external_message_id, receipt_received_at)
       VALUES (:t, :contact, :conversation, :opportunity, :quote, 1, 'wamid-' || :key, now())`,
      `INSERT INTO actionable_pendencies (id, tenant_id, conversation_id, kind, dedupe_key,
         target_type, target_id, required_permission)
       VALUES (:pendency, :t, :conversation, 'HUMAN_REQUEST', 'd-' || :key, 'CONVERSATION',
         :conversation, 'ASSUMIR_CHAT')`,
      `INSERT INTO notification_attempts (tenant_id, pendency_id, sequence, recipient_auth_subject)
       VALUES (:t, :pendency, 1, :owner)`,
      `INSERT INTO human_message_attempts (tenant_id, conversation_id, idempotency_key,
         actor_auth_subject, body_sha256)
       VALUES (:t, :conversation, gen_random_uuid(), :owner, repeat('a', 64))`,
      `INSERT INTO calendar_reservations (tenant_id, conversation_id, catalog_item_id, service_name,
         starts_at, ends_at, hold_expires_at, idempotency_key)
       VALUES (:t, :conversation, 'item', 'Banho', now(), now() + interval '1 hour', now(), :key)`,
      `INSERT INTO privacy_requests (tenant_id, contact_id, request_type)
       VALUES (:t, :contact, 'ACCESS')`,
      `INSERT INTO playbook_versions (id, tenant_id, version, content_markdown, content_sha256,
         source_refs, published_by)
       VALUES (:playbook, :t, '1', '# x', repeat('a', 64), '[]', :owner)`,
      `INSERT INTO active_playbooks (tenant_id, playbook_version_id) VALUES (:t, :playbook)`,
      `INSERT INTO assistant_profile_versions (tenant_id, version, draft_revision, assistant_name,
         personality, objective_text, published_by_auth_subject)
       VALUES (:t, 1, 1, 'Ana', 'FRIENDLY_CLOSE', 'vender', :owner)`,
      `INSERT INTO assistant_profile_active (tenant_id, version) VALUES (:t, 1)`,
      `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
       VALUES (:t, 1, '[]', :owner)`,
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES (:t, 1)`,
      `INSERT INTO assistant_drafts (tenant_id, assistant_name, personality, objective_text,
         updated_by_auth_subject)
       VALUES (:t, 'Ana', 'FRIENDLY_CLOSE', 'vender', :owner)`,
      `INSERT INTO assistant_configurator_sessions (tenant_id) VALUES (:t)`,
      `INSERT INTO assistant_guidance_suggestions (tenant_id, authored_by_auth_subject,
         instructions_text)
       VALUES (:t, :owner, 'x')`,
      `INSERT INTO assistant_simulation_usage (tenant_id, last_outcome) VALUES (:t, 'SUCCESS')`,
      `INSERT INTO tenant_company_profiles (tenant_id) VALUES (:t)`,
      `INSERT INTO tour_views (tenant_id, auth_subject, screen) VALUES (:t, :owner, 'hoje')`,
      `INSERT INTO ai_usage_calls (id, tenant_id, period_start, source, model)
       VALUES (gen_random_uuid(), :t, date_trunc('month', now())::date, 'SALES', 'm')`,
      `INSERT INTO crm_settings (tenant_id, revision, configuration) VALUES (:t, 1, '{}')`,
      `INSERT INTO crm_contact_profiles (tenant_id, contact_id, revision) VALUES (:t, :contact, 1)`,
      `INSERT INTO crm_opportunity_state (tenant_id, opportunity_id, revision)
       VALUES (:t, :opportunity, 1)`,
      `INSERT INTO crm_automation_events (tenant_id, contact_id, job_id, generation, event_key,
         payload)
       VALUES (:t, :contact, :job, 1, :job || ':1', '{}')`,
      `INSERT INTO crm_assignment_rotation (tenant_id) VALUES (:t)`,
      `INSERT INTO crm_demo_cards (tenant_id, sample_key, name, temperature, next_best_action,
         pipeline_id, stage_id)
       VALUES (:t, '0', 'demo', 'FRIO', 'n', gen_random_uuid(), gen_random_uuid())`,
    ];
    for (const statement of statements) await insert(statement);
  }

  async function snapshot(tenantId: string) {
    const rows: Record<string, string[]> = {};
    for (const [table] of decisions) {
      const column = table === 'tenants' ? 'id' : 'tenant_id';
      const result = await admin.query<{ row: string }>(
        `SELECT to_jsonb(t)::text AS row FROM ${table} t WHERE ${column} = $1 ORDER BY 1`,
        [tenantId],
      );
      rows[table] = result.rows.map((item) => item.row);
    }
    return rows;
  }

  const snapshots = async () => [await snapshot(target.id), await snapshot(other.id)] as const;

  beforeAll(async () => {
    decisions = await listDecisions();
    const rootPool = new Pool({ connectionString: databaseUrl });
    await rootPool.query(`CREATE SCHEMA "${schema}"`);
    await runCatalogSetup(rootPool, [
      `CREATE ROLE ${noBypassRole} LOGIN NOBYPASSRLS PASSWORD 'reset-test'`,
    ]);
    await rootPool.end();
    const scoped = new URL(databaseUrl!);
    scoped.searchParams.set('options', `-c search_path=${schema}`);
    scopedUrl = scoped.toString();
    await migrate(scopedUrl);
    admin = new Pool({ connectionString: scopedUrl });
  });

  beforeEach(async () => {
    await admin.query('TRUNCATE tenants, admin_identities CASCADE');
    await seed(target);
    await seed(other);
  });

  afterAll(async () => {
    await admin?.end();
    const rootPool = new Pool({ connectionString: databaseUrl });
    await rootPool.query(`DROP SCHEMA "${schema}" CASCADE`);
    await runCatalogSetup(rootPool, [`DROP ROLE ${noBypassRole}`]);
    await rootPool.end();
  });

  const run = (args: string[], env: Record<string, string> = {}) =>
    runScript(args, { DATABASE_URL: scopedUrl, ...env });

  it('deletes children before parents for every foreign key between deleted tables', async () => {
    const order = tablesWith('delete');
    const keys = await admin.query<{ child: string; parent: string }>(
      `SELECT c.relname AS child, p.relname AS parent
       FROM pg_constraint k
       JOIN pg_class c ON c.oid = k.conrelid
       JOIN pg_class p ON p.oid = k.confrelid
       WHERE k.contype = 'f' AND k.connamespace = $1::regnamespace AND c.oid <> p.oid`,
      [schema],
    );
    const between = keys.rows.filter((k) => order.includes(k.child) && order.includes(k.parent));
    expect(between.length).toBeGreaterThan(20);
    expect(between.filter((k) => order.indexOf(k.child) > order.indexOf(k.parent))).toEqual([]);
    const fromKept = keys.rows.filter((k) => !order.includes(k.child) && order.includes(k.parent));
    expect(fromKept).toEqual([]);
  });

  it('prints per-table counts and changes nothing on a dry run', async () => {
    const before = await snapshots();

    const result = await run(['--tenant-slug', target.slug]);

    expect(result.code, result.stderr).toBe(0);
    for (const table of tablesWith('delete')) {
      expect(result.stdout).toContain(`${table}\tdelete\t1\n`);
    }
    expect(result.stdout).toContain('memberships\tkeep\t1\n');
    expect(result.stdout).toContain(`media-key\t${target.id}/photo-target\n`);
    expect(result.stdout).not.toContain(other.id);
    expect(await snapshots()).toEqual(before);
  });

  it('refuses --execute without a matching --confirm-slug and unknown slugs', async () => {
    const before = await snapshots();
    const withoutConfirm = executeArgs.slice(0, -2);

    for (const args of [
      withoutConfirm,
      [...withoutConfirm, '--confirm-slug', other.slug],
      ['--tenant-slug', 'nobody'],
    ]) {
      const result = await run(args);
      expect(result.code, args.join(' ')).not.toBe(0);
    }
    expect(await snapshots()).toEqual(before);
  });

  it('refuses a database role that row level security would filter', async () => {
    const url = new URL(scopedUrl);
    url.username = noBypassRole;
    url.password = 'reset-test';

    const result = await runScript(executeArgs, { DATABASE_URL: url.toString() });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('must bypass RLS');
  });

  it('rolls everything back when one delete fails', async () => {
    await admin.query(
      `CREATE FUNCTION reset_test_fail() RETURNS trigger LANGUAGE plpgsql
       AS $$ BEGIN RAISE EXCEPTION 'reset test failure'; END; $$;
       CREATE TRIGGER reset_test_fail BEFORE DELETE ON contacts
       FOR EACH ROW EXECUTE FUNCTION reset_test_fail()`,
    );
    try {
      const before = await snapshots();

      const result = await run(executeArgs);

      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain('reset test failure');
      expect(await snapshots()).toEqual(before);
    } finally {
      await admin.query('DROP FUNCTION reset_test_fail() CASCADE');
    }
  });

  it('resets and renames only the target tenant on --execute', async () => {
    const [targetBefore, otherBefore] = await snapshots();
    const deleted = tablesWith('delete');
    expect(deleted.filter((table) => targetBefore[table]!.length === 0)).toEqual([]);

    const result = await run(executeArgs);

    expect(result.code, result.stderr).toBe(0);
    const [targetAfter, otherAfter] = await snapshots();
    expect(deleted.filter((table) => targetAfter[table]!.length > 0)).toEqual([]);
    for (const table of tablesWith('keep').filter((name) => name !== 'audit_events')) {
      expect(targetAfter[table], table).toEqual(targetBefore[table]);
    }
    for (const table of ['memberships', 'whatsapp_integrations', 'kapso_accounts']) {
      expect(targetAfter[table], table).toHaveLength(1);
    }
    expect(targetAfter.billing_subscriptions).toHaveLength(1);
    const tenantBefore = JSON.parse(targetBefore.tenants![0]!) as Record<string, unknown>;
    expect(JSON.parse(targetAfter.tenants![0]!)).toEqual({
      ...tenantBefore,
      name: 'Patinhas Pet Shop',
      segment: 'Pet shop',
      ai_enabled: false,
      ai_enabled_at: null,
    });
    expect(targetAfter.audit_events).toHaveLength(1);
    expect(JSON.parse(targetAfter.audit_events![0]!)).toMatchObject({
      action: 'TENANT_BUSINESS_DATA_RESET',
      actor_auth_subject: null,
      actor_scope: 'PLATFORM',
      target_id: target.id,
    });
    expect(otherAfter).toEqual(otherBefore);
    await expect(
      admin.query('DELETE FROM playbook_versions WHERE tenant_id = $1', [other.id]),
    ).rejects.toThrow('immutable');
  });

  it('deletes only the target media objects with --delete-media', async () => {
    const requests: string[] = [];
    const storage = createServer((request, response) => {
      requests.push(`${request.method} ${new URL(request.url!, 'http://s3').pathname}`);
      response.writeHead(204).end();
    });
    await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
    try {
      const result = await run([...executeArgs, '--delete-media'], {
        OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${(storage.address() as AddressInfo).port}`,
        OBJECT_STORAGE_REGION: 'test',
        OBJECT_STORAGE_ACCESS_KEY_ID: 'test',
        OBJECT_STORAGE_SECRET_ACCESS_KEY: 'test',
        OBJECT_STORAGE_BUCKET: 'bucket',
      });

      expect(result.code, result.stderr).toBe(0);
      expect(requests).toEqual([`DELETE /bucket/${target.id}/photo-target`]);
    } finally {
      storage.close();
    }
  });
});
