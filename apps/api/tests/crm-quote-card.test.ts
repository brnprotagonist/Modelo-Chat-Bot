import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, migrate } from '@pulso/database';
import { buildApp } from '../src/app.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const withDatabase = databaseUrl ? describe.sequential : describe.skip;
const tenantA = 'a3390000-0000-4000-8000-000000000001';
const tenantB = 'a3390000-0000-4000-8000-000000000002';
const contactA = 'a3390000-0000-4000-8000-000000000003';
const contactB = 'a3390000-0000-4000-8000-000000000004';
const conversationA = 'a3390000-0000-4000-8000-000000000005';
const conversationB = 'a3390000-0000-4000-8000-000000000006';
const opportunityA = 'a3390000-0000-4000-8000-000000000007';
const opportunityB = 'a3390000-0000-4000-8000-000000000008';
const quoteToSend = 'a3390000-0000-4000-8000-000000000009';
const quoteIsolation = 'a3390000-0000-4000-8000-00000000000a';
const quoteOtherTenant = 'a3390000-0000-4000-8000-00000000000b';
const quoteHumanSilence = 'a3390000-0000-4000-8000-00000000000c';
const phoneNumberId = 'phone-ticket-339';

const facts = [
  { key: 'item', value: 'sofá' },
  { key: 'quantidade', value: '1' },
  { key: 'medidas', value: '2,10 m' },
  { key: 'localização', value: 'Centro, Bertioga' },
];

function sorted(items: typeof facts) {
  return [...items].sort((left, right) =>
    left.key === right.key
      ? left.value.localeCompare(right.value)
      : left.key.localeCompare(right.key),
  );
}

const scope = { facts: sorted(facts), updates: [] };
const fingerprint = createHash('sha256').update(JSON.stringify(scope)).digest('hex');

