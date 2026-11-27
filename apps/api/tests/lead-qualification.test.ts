import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapRobinsonOwner } from '@pulso/database/bootstrap-pilot';
import {
  configureWhatsAppIntegration,
  migrate,
  publishPlaybookVersion,
  type ConversationListItem,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { startFakeNeonAuth } from './fake-neon-auth.js';
import { createWaitFor, webhookHelpers } from './test-helpers.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe : describe.skip;
const tenantId = '11111111-1111-4111-8111-111111111111';
const otherTenantId = '22222222-2222-4222-8222-222222222222';
const phoneNumberId = 'phone-robinson-qualification';
const otherPhoneNumberId = 'phone-other-qualification';
const appSecret = 'meta-app-secret-ticket-51';
const verifyToken = 'verify-token-ticket-51';
const cookieSecret = 'test-cookie-secret-that-is-longer-than-32-bytes';
const playbookPath = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
const catalogPath = 'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';

const warmDecision: SalesTurnDecision = {
  reply_parts: ['Me manda uma foto do sofá para eu entender melhor o que você precisa?'],
  intent: 'REFORMA_SOFA',
  commercial_stage: 'DISCOVERY',
  temperature: 'MORNO',
  signals: ['cliente declarou interesse em reforma de sofá'],
  classification_reason: 'Há interesse concreto, mas ainda faltam dados para avançar.',
  owner_summary:
    'Cliente quer reformar o sofá.\nAinda não enviou fotos.\nPróximo passo: pedir foto do sofá.',
  objection: null,
  facts_learned: [{ key: 'item', value: 'sofá' }],
  media_observations: [],
  knowledge_sources_used: ['playbook:0.4'],
  knowledge_status: 'SUFFICIENT',
  missing_required_fields: ['fotos', 'medidas'],
  next_best_action: 'Pedir foto do sofá.',
  proposed_action: 'REPLY_ONLY',
  handoff: { requested: false, reason: null },
  memory_updates: [{ key: 'item', value: 'sofá' }],
  opportunity_updates: [{ key: 'interesse', value: 'reforma de sofá' }],
};

const hotDecision: SalesTurnDecision = {
  ...warmDecision,
  reply_parts: ['Com essas medidas já dá pra preparar o orçamento.'],
  commercial_stage: 'QUOTE_READY',
  temperature: 'QUENTE',
  signals: ['enviou as medidas necessárias', 'quer avançar com o orçamento'],
  classification_reason: 'O cliente forneceu dados objetivos e demonstrou intenção de avançar.',
  owner_summary:
    'Cliente enviou as medidas e quer seguir.\nOrçamento pronto para preparar.\nPróximo passo: preparar o orçamento.',
  facts_learned: [{ key: 'medidas', value: '2,10 m' }],
  missing_required_fields: [],
  next_best_action: 'Priorizar o contato e preparar o próximo passo comercial.',
  proposed_action: 'NONE',
  opportunity_updates: [{ key: 'interesse', value: 'reforma de sofá com orçamento' }],
};

function payload(input: {
  phone: string;
  from: string;
  name: string;
  id: string;
  body: string;
  timestamp: string;
}) {
  return JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-ticket51',
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '5513000000000', phone_number_id: input.phone },
              contacts: [{ profile: { name: input.name }, wa_id: input.from }],
              messages: [
                {
                  from: input.from,
                  id: input.id,
                  timestamp: input.timestamp,
                  type: 'text',
                  text: { body: input.body },
                },
              ],
            },
          },
        ],
      },
    ],
  });
}

const { postWebhook } = webhookHelpers(appSecret);

async function signIn(app: Awaited<ReturnType<typeof buildApp>>) {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/sign-in/email',
    headers: { origin: 'http://127.0.0.1:5173', 'content-type': 'application/json' },
    payload: { email: 'daniel@example.test', password: 'segredo-teste' },
  });
  expect(response.statusCode).toBe(200);
  const raw = response.headers['set-cookie'];
  return (Array.isArray(raw) ? raw : [raw])
    .filter(Boolean)
    .map((value) => String(value).split(';')[0])
    .join('; ');
}

