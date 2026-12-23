import type { InjectOptions } from 'fastify';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, EMERGENCY_REASON_CODE, migrate } from '@pulso/database';
import type { ClaimedSalesJob } from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { SalesTurnDecision } from '../src/sales/contracts.js';
import { handoffPendencyForDecision, openHandoffPendency } from '../src/sales/handoff.js';
import { fakeNeonSessionCookie, startFakeNeonAuth } from './fake-neon-auth.js';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe.sequential : describe.skip;

const tenant = 'f8000000-0000-4000-8000-000000000001';
const otherTenant = 'f8000000-0000-4000-8000-000000000002';
const phoneA = 'phone-waiting-a';
const phoneB = 'phone-waiting-b';

function authenticatedSession(subject: string) {
  const cookies = new Map<string, string>();
  const initial = fakeNeonSessionCookie(subject);
  const separator = initial.indexOf('=');
  cookies.set(initial.slice(0, separator), initial.slice(separator + 1));
  return {
    async inject(app: Awaited<ReturnType<typeof buildApp>>, options: InjectOptions) {
      const cookie = [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
      const response = await app.inject({
        ...options,
        headers: { ...(options.headers ?? {}), cookie },
      });
      for (const value of response.headers['set-cookie'] ?? []) {
        const first = (Array.isArray(value) ? value[0]! : value).split(';', 1)[0]!;
        const equals = first.indexOf('=');
        if (equals <= 0) continue;
        cookies.set(first.slice(0, equals), first.slice(equals + 1));
      }
      return response;
    },
  };
}

type Seeded = {
  conversationId: string;
  contactId: string;
  pendencyId: string | null;
  quoteRequestId?: string;
};

suite('painel: clientes esperando você responde no pop-up (#463)', () => {
  let admin: Pool;
  let auth: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof createDatabase>;
  let appPool: Pool;
  let owner: ReturnType<typeof authenticatedSession>;
  let listener: ReturnType<typeof authenticatedSession>;
  let outsider: ReturnType<typeof authenticatedSession>;
  let otherOwner: ReturnType<typeof authenticatedSession>;
  const sent: Array<{ to: string; body: string }> = [];
  const seeded = new Map<string, Seeded>();

  async function seedConversation(
    tenantId: string,
    phoneNumberId: string,
    suffix: string,
    options: { controlState?: string; controlMode?: string } = {},
  ): Promise<Seeded> {
    const contact = await admin.query<{ id: string }>(
      `INSERT INTO contacts (tenant_id, whatsapp_user_id, display_name)
       VALUES ($1, $2, $3) RETURNING id`,
      [tenantId, `5511988${suffix}`, `Cliente ${suffix}`],
    );
    const contactId = contact.rows[0]!.id;
    const conversation = await admin.query<{ id: string }>(
      `INSERT INTO conversations (
         tenant_id, contact_id, phone_number_id, control_state, control_mode
       ) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [
        tenantId,
        contactId,
        phoneNumberId,
        options.controlState ?? 'AI_ACTIVE',
        options.controlMode ?? 'AI',
      ],
    );
    const conversationId = conversation.rows[0]!.id;
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', $4, now() - interval '20 minutes')`,
      [tenantId, conversationId, `wamid.waiting.in.${suffix}`, `Mensagem do cliente ${suffix}`],
    );
    return { conversationId, contactId, pendencyId: null };
  }

  async function seedPendency(
    tenantId: string,
    phoneNumberId: string,
    suffix: string,
    input: {
      kind: 'HUMAN_REQUEST' | 'UNANSWERED_QUESTION' | 'CRITICAL_BLOCK';
      reasonCode: string;
      text: string;
      minutesAgo: number;
    },
    options: { controlState?: string; controlMode?: string } = {},
  ): Promise<Seeded> {
    const base = await seedConversation(tenantId, phoneNumberId, suffix, options);
    await admin.query(
      `UPDATE messages SET text_body = $3 WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, base.conversationId, input.text],
    );
    const pendency = await admin.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at, request_text
       ) VALUES ($1, $2, $3, 'CONVERSATION', $4, $4, 'ASSUMIR_CHAT', $5,
                 now() - ($6 * interval '1 minute'), $7)
       RETURNING id`,
      [
        tenantId,
        input.kind,
        `waiting-${suffix}`,
        base.conversationId,
        input.reasonCode,
        input.minutesAgo,
        input.text,
      ],
    );
    const result = { ...base, pendencyId: pendency.rows[0]!.id };
    seeded.set(suffix, result);
    return result;
  }

  beforeAll(async () => {
    await migrate(url!);
    admin = new Pool({ connectionString: url });
    await admin.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ('auth-payments-owner', 'waiting-owner@example.test'),
         ('auth-payments-member', 'waiting-listener@example.test'),
         ('auth-opp-member', 'waiting-outsider@example.test'),
         ('auth-payments-cross', 'waiting-other@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
    );
    await admin.query(
      `INSERT INTO tenants (id, slug, name) VALUES
         ($1, 'waiting-a', 'Espera A'), ($2, 'waiting-b', 'Espera B')
       ON CONFLICT (id) DO NOTHING`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role, is_active) VALUES
         ($1, 'auth-payments-owner', 'OWNER', true),
         ($1, 'auth-payments-member', 'MEMBER', true),
         ($1, 'auth-opp-member', 'MEMBER', true),
         ($2, 'auth-payments-cross', 'OWNER', true)
       ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [tenant, otherTenant],
    );
    await admin.query(
      `INSERT INTO membership_permissions (tenant_id, auth_subject, permission)
       VALUES ($1, 'auth-payments-member', 'ASSUMIR_CHAT')
       ON CONFLICT DO NOTHING`,
      [tenant],
    );
    await admin.query(
      `INSERT INTO whatsapp_integrations (phone_number_id, tenant_id) VALUES
         ($1, $2), ($3, $4)
       ON CONFLICT (phone_number_id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id`,
      [phoneA, tenant, phoneB, otherTenant],
    );
    await admin.query(
      `INSERT INTO assistant_profile_versions (
         tenant_id, version, draft_revision, assistant_name, personality, objective_text,
         instructions_text, company_configuration, published_at, published_by_auth_subject
       ) VALUES ($1, 1, 1, 'Lia', 'FRIENDLY_CLOSE', 'Atender', '', $2::jsonb, now(),
         'auth-payments-owner')
       ON CONFLICT (tenant_id, version) DO NOTHING`,
      [
        tenant,
        JSON.stringify({
          businessSummary: 'Tapeçaria',
          pricingPolicy: 'QUOTE_REQUIRED',
          requiredCustomerData: 'Nome',
          handoffRules: 'Chamar humano para condições fora da política.',
          catalogEntries: [],
          commercialPolicy: {
            discount: { offered: true, maxPercentPix: 5 },
            installments: { offered: true, maxInstallments: 3, withInterest: false },
            deposit: { required: false, percent: null },
          },
        }),
      ],
    );
    await admin.query(
      `INSERT INTO assistant_profile_active (tenant_id, version) VALUES ($1, 1)
       ON CONFLICT DO NOTHING`,
      [tenant],
    );

    await seedPendency(tenant, phoneA, 'policy', {
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Condição fora da política comercial',
      text: 'Consigo 15% de desconto?',
      minutesAgo: 12,
    });
    await seedPendency(tenant, phoneA, 'question', {
      kind: 'UNANSWERED_QUESTION',
      reasonCode: 'Pergunta sem resposta',
      text: 'Vocês trabalham com couro legítimo?',
      minutesAgo: 3,
    });
    await seedPendency(tenant, phoneA, 'person', {
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Cliente pediu para falar com uma pessoa',
      text: 'Quero falar com o responsável',
      minutesAgo: 30,
    });
    await seedPendency(otherTenant, phoneB, 'other', {
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Cliente pediu para falar com uma pessoa',
      text: 'Outro tenant',
      minutesAgo: 5,
    });

    const quoteBase = await seedConversation(tenant, phoneA, 'quote');
    const opportunity = await admin.query<{ id: string }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, 'OFFER', 'QUENTE', '[]', '[]', 'Orçamento pedido',
         'Enviar valor', 'REQUEST_QUOTE', '{"facts":[],"updates":[]}')
       RETURNING id`,
      [tenant, quoteBase.conversationId, quoteBase.contactId],
    );
    const quote = await admin.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id,
         source_external_message_id, scope_snapshot, scope_fingerprint, status, created_at
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'fp-waiting', 'PENDING',
         now() - interval '8 minutes')
       RETURNING id`,
      [
        tenant,
        quoteBase.contactId,
        quoteBase.conversationId,
        opportunity.rows[0]!.id,
        `wamid.waiting.in.quote`,
        JSON.stringify({
          facts: [{ key: 'item', value: 'Sofá 3 lugares' }],
          updates: [],
        }),
      ],
    );
    const quotePendency = await admin.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at, request_text, request_detail
       ) VALUES ($1, 'QUOTE_REQUEST', $2, 'QUOTE_REQUEST', $3, $4,
         'APROVAR_REJEITAR_ORCAMENTOS', 'Sofá 3 lugares', now() - interval '8 minutes',
         $5, 'Sofá 3 lugares')
       RETURNING id`,
      [
        tenant,
        quote.rows[0]!.id,
        quote.rows[0]!.id,
        quoteBase.conversationId,
        'Quero orçamento para um sofá de 3 lugares.',
      ],
    );
    seeded.set('quote', {
      ...quoteBase,
      pendencyId: quotePendency.rows[0]!.id,
      quoteRequestId: quote.rows[0]!.id,
    });

    auth = await startFakeNeonAuth();
    db = createDatabase(url!);
    appPool = new Pool({ connectionString: url });
    // O app roda com uma role restrita para a RLS valer de verdade: superusuário
    // ignora policy e esconderia falhas de permissão nas tabelas novas.
    await admin.query(
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pulso_waiting_customers_test')
       THEN CREATE ROLE pulso_waiting_customers_test NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF; END $$`,
    );
    const schema = (await admin.query('SELECT quote_ident(current_schema()) AS name')).rows[0]
      .name as string;
    await admin.query(`GRANT USAGE ON SCHEMA ${schema} TO pulso_waiting_customers_test`);
    await admin.query(
      `GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA ${schema} TO pulso_waiting_customers_test`,
    );
    await admin.query(
      `GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA ${schema} TO pulso_waiting_customers_test`,
    );
    const runtime = new URL(url!);
    runtime.searchParams.set(
      'options',
      (runtime.searchParams.get('options') ?? '') + ' -c role=pulso_waiting_customers_test',
    );
    app = await buildApp({
      databaseUrl: runtime.toString(),
      neonAuthBaseUrl: auth.baseUrl,
      authCookieSecret: 'waiting-customer-cookie-secret-at-least-32',
      webOrigin: 'http://localhost:5173',
      metaAppSecret: 'test',
      metaWebhookVerifyToken: 'test',
      whatsappSender: async (input) => {
        sent.push({ to: input.to, body: input.body });
        return { messageId: `wamid.waiting.out.${sent.length}` };
      },
      dataLifecycleWorker: false,
    });
    owner = authenticatedSession('auth-payments-owner');
    listener = authenticatedSession('auth-payments-member');
    outsider = authenticatedSession('auth-opp-member');
    otherOwner = authenticatedSession('auth-payments-cross');
  });

  afterAll(async () => {
    await app?.close();
    await auth?.close();
    await db?.close();
    await appPool?.end();
    await admin?.end();
  });

  it('lista todos os clientes em espera, do mais antigo, e exige permissão de atender', async () => {
    const response = await owner.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(response.statusCode, response.body).toBe(200);
    const items = response.json().items as Array<{
      kind: string;
      contact: { name: string };
      requestText: string | null;
      policyLimit: string | null;
      quote: { summary: string | null } | null;
    }>;
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.contact.name)).toEqual([
      'Cliente person',
      'Cliente policy',
      'Cliente quote',
      'Cliente question',
    ]);
    const policy = items.find((item) => item.contact.name === 'Cliente policy')!;
    expect(policy).toMatchObject({
      kind: 'POLICY_EXCEPTION',
      requestText: 'Consigo 15% de desconto?',
      requestedCondition: '15% de desconto',
      policyLimit: '5% de desconto',
    });
    const quote = items.find((item) => item.contact.name === 'Cliente quote')!;
    expect(quote.quote).toEqual({
      requestId: seeded.get('quote')!.quoteRequestId,
      summary: 'Sofá 3 lugares',
    });

    const allowed = await listener.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(allowed.statusCode, allowed.body).toBe(200);

    const denied = await outsider.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(denied.statusCode).toBe(403);

    const other = await otherOwner.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(other.statusCode).toBe(200);
    expect(other.json().items).toHaveLength(1);
    expect(other.json().items[0].contact.name).toBe('Cliente other');
  });

  it('a emergência com o pet vem antes de quem espera há mais tempo', async () => {
    const base = await seedConversation(tenant, phoneA, 'emergency');
    const pendency = await admin.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, request_text
       ) VALUES ($1, 'UNANSWERED_QUESTION', $2::text, 'CONVERSATION', $2::uuid, $2::uuid,
         'ASSUMIR_CHAT', $3, 'o Thor comeu chocolate agora')
       RETURNING id`,
      [tenant, base.conversationId, EMERGENCY_REASON_CODE],
    );

    const list = await owner.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(list.statusCode, list.body).toBe(200);
    const names = (list.json().items as Array<{ contact: { name: string } }>).map(
      (item) => item.contact.name,
    );
    expect(names.slice(0, 2)).toEqual(['Cliente emergency', 'Cliente person']);
    expect(list.json().items[0]).toMatchObject({
      kind: 'UNANSWERED_QUESTION',
      reasonCode: EMERGENCY_REASON_CODE,
    });
    await admin.query('DELETE FROM actionable_pendencies WHERE id = $1', [pendency.rows[0]!.id]);
  });

  it('mostra a mensagem e o assunto que abriram cada Pendência, não a última mensagem', async () => {
    const base = await seedConversation(tenant, phoneA, 'opened');
    await admin.query(
      `UPDATE messages SET text_body = $3, sent_at = now() - interval '20 minutes'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenant, base.conversationId, 'Consigo parcelar em 6x no cartão?'],
    );
    await admin.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, direction, message_type, text_body, sent_at
       ) VALUES ($1, $2, $3, 'INBOUND', 'text', $4, now())`,
      [tenant, base.conversationId, 'wamid.waiting.in.opened.chase', 'Alguém pode me responder?'],
    );
    const condition = await admin.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at, request_text
       ) VALUES ($1, 'HUMAN_REQUEST', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT',
         'Condição fora da política comercial', now() - interval '10 minutes', $4)
       RETURNING id`,
      [
        tenant,
        `waiting-opened-condition-${base.conversationId}`,
        base.conversationId,
        'Consigo parcelar em 6x no cartão?',
      ],
    );

    const list = await owner.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(list.statusCode, list.body).toBe(200);
    const item = (
      list.json().items as Array<{
        id: string;
        requestText: string | null;
        requestedCondition: string | null;
        policyLimit: string | null;
      }>
    ).find((candidate) => candidate.id === condition.rows[0]!.id)!;
    expect(item.requestText).toBe('Consigo parcelar em 6x no cartão?');
    expect(item.requestedCondition).toBe('6x');
    expect(item.policyLimit).toBe('3x');
  });

  // Jornada real de 09/12/2026 (#466): a IA pediu Handoff por condição fora da
  // política e também marcou GAP. A Pendência nasceu de pergunta e a condição
  // pedida sumia do pop-up. Aqui o caminho real do Handoff alimenta a lista.
  it('condição fora da política com GAP chega à lista como condição pedida', async () => {
    const base = await seedConversation(tenant, phoneA, 'handoff-gap');
    const customerRequest = 'E no cartão, consigo parcelar em 6x?';
    await admin.query(
      `UPDATE messages SET text_body = $3 WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenant, base.conversationId, customerRequest],
    );
    const policyDecision: SalesTurnDecision = {
      reply_parts: ['Vou avaliar essa condição e já te retorno.'],
      intent: 'CONDICAO',
      commercial_stage: 'Em atendimento',
      temperature: 'QUENTE',
      signals: [],
      classification_reason: 'Cliente pediu condição fora da política comercial.',
      objection: null,
      facts_learned: [],
      media_observations: [],
      knowledge_sources_used: [],
      knowledge_status: 'GAP',
      missing_required_fields: [],
      next_best_action: 'O dono decide a condição pedida.',
      proposed_action: 'HANDOFF',
      handoff: {
        requested: true,
        reason_code: 'COMMERCIAL_POLICY_EXCEPTION',
        reason: 'Cliente pediu 6x; a política permite 3x.',
      },
      memory_updates: [],
      opportunity_updates: [],
    };
    const job = {
      tenantId: tenant,
      conversationId: base.conversationId,
    } as unknown as ClaimedSalesJob;
    const pendency = handoffPendencyForDecision(policyDecision, job)!;
    await openHandoffPendency(db, job, pendency);

    const list = await owner.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(list.statusCode, list.body).toBe(200);
    const item = (
      list.json().items as Array<{
        conversationId: string;
        kind: string;
        requestText: string | null;
        requestedCondition: string | null;
        policyLimit: string | null;
      }>
    ).find((candidate) => candidate.conversationId === base.conversationId)!;
    expect(item).toMatchObject({
      kind: 'POLICY_EXCEPTION',
      requestText: customerRequest,
      requestedCondition: '6x',
      policyLimit: '3x',
    });

    // Uma Pendência por assunto: a condição não abre também uma pergunta.
    const open = await admin.query<{ kind: string; reason_code: string | null }>(
      `SELECT kind, reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenant, base.conversationId],
    );
    expect(open.rows).toEqual([
      { kind: 'HUMAN_REQUEST', reason_code: 'Condição fora da política comercial' },
    ]);
  });

  it('aceita a condição, envia o texto fixo e não cala a IA', async () => {
    const item = seeded.get('policy')!;
    const response = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${item.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload: { decision: 'ACCEPT' },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(sent.at(-1)?.body).toBe('Consegui aprovar essa condição para você! Podemos seguir?');

    const pendency = await admin.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenant, item.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
    const control = await admin.query<{ control_state: string; control_mode: string }>(
      'SELECT control_state, control_mode FROM conversations WHERE tenant_id = $1 AND id = $2',
      [tenant, item.conversationId],
    );
    expect(control.rows[0]).toEqual({ control_state: 'AI_ACTIVE', control_mode: 'AI' });
    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'ACTIONABLE_PENDENCY' AND target_id = $2`,
      [tenant, item.pendencyId],
    );
    expect(audit.rows).toEqual([{ action: 'WAITING_CONDITION_ACCEPTED' }]);
  });

  it('recusa sem limite publicado com o texto fixo e o segundo clique não envia de novo', async () => {
    const base = await seedPendency(tenant, phoneA, 'refuse', {
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Condição fora da política comercial',
      text: 'E 20%?',
      minutesAgo: 2,
    });
    const payload = { decision: 'REFUSE' };
    const before = sent.length;
    const first = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${base.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(sent.at(-1)?.body).toBe(
      'Dessa vez não consigo essa condição, mas sigo com as condições normais. Podemos seguir?',
    );
    const second = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${base.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(second.statusCode).toBe(404);
    expect(
      sent.slice(before).filter((item) => item.body.includes('Dessa vez não consigo')),
    ).toHaveLength(1);
  });

  it('recusa a condição citando o parcelamento publicado e o segundo clique não envia de novo', async () => {
    const base = await seedPendency(tenant, phoneA, 'refuse-installments', {
      kind: 'HUMAN_REQUEST',
      reasonCode: 'Condição fora da política comercial',
      text: 'Consigo parcelar em 6x no cartão?',
      minutesAgo: 2,
    });
    const payload = { decision: 'REFUSE' };
    const before = sent.length;
    const first = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${base.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(first.statusCode, first.body).toBe(200);
    expect(sent.at(-1)?.body).toBe(
      'Dessa vez não consigo essa condição. Consigo parcelar em até 3x sem juros. Podemos seguir?',
    );
    const second = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${base.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload,
    });
    expect(second.statusCode).toBe(404);
    expect(sent.slice(before)).toHaveLength(1);
  });

  it('responde a pergunta, resolve a Pendência e salva a orientação quando marcado', async () => {
    const item = seeded.get('question')!;
    const response = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${item.pendencyId}/answer`,
      headers: { 'content-type': 'application/json' },
      payload: { message: 'Trabalhamos sim, com couro legítimo.', saveToAssistant: true },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().savedToAssistant).toBe(true);
    expect(sent.at(-1)).toEqual({
      to: '5511988question',
      body: 'Trabalhamos sim, com couro legítimo.',
    });
    const pendency = await admin.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenant, item.pendencyId],
    );
    expect(pendency.rows[0]?.status).toBe('RESOLVED');
    const control = await admin.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2',
      [tenant, item.conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
    const suggestion = await admin.query<{ instructions_text: string }>(
      `SELECT instructions_text FROM assistant_guidance_suggestions
       WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [tenant],
    );
    expect(suggestion.rows[0]?.instructions_text).toContain('Vocês trabalham com couro legítimo?');
    expect(suggestion.rows[0]?.instructions_text).toContain(
      'Resposta do dono: Trabalhamos sim, com couro legítimo.',
    );
  });

  it('recusa quem não atende e esconde a Pendência de outro tenant', async () => {
    const item = seeded.get('person')!;
    const denied = await outsider.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${item.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload: { decision: 'ACCEPT' },
    });
    expect(denied.statusCode).toBe(403);

    const crossTenant = await otherOwner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${item.pendencyId}/condition`,
      headers: { 'content-type': 'application/json' },
      payload: { decision: 'ACCEPT' },
    });
    expect(crossTenant.statusCode).toBe(404);
  });

  it('resolve comprovante sem orçamento pela resposta do dono e não confunde conversa com verificação (#R1)', async () => {
    const base = await seedConversation(tenant, phoneA, 'receipt');
    await admin.query(
      `UPDATE messages SET text_body = $3 WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenant, base.conversationId, 'Segue o comprovante do Pix'],
    );
    const pendency = await admin.query<{ id: string }>(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code, opened_at
       ) VALUES ($1, 'PAYMENT_VERIFICATION', $2, 'CONVERSATION', $3, $3,
         'APROVAR_PAGAMENTOS', 'COMPROVANTE_SEM_ORCAMENTO', now() - interval '4 minutes')
       RETURNING id`,
      [tenant, `waiting-receipt-${base.conversationId}`, base.conversationId],
    );
    const pendencyId = pendency.rows[0]!.id;

    // A lista não inventa valor nem usa o id da conversa como verificação.
    const list = await owner.inject(app, { method: 'GET', url: '/api/waiting-customers' });
    expect(list.statusCode, list.body).toBe(200);
    const item = (list.json().items as Array<{ id: string; kind: string; payment: unknown }>).find(
      (candidate) => candidate.id === pendencyId,
    )!;
    expect(item).toMatchObject({ kind: 'PAYMENT_VERIFICATION', payment: null });

    // O id da conversa não é um id de verificação: a rota de pagamento não
    // confirma nada e o botão nunca aparece sem valor.
    const confirm = await owner.inject(app, {
      method: 'POST',
      url: `/api/payment-verifications/${base.conversationId}/decision`,
      headers: { 'content-type': 'application/json' },
      payload: { result: 'CONFIRMED', amountCents: 5000 },
    });
    expect(confirm.statusCode).toBe(404);

    // O dono responde pelo pop-up; a Pendência resolve sem marcar Comprou.
    const answer = await owner.inject(app, {
      method: 'POST',
      url: `/api/waiting-customers/${pendencyId}/answer`,
      headers: { 'content-type': 'application/json' },
      payload: { message: 'Recebi o comprovante, obrigado! Vou conferir e te retorno.' },
    });
    expect(answer.statusCode, answer.body).toBe(200);
    expect(sent.at(-1)).toEqual({
      to: '5511988receipt',
      body: 'Recebi o comprovante, obrigado! Vou conferir e te retorno.',
    });

    const resolved = await admin.query<{ status: string }>(
      'SELECT status FROM actionable_pendencies WHERE tenant_id = $1 AND id = $2',
      [tenant, pendencyId],
    );
    expect(resolved.rows[0]?.status).toBe('RESOLVED');
    const control = await admin.query<{ control_state: string }>(
      'SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2',
      [tenant, base.conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
    const contact = await admin.query<{ stage: string }>(
      'SELECT stage FROM contacts WHERE tenant_id = $1 AND id = $2',
      [tenant, base.contactId],
    );
    expect(contact.rows[0]?.stage).not.toBe('Comprou');
    const verifications = await admin.query(
      'SELECT 1 FROM payment_verifications WHERE tenant_id = $1 AND conversation_id = $2',
      [tenant, base.conversationId],
    );
    expect(verifications.rowCount).toBe(0);
    const audit = await admin.query<{ action: string }>(
      `SELECT action FROM audit_events
       WHERE tenant_id = $1 AND target_type = 'ACTIONABLE_PENDENCY' AND target_id = $2`,
      [tenant, pendencyId],
    );
    expect(audit.rows).toEqual([{ action: 'WAITING_RECEIPT_ANSWERED' }]);
  });
});
