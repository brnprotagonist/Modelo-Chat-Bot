import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const url = process.env.TEST_DATABASE_URL;
const withDatabase = url ? describe.sequential : describe.skip;
const tenant = randomUUID(),
  foreignTenant = randomUUID();
const conversations = Array.from({ length: 5 }, () => randomUUID());
const contacts = conversations.map(() => randomUUID());
const owner = 'history-owner-' + tenant,
  member = 'history-member-' + tenant;
const foreignOwner = 'history-owner-' + foreignTenant,
  support = 'history-support-' + tenant;
const id = (group: number, i: number) =>
  'b308' + String(group).padStart(4, '0') + '-0000-4000-8000-' + String(i).padStart(12, '0');
const ids = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_, i) => id(0, first + i));

withDatabase('conversation message pages with restricted read credentials', () => {
  let admin: Pool;
  let root: Pool | undefined;
  const schema = 'history_' + randomUUID().replaceAll('-', '');
  let createdSchema = false;
  let database: ReturnType<typeof createDatabase>, lifecycle: ReturnType<typeof createDatabase>;
  beforeAll(async () => {
    root = new Pool({ connectionString: url });
    await root.query('CREATE SCHEMA "' + schema + '"');
    createdSchema = true;
    const scoped = new URL(url!);
    scoped.searchParams.set('options', '-c search_path=' + schema);
    await migrate(scoped.toString());
    admin = new Pool({ connectionString: scoped.toString() });
    lifecycle = createDatabase(scoped.toString());
    await admin.query(
      "INSERT INTO tenants(id,slug,name) VALUES ($1,$2,'Histórico A'),($3,$4,'Histórico B')",
      [tenant, 'history-' + tenant, foreignTenant, 'history-' + foreignTenant],
    );
    for (const subject of [owner, member, foreignOwner, support])
      await admin.query('INSERT INTO admin_identities(auth_subject,email) VALUES ($1,$2)', [
        subject,
        subject + '@example.test',
      ]);
    await admin.query(
      "INSERT INTO memberships(tenant_id,auth_subject,role) VALUES ($1,$2,'OWNER'),($1,$3,'MEMBER'),($4,$5,'OWNER')",
      [tenant, owner, member, foreignTenant, foreignOwner],
    );
    await admin.query('INSERT INTO platform_admins(auth_subject,is_active) VALUES ($1,true)', [
      support,
    ]);
    for (let i = 0; i < conversations.length; i++) {
      const company = i === 4 ? foreignTenant : tenant;
      await admin.query(
        'INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name) VALUES ($1,$2,$3,$4)',
        [contacts[i], company, '551190030800' + i, 'Histórico fixture ' + i],
      );
      await admin.query('INSERT INTO conversations(id,tenant_id,contact_id) VALUES ($1,$2,$3)', [
        conversations[i],
        company,
        contacts[i],
      ]);
    }
    await admin.query(
      `INSERT INTO messages(id,tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at,received_at,delivery_status)
      SELECT ($3 || lpad(i::text,12,'0'))::uuid,$1,$2,'history-tie-'||i,
       CASE WHEN i%2=0 THEN 'OUTBOUND' ELSE 'INBOUND' END,'text','Mensagem histórica '||i,
       '2026-10-01T10:00:00.000003Z','2026-10-01T10:00:00.000003Z',
       CASE WHEN i%2=0 THEN 'DELIVERED' ELSE NULL END FROM generate_series(1,250) i`,
      [tenant, conversations[0], 'b3080000-0000-4000-8000-'],
    );
    for (const field of ['sent_at', 'received_at']) {
      const group = field === 'sent_at' ? 1 : 2;
      const varying = "'2026-10-01T10:00:00Z'::timestamptz + LEAST(i,3)*interval '1 microsecond'";
      const fixed = "'2026-10-01T10:00:00.000003Z'::timestamptz";
      await admin.query(
        `INSERT INTO messages(id,tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at,received_at)
        SELECT ($3 || lpad(i::text,12,'0'))::uuid,$1,$2,$4||i,'INBOUND','text','Precisão '||i,
         ${field === 'sent_at' ? varying : fixed},${field === 'received_at' ? varying : fixed} FROM generate_series(1,102) i`,
        [
          tenant,
          conversations[group],
          'b308' + String(group).padStart(4, '0') + '-0000-4000-8000-',
          'history-micro-' + group + '-',
        ],
      );
    }
    await admin.query(
      "INSERT INTO messages(id,tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at) VALUES ($1,$2,$3,'history-foreign','INBOUND','text','Somente empresa B',now())",
      [id(3, 1), foreignTenant, conversations[4]],
    );
    for (const index of [1, 5])
      await admin.query(
        `INSERT INTO message_media(tenant_id,message_id,external_media_id,kind,mime_type,filename,storage_key,storage_status,processing_status,transcript)
      VALUES ($1,$2,$3,'AUDIO','audio/ogg','áudio privado.ogg',$3,'STORED','PROCESSED','Transcrição retida legitimamente')`,
        [tenant, id(0, index), 'history-media-' + index],
      );
    await runCatalogSetup(admin, [
      "DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='pulso_history_reader_308') THEN CREATE ROLE pulso_history_reader_308 LOGIN PASSWORD 'disposable-history' NOBYPASSRLS; END IF; END $$",
      'GRANT USAGE ON SCHEMA "' + schema + '" TO pulso_history_reader_308',
      'GRANT SELECT ON ALL TABLES IN SCHEMA "' + schema + '" TO pulso_history_reader_308',
    ]);
    const restricted = new URL(scoped.toString());
    restricted.username = 'pulso_history_reader_308';
    restricted.password = 'disposable-history';
    const probe = new Pool({ connectionString: restricted.toString() });
    try {
      expect(
        (await probe.query('SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user'))
          .rows[0],
      ).toEqual({ rolsuper: false, rolbypassrls: false });
    } finally {
      await probe.end();
    }
    database = createDatabase(restricted.toString());
  });
  afterAll(async () => {
    await database?.close();
    await lifecycle?.close();
    await admin?.end();
    if (createdSchema) {
      expect(schema).toMatch(/^history_[a-f0-9]{32}$/);
      await root!.query('DROP SCHEMA "' + schema + '" CASCADE');
    }
    await root?.end();
  });

  it('keeps latest100 and makes every tied message reachable exactly once', async () => {
    const detail = await database.getConversation(owner, tenant, conversations[0]!);
    expect(detail?.messages.map((m) => m.id)).toEqual(ids(151, 250));
    expect(detail).toHaveProperty('messagePage.nextCursor', expect.any(String));
    const next = await database.getConversationMessages(
      owner,
      tenant,
      conversations[0]!,
      detail!.messagePage.nextCursor!,
    );
    expect(next?.messages.map((m) => m.id)).toEqual(ids(51, 150));
    const last = await database.getConversationMessages(
      owner,
      tenant,
      conversations[0]!,
      next!.nextCursor!,
    );
    expect(last?.messages.map((m) => m.id)).toEqual(ids(1, 50));
    expect(last?.nextCursor).toBeNull();
    const all = [...last!.messages, ...next!.messages, ...detail!.messages];
    expect(all.map((m) => m.id)).toEqual(ids(1, 250));
    expect(new Set(all.map((m) => m.id)).size).toBe(250);
    expect(detail?.messages.find((m) => m.id === id(0, 250))?.deliveryStatus).toBe('DELIVERED');
  });
  for (const group of [1, 2])
    it(
      'preserves microseconds of ' + (group === 1 ? 'sent_at' : 'received_at') + ' at the boundary',
      async () => {
        const detail = await database.getConversation(owner, tenant, conversations[group]!);
        expect(detail?.messages).toHaveLength(100);
        const page = await database.getConversationMessages(
          owner,
          tenant,
          conversations[group]!,
          detail!.messagePage.nextCursor!,
        );
        expect(page?.messages.map((m) => m.id)).toEqual([id(group, 1), id(group, 2)]);
        expect(page?.nextCursor).toBeNull();
      },
    );
  it('permits member/support reads but rejects foreign principals under RLS', async () => {
    expect(
      (await database.getConversationMessages(member, tenant, conversations[0]!, null))?.messages,
    ).toHaveLength(100);
    expect(
      (
        await database.getConversationMessages(
          support,
          tenant,
          conversations[0]!,
          null,
          'PLATFORM_SUPPORT',
        )
      )?.messages,
    ).toHaveLength(100);
    expect(
      await database.getConversationMessages(owner, foreignTenant, conversations[4]!, null),
    ).toBeNull();
    expect(
      await database.getConversationMessages(owner, tenant, conversations[4]!, null),
    ).toBeNull();
    expect(
      (await database.getConversationMessages(foreignOwner, foreignTenant, conversations[4]!, null))
        ?.messages[0]?.body,
    ).toBe('Somente empresa B');
  });
  it('returns an empty page for a visible empty conversation', async () => {
    expect(await database.getConversationMessages(owner, tenant, conversations[3]!, null)).toEqual({
      messages: [],
      nextCursor: null,
    });
  });
  it('rejects malformed and foreign cursors without using them as SQL bounds', async () => {
    const first = await database.getConversationMessages(owner, tenant, conversations[0]!, null),
      cursor = first!.nextCursor!;
    for (const before of ['!', 'a'.repeat(800), Buffer.from('{"v":99}').toString('base64url')])
      await expect(
        database.getConversationMessages(owner, tenant, conversations[0]!, before),
      ).rejects.toMatchObject({ name: 'InvalidConversationCursorError' });
    await expect(
      database.getConversationMessages(owner, tenant, conversations[1]!, cursor),
    ).rejects.toMatchObject({ name: 'InvalidConversationCursorError' });
    const parts = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    for (const sentAt of [
      'invalid',
      '2026-02-30T10:00:00.000000Z',
      '0000-01-01T00:00:00.000000Z',
    ]) {
      const forged = Buffer.from(JSON.stringify({ ...parts, sentAt })).toString('base64url');
      await expect(
        database.getConversationMessages(owner, tenant, conversations[0]!, forged),
      ).rejects.toMatchObject({ name: 'InvalidConversationCursorError' });
    }
    const crossed = Buffer.from(JSON.stringify({ ...parts, tenantId: foreignTenant })).toString(
      'base64url',
    );
    await expect(
      database.getConversationMessages(owner, tenant, conversations[0]!, crossed),
    ).rejects.toMatchObject({ name: 'InvalidConversationCursorError' });
  });
  it('retains transcript after raw deletion and revalidates canonical privacy deletion on old cursors', async () => {
    const first = await database.getConversationMessages(owner, tenant, conversations[0]!, null);
    const second = await database.getConversationMessages(
        owner,
        tenant,
        conversations[0]!,
        first!.nextCursor!,
      ),
      before = second!.nextCursor!;
    const mediaId = (
      await admin.query<{ id: string }>(
        'SELECT id FROM message_media WHERE tenant_id=$1 AND message_id=$2',
        [tenant, id(0, 1)],
      )
    ).rows[0]!.id;
    await lifecycle.markRawMediaDeleted(tenant, mediaId);
    const retained = await database.getConversationMessages(
      owner,
      tenant,
      conversations[0]!,
      before,
    );
    expect(retained?.messages.find((m) => m.id === id(0, 1))?.media).toMatchObject({
      storageStatus: 'DELETED',
      transcript: 'Transcrição retida legitimamente',
    });
    const request = await lifecycle.createPrivacyRequest(
      owner,
      tenant,
      contacts[0]!,
      'DELETION',
      'history-test',
    );
    if (request.status !== 'created') throw new Error('privacy fixture required');
    expect(
      (
        await lifecycle.resolvePrivacyRequest(
          owner,
          tenant,
          request.request.id,
          { resolutionSummary: 'Exclusão na fixture de histórico.', correction: null },
          'history-test',
        )
      ).status,
    ).toBe('resolved');
    const expired = await database.getConversationMessages(
      owner,
      tenant,
      conversations[0]!,
      before,
    );
    expect(expired?.messages).toHaveLength(50);
    expect(expired?.messages.every((m) => m.body === null)).toBe(true);
    expect(expired?.messages.find((m) => m.id === id(0, 1))?.media).toMatchObject({
      filename: null,
      transcript: null,
      observation: null,
      contentExpired: true,
    });
    expect(expired?.messages.find((m) => m.id === id(0, 5))?.media).toMatchObject({
      filename: null,
      transcript: null,
      observation: null,
      contentExpired: true,
    });
  });
});
