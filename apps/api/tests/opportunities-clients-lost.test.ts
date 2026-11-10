import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureWhatsAppIntegration, migrate, publishPlaybookVersion } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '66666666-6666-4666-8666-666666666666';
const otherTenantId = '77777777-7777-4777-8777-777777777777';
const phoneNumberId = 'phone-ticket56';
const appSecret = 'meta-app-secret-ticket-56';
const verifyToken = 'verify-token-ticket-56';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';

const lostSuggestion: SalesTurnDecision = {
  reply_parts: ['Posso deixar registrado que, por enquanto, você não pretende seguir'],
  intent: 'RECUSA_CLARA',
  commercial_stage: 'LOST_SUGGESTED',
  temperature: 'FRIO',
  signals: ['cliente informou que escolheu outra empresa'],
  classification_reason: 'Há evidência para sugerir encerramento, mas a decisão final é humana.',
  objection: null,
  facts_learned: [{ key: 'desfecho_sugerido', value: 'Escolheu concorrente' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: [],
  next_best_action: 'Responsável humano pode avaliar marcar a oportunidade como perdida.',
  proposed_action: 'NONE',
  handoff: { requested: false, reason: null },
  memory_updates: [],
  opportunity_updates: [],
};

function signedTextPayload(from: string, id: string, body: string) {
  const payload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket56',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: `Lead ${from.slice(-4)}` }, wa_id: from }],
              messages: [
                {
                  from,
                  id,
                  timestamp: '1725005601',
                  type: 'text',
                  text: { body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  return {
    payload,
    signature: `sha256=${createHmac('sha256', appSecret).update(payload).digest('hex')}`,
  };
}

type TestApp = Awaited<ReturnType<typeof buildApp>>;

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));

  function absorb(raw: string | string[] | undefined) {
    for (const value of Array.isArray(raw) ? raw : raw ? [raw] : []) {
      const first = value.split(';', 1)[0]!;
      const equals = first.indexOf('=');
      if (equals <= 0) continue;
      const name = first.slice(0, equals);
      const cookieValue = first.slice(equals + 1);
      if (cookieValue) cookies.set(name, cookieValue);
      else cookies.delete(name);
    }
  }

  return {
    async inject(app: TestApp, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      absorb(response.headers['set-cookie']);
      return response;
    },
  };
}

async function waitFor(predicate: () => boolean | Promise<boolean>, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() >= deadline) throw new Error('condition was not reached before timeout');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describeWithDatabase('opportunities, clients and LOST tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;
  let customerContactId = '';
  let conversationId = '';
  let wonOpportunityId = '';
  let otherContactId = '';
  let otherOpportunityId = '';

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name) VALUES
      ('auth-opp-owner', 'opp-owner@example.test', 'Owner Oportunidades'),
      ('auth-opp-member', 'opp-member@example.test', 'Membro Oportunidades'),
      ('auth-opp-other', 'opp-other@example.test', 'Owner Outro Tenant')
      ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name) VALUES
       ($1, 'ticket-56', 'Tenant Ticket 56'),
       ($2, 'ticket-56-other', 'Outro Tenant Ticket 56')
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES
       ($1, 'auth-opp-owner', 'OWNER'),
       ($1, 'auth-opp-member', 'MEMBER'),
       ($2, 'auth-opp-other', 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenantId, otherTenantId],
    );
    const otherContact = await pool.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name, relationship)
       VALUES ($1, '5513995699999', 'Cliente Outro Tenant', 'CUSTOMER')
       RETURNING id`,
      [otherTenantId],
    );
    otherContactId = otherContact.rows[0]!.id;
    const otherConversation = await pool.query<{ id: string }>(
      `INSERT INTO conversations (tenant_id, contact_id, control_state)
       VALUES ($1, $2, 'HUMAN_ACTIVE')
       RETURNING id`,
      [otherTenantId, otherContactId],
    );
    const otherOpportunity = await pool.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES (
         $1, $2, $3, 'DISCOVERY', 'FRIO', '[]'::jsonb, '[]'::jsonb,
         'Oportunidade isolada em outro tenant.', 'Continuar descoberta.', 'NONE',
         '{"facts":[],"updates":[],"objection":null}'::jsonb
       ) RETURNING id`,
      [otherTenantId, otherConversation.rows[0]!.id, otherContactId],
    );
    otherOpportunityId = otherOpportunity.rows[0]!.id;

    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    const playbookMarkdown = await readFile(
      new URL(`../../../${playbookPath}`, import.meta.url),
      'utf8',
    );
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: playbookMarkdown,
      sourceRefs: [playbookPath],
      publishedBy: 'test-operator',
    });

    const contact = await pool.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name, relationship)
       VALUES ($1, '5513995600001', 'Cliente Histórico', 'CUSTOMER')
       RETURNING id`,
      [tenantId],
    );
    customerContactId = contact.rows[0]!.id;
    const conversation = await pool.query<{ id: string }>(
      `INSERT INTO conversations (
         tenant_id, contact_id, control_state, phone_number_id
       ) VALUES ($1, $2, 'HUMAN_ACTIVE', $3)
       RETURNING id`,
      [tenantId, customerContactId, phoneNumberId],
    );
    conversationId = conversation.rows[0]!.id;
    const opportunity = await pool.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary, result, won_at, won_by_auth_subject,
         started_at, created_at, updated_at
       ) VALUES (
         $1, $2, $3, 'WON', 'QUENTE', '["pagamento confirmado"]'::jsonb,
         '["pagamento confirmado"]'::jsonb, 'Venda confirmada por pagamento autorizado.',
         'Pós-venda humano.', 'NONE',
         '{"facts":[{"key":"item","value":"sofá antigo"}],"updates":[],"objection":null}'::jsonb,
         'WON', now() - interval '10 days', 'auth-opp-owner',
         now() - interval '12 days', now() - interval '12 days', now() - interval '10 days'
       ) RETURNING id`,
      [tenantId, conversationId, customerContactId],
    );
    wonOpportunityId = opportunity.rows[0]!.id;
    const message = await pool.query<{ external_message_id: string }>(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body,
         sent_at, received_at
       ) VALUES (
         $1, $2, 'wamid.ticket56.old.quote', 'OUTBOUND', 'text', 'Valor aprovado antigo',
         now() - interval '11 days', now() - interval '11 days'
       )
       RETURNING external_message_id`,
      [tenantId, conversationId],
    );
    const quote = await pool.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status
       ) VALUES (
         $1, $2, $3, $4, $5,
         '{"facts":[{"key":"item","value":"sofá antigo"}],"updates":[]}'::jsonb,
         'ticket56-old-scope', 'SENT'
       ) RETURNING id`,
      [
        tenantId,
        customerContactId,
        conversationId,
        wonOpportunityId,
        message.rows[0]!.external_message_id,
      ],
    );
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         conditions, approved_by_auth_subject, send_state, external_message_id,
         presented_at, expires_at
       ) VALUES ($1, $2, 1, 'FINAL', 175000, '50% sinal', 'auth-opp-owner', 'SENT',
                 'wamid.ticket56.old.quote', now() - interval '11 days', now() - interval '4 days')`,
      [tenantId, quote.rows[0]!.id],
    );
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('reads only the selected client, includes leads and keeps tenant boundaries and real next actions', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const owner = authenticatedSession('auth-opp-owner');
    const lead = await pool.query(
      "INSERT INTO contacts(tenant_id,whatsapp_user_id,display_name) VALUES($1,'5511993010001','Contato individual') RETURNING id",
      [tenantId],
    );
    const leadId = lead.rows[0].id as string;
    try {
      const leadConversation = await pool.query(
        'INSERT INTO conversations(tenant_id,contact_id) VALUES($1,$2) RETURNING id',
        [tenantId, leadId],
      );
      const nextAction = 'Confirmar a necessidade com o cliente.';
      const opportunity = await pool.query(
        "INSERT INTO opportunities(tenant_id,conversation_id,contact_id,commercial_stage,temperature,signals,signal_history,classification_reason,next_best_action,proposed_action,summary) VALUES($1,$2,$3,'DISCOVERY','MORNO','[]','[]','Interesse informado.',$4,'NONE','{\"facts\":[],\"updates\":[],\"objection\":null}') RETURNING id",
        [tenantId, leadConversation.rows[0].id, leadId, nextAction],
      );
      const detail = await owner.inject(app, {
        method: 'GET',
        url: '/api/clients/' + customerContactId,
      });
      expect(detail.statusCode).toBe(200);
      const memberDetail = await authenticatedSession('auth-opp-member').inject(app, {
        method: 'GET',
        url: '/api/clients/' + customerContactId,
      });
      expect(memberDetail.statusCode).toBe(200);
      expect(memberDetail.json().id).toBe(customerContactId);

      const all = await owner.inject(app, { method: 'GET', url: '/api/clients?includeLeads=true' });
      expect(detail.json()).toEqual(
        all.json().find((row: { id: string }) => row.id === customerContactId),
      );
      expect(detail.json().opportunities).toContainEqual(
        expect.objectContaining({ id: wonOpportunityId, result: 'WON', nextBestAction: null }),
      );

      const leadDetail = await owner.inject(app, { method: 'GET', url: '/api/clients/' + leadId });
      expect(leadDetail.statusCode).toBe(200);
      expect(leadDetail.json()).toMatchObject({
        id: leadId,
        relationship: 'LEAD',
        opportunities: [{ id: opportunity.rows[0].id, nextBestAction: nextAction }],
      });
      const closed = await owner.inject(app, {
        method: 'POST',
        url: '/api/opportunities/' + opportunity.rows[0].id + '/lost',
        headers: { 'content-type': 'application/json' },
        payload: { reason: 'NO_FIT' },
      });
      expect(closed.statusCode).toBe(200);
      const after = await owner.inject(app, { method: 'GET', url: '/api/clients/' + leadId });
      expect(after.json().opportunities[0]).toMatchObject({ result: 'LOST', nextBestAction: null });

      expect(
        (await owner.inject(app, { method: 'GET', url: '/api/clients/' + otherContactId }))
          .statusCode,
      ).toBe(404);
      expect(
        (
          await authenticatedSession('auth-opp-other').inject(app, {
            method: 'GET',
            url: '/api/clients/' + customerContactId,
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (
          await owner.inject(app, {
            method: 'GET',
            url: '/api/clients/00000000-0000-4000-8000-000000000301',
          })
        ).statusCode,
      ).toBe(404);
      expect(
        (await owner.inject(app, { method: 'GET', url: '/api/clients/not-a-uuid' })).statusCode,
      ).toBe(400);
      expect(
        (await app.inject({ method: 'GET', url: '/api/clients/' + customerContactId })).statusCode,
      ).toBe(401);
    } finally {
      await app.close();
      await pool.query('DELETE FROM contacts WHERE id=$1', [leadId]);
    }
  });

  it('shows WON history, creates a fresh opportunity without old price, and keeps histories separate', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const owner = authenticatedSession('auth-opp-owner');

    const lead = await pool.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, '5513995600028', 'Contato sem venda') RETURNING id`,
      [tenantId],
    );
    const directory = await owner.inject(app, {
      method: 'GET',
      url: '/api/clients?includeLeads=true',
    });
    expect(directory.statusCode).toBe(200);
    expect(directory.json()).toContainEqual(
      expect.objectContaining({
        id: lead.rows[0]!.id,
        relationship: 'LEAD',
        opportunities: [],
      }),
    );
    expect(directory.json()).not.toContainEqual(expect.objectContaining({ id: otherContactId }));

    const profile = { name: 'Nome atualizado', tags: ['retorno', 'retorno'] };
    const memberUpdate = await authenticatedSession('auth-opp-member').inject(app, {
      method: 'PUT',
      url: `/api/clients/${customerContactId}`,
      payload: profile,
    });
    expect(memberUpdate.statusCode).toBe(403);
    const update = await owner.inject(app, {
      method: 'PUT',
      url: `/api/clients/${customerContactId}`,
      payload: profile,
    });
    expect(update.statusCode).toBe(204);
    const crossTenantUpdate = await owner.inject(app, {
      method: 'PUT',
      url: `/api/clients/${otherContactId}`,
      payload: profile,
    });
    expect(crossTenantUpdate.statusCode).toBe(404);
    const clientsBefore = await owner.inject(app, { method: 'GET', url: '/api/clients' });
    expect(clientsBefore.statusCode).toBe(200);
    const clientBefore = clientsBefore
      .json()
      .find((item: { id: string }) => item.id === customerContactId);
    expect(clientBefore).toEqual(
      expect.objectContaining({
        relationship: 'CUSTOMER',
        name: profile.name,
        tags: ['retorno'],
        conversationId,
        opportunities: [
          expect.objectContaining({
            id: wonOpportunityId,
            result: 'WON',
            lastApprovedValueCents: 175_000,
          }),
        ],
      }),
    );

    const created = await owner.inject(app, {
      method: 'POST',
      url: `/api/clients/${customerContactId}/opportunities`,
      headers: { 'content-type': 'application/json' },
      payload: { interest: 'reformar duas cadeiras' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toEqual(
      expect.objectContaining({
        result: null,
        commercialStage: 'DISCOVERY',
        temperature: 'FRIO',
        lastApprovedValueCents: null,
      }),
    );
    const newOpportunityId = created.json().id as string;
    expect(newOpportunityId).not.toBe(wonOpportunityId);

    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES (
         $1, 'HUMAN_REQUEST', 'ticket56-current-pending', 'CONVERSATION', $2, $2,
         'ASSUMIR_CHAT', 'NEW_OPPORTUNITY_REVIEW'
       )`,
      [tenantId, conversationId],
    );

    const board = await owner.inject(app, { method: 'GET', url: '/api/opportunities' });
    expect(board.statusCode).toBe(200);
    const oldCard = board.json().items.find((item: { id: string }) => item.id === wonOpportunityId);
    const newCard = board.json().items.find((item: { id: string }) => item.id === newOpportunityId);
    expect(oldCard).toEqual(
      expect.objectContaining({
        result: 'WON',
        lastApprovedValueCents: 175_000,
        currentPending: null,
      }),
    );
    expect(newCard).toEqual(
      expect.objectContaining({
        result: null,
        interest: 'reformar duas cadeiras',
        lastApprovedValueCents: null,
        currentPending: {
          kind: 'HUMAN_REQUEST',
          reasonCode: 'NEW_OPPORTUNITY_REVIEW',
        },
      }),
    );

    const clientsAfter = await owner.inject(app, { method: 'GET', url: '/api/clients' });
    const history = clientsAfter
      .json()
      .find((item: { id: string }) => item.id === customerContactId);
    expect(history.opportunities).toHaveLength(2);
    expect(history.opportunities.map((item: { id: string }) => item.id)).toEqual(
      expect.arrayContaining([wonOpportunityId, newOpportunityId]),
    );
    expect(
      history.opportunities.find((item: { id: string }) => item.id === newOpportunityId)
        .lastApprovedValueCents,
    ).toBeNull();

    const conversation = await owner.inject(app, {
      method: 'GET',
      url: `/api/conversations/${conversationId}`,
    });
    expect(conversation.json()).toEqual(expect.objectContaining({ controlState: 'AI_ACTIVE' }));
    await app.close();
  });

  it('keeps opportunity and client reads/writes isolated by tenant', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const owner = authenticatedSession('auth-opp-owner');
    const otherOwner = authenticatedSession('auth-opp-other');

    const board = await owner.inject(app, { method: 'GET', url: '/api/opportunities' });
    expect(board.statusCode).toBe(200);
    expect(board.json().items.some((item: { id: string }) => item.id === otherOpportunityId)).toBe(
      false,
    );

    const otherBoard = await otherOwner.inject(app, { method: 'GET', url: '/api/opportunities' });
    expect(otherBoard.statusCode).toBe(200);
    expect(
      otherBoard.json().items.some((item: { id: string }) => item.id === otherOpportunityId),
    ).toBe(true);

    const crossTenantNew = await owner.inject(app, {
      method: 'POST',
      url: `/api/clients/${otherContactId}/opportunities`,
      headers: { 'content-type': 'application/json' },
      payload: { interest: 'não pode atravessar tenant' },
    });
    expect(crossTenantNew.statusCode).toBe(404);

    const crossTenantLost = await owner.inject(app, {
      method: 'POST',
      url: `/api/opportunities/${otherOpportunityId}/lost`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'NO_FIT' },
    });
    expect(crossTenantLost.statusCode).toBe(404);

    const otherAfter = await otherOwner.inject(app, { method: 'GET', url: '/api/opportunities' });
    expect(
      otherAfter.json().items.find((item: { id: string }) => item.id === otherOpportunityId),
    ).toEqual(expect.objectContaining({ result: null }));
    await app.close();
  });

  it('lets the AI suggest LOST without closing, then enforces owner-only LOST with an approved reason and audit', async () => {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async () => lostSuggestion,
        sendWhatsAppText: async () => ({ messageId: 'wamid.ticket56.suggest.out' }),
      },
    });
    const owner = authenticatedSession('auth-opp-owner');
    const member = authenticatedSession('auth-opp-member');
    const incoming = signedTextPayload(
      '5513995600002',
      'wamid.ticket56.suggest.in',
      'Obrigado, fechei com outra empresa.',
    );
    const webhook = await app.inject({
      method: 'POST',
      url: '/webhooks/meta/whatsapp',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': incoming.signature },
      payload: incoming.payload,
    });
    expect(webhook.statusCode).toBe(200);

    let suggestedId = '';
    await waitFor(async () => {
      const board = await owner.inject(app, { method: 'GET', url: '/api/opportunities' });
      const card = board
        .json()
        .items.find(
          (item: { contact: { whatsappUserId: string } }) =>
            item.contact.whatsappUserId === '5513995600002',
        );
      suggestedId = card?.id ?? '';
      const sent = await pool.query(
        `SELECT 1 FROM messages
         WHERE tenant_id = $1 AND external_message_id = 'wamid.ticket56.suggest.out'`,
        [tenantId],
      );
      return (
        Boolean(suggestedId) &&
        card.result === null &&
        card.commercialStage === 'LOST_SUGGESTED' &&
        sent.rowCount === 1
      );
    });

    const unauthorized = await member.inject(app, {
      method: 'POST',
      url: `/api/opportunities/${suggestedId}/lost`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'COMPETITOR' },
    });
    expect(unauthorized.statusCode).toBe(403);

    const missingNote = await owner.inject(app, {
      method: 'POST',
      url: `/api/opportunities/${suggestedId}/lost`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'OTHER' },
    });
    expect(missingNote.statusCode).toBe(400);

    const lost = await owner.inject(app, {
      method: 'POST',
      url: `/api/opportunities/${suggestedId}/lost`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'COMPETITOR' },
    });
    expect(lost.statusCode).toBe(200);
    expect(lost.json()).toEqual(
      expect.objectContaining({ id: suggestedId, result: 'LOST', lostReason: 'COMPETITOR' }),
    );

    const retry = await owner.inject(app, {
      method: 'POST',
      url: `/api/opportunities/${suggestedId}/lost`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'COMPETITOR' },
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().idempotent).toBe(true);

    const audit = await pool.query<{ action: string; actor_auth_subject: string }>(
      `SELECT action, actor_auth_subject
       FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'OPPORTUNITY' AND target_id = $2
       ORDER BY created_at`,
      [tenantId, suggestedId],
    );
    expect(audit.rows).toEqual([
      expect.objectContaining({ action: 'OPPORTUNITY_LOST', actor_auth_subject: 'auth-opp-owner' }),
    ]);

    const board = await owner.inject(app, { method: 'GET', url: '/api/opportunities?result=LOST' });
    expect(board.statusCode).toBe(200);
    expect(board.json().items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: suggestedId, result: 'LOST', lostReason: 'COMPETITOR' }),
      ]),
    );
    await app.close();
  }, 15_000);

  it('does not let an in-flight AI decision recreate an opportunity after human LOST', async () => {
    const contact = await pool.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, '5513995600003', 'Lead Corrida LOST')
       RETURNING id`,
      [tenantId],
    );
    const conversation = await pool.query<{ id: string }>(
      `INSERT INTO conversations (tenant_id, contact_id, control_state, phone_number_id)
       VALUES ($1, $2, 'AI_ACTIVE', $3)
       RETURNING id`,
      [tenantId, contact.rows[0]!.id, phoneNumberId],
    );
    const opportunity = await pool.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary, started_at
       ) VALUES (
         $1, $2, $3, 'DISCOVERY', 'MORNO', '["interesse ativo"]'::jsonb,
         '["interesse ativo"]'::jsonb, 'Lead em descoberta.', 'Continuar diagnóstico.',
         'REPLY_ONLY', '{"facts":[],"updates":[],"objection":null}'::jsonb,
         now() - interval '1 minute'
       ) RETURNING id`,
      [tenantId, conversation.rows[0]!.id, contact.rows[0]!.id],
    );

    const targetFrom = '5513995600003';
    let releaseDecision!: () => void;
    const decisionGate = new Promise<void>((resolve) => {
      releaseDecision = resolve;
    });
    let decisionStarted = false;
    let sentCount = 0;
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          if (
            context.recent_messages.some(
              (message) => message.body === 'Tenho mais uma informação sobre o serviço.',
            )
          ) {
            decisionStarted = true;
            await decisionGate;
          }
          return {
            ...lostSuggestion,
            reply_parts: ['Posso continuar te ajudando com esse atendimento.'],
            intent: 'CONTINUAR_DESCOBERTA',
            commercial_stage: 'DISCOVERY',
            temperature: 'MORNO',
            signals: ['cliente enviou nova mensagem'],
            classification_reason: 'A conversa ainda estava ativa quando a decisão começou.',
            facts_learned: [],
            next_best_action: 'Continuar descoberta.',
          };
        },
        sendWhatsAppText: async ({ to }) => {
          if (to === targetFrom) sentCount += 1;
          return { messageId: `wamid.ticket56.race.out.${to}` };
        },
      },
    });
    const owner = authenticatedSession('auth-opp-owner');
    const incoming = signedTextPayload(
      targetFrom,
      'wamid.ticket56.race.in',
      'Tenho mais uma informação sobre o serviço.',
    );
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/webhooks/meta/whatsapp',
          headers: {
            'content-type': 'application/json',
            'x-hub-signature-256': incoming.signature,
          },
          payload: incoming.payload,
        })
      ).statusCode,
    ).toBe(200);
    await waitFor(() => decisionStarted);

    const lost = await owner.inject(app, {
      method: 'POST',
      url: `/api/opportunities/${opportunity.rows[0]!.id}/lost`,
      headers: { 'content-type': 'application/json' },
      payload: { reason: 'COMPETITOR' },
    });
    expect(lost.statusCode).toBe(200);

    releaseDecision();
    await app.close();

    const readApp = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    const readOwner = authenticatedSession('auth-opp-owner');
    const board = await readOwner.inject(readApp, { method: 'GET', url: '/api/opportunities' });
    const cards = board
      .json()
      .items.filter(
        (item: { contact: { whatsappUserId: string } }) =>
          item.contact.whatsappUserId === targetFrom,
      );
    expect(cards).toHaveLength(1);
    expect(cards[0]).toEqual(
      expect.objectContaining({ id: opportunity.rows[0]!.id, result: 'LOST' }),
    );
    expect(sentCount).toBe(0);
    await readApp.close();
  }, 15_000);
});