const waitFor = createWaitFor(6_000);

describeWithDatabase('lead qualification tracer', () => {
  let authServer: Awaited<ReturnType<typeof startFakeNeonAuth>>;
  let pool: Pool;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: 'auth-daniel',
      email: 'daniel@example.test',
      displayName: 'Daniel Prado',
    });
    pool = new Pool({ connectionString: databaseUrl });
    await pool.query(`INSERT INTO admin_identities (auth_subject, email, display_name)
      VALUES ('auth-other', 'other@example.test', 'Outro Usuário') ON CONFLICT (auth_subject) DO NOTHING`);
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
      VALUES ($1, 'outro-tenant', 'Outro Tenant', true) ON CONFLICT (id) DO NOTHING`,
      [otherTenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
      VALUES ($1, 'auth-other', 'OWNER') ON CONFLICT (tenant_id, auth_subject) DO NOTHING`,
      [otherTenantId],
    );

    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await configureWhatsAppIntegration(databaseUrl, {
      tenantId: otherTenantId,
      phoneNumberId: otherPhoneNumberId,
    });

    const playbookMarkdown = await readFile(
      new URL('../../../docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md', import.meta.url),
      'utf8',
    );
    for (const targetTenantId of [tenantId, otherTenantId]) {
      await publishPlaybookVersion(databaseUrl, {
        tenantId: targetTenantId,
        version: '0.4',
        contentMarkdown: playbookMarkdown,
        sourceRefs: [playbookPath, catalogPath],
        publishedBy: 'test-operator',
      });
    }
    authServer = await startFakeNeonAuth();
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await authServer.close();
    await pool.end();
  });

  it('persists and reclassifies the current opportunity, then exposes it in Conversations and Hoje', async () => {
    const contexts: ContextPack[] = [];
    const sends: Array<{ to: string; body: string }> = [];
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: authServer.baseUrl,
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
      salesAdapters: {
        decide: async (context) => {
          if (context.contact.name === 'Lead Ticket 51') contexts.push(context);
          if (context.tenant.id === otherTenantId) return hotDecision;
          const customerText = context.recent_messages
            .filter((message) => message.direction === 'INBOUND')
            .map((message) => message.body ?? '')
            .join(' ');
          return customerText.includes('2,10 m') ? hotDecision : warmDecision;
        },
        sendWhatsAppText: async ({ to, body }) => {
          sends.push({ to, body });
          return { messageId: `wamid.outbound.ticket51.${sends.length}` };
        },
      },
    });
    const cookies = await signIn(app);

    const first = payload({
      phone: phoneNumberId,
      from: '5513995151001',
      name: 'Lead Ticket 51',
      id: 'wamid.ticket51.warm',
      body: 'Oi, quero reformar meu sofá',
      timestamp: '1725005101',
    });
    expect((await postWebhook(app, first)).statusCode).toBe(200);
    await waitFor(() => sends.some((send) => send.to === '5513995151001'));

    const initialConversations = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie: cookies, origin: 'http://127.0.0.1:5173' },
    });
    expect(initialConversations.statusCode).toBe(200);
    const initialLead = (initialConversations.json() as ConversationListItem[]).find(
      (conversation) => conversation.contact.whatsappUserId === '5513995151001',
    );
    if (!initialLead?.opportunity) throw new Error('expected classified Robinson opportunity');
    expect(initialLead.opportunity).toEqual(
      expect.objectContaining({
        temperature: 'MORNO',
        commercialStage: 'DISCOVERY',
        signals: ['cliente declarou interesse em reforma de sofá'],
        classificationReason: 'Há interesse concreto, mas ainda faltam dados para avançar.',
        nextBestAction: 'Pedir foto do sofá.',
        ownerSummary:
          'Cliente quer reformar o sofá.\nAinda não enviou fotos.\nPróximo passo: pedir foto do sofá.',
      }),
    );
    expect(initialLead.opportunity.summary.facts).toEqual([{ key: 'item', value: 'sofá' }]);
    const opportunityId = initialLead.opportunity.id;

    const second = payload({
      phone: phoneNumberId,
      from: '5513995151001',
      name: 'Lead Ticket 51',
      id: 'wamid.ticket51.hot',
      body: 'As medidas são 2,10 m e quero seguir com o orçamento',
      timestamp: '1725005102',
    });
    expect((await postWebhook(app, second)).statusCode).toBe(200);
    await waitFor(() => sends.filter((send) => send.to === '5513995151001').length === 2);

    const hotTurnContext = contexts
      .filter((context) => context.tenant.id === tenantId)
      .find((context) =>
        context.recent_messages.some(
          (message) => message.direction === 'INBOUND' && message.body?.includes('2,10 m'),
        ),
      );
    expect(hotTurnContext?.opportunity_summary).toContain('sofá');
    expect(hotTurnContext?.opportunity_summary).toContain('Pedir foto do sofá.');
    // Duas mensagens do cliente, duas decisões: uma inferência por turno.
    expect(contexts.filter((context) => context.tenant.id === tenantId)).toHaveLength(2);

    const updatedConversations = await app.inject({
      method: 'GET',
      url: '/api/conversations',
      headers: { cookie: cookies, origin: 'http://127.0.0.1:5173' },
    });
    const updatedLead = (updatedConversations.json() as ConversationListItem[]).find(
      (conversation) => conversation.contact.whatsappUserId === '5513995151001',
    );
    if (!updatedLead?.opportunity) throw new Error('expected reclassified Robinson opportunity');
    expect(updatedLead.opportunity).toEqual(
      expect.objectContaining({
        id: opportunityId,
        temperature: 'QUENTE',
        commercialStage: 'QUOTE_READY',
        signals: ['enviou as medidas necessárias', 'quer avançar com o orçamento'],
        classificationReason:
          'O cliente forneceu dados objetivos e demonstrou intenção de avançar.',
        nextBestAction: 'Priorizar o contato e preparar o próximo passo comercial.',
        ownerSummary:
          'Cliente enviou as medidas e quer seguir.\nOrçamento pronto para preparar.\nPróximo passo: preparar o orçamento.',
      }),
    );
    expect(updatedLead.opportunity.ownerSummary).not.toContain('pedir foto do sofá');
    expect(updatedLead.opportunity.summary.facts).toEqual([
      { key: 'item', value: 'sofá' },
      { key: 'medidas', value: '2,10 m' },
    ]);
    const storedSummary = await pool.query<{ summary: { ownerSummary?: string } }>(
      'SELECT summary FROM opportunities WHERE id = $1',
      [opportunityId],
    );
    expect(storedSummary.rows[0]?.summary.ownerSummary).toBe(hotDecision.owner_summary);
    expect(JSON.stringify(storedSummary.rows[0]?.summary)).not.toContain('pedir foto do sofá');
    expect(JSON.stringify(updatedLead.opportunity)).not.toContain('score');

    const other = payload({
      phone: otherPhoneNumberId,
      from: '5513888851001',
      name: 'Lead Outro Tenant',
      id: 'wamid.ticket51.other-hot',
      body: 'Quero fechar agora',
      timestamp: '1725005103',
    });
    expect((await postWebhook(app, other)).statusCode).toBe(200);
    await waitFor(() => sends.some((send) => send.to === '5513888851001'));

    const actionCenter = await app.inject({
      method: 'GET',
      url: `/api/action-center?tenant_id=${otherTenantId}`,
      headers: { cookie: cookies, origin: 'http://127.0.0.1:5173' },
    });
    expect(actionCenter.statusCode).toBe(200);
    expect(actionCenter.json().hotLeadsWithoutNextStep.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          opportunityId,
          conversationId: updatedLead?.id,
          contact: { name: 'Lead Ticket 51', whatsappUserId: '5513995151001' },
          temperature: 'QUENTE',
          classificationReason:
            'O cliente forneceu dados objetivos e demonstrou intenção de avançar.',
          nextBestAction: 'Priorizar o contato e preparar o próximo passo comercial.',
        }),
      ]),
    );
    expect(actionCenter.body).not.toContain('Lead Outro Tenant');
    expect(actionCenter.body).not.toContain('5513888851001');
    await app.close();
  });
});
