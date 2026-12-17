import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, migrate } from '../src/index.js';
import { PushSubscriptionForbiddenError } from '../src/push-subscriptions.js';
import { createTenantTransaction } from '../src/tenant-transaction.js';
import { runCatalogSetup } from './helpers/catalog-lock.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantA = '88888888-8888-4888-8888-888888888881';
const tenantB = '88888888-8888-4888-8888-888888888882';
const conversationA = '88888888-0000-4000-8000-000000000011';
const conversationB = '88888888-0000-4000-8000-000000000012';
const ownerA = 'auth-push-owner-a';
const ownerB = 'auth-push-owner-b';
const attendeeA = 'auth-push-attendee-a';
const outsiderA = 'auth-push-outsider-a';
const adminSubject = 'auth-push-admin';

function subscription(endpoint: string) {
  return { endpoint, p256dh: 'p256dh-test', auth: 'auth-test', userAgent: 'vitest' };
}

describeWithDatabase('push subscriptions', () => {
  let admin: Pool;
  let rls: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ($1, 'push-owner-a@example.test'),
         ($2, 'push-owner-b@example.test'),
         ($3, 'push-attendee-a@example.test'),
         ($4, 'push-outsider-a@example.test'),
         ($5, 'push-admin@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [ownerA, ownerB, attendeeA, outsiderA, adminSubject],
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'push-a', 'Push A'), ($2, 'push-b', 'Push B')
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
      [tenantA, tenantB],
    );
    await admin.query(`DELETE FROM push_subscriptions WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(`DELETE FROM actionable_pendencies WHERE tenant_id IN ($1, $2)`, [
      tenantA,
      tenantB,
    ]);
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, $2, 'OWNER', true),
         ($1, $3, 'MEMBER', true),
         ($1, $4, 'MEMBER', true),
         ($5, $6, 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject)
       DO UPDATE SET role = EXCLUDED.role, is_active = true`,
      [tenantA, ownerA, attendeeA, outsiderA, tenantB, ownerB],
    );
    await admin.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission) VALUES
         ($1, $2, 'ASSUMIR_CHAT')
       ON CONFLICT (tenant_id, auth_subject, permission) DO UPDATE SET is_active = true`,
      [tenantA, attendeeA],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (tenant_id, phone_number_id) VALUES
         ($1, 'phone-push-a'), ($2, 'phone-push-b')
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name) VALUES
         ($1, '551198887771', 'Talita'), ($2, '551198887772', 'Cliente B')
       ON CONFLICT DO NOTHING`,
      [tenantA, tenantB],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       SELECT $1, $2, contacts.id, 'phone-push-a' FROM contacts
         WHERE contacts.tenant_id = $2 AND contacts.whatsapp_user_id = '551198887771'
       ON CONFLICT (id) DO NOTHING`,
      [conversationA, tenantA],
    );
    await admin.query(
      `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
       SELECT $1, $2, contacts.id, 'phone-push-b' FROM contacts
         WHERE contacts.tenant_id = $2 AND contacts.whatsapp_user_id = '551198887772'
       ON CONFLICT (id) DO NOTHING`,
      [conversationB, tenantB],
    );

    await runCatalogSetup(admin, [
      `DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_push_rls') THEN
          CREATE ROLE pulso_push_rls LOGIN PASSWORD 'pulso-push-password' NOBYPASSRLS;
        END IF;
      END
    $$`,
      'GRANT USAGE ON SCHEMA public TO pulso_push_rls',
      'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pulso_push_rls',
      'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pulso_push_rls',
    ]);

    const url = new URL(databaseUrl);
    url.username = 'pulso_push_rls';
    url.password = 'pulso-push-password';
    rls = new Pool({ connectionString: url.toString() });
    database = createDatabase(url.toString());
  });

  afterAll(async () => {
    if (database) await database.close();
    if (rls) await rls.end();
    if (admin) await admin.end();
  });

  async function openPendency(input: {
    tenantId: string;
    conversationId: string;
    dedupeKey: string;
    kind?: 'HUMAN_REQUEST' | 'QUOTE_REQUEST' | 'CRITICAL_BLOCK' | 'UNANSWERED_QUESTION';
    requestDetail?: string | null;
    requestText?: string | null;
  }) {
    const result = await admin.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, request_detail, request_text
       ) VALUES ($1, $2, $3, 'CONVERSATION', $4, $4, 'ASSUMIR_CHAT', $5, $6, $7)
       ON CONFLICT (tenant_id, kind, dedupe_key) WHERE status = 'OPEN' DO NOTHING
       RETURNING id`,
      [
        input.tenantId,
        input.kind ?? 'HUMAN_REQUEST',
        input.dedupeKey,
        input.conversationId,
        (input.kind ?? 'HUMAN_REQUEST') === 'CRITICAL_BLOCK' ? 'KNOWLEDGE_GAP' : 'HUMAN_REQUESTED',
        input.requestDetail ?? null,
        input.requestText ?? null,
      ],
    );
    return result.rows[0]?.id;
  }

  it('inscreve só quem atende e isola as inscrições entre tenants', async () => {
    await database.subscribePush(ownerA, tenantA, subscription('https://push.test/owner-a'));
    await database.subscribePush(attendeeA, tenantA, subscription('https://push.test/attendee-a'));
    await database.subscribePush(ownerB, tenantB, subscription('https://push.test/owner-b'));

    // Sem ASSUMIR_CHAT, o backend recusa antes de gravar.
    await expect(
      database.subscribePush(outsiderA, tenantA, subscription('https://push.test/outsider')),
    ).rejects.toBeInstanceOf(PushSubscriptionForbiddenError);

    const pendencyA = await openPendency({
      tenantId: tenantA,
      conversationId: conversationA,
      dedupeKey: 'push-isolation-a',
    });
    const [dispatchA] = await database.claimPushDispatches({ tenantId: tenantA });
    expect(dispatchA).toMatchObject({
      pendencyId: pendencyA,
      tenantId: tenantA,
      contactName: 'Talita',
      sequence: 0,
      reasonCode: 'HUMAN_REQUESTED',
    });
    expect(dispatchA!.recipients.map((recipient) => recipient.endpoint).sort()).toEqual([
      'https://push.test/attendee-a',
      'https://push.test/owner-a',
    ]);
    // Pedido de atendimento humano não tem assunto curto gravado na Pendência.
    expect(dispatchA!.subject).toBeNull();
    expect(await database.claimPushDispatches({ tenantId: tenantA })).toEqual([]);

    // A RLS não deixa o proprietário de A ver a inscrição de B.
    const foreign = await createTenantTransaction(rls).asTenantActor(
      { authSubject: ownerA, tenantId: tenantA, scope: 'TENANT' },
      (client) =>
        client.query(`SELECT endpoint FROM push_subscriptions WHERE tenant_id = $1`, [tenantB]),
    );
    expect(foreign.rows).toEqual([]);

    const ownRows = await createTenantTransaction(rls).asTenantActor(
      { authSubject: ownerA, tenantId: tenantA, scope: 'TENANT' },
      (client) => client.query(`SELECT endpoint, auth_subject FROM push_subscriptions`),
    );
    expect(ownRows.rows).toEqual([{ endpoint: 'https://push.test/owner-a', auth_subject: ownerA }]);

    // O dono de B só recebe o aviso de B.
    const pendencyB = await openPendency({
      tenantId: tenantB,
      conversationId: conversationB,
      dedupeKey: 'push-isolation-b',
    });
    const [dispatchB] = await database.claimPushDispatches({ tenantId: tenantB });
    expect(dispatchB).toMatchObject({ pendencyId: pendencyB, tenantId: tenantB });
    expect(dispatchB!.recipients.map((recipient) => recipient.endpoint)).toEqual([
      'https://push.test/owner-b',
    ]);
  });

  it('um lembrete: só 15 minutos depois e só enquanto a Pendência está aberta', async () => {
    // A Pendência anterior já usou o aviso e está com o lembrete agendado.
    await admin.query(
      `UPDATE actionable_pendencies SET next_push_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND dedupe_key = 'push-isolation-b' AND status = 'OPEN'`,
      [tenantB],
    );
    const [reminder] = await database.claimPushDispatches({ tenantId: tenantB });
    expect(reminder).toMatchObject({ tenantId: tenantB, sequence: 1 });
    // Depois do lembrete não existe terceiro envio: o relógio da Pendência vai a infinito.
    const schedule = await admin.query<{ is_infinite: boolean }>(
      `SELECT next_push_at = 'infinity'::timestamptz AS is_infinite
       FROM actionable_pendencies
       WHERE tenant_id = $1 AND dedupe_key = 'push-isolation-b'`,
      [tenantB],
    );
    expect(schedule.rows[0]!.is_infinite).toBe(true);
    expect(await database.claimPushDispatches({ tenantId: tenantB })).toEqual([]);

    // Resolvida antes do lembrete: ele não sai.
    const resolved = await openPendency({
      tenantId: tenantB,
      conversationId: conversationB,
      dedupeKey: 'push-resolved',
    });
    expect((await database.claimPushDispatches({ tenantId: tenantB }))[0]).toMatchObject({
      pendencyId: resolved,
    });
    await database.closeActionablePendencies({
      tenantId: tenantB,
      status: 'RESOLVED',
      targetId: conversationB,
    });
    await admin.query(
      `UPDATE actionable_pendencies SET next_push_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantB, resolved],
    );
    expect(
      (await database.claimPushDispatches({ tenantId: tenantB })).filter(
        (item) => item.pendencyId === resolved,
      ),
    ).toEqual([]);
  });

  it('o dispatch traz o assunto curto gravado na Pendência, ou null sem ele', async () => {
    const quote = await openPendency({
      tenantId: tenantA,
      conversationId: conversationA,
      dedupeKey: 'push-subject-quote',
      kind: 'QUOTE_REQUEST',
      requestDetail: 'Lavagem de carro',
    });
    const [quoteDispatch] = await database.claimPushDispatches({ tenantId: tenantA });
    expect(quoteDispatch).toMatchObject({ pendencyId: quote, kind: 'QUOTE_REQUEST' });
    expect(quoteDispatch!.subject).toBe('Lavagem de carro');

    const bareQuote = await openPendency({
      tenantId: tenantA,
      conversationId: conversationA,
      dedupeKey: 'push-subject-bare-quote',
      kind: 'QUOTE_REQUEST',
      requestDetail: null,
    });
    const [bareDispatch] = await database.claimPushDispatches({ tenantId: tenantA });
    expect(bareDispatch).toMatchObject({ pendencyId: bareQuote });
    expect(bareDispatch!.subject).toBeNull();

    // A pergunta em espera guarda o texto do cliente em `request_text`.
    const question = await openPendency({
      tenantId: tenantA,
      conversationId: conversationA,
      dedupeKey: 'push-subject-question',
      kind: 'UNANSWERED_QUESTION',
      requestText: 'Vocês atendem aos sábados?',
    });
    const [questionDispatch] = await database.claimPushDispatches({ tenantId: tenantA });
    expect(questionDispatch).toMatchObject({ pendencyId: question });
    expect(questionDispatch!.subject).toBe('Vocês atendem aos sábados?');
  });
});
