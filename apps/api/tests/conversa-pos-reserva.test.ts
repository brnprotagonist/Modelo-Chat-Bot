import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bootstrapRobinsonOwner,
  ROBINSON_ROBINSON_TENANT_ID,
} from '@pulso/database/bootstrap-pilot';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
  type AgendaSettings,
} from '@pulso/database';
import { buildApp } from '../src/app.js';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { createWorkerCalendarAvailability } from '../src/integrations/calendar-availability.js';
import { createCalendarReservations } from '../src/integrations/calendar-reservations.js';
import {
  createGoogleCalendarOAuth,
  GOOGLE_CALENDAR_EVENTS_ENDPOINT,
  GOOGLE_CALENDAR_FREEBUSY_ENDPOINT,
  GOOGLE_CALENDAR_TOKEN_ENDPOINT,
  type GoogleCalendarFetch,
} from '../src/integrations/google-calendar.js';
import { encryptSecret } from '../src/kapso/crypto.js';
import { agendaTemplateReplyParts, mentionedTimes } from '../src/sales/agenda.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { RejectedDecisionError } from '../src/sales/decision.js';
import { HANDOFF_CUSTOMER_MESSAGES } from '../src/sales/decision.js';
import {
  SALES_FALLBACK_REPLY,
  ownerReasonForRejection,
  rejectedDecisionFallback,
} from '../src/sales/fallback.js';
import { RESERVATION_RECEIPT_REPLY } from '../src/sales/post-reservation.js';
import { processSalesJob } from '../src/sales/worker.js';
import { webhookHelpers } from './test-helpers.js';

/**
 * Correções da jornada real de 27/11/2026 (A6, A7 e A11) e do preço de
 * catálogo por nome parcial. A parte sem banco prova o texto determinístico; a
 * parte com banco prova o resumo, a próxima ação e a Etapa gravados no turno.
 */

type InboundMessage = ContextPack['recent_messages'][number];

function inbound(body: string | null): InboundMessage {
  return {
    direction: 'INBOUND',
    body,
    sent_at: new Date(0).toISOString(),
    interaction: null,
    media: null,
  };
}

const spanishCourse = [
  {
    kind: 'SERVICE' as const,
    name: 'Curso de Espanhol',
    priceCents: 20000,
    chargedBy: 'por curso completo' as const,
  },
];

function context(overrides: Partial<ContextPack> = {}): ContextPack {
  return {
    tenant: { id: 'tenant-pos-reserva', name: 'Empresa Teste' },
    contact: { name: 'Cliente', relationship: 'FIRST_CONTACT', stage: 'Em atendimento' },
    motor_rules: [],
    playbook: { version: '1.0', runtime_content: '' },
    contact_memory: [],
    approved_sources: ['catalog:owner-approved'],
    approved_catalog: spanishCourse,
    opportunity_summary: null,
    session: { reentry_after_idle: false, playbook_changed_since_opportunity_started: false },
    entry_route: null,
    recent_messages: [inbound('Oi, tudo bem?')],
    missing_required_fields: [],
    quote_state: null,
    payment: { pix: null },
    handoff_state: 'AI_ACTIVE',
    ...overrides,
  };
}

