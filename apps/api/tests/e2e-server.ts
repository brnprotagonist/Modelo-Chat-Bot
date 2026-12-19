import { Pool } from 'pg';
import { buildApp } from '../src/app.js';
import type { InvitationEmailMessage } from '../src/invitations.js';
import type { OwnerNoticeEmailMessage } from '../src/platform/owner-notice-email.js';
import {
  GOOGLE_CALENDAR_EVENTS_ENDPOINT,
  GOOGLE_CALENDAR_FREEBUSY_ENDPOINT,
  GOOGLE_CALENDAR_REVOKE_ENDPOINT,
  GOOGLE_CALENDAR_SCOPES,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL or DATABASE_URL is required');

function fakeGoogleIdToken(email: string) {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
    email,
    email_verified: true,
  })}.e2e`;
}

/** Eventos simulados do Google Agenda no e2e, por id. */
const googleEvents = new Map<string, { summary: string; status: string | null }>();

/** Google simulado do e2e: troca só o código fixo e nunca chama a internet. */
const googleCalendarFetch: GoogleCalendarFetch = async (url, init) => {
  if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
    const body = new URLSearchParams(init.body ?? '');
    if (body.get('grant_type') === 'refresh_token' && body.get('refresh_token')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'e2e-google-access-token', expires_in: 3600 }),
      };
    }
    if (body.get('code') !== 'e2e-google-code') {
      return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        access_token: 'e2e-google-access-token',
        refresh_token: 'e2e-google-refresh-token',
        id_token: fakeGoogleIdToken('dono.e2e@example.test'),
        scope: GOOGLE_CALENDAR_SCOPES.join(' '),
      }),
    };
  }
  if (url === GOOGLE_CALENDAR_REVOKE_ENDPOINT) {
    return { ok: true, status: 200, json: async () => ({}) };
  }
  if (url === GOOGLE_CALENDAR_FREEBUSY_ENDPOINT) {
    return { ok: true, status: 200, json: async () => ({ calendars: { primary: { busy: [] } } }) };
  }
  if (url.startsWith(GOOGLE_CALENDAR_EVENTS_ENDPOINT)) {
    const parsed = new URL(url);
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    if (init.method === 'POST') {
      const id = String(body.id ?? '');
      googleEvents.set(id, {
        summary: String(body.summary ?? ''),
        status: null,
      });
      return { ok: true, status: 201, json: async () => ({ id }) };
    }
    const eventId = decodeURIComponent(
      parsed.pathname.slice(`${new URL(GOOGLE_CALENDAR_EVENTS_ENDPOINT).pathname}/`.length),
    );
    if (init.method === 'PATCH') {
      const current = googleEvents.get(eventId);
      if (!current) return { ok: false, status: 404, json: async () => ({}) };
      googleEvents.set(eventId, {
        summary: String(body.summary ?? current.summary),
        status: typeof body.status === 'string' ? body.status : current.status,
      });
      return { ok: true, status: 200, json: async () => ({}) };
    }
    if (init.method === 'DELETE') {
      googleEvents.delete(eventId);
      return { ok: true, status: 204, json: async () => ({}) };
    }
  }
  throw new Error(`unexpected Google call in e2e: ${url}`);
};

const e2eCommercialPolicy = {
  discount: { offered: true, maxPercentPix: 5 },
  installments: { offered: true, maxInstallments: 3, withInterest: false },
  deposit: { required: false, percent: null },
};

let messageSequence = 0;
const sentMessages: Array<{ to: string; body: string; sentAt: string }> = [];
const capturedInvitations: InvitationEmailMessage[] = [];
const capturedOwnerNotices: OwnerNoticeEmailMessage[] = [];
const app = await buildApp({
  databaseUrl,
  // O e2e liga a cobrança pelo mesmo interruptor do servidor de produção.
  billingEnabled: process.env.BILLING_ENABLED === 'true',
  crmEnabled: process.env.CRM_ENABLED === 'true',
  assistantConfiguratorEnabled: process.env.ASSISTANT_CONFIGURATOR_ENABLED === 'true',
  ...(process.env.ASSISTANT_CONFIGURATOR_ENABLED === 'true'
    ? {
        assistantConfiguratorProvider: {
          async configure({
            state,
            message,
          }: Parameters<
            import('../src/assistant-configurator.js').ConfiguratorProvider['configure']
          >[0]) {
            const result = {
              inputTokens: 100,
              outputTokens: 100,
              output: {
                configuration: {
                  ...state.configuration,
                  assistantName: message.includes('Clara')
                    ? 'Clara'
                    : message.includes('Lia')
                      ? 'Lia'
                      : state.configuration.assistantName,
                  ...(message.startsWith('Dados da empresa:')
                    ? {
                        companyFieldsReviewed: [
                          'business',
                          'objective',
                          'pricing',
                          'customerData',
                          'handoff',
                        ],
                      }
                    : {}),
                  ...(message.includes('preço fixo')
                    ? {
                        pricingPolicy: 'FIXED',
                        proposedCatalogEntries: [
                          {
                            kind: 'SERVICE',
                            name: 'Serviço de teste',
                            priceCents: 15000,
                            currency: 'BRL',
                            chargedBy: 'por sessão',
                          },
                        ],
                      }
                    : {}),
                  businessSummary: 'Tapeçaria',
                  objectiveText: 'Entender a necessidade e encaminhar orçamento.',
                  pendingFields: ['personality', 'pricing', 'customerData', 'handoff'],
                  ...(message.startsWith('Limites:')
                    ? {
                        assistantName: 'Enzo',
                        pricingPolicy: 'QUOTE_REQUIRED',
                        requiredCustomerData: 'Nome e descrição do problema.',
                        handoffRules: message.slice('Limites:'.length).trim(),
                        companyFieldsReviewed: ['business', 'objective', 'pricing', 'customerData'],
                        pendingFields: ['handoff'],
                      }
                    : {}),
                  ...(message.startsWith('Encaminhar:')
                    ? {
                        handoffRules: state.configuration.handoffRules + '\n' + message,
                        commercialPolicy: e2eCommercialPolicy,
                        companyFieldsReviewed: [
                          'business',
                          'objective',
                          'pricing',
                          'customerData',
                          'handoff',
                        ],
                        pendingFields: ['personality'],
                      }
                    : {}),
                  ...(message.includes('parcelo em 3x')
                    ? {
                        commercialPolicy: {
                          ...state.configuration.commercialPolicy,
                          discount: { offered: true, maxPercentPix: 5 },
                          installments: {
                            offered: true,
                            maxInstallments: 3,
                            withInterest: null,
                          },
                        },
                      }
                    : {}),
                  ...(message.startsWith('Política comercial:')
                    ? {
                        assistantName: state.configuration.assistantName,
                        personality: state.configuration.personality,
                        businessSummary: state.configuration.businessSummary,
                        objectiveText: state.configuration.objectiveText,
                        instructionsText: state.configuration.instructionsText,
                        pricingPolicy: state.configuration.pricingPolicy,
                        proposedCatalogEntries: state.configuration.proposedCatalogEntries,
                        requiredCustomerData: state.configuration.requiredCustomerData,
                        handoffRules: state.configuration.handoffRules,
                        commercialPolicy: {
                          discount: { offered: true, maxPercentPix: 10 },
                          installments: {
                            offered: true,
                            maxInstallments: 3,
                            withInterest: false,
                          },
                          deposit: { required: false, percent: null },
                        },
                        pendingFields: [],
                        companyFieldsReviewed: [
                          'business',
                          'objective',
                          'pricing',
                          'customerData',
                          'handoff',
                        ],
                      }
                    : {}),
                  ...(message.startsWith('Alinhamento empresarial:')
                    ? {
                        assistantName: 'Blessing',
                        businessSummary:
                          'Empresa de segurança do trabalho com consultoria e treinamentos empresariais.',
                        objectiveText:
                          'Responder os preços fixos e avançar a venda com objetividade.',
                        personality: 'PROFESSIONAL_DIRECT',
                        pricingPolicy: 'FIXED',
                        requiredCustomerData: 'Nome, empresa e serviço desejado.',
                        handoffRules:
                          'Encaminhar apenas pedidos especiais ou serviços fora do catálogo. Não inventar preço ou disponibilidade.',
                        commercialPolicy: e2eCommercialPolicy,
                        proposedCatalogEntries: [
                          {
                            kind: 'SERVICE',
                            name: 'Consultoria',
                            priceCents: 15000,
                            currency: 'BRL',
                            chargedBy: 'por unidade',
                            scope: 'Consultoria de segurança do trabalho.',
                            durationDays: null,
                          },
                          {
                            kind: 'SERVICE',
                            name: 'Treinamento empresarial',
                            priceCents: 55000,
                            currency: 'BRL',
                            chargedBy: 'por curso completo',
                            scope: 'Curso completo para os funcionários da empresa.',
                            durationDays: 3,
                          },
                        ],
                        pendingFields: [],
                        companyFieldsReviewed: [
                          'business',
                          'objective',
                          'pricing',
                          'customerData',
                          'handoff',
                        ],
                      }
                    : {}),
                },
                reply: message.startsWith('Alinhamento empresarial:')
                  ? 'Preparei os serviços e preços no rascunho para sua revisão.'
                  : 'Anotei sua preferência.',
                ...(message.includes('boxes de lavagem')
                  ? {
                      agendaCapacity: {
                        catalogItemId: null,
                        serviceName: 'Lavagem',
                        capacity: 3,
                      },
                    }
                  : {}),
                updatedFields: [
                  'assistantName',
                  'businessSummary',
                  'objectiveText',
                  'personality',
                  'instructionsText',
                  'pricingPolicy',
                  'proposedCatalogEntries',
                  'requiredCustomerData',
                  'handoffRules',
                  'commercialPolicy',
                ],
                nextQuestion:
                  message.startsWith('Alinhamento empresarial:') ||
                  message.startsWith('Política comercial:')
                    ? null
                    : message.startsWith('Limites:')
                      ? 'Quando devemos chamar uma pessoa da equipe?'
                      : message.startsWith('Dados da empresa:')
                        ? 'Como quer chamar seu assistente e qual tom prefere?'
                        : 'Como prefere o jeito de conversar?',
                nextRequirement:
                  message.startsWith('Alinhamento empresarial:') ||
                  message.startsWith('Política comercial:')
                    ? null
                    : message.startsWith('Limites:')
                      ? 'handoff'
                      : message.startsWith('Dados da empresa:')
                        ? 'identity'
                        : 'personality',
              },
            };
            // Como o modelo real: pedir só o nome muda só o nome. As demais mensagens
            // mantêm a lista completa de que os outros cenários dependem.
            if (message.trim() === 'O nome do assistente deve ser Clara')
              result.output.updatedFields = ['assistantName'];
            return result;
          },
          async transcribe() {
            return { text: 'Quero chamar de Lia', inputTokens: 10, outputTokens: 10 };
          },
          async summarizeSite() {
            return {
              inputTokens: 200,
              outputTokens: 100,
              output: {
                businessSummary: 'Tapeçaria que reforma sofás e poltronas para famílias.',
                objectiveText: 'Entender o móvel e agendar uma visita de orçamento.',
                instructionsText: 'Atender de forma próxima e direta.',
                requiredCustomerData: 'Nome, tipo de móvel e bairro.',
                handoffRules: 'Chamar uma pessoa quando o cliente pedir prazo fechado.',
                proposedCatalogEntries: [
                  {
                    kind: 'SERVICE',
                    name: 'Reforma de sofá',
                    scope: 'Sofás de 2 e 3 lugares',
                    durationDays: null,
                  },
                ],
                priceNotes: ['R$ 150 por sessão de avaliação'],
              },
            };
          },
        },
      }
    : {}),
  assistantCatalogEnabled: process.env.ASSISTANT_CATALOG_ENABLED === 'true',
  assistantDraftEnabled: process.env.ASSISTANT_DRAFT_ENABLED === 'true',
  // This fake model belongs only to the Playwright API fixture, never the production server.
  assistantSimulationEnabled: process.env.ASSISTANT_SIMULATION_ENABLED === 'true',
  // Fixture do Playwright: o site de teste roda em 127.0.0.1 numa porta efêmera.
  assistantSiteAllowPrivateNetwork: true,
  // Fixture do Playwright: os specs que não são do tour não podem ser cobertos
  // por ele. O e2e do tour pede o estado real com `?real=1`.
  tourAlwaysSeen: true,
  ...(process.env.ASSISTANT_SIMULATION_ENABLED === 'true'
    ? {
        assistantSimulationDecider: {
          model: 'e2e-fixture-only',
          decide: async (context: import('../src/sales/contracts.js').ContextPack) => ({
            reply_parts: [
              JSON.stringify(context).includes('Treinamento empresarial') &&
              JSON.stringify(context).includes('55000')
                ? 'Treinamento empresarial custa R$ 550,00 por curso completo de 3 dias'
                : 'Oi! Para começarmos, me conte o que você precisa.',
            ],
            intent: 'ATENDIMENTO',
            commercial_stage: 'DISCOVERY',
            temperature: 'MORNO',
            signals: ['simulação de atendimento'],
            classification_reason: 'Contato de teste sem valores comerciais autorizados.',
            objection: null,
            facts_learned: [],
            media_observations: [],
            knowledge_sources_used: ['playbook:' + context.playbook.version],
            knowledge_status: 'SUFFICIENT',
            missing_required_fields: [],
            next_best_action: 'Aguardar detalhes do cliente.',
            proposed_action: 'REPLY_ONLY',
            handoff: { requested: false, reason: null },
            memory_updates: [],
            opportunity_updates: [],
          }),
        },
      }
    : {}),
  neonAuthBaseUrl: process.env.NEON_AUTH_BASE_URL ?? 'http://localhost:4010',
  // O e2e compartilha um IP; o limite por IP é provado nos testes de API.
  accessRateLimitIp: false,
  authCookieSecret:
    process.env.NEON_AUTH_COOKIE_SECRET ?? 'e2e-cookie-secret-that-is-longer-than-32-bytes',
  // O e2e conecta o Google Agenda com um Google simulado e uma chave de cifra local.
  kapsoKeyEncryptionKey: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  googleCalendar: {
    clientId: 'e2e-google-client-id.apps.googleusercontent.com',
    clientSecret: 'e2e-google-client-secret',
    fetch: googleCalendarFetch,
  },
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  metaAppSecret: process.env.META_APP_SECRET ?? 'e2e-meta-app-secret',
  metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? 'e2e-meta-verify-token',
  whatsappSender: async (input) => {
    sentMessages.push({ to: input.to, body: input.body, sentAt: new Date().toISOString() });
    return { messageId: `wamid.e2e.human.${++messageSequence}` };
  },
  invitationEmailAdapter: {
    async sendInvitation(message) {
      capturedInvitations.push(message);
    },
  },
  ownerNoticeEmailSender: {
    async send(message) {
      capturedOwnerNotices.push(message);
    },
  },
  logger: true,
});

app.get('/__e2e/invites', async () =>
  capturedInvitations.map(({ to, url, tenantName, role, expiresAt }) => ({
    to,
    url,
    tenantName,
    role,
    expiresAt: expiresAt.toISOString(),
  })),
);

app.get('/__e2e/owner-notices', async () =>
  capturedOwnerNotices.map(({ to, replyTo, subject, text, idempotencyKey }) => ({
    to,
    replyTo,
    subject,
    text,
    idempotencyKey: idempotencyKey ?? null,
  })),
);

const e2ePool = new Pool({ connectionString: databaseUrl });
app.get('/__e2e/reservations', async () => {
  const result = await e2ePool.query<{
    id: string;
    status: string;
    customer_confirmed_notified_at: Date | null;
    google_event_id: string | null;
    hold_expires_at: Date;
    hold_paused_at: Date | null;
  }>(
    `SELECT id, status, customer_confirmed_notified_at, google_event_id,
            hold_expires_at, hold_paused_at
     FROM calendar_reservations
     WHERE tenant_id = '60606060-6060-4060-8060-606060606060'`,
  );
  return result.rows;
});
app.get('/__e2e/sent-messages', async () => sentMessages);
app.get('/__e2e/calendar-events', async () =>
  [...googleEvents.entries()].map(([id, event]) => ({ id, ...event })),
);

await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3001) });