withDatabase('CRM card Aguardando orçamento', () => {
  let pool: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  const sends: Array<{ to: string; body: string }> = [];
  const headers = (subject: string) => ({ cookie: fakeNeonSessionCookie(subject) });
  const sendQuote = (subject: string, quoteId: string, payload: unknown) =>
    app.inject({
      method: 'POST',
      url: `/api/quote-requests/${quoteId}/approve`,
      headers: { ...headers(subject), 'content-type': 'application/json' },
      payload: payload as Record<string, unknown>,
    });
  const crmQuotes = (subject: string) =>
    app.inject({ url: '/api/crm/quotes', headers: headers(subject) });

  beforeAll(async () => {
    await migrate(databaseUrl!);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(
      `INSERT INTO admin_identities(auth_subject,email) VALUES
       ('auth-quote-owner','quote-owner-a@example.test'),
       ('auth-quote-member','quote-approver-a@example.test'),
       ('auth-member-ticket50','quote-viewer-a@example.test'),
       ('auth-opp-other','quote-owner-b@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO tenants(id,slug,name) VALUES
       ($1,'quote-card-a','Tenant Orçamento A'),
       ($2,'quote-card-b','Tenant Orçamento B')
       ON CONFLICT (id) DO NOTHING`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO memberships(tenant_id,auth_subject,role) VALUES
       ($1,'auth-quote-owner','OWNER'),
       ($1,'auth-quote-member','MEMBER'),
       ($1,'auth-member-ticket50','MEMBER'),
       ($2,'auth-opp-other','OWNER')
       ON CONFLICT (tenant_id,auth_subject) DO NOTHING`,
      [tenantA, tenantB],
    );
    await pool.query(
      `INSERT INTO membership_permissions(tenant_id,auth_subject,permission) VALUES
       ($1,'auth-quote-member','APROVAR_REJEITAR_ORCAMENTOS'),
       ($1,'auth-member-ticket50','VISUALIZAR_ORCAMENTOS')
       ON CONFLICT (tenant_id,auth_subject,permission) DO NOTHING`,
      [tenantA],
    );
    await pool.query(
      `INSERT INTO contacts(id,tenant_id,whatsapp_user_id,display_name,stage) VALUES
       ($1,$3,'5513993900001','Cliente Orçamento','Aguardando orçamento'),
       ($2,$4,'5513993900002','Cliente Isolado','Aguardando orçamento')`,
      [contactA, contactB, tenantA, tenantB],
    );
    await configureWhatsAppIntegration(databaseUrl!, { tenantId: tenantA, phoneNumberId });
    await pool.query(
      `INSERT INTO conversations(id,tenant_id,contact_id,phone_number_id) VALUES
       ($1,$3,$5,$7),
       ($2,$4,$6,NULL)`,
      [conversationA, conversationB, tenantA, tenantB, contactA, contactB, phoneNumberId],
    );
    await pool.query(
      `INSERT INTO messages(tenant_id,conversation_id,external_message_id,direction,message_type,text_body,sent_at)
       VALUES
       ($1,$2,'wamid.quote339.a1','INBOUND','text','Quero orçamento do sofá',now()),
       ($1,$2,'wamid.quote339.a2','INBOUND','text','E do sofá da sala?',now()),
       ($1,$2,'wamid.quote339.a3','INBOUND','text','Quero o orçamento do sofá',now()),
       ($3,$4,'wamid.quote339.b1','INBOUND','text','Quero orçamento',now())`,
      [tenantA, conversationA, tenantB, conversationB],
    );
    await pool.query(
      `INSERT INTO opportunities(id,tenant_id,conversation_id,contact_id,commercial_stage,temperature,signals,signal_history,classification_reason,next_best_action,proposed_action,summary)
       VALUES
       ($1,$3,$5,$7,'Aguardando orçamento','QUENTE','[]'::jsonb,'[]'::jsonb,'Cliente pediu preço.','Aguardar valor humano.','REQUEST_QUOTE',$9::jsonb),
       ($2,$4,$6,$8,'Aguardando orçamento','MORNO','[]'::jsonb,'[]'::jsonb,'Outro tenant.','Aguardar valor humano.','REQUEST_QUOTE','{}'::jsonb)`,
      [
        opportunityA,
        opportunityB,
        tenantA,
        tenantB,
        conversationA,
        conversationB,
        contactA,
        contactB,
        JSON.stringify(scope),
      ],
    );
    await pool.query(
      `INSERT INTO quote_requests(id,tenant_id,contact_id,conversation_id,opportunity_id,source_external_message_id,scope_snapshot,scope_fingerprint)
       VALUES
       ($1,$4,$5,$6,$7,'wamid.quote339.a1',$9::jsonb,$10),
       ($2,$4,$5,$6,$7,'wamid.quote339.a2',$9::jsonb,$10),
       ($14,$4,$5,$6,$7,'wamid.quote339.a3',$9::jsonb,$10),
       ($3,$8,$11,$12,$13,'wamid.quote339.b1','{"facts":[],"updates":[]}'::jsonb,'other')`,
      [
        quoteToSend,
        quoteIsolation,
        quoteOtherTenant,
        tenantA,
        contactA,
        conversationA,
        opportunityA,
        tenantB,
        JSON.stringify(scope),
        fingerprint,
        contactB,
        conversationB,
        opportunityB,
        quoteHumanSilence,
      ],
    );
    await pool.query(
      `INSERT INTO actionable_pendencies(tenant_id,kind,dedupe_key,target_type,target_id,conversation_id,required_permission)
       VALUES
       ($1,'QUOTE_REQUEST',$2,'QUOTE_REQUEST',$3,$4,'APROVAR_REJEITAR_ORCAMENTOS'),
       ($1,'QUOTE_REQUEST',$5,'QUOTE_REQUEST',$6,$4,'APROVAR_REJEITAR_ORCAMENTOS'),
       ($1,'QUOTE_REQUEST',$7,'QUOTE_REQUEST',$8,$4,'APROVAR_REJEITAR_ORCAMENTOS')`,
      [
        tenantA,
        quoteToSend,
        quoteToSend,
        conversationA,
        quoteIsolation,
        quoteIsolation,
        quoteHumanSilence,
        quoteHumanSilence,
      ],
    );
    auth = await startFakeNeonAuth();
    app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'quote-card-cookie-secret-longer-than-32-characters',
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: 'quote-card-meta-secret',
      metaWebhookVerifyToken: 'quote-card-verify-token',
      crmEnabled: true,
      whatsappSender: async ({ to, body }) => {
        sends.push({ to, body });
        return { messageId: `wamid.quote339.out.${sends.length}` };
      },
    });
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await pool?.end();
  });

  it('mostra o serviço pedido no card e esconde a ação de quem não aprova', async () => {
    const owner = await crmQuotes('auth-quote-owner');
    expect(owner.statusCode).toBe(200);
    const item = owner.json().items.find((quote: { id: string }) => quote.id === quoteToSend);
    expect(item).toEqual(
      expect.objectContaining({
        contactId: contactA,
        conversationId: conversationA,
        scope: expect.objectContaining({
          facts: expect.arrayContaining([
            { key: 'item', value: 'sofá' },
            { key: 'medidas', value: '2,10 m' },
          ]),
        }),
      }),
    );

    const approver = await crmQuotes('auth-quote-member');
    expect(approver.json().items.some((quote: { id: string }) => quote.id === quoteToSend)).toBe(
      true,
    );

    // Quem só visualiza orçamento não recebe o card nem a ação de envio.
    const viewer = await crmQuotes('auth-member-ticket50');
    expect(viewer.statusCode).toBe(403);
    expect(viewer.json()).toEqual({ error: 'crm_forbidden' });

    // A rota do CRM nunca atravessa o tenant: o outro tenant vê só o próprio card.
    const foreign = await crmQuotes('auth-opp-other');
    expect(foreign.statusCode).toBe(200);
    expect(foreign.json().items.map((quote: { id: string }) => quote.id)).toEqual([
      quoteOtherTenant,
    ]);

    const ownerMeta = await app.inject({ url: '/api/crm', headers: headers('auth-quote-owner') });
    expect(ownerMeta.json().canApproveQuotes).toBe(true);
    const approverMeta = await app.inject({
      url: '/api/crm',
      headers: headers('auth-quote-member'),
    });
    expect(approverMeta.json().canApproveQuotes).toBe(true);
    const viewerMeta = await app.inject({
      url: '/api/crm',
      headers: headers('auth-member-ticket50'),
    });
    expect(viewerMeta.json().canApproveQuotes).toBe(false);
  });

  it('recusa valor ausente, zero ou negativo sem enviar', async () => {
    for (const payload of [
      { valueType: 'FINAL' },
      { valueType: 'FINAL', amountCents: 0 },
      { valueType: 'FINAL', amountCents: -100 },
      { valueType: 'FINAL', amountCents: '2000' },
    ]) {
      const response = await sendQuote('auth-quote-owner', quoteToSend, payload);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: 'invalid_quote_approval' });
    }
    expect(sends).toHaveLength(0);
  });

  it('nega o envio sem APROVAR_REJEITAR_ORCAMENTOS e nunca atravessa o tenant', async () => {
    const viewer = await sendQuote('auth-member-ticket50', quoteToSend, {
      valueType: 'FINAL',
      amountCents: 200_000,
    });
    expect(viewer.statusCode).toBe(403);
    expect(viewer.json()).toEqual({ error: 'missing_permission' });

    const foreign = await sendQuote('auth-opp-other', quoteToSend, {
      valueType: 'FINAL',
      amountCents: 200_000,
    });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json()).toEqual({ error: 'quote_not_found' });

    const foreignCenter = await crmQuotes('auth-opp-other');
    expect(foreignCenter.statusCode).toBe(200);
    expect(
      foreignCenter.json().items.some((quote: { id: string }) => quote.id === quoteToSend),
    ).toBe(false);

    const pending = await pool.query<{ status: string }>(
      'SELECT status FROM quote_requests WHERE tenant_id=$1 AND id=$2',
      [tenantA, quoteToSend],
    );
    expect(pending.rows[0]?.status).toBe('PENDING');
    const stage = await pool.query<{ stage: string }>(
      'SELECT stage FROM contacts WHERE tenant_id=$1 AND id=$2',
      [tenantA, contactA],
    );
    expect(stage.rows[0]?.stage).toBe('Aguardando orçamento');
  });

  it('envia uma vez só, audita o autor e move o contato para Orçamento enviado', async () => {
    const first = await sendQuote('auth-quote-member', quoteToSend, {
      valueType: 'FINAL',
      amountCents: 200_000,
      conditions: '50% de entrada e 50% na entrega.',
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toEqual(
      expect.objectContaining({
        id: quoteToSend,
        status: 'SENT',
        version: 1,
        messageId: 'wamid.quote339.out.1',
      }),
    );
    expect(sends).toHaveLength(1);
    expect(sends[0]).toEqual(
      expect.objectContaining({
        to: '5513993900001',
        body: expect.stringMatching(/R\$\s2\.000,00/),
      }),
    );
    expect(sends[0]!.body).toContain('Posso fechar pra você?');
    expect(sends[0]!.body).toContain('50% de entrada e 50% na entrega.');

    const repeated = await sendQuote('auth-quote-member', quoteToSend, {
      valueType: 'FINAL',
      amountCents: 200_000,
    });
    expect(repeated.statusCode).toBe(409);
    expect(repeated.json()).toEqual({ error: 'quote_not_pending' });
    expect(sends).toHaveLength(1);

    const contact = await pool.query<{ stage: string }>(
      'SELECT stage FROM contacts WHERE tenant_id=$1 AND id=$2',
      [tenantA, contactA],
    );
    expect(contact.rows[0]?.stage).toBe('Orçamento enviado');

    const pendency = await pool.query<{ status: string }>(
      `SELECT status FROM actionable_pendencies
       WHERE tenant_id=$1 AND kind='QUOTE_REQUEST' AND target_id=$2`,
      [tenantA, quoteToSend],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');

    const audit = await pool.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject FROM audit_events
       WHERE tenant_id=$1 AND target_id=$2 ORDER BY created_at, action`,
      [tenantA, quoteToSend],
    );
    expect(audit.rows).toEqual(
      expect.arrayContaining([
        {
          action: 'QUOTE_APPROVED',
          actor_auth_subject: 'auth-quote-member',
        },
        { action: 'QUOTE_SENT', actor_auth_subject: 'auth-quote-member' },
      ]),
    );

    const conversation = await pool.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id=$1 AND id=$2',
      [tenantA, conversationA],
    );
    // O envio do orçamento resolve a Pendência sem calar a IA (#461).
    expect(conversation.rows[0]?.control_state).toBe('AI_ACTIVE');

    const after = await crmQuotes('auth-quote-owner');
    expect(after.json().items.some((quote: { id: string }) => quote.id === quoteToSend)).toBe(
      false,
    );
    // A outra Solicitação do mesmo tenant segue disponível: o envio não toca o vizinho.
    expect(after.json().items.some((quote: { id: string }) => quote.id === quoteIsolation)).toBe(
      true,
    );
    // O orçamento de outro tenant nunca aparece.
    const otherCenter = await crmQuotes('auth-opp-other');
    expect(otherCenter.json().items.map((quote: { id: string }) => quote.id)).toEqual([
      quoteOtherTenant,
    ]);
  });

  it('envia uma vez só quando o clique duplica', async () => {
    const before = sends.length;
    const payload = { valueType: 'FINAL', amountCents: 350_000 };
    const [first, second] = await Promise.all([
      sendQuote('auth-quote-owner', quoteIsolation, payload),
      sendQuote('auth-quote-owner', quoteIsolation, payload),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([201, 409]);
    expect(sends).toHaveLength(before + 1);
    expect([first, second].find((response) => response.statusCode === 409)?.json()).toEqual({
      error: 'quote_not_pending',
    });
    const versions = await pool.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM quote_versions WHERE tenant_id=$1 AND quote_request_id=$2',
      [tenantA, quoteIsolation],
    );
    expect(versions.rows[0]?.count).toBe(1);
  });

  it('mantém o silêncio de uma ação humana já ativa quando o orçamento é enviado', async () => {
    // Uma mensagem real do dono (ou Assumir conversa) põe a conversa em
    // HUMAN_ACTIVE; o envio do orçamento não devolve o controle para a IA.
    const humanActionAt = new Date(Date.now() - 2 * 60 * 1000);
    await pool.query(
      `UPDATE conversations
       SET control_state = 'HUMAN_ACTIVE', control_mode = 'HUMAN_ACTIVITY',
           control_updated_at = $3, updated_at = now()
       WHERE tenant_id = $1 AND id = $2`,
      [tenantA, conversationA, humanActionAt],
    );

    const sent = await sendQuote('auth-quote-owner', quoteHumanSilence, {
      valueType: 'FINAL',
      amountCents: 150_000,
    });
    expect(sent.statusCode).toBe(201);

    const conversation = await pool.query<{
      control_state: string;
      control_mode: string;
      control_updated_at: Date;
    }>(
      `SELECT control_state, control_mode, control_updated_at
       FROM conversations WHERE tenant_id=$1 AND id=$2`,
      [tenantA, conversationA],
    );
    expect(conversation.rows[0]).toEqual(
      expect.objectContaining({ control_state: 'HUMAN_ACTIVE', control_mode: 'HUMAN_ACTIVITY' }),
    );
    // O envio não reinicia nem encerra a janela aberta pela ação humana.
    expect(conversation.rows[0]?.control_updated_at.getTime()).toBe(humanActionAt.getTime());
  });
});