describe('A7 motivo acionável da Pendência de Handoff', () => {
  it('manda o orçamento para o dono quando o guard barra a resposta', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Quanto custa o curso de inglês?')] }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.handoff.requested).toBe(true);
    expect(decision.handoff.reason).toBe('Orçamento de algo fora do catálogo');
    expect(decision.reply_parts).toEqual([HANDOFF_CUSTOMER_MESSAGES.QUOTE]);
  });

  it('nomeia o pedido de desconto ou parcelamento do cliente', () => {
    const discount = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Tem desconto no treinamento?')] }),
    );
    const installments = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Dá pra parcelar?')] }),
    );

    expect(discount.proposed_action).toBe('HANDOFF');
    expect(discount.handoff.reason).toBe('Condição fora da política comercial');
    // O motivo vem do que o cliente pediu, não do erro do guard.
    expect(installments.handoff.reason).toBe('Condição fora da política comercial');
  });

  it('continua a venda quando o motivo da rejeição é desconhecido', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Meu nome é Bryan')] }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.handoff.requested).toBe(false);
    expect(decision.reply_parts).toEqual([SALES_FALLBACK_REPLY]);
  });

  it('traduz o prazo ou condição sem fonte sem expor código interno', () => {
    const reason = ownerReasonForRejection(
      new RejectedDecisionError(
        'AI reply attempted an unapproved warranty, deadline or availability commitment',
      ),
    );

    expect(reason).toBe('A IA prometeu prazo ou condição sem fonte');
    expect(reason).not.toMatch(/AI reply|guardrail|schema/i);
  });
});

describe('preço do catálogo por nome parcial', () => {
  it('não cita um curso que o cliente não pediu', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Quanto custa o curso de inglês?')] }),
    );

    expect(decision.proposed_action).toBe('HANDOFF');
    expect(decision.reply_parts.join(' ')).not.toContain('Espanhol');
    expect(decision.reply_parts.join(' ')).not.toContain('R$');
  });

  it('cita o curso que o cliente pediu pelo nome', () => {
    const decision = rejectedDecisionFallback(
      context({ recent_messages: [inbound('Quanto custa o curso de espanhol?')] }),
    );

    expect(decision.proposed_action).toBe('REPLY_ONLY');
    expect(decision.intent).toBe('PRICE');
    expect(decision.reply_parts[0]).toContain('Curso de Espanhol');
    expect(decision.reply_parts[0]).toContain('R$');
  });
});

describe('A11 bolhas de agenda sem repetição', () => {
  const template = [
    'Reservei Corte de cabelo para sexta, 27/11 às 10:00. O valor é R$ 50,00.',
    'Para confirmar, faça o Pix para a chave pix@empresa.test.',
  ];

  it('descarta as bolhas da IA que repetem horários ou a oferta', () => {
    const parts = agendaTemplateReplyParts({
      template,
      aiParts: [
        'Reservei para você às 09:30.',
        'Também tenho às 10:00 e às 10:30 no mesmo dia. Qual prefere?',
      ],
    });

    expect(parts).toEqual(template);
    expect(parts.filter((part) => mentionedTimes(part).length > 0)).toEqual([template[0]]);
  });

  it('mantém no máximo uma abertura curta que não fala de horário', () => {
    const parts = agendaTemplateReplyParts({
      template,
      aiParts: ['Perfeito!', 'Tenho estes horários livres: sexta às 09:30 e às 10:00.'],
    });

    expect(parts).toEqual(['Perfeito!', ...template]);
    expect(parts.filter((part) => mentionedTimes(part).length > 0)).toEqual([template[0]]);
  });

  it('não deixa uma abertura com horário ou reserva sobreviver', () => {
    const parts = agendaTemplateReplyParts({
      template,
      aiParts: ['Fechado, reservei às 09:30.', 'Pode ser?'],
    });

    expect(parts).toEqual(template);
  });

  it('não abre com o conectivo de uma bolha descartada', () => {
    const parts = agendaTemplateReplyParts({
      template,
      aiParts: ['Fechado, reservei às 09:30.', 'Mas qualquer coisa me chama!'],
    });

    expect(parts).toEqual(template);
  });
});

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = ROBINSON_ROBINSON_TENANT_ID;
const owner = 'auth-pos-reserva-owner';
const phoneNumberId = 'phone-pos-reserva';
const appSecret = 'pos-reserva-app-secret';
const verifyToken = 'pos-reserva-verify-token';
const cookieSecret = 'pos-reserva-cookie-secret-longer-than-32-bytes';
const encryptionKey = Buffer.from('77'.repeat(32), 'hex');
const serviceId = agendaCatalogItemId('Corte de cabelo');
const now = new Date('2026-11-27T12:00:00.000Z');

