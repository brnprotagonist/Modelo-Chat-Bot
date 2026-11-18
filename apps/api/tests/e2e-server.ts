import { buildApp } from '../src/app.js';
import type { InvitationEmailMessage } from '../src/invitations.js';

const databaseUrl = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('TEST_DATABASE_URL or DATABASE_URL is required');

// O fake do Neon Auth só devolve EMAIL_NOT_VERIFIED quando o e2e liga o modo obrigatório.
// O reset por OTP encerra as sessões do usuário, como o interruptor do Neon Console.
const fakeAuthBaseUrl = process.env.NEON_AUTH_BASE_URL ?? 'http://localhost:4010';
const verificationMode = await fetch(`${fakeAuthBaseUrl}/__e2e/auth-config`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ requireEmailVerification: true, revokeSessionsOnPasswordReset: true }),
});
if (!verificationMode.ok) throw new Error('fake auth did not enable required email verification');

let messageSequence = 0;
const capturedInvitations: InvitationEmailMessage[] = [];
const app = await buildApp({
  databaseUrl,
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
            return {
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
                            unit: 'SESSION',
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
                        proposedCatalogEntries: [
                          {
                            kind: 'SERVICE',
                            name: 'Consultoria',
                            priceCents: 15000,
                            currency: 'BRL',
                            unit: 'UNIT',
                            scope: 'Consultoria de segurança do trabalho.',
                            durationDays: null,
                          },
                          {
                            kind: 'SERVICE',
                            name: 'Treinamento empresarial',
                            priceCents: 55000,
                            currency: 'BRL',
                            unit: 'COURSE',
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
                ],
                nextQuestion: message.startsWith('Alinhamento empresarial:')
                  ? null
                  : message.startsWith('Limites:')
                    ? 'Quando devemos chamar uma pessoa da equipe?'
                    : message.startsWith('Dados da empresa:')
                      ? 'Como quer chamar seu assistente e qual tom prefere?'
                      : 'Como prefere o jeito de conversar?',
                nextRequirement: message.startsWith('Alinhamento empresarial:')
                  ? null
                  : message.startsWith('Limites:')
                    ? 'handoff'
                    : message.startsWith('Dados da empresa:')
                      ? 'identity'
                      : 'personality',
              },
            };
          },
          async transcribe() {
            return { text: 'Quero chamar de Lia', inputTokens: 10, outputTokens: 10 };
          },
        },
      }
    : {}),
  assistantCatalogEnabled: process.env.ASSISTANT_CATALOG_ENABLED === 'true',
  assistantCatalogTenantSlug: process.env.ASSISTANT_CATALOG_TENANT_SLUG ?? '',
  assistantDraftEnabled: process.env.ASSISTANT_DRAFT_ENABLED === 'true',
  // This fake model belongs only to the Playwright API fixture, never the production server.
  assistantSimulationEnabled: process.env.ASSISTANT_SIMULATION_ENABLED === 'true',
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
  authCookieSecret:
    process.env.NEON_AUTH_COOKIE_SECRET ?? 'e2e-cookie-secret-that-is-longer-than-32-bytes',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173',
  metaAppSecret: process.env.META_APP_SECRET ?? 'e2e-meta-app-secret',
  metaWebhookVerifyToken: process.env.META_WEBHOOK_VERIFY_TOKEN ?? 'e2e-meta-verify-token',
  whatsappSender: async () => ({ messageId: `wamid.e2e.human.${++messageSequence}` }),
  invitationEmailAdapter: {
    async sendInvitation(message) {
      capturedInvitations.push(message);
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

await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 3001) });