const catalog = [
  {
    kind: 'SERVICE' as const,
    name: 'Corte de cabelo',
    priceCents: 5000,
    chargedBy: 'por sessão' as const,
  },
];

const settings: AgendaSettings = {
  timeZone: 'America/Sao_Paulo',
  pixHoldMinutes: 30,
  weeklyHours: [{ weekday: 5, open: '09:00', close: '18:00', breaks: [] }],
  services: [
    { catalogItemId: serviceId, name: 'Corte de cabelo', durationMinutes: 30, capacity: 1 },
  ],
};

const pix = {
  label: 'Pix da empresa',
  keyType: 'EMAIL' as const,
  key: 'pix@reserva.test',
  recipientName: 'Empresa Teste',
};

function validDecision(overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts: ['Pode me contar mais?'],
    intent: 'AGENDAMENTO',
    commercial_stage: 'AGENDAMENTO',
    temperature: 'MORNO',
    signals: ['cliente quer agendar'],
    classification_reason: 'Cliente demonstrou interesse em agendar.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: ['playbook:0.4'],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: 'Oferecer horários.',
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
    ...overrides,
  };
}

describeWithDatabase('A6 estado depois da reserva de agenda', () => {
  let admin: Pool;
  let database: ReturnType<typeof createDatabase>;
  let job: Awaited<ReturnType<ReturnType<typeof createDatabase>['claimSalesJob']>>;
  let sends: string[] = [];

  function createFakeGoogle(): { fetch: GoogleCalendarFetch } {
    return {
      fetch: async (url, init) => {
        if (url === GOOGLE_CALENDAR_TOKEN_ENDPOINT) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: 'access-pos-reserva', expires_in: 3600 }),
          };
        }
        if (url === GOOGLE_CALENDAR_FREEBUSY_ENDPOINT) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ calendars: { primary: { busy: [] } } }),
          };
        }
        if (url.startsWith(GOOGLE_CALENDAR_EVENTS_ENDPOINT)) {
          return { ok: true, status: init.method === 'POST' ? 201 : 204, json: async () => ({}) };
        }
        throw new Error(`unexpected Google call ${url}`);
      },
    };
  }

  function deps() {
    const google = createFakeGoogle();
    const oauth = createGoogleCalendarOAuth({
      clientId: 'google-client-pos-reserva',
      clientSecret: 'google-secret-pos-reserva',
      fetch: google.fetch,
    });
    return {
      database,
      availability: createWorkerCalendarAvailability({
        google: oauth,
        encryptionKey,
        loadGoogleRefreshTokenCiphertextForWorker: (tenant) =>
          database.loadGoogleRefreshTokenCiphertextForWorker(tenant),
        now: () => now.getTime(),
      }),
      reservations: createCalendarReservations({
        database,
        google: oauth,
        encryptionKey,
        request: google.fetch,
        now: () => now.getTime(),
      }),
      now: () => now,
    };
  }

  function payload(id: string, body: string) {
    return JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-pos-reserva',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: '5513000000443', phone_number_id: phoneNumberId },
                contacts: [{ profile: { name: 'Cliente Reserva' }, wa_id: '5513994430443' }],
                messages: [
                  {
                    from: '5513994430443',
                    id,
                    timestamp: '1725000300',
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
  }

  const { postWebhook } = webhookHelpers(appSecret);

  async function ingest(id: string, body: string) {
    const app = await buildApp({
      databaseUrl: databaseUrl!,
      neonAuthBaseUrl: 'http://127.0.0.1:1',
      authCookieSecret: cookieSecret,
      webOrigin: 'http://127.0.0.1:5173',
      metaAppSecret: appSecret,
      metaWebhookVerifyToken: verifyToken,
    });
    try {
      expect((await postWebhook(app, payload(id, body))).statusCode).toBe(200);
    } finally {
      await app.close();
    }
    await admin.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1`,
      [tenantId],
    );
    const claimed = await database.claimSalesJob();
    if (!claimed) throw new Error('expected a claimable job');
    return claimed;
  }

  async function conversationId(): Promise<string> {
    const result = await admin.query<{ id: string }>(
      `SELECT id FROM conversations WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [tenantId],
    );
    return result.rows[0]!.id;
  }

  async function storedState() {
    const conversation = await conversationId();
    const result = await admin.query<{
      next_best_action: string;
      owner_summary: string | null;
      stage: string;
    }>(
      `SELECT opportunities.next_best_action,
              opportunities.summary->>'ownerSummary' AS owner_summary,
              contacts.stage
       FROM opportunities
       JOIN conversations
         ON conversations.tenant_id = opportunities.tenant_id
        AND conversations.id = opportunities.conversation_id
       JOIN contacts
         ON contacts.tenant_id = conversations.tenant_id
        AND contacts.id = conversations.contact_id
       WHERE opportunities.tenant_id = $1
         AND opportunities.conversation_id = $2
         AND opportunities.result IS NULL
       ORDER BY opportunities.started_at DESC, opportunities.id DESC
       LIMIT 1`,
      [tenantId, conversation],
    );
    const row = result.rows[0];
    if (!row) throw new Error('expected an open opportunity');
    return {
      nextBestAction: row.next_best_action,
      ownerSummary: row.owner_summary,
      stage: row.stage,
    };
  }

  async function adapters(decision: (context: ContextPack) => Promise<SalesTurnDecision>) {
    return {
      decide: decision,
      sendWhatsAppText: async (input: { body: string }) => {
        sends.push(input.body);
        return { messageId: `wamid.pos-reserva.${sends.length}` };
      },
    };
  }

  const decideReserve = async (contextPack: ContextPack) =>
    validDecision({
      reply_parts: ['Fechado, reservei.'],
      agendaAction: {
        type: 'reserve',
        catalogItemId: contextPack.agenda!.services[0]!.catalogItemId,
        slotStart: contextPack.agenda!.services[0]!.offeredSlots[0]!.start,
      },
      contact_stage: 'Aguardando pagamento',
      next_best_action: 'Aguardar o comprovante do Pix.',
      owner_summary: 'Reserva feita, agora aguardando o Pix de R$ 50,00.',
    });

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    admin = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await bootstrapRobinsonOwner(databaseUrl, {
      authSubject: owner,
      email: 'pos-reserva@example.test',
      displayName: 'Dono Reserva',
    });
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: [
        '# Playbook',
        '',
        '## Identidade',
        'Assistente virtual da barbearia.',
        '',
        '## Limites absolutos',
        'Nunca inventar preço, desconto, prazo ou disponibilidade.',
        '',
        '## Catálogo',
        'Corte de cabelo custa R$ 50,00 por sessão.',
      ].join('\n'),
      sourceRefs: [],
      publishedBy: 'test-operator',
    });
    await admin.query(
      `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
       VALUES ($1, 1, $2::jsonb, $3)
       ON CONFLICT (tenant_id, version) DO UPDATE SET entries = EXCLUDED.entries`,
      [tenantId, JSON.stringify(catalog), owner],
    );
    await admin.query(
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)
       ON CONFLICT (tenant_id) DO UPDATE SET version = 1`,
      [tenantId],
    );
    await admin.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES ($1, $2, $3::jsonb, $4::jsonb, now(), $5)
       ON CONFLICT (tenant_id) DO UPDATE
       SET pix_hold_minutes = EXCLUDED.pix_hold_minutes,
           weekly_hours = EXCLUDED.weekly_hours, services = EXCLUDED.services`,
      [
        tenantId,
        settings.pixHoldMinutes,
        JSON.stringify(settings.weeklyHours),
        JSON.stringify(settings.services),
        owner,
      ],
    );
    await admin.query(
      `INSERT INTO tenant_google_calendar_connections (
         tenant_id, account_email, refresh_token_ciphertext, scopes, connected_at, updated_at
       ) VALUES ($1, 'dono-pos-reserva@example.test', $2, '{}', now(), now())
       ON CONFLICT (tenant_id) DO UPDATE
       SET refresh_token_ciphertext = EXCLUDED.refresh_token_ciphertext, disconnected_at = NULL`,
      [tenantId, encryptSecret('refresh-pos-reserva', encryptionKey)],
    );
    await admin.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, $2, 'EMAIL', $3, $4, true, true)
       ON CONFLICT (tenant_id, pix_key) DO NOTHING`,
      [tenantId, pix.label, pix.key, pix.recipientName],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    sends = [];
    await admin.query(`DELETE FROM payment_verifications WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM calendar_reservations WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM conversation_jobs WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM actionable_pendencies WHERE tenant_id = $1`, [tenantId]);
    await admin.query(
      `UPDATE conversations SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL
       WHERE tenant_id = $1`,
      [tenantId],
    );
    await admin.query(`DELETE FROM quote_versions WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM quote_requests WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM opportunities WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`DELETE FROM messages WHERE tenant_id = $1`, [tenantId]);
    await admin.query(`UPDATE contacts SET stage = 'Em atendimento' WHERE tenant_id = $1`, [
      tenantId,
    ]);
    job = await ingest('wamid.pos-reserva.first', 'Quero agendar um corte');
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database?.close();
    await admin?.end();
  });

  it('depois de reservar, o resumo cita o horário e a Etapa é Aguardando pagamento', async () => {
    const outcome = await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });

    expect(outcome.outcome).toBe('delivered');
    const state = await storedState();
    expect(state.stage).toBe('Aguardando pagamento');
    expect(state.ownerSummary).toBe(
      'Reserva de Corte de cabelo para sexta, 27/11 às 09:30, aguardando o Pix.',
    );
    expect(state.nextBestAction).toBe('Aguardar o comprovante do Pix da reserva.');
  });

  it('comprovante com reserva aberta usa o texto que garante o horário', async () => {
    const agenda = deps();
    await processSalesJob({
      database,
      job: job!,
      agenda,
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    const receiptJob = await ingest(
      'wamid.pos-reserva.receipt',
      'Pronto, paguei! Segue o comprovante do Pix.',
    );
    sends = [];

    const outcome = await processSalesJob({
      database,
      job: receiptJob,
      agenda,
      catalogTenantSlug: '*',
      adapters: await adapters(async () =>
        validDecision({
          reply_parts: [HANDOFF_CUSTOMER_MESSAGES.RECEIPT],
          proposed_action: 'HANDOFF',
          handoff: {
            requested: true,
            reason: 'Cliente enviou comprovante para conferir',
            reason_code: 'PAYMENT_RECEIPT',
          },
          contact_stage: 'Comprovante enviado',
        }),
      ),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([RESERVATION_RECEIPT_REPLY]);
  });

  it('depois de cancelar, resumo, próxima ação e Etapa deixam a reserva antiga', async () => {
    await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    const cancelJob = await ingest('wamid.pos-reserva.cancel', 'Pode cancelar a reserva');
    sends = [];

    const outcome = await processSalesJob({
      database,
      job: cancelJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () =>
        validDecision({
          reply_parts: ['Perfeito!', 'Vou cancelar sua reserva de sexta às 09:30.'],
          agendaAction: { type: 'cancel' },
          contact_stage: 'Aguardando pagamento',
          next_best_action: 'Aguardar o comprovante do Pix.',
          owner_summary: 'Reserva feita, agora aguardando o Pix de R$ 50,00.',
        }),
      ),
    });

    expect(outcome.outcome).toBe('delivered');
    // A11: só a abertura curta da IA sobrevive ao template do cancelamento.
    expect(sends).toEqual([
      'Perfeito!',
      'Cancelei sua reserva de Corte de cabelo para sexta, 27/11 às 09:30.',
    ]);

    const state = await storedState();
    expect(state.ownerSummary).toBe('Reserva cancelada. Nenhum pagamento está pendente.');
    expect(state.nextBestAction).toBe('Aguardar resposta do cliente.');
    expect(state.stage).toBe('Em atendimento');
    expect(`${state.ownerSummary} ${state.nextBestAction}`).not.toContain('09:30');
    expect(state.stage).not.toBe('Comprou');
  });

  it('depois de remarcar, o resumo cita só o novo horário', async () => {
    await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    const rescheduleJob = await ingest('wamid.pos-reserva.reschedule', 'Pode trocar de horário?');
    sends = [];

    const outcome = await processSalesJob({
      database,
      job: rescheduleJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async (contextPack) =>
        validDecision({
          reply_parts: ['Perfeito!', 'Troquei sua reserva de sexta às 09:30.'],
          agendaAction: {
            type: 'reschedule',
            catalogItemId: contextPack.agenda!.services[0]!.catalogItemId,
            slotStart: contextPack.agenda!.services[0]!.offeredSlots[0]!.start,
          },
        }),
      ),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends[0]).toBe('Perfeito!');
    expect(sends[1]).toContain('Troquei sua reserva de sexta, 27/11 às 09:30');
    expect(sends[1]).toContain('para sexta, 27/11 às 10:00');

    const state = await storedState();
    expect(state.ownerSummary).toBe(
      'Reserva de Corte de cabelo para sexta, 27/11 às 10:00, aguardando o Pix.',
    );
    expect(state.ownerSummary).not.toContain('09:30');
    expect(state.nextBestAction).toBe('Aguardar o comprovante do Pix da reserva.');
    expect(state.nextBestAction).not.toContain('09:30');
    expect(state.stage).toBe('Aguardando pagamento');
  });

  it('depois de expirar, o aviso atualiza o resumo, a próxima ação e a Etapa', async () => {
    await processSalesJob({
      database,
      job: job!,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(decideReserve),
    });
    const reservation = await admin.query<{ id: string }>(
      `SELECT id FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    await admin.query(
      `UPDATE messages SET received_at = now() - interval '1 hour' WHERE tenant_id = $1`,
      [tenantId],
    );
    await admin.query(
      `UPDATE tenants SET ai_enabled_at = now() - interval '2 hours' WHERE id = $1`,
      [tenantId],
    );
    await admin.query(
      `UPDATE calendar_reservations
       SET status = 'EXPIRADA', expired_at = now() - interval '55 minutes',
           hold_expires_at = now() - interval '55 minutes',
           cancel_reason = 'reservation_expired'
       WHERE id = $1`,
      [reservation.rows[0]!.id],
    );
    const conversation = await conversationId();
    await database.wakeSalesWorkerForConversation(tenantId, conversation);
    const noticeJob = await database.claimSalesJob();
    if (!noticeJob) throw new Error('expected a claimable expiry job');
    sends = [];

    const outcome = await processSalesJob({
      database,
      job: noticeJob,
      agenda: deps(),
      catalogTenantSlug: '*',
      adapters: await adapters(async () => {
        throw new Error('A IA não pode rodar para o aviso de expiração');
      }),
    });

    expect(outcome.outcome).toBe('delivered');
    expect(sends[0]).toContain('O prazo do Pix venceu');
    expect(sends[0]).toContain('foi cancelada');

    const state = await storedState();
    expect(state.ownerSummary).toBe(
      'O prazo do Pix venceu e a reserva foi cancelada. Nenhum pagamento está pendente.',
    );
    expect(state.nextBestAction).toBe('Aguardar resposta do cliente.');
    expect(state.stage).toBe('Em atendimento');
    expect(`${state.ownerSummary} ${state.nextBestAction}`).not.toContain('09:30');
    expect(state.stage).not.toBe('Comprou');
  });
});
