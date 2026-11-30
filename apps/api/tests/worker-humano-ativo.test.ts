import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  publishPlaybookVersion,
  type AgendaSettings,
  type CalendarReservation,
} from '@pulso/database';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import type { ReserveSlotInput } from '../src/integrations/calendar-reservations.js';
import type { SalesAgendaDeps } from '../src/sales/agenda.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { HUMAN_CONTROL_SKIP_REASON, processSalesJob } from '../src/sales/worker.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
const describeWithDatabase = databaseUrl ? describe.sequential : describe.skip;

const tenantId = '7c300000-0000-4000-8000-000000000001';
const phoneNumberId = 'phone-worker-humano-ativo';
const owner = 'auth-worker-humano-owner';
const catalogPublisher = 'auth-worker-humano-catalog';
const cutId = agendaCatalogItemId('Corte de cabelo');
const now = new Date('2026-11-27T12:00:00.000Z');

const settings: AgendaSettings = {
  timeZone: 'America/Sao_Paulo',
  pixHoldMinutes: 30,
  weeklyHours: [{ weekday: 5, open: '09:00', close: '18:00', breaks: [] }],
  services: [{ catalogItemId: cutId, name: 'Corte de cabelo', durationMinutes: 30, capacity: 1 }],
};

const catalog = [
  {
    kind: 'SERVICE' as const,
    name: 'Corte de cabelo',
    priceCents: 5000,
    unit: 'SESSION' as const,
  },
];

function validDecision(overrides: Partial<SalesTurnDecision> = {}): SalesTurnDecision {
  return {
    reply_parts: ['Pode me contar mais?'],
    intent: 'AGENDAMENTO',
    commercial_stage: 'DISCOVERY',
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

function reserveDecision(context: ContextPack): SalesTurnDecision {
  const service = context.agenda?.services[0];
  expect(service).toBeDefined();
  return validDecision({
    reply_parts: ['Fechado.'],
    agendaAction: {
      type: 'reserve',
      catalogItemId: service!.catalogItemId,
      slotStart: service!.offeredSlots[0]!.start,
    },
  });
}

function fakeAgenda() {
  const calls = { reserve: [] as ReserveSlotInput[], cancel: [] as string[] };
  const deps: SalesAgendaDeps = {
    database: {
      getAgendaSettings: async () => settings,
      listActiveReservations: async () => [],
      getOpenReservationForConversation: async () => null,
    },
    availability: {
      getFreeSlotsBatch: async () => ({
        slots: {
          [cutId]: [
            {
              start: new Date('2026-11-27T12:30:00.000Z'),
              end: new Date('2026-11-27T13:00:00.000Z'),
            },
            {
              start: new Date('2026-11-27T13:00:00.000Z'),
              end: new Date('2026-11-27T13:30:00.000Z'),
            },
            {
              start: new Date('2026-11-27T13:30:00.000Z'),
              end: new Date('2026-11-27T14:00:00.000Z'),
            },
          ],
        },
        failure: null,
      }),
    },
    reservations: {
      reserveSlot: async (input) => {
        calls.reserve.push(input);
        const reservation: CalendarReservation = {
          id: `reservation-${input.idempotencyKey}`,
          tenantId: input.tenantId,
          conversationId: input.conversationId,
          catalogItemId: input.catalogItemId,
          serviceName: 'Corte de cabelo',
          customerName: input.customerName,
          startsAt: input.start,
          endsAt: new Date(input.start.getTime() + 30 * 60_000),
          status: 'AGUARDANDO_PIX',
          holdExpiresAt: new Date(input.start.getTime() + 30 * 60_000),
          googleEventId: null,
          googleEventRemovedAt: null,
          idempotencyKey: input.idempotencyKey,
          cancelReason: null,
          createdAt: now,
          updatedAt: now,
          confirmedAt: null,
          expiredAt: null,
          cancelledAt: null,
          customerNotifiedAt: null,
          customerNoticeSkippedReason: null,
          customerConfirmedNotifiedAt: null,
          googleEventConfirmedAt: null,
          paymentConfirmedAt: null,
        };
        return { ok: true as const, created: true, reservation };
      },
      cancelProvisionalReservation: async (input) => {
        calls.cancel.push(input.reservationId);
        return { status: 'cancelled' as const, eventRemoved: true };
      },
    },
    now: () => now,
  };
  return { deps, calls };
}

describeWithDatabase('worker comercial com uma pessoa no controle', () => {
  let pool: Pool;
  let database: ReturnType<typeof createDatabase>;

  beforeAll(async () => {
    if (!databaseUrl) return;
    await migrate(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    database = createDatabase(databaseUrl);
    await pool.query(
      `INSERT INTO admin_identities (auth_subject, email) VALUES
         ($1, 'worker-humano-owner@example.test'),
         ($2, 'worker-humano-catalog@example.test')
       ON CONFLICT (auth_subject) DO NOTHING`,
      [owner, catalogPublisher],
    );
    await pool.query(
      `INSERT INTO tenants (id, slug, name, ai_enabled)
       VALUES ($1, 'worker-humano-ativo', 'Worker Humano Ativo', true)
       ON CONFLICT (id) DO UPDATE SET ai_enabled = true, operational_status = 'ACTIVE'`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO memberships (tenant_id, auth_subject, role)
       VALUES ($1, $2, 'OWNER')
       ON CONFLICT (tenant_id, auth_subject) DO UPDATE SET role = 'OWNER', is_active = true`,
      [tenantId, owner],
    );
    await configureWhatsAppIntegration(databaseUrl, { tenantId, phoneNumberId });
    await publishPlaybookVersion(databaseUrl, {
      tenantId,
      version: '0.4',
      contentMarkdown: '# Playbook\n\nAtenda com clareza e sem inventar condições comerciais.',
      sourceRefs: [],
      publishedBy: 'test-operator',
    });
    await pool.query(
      `INSERT INTO assistant_catalog_versions (
         tenant_id, version, entries, published_by_auth_subject
       ) VALUES ($1, 1, $2::jsonb, $3)
       ON CONFLICT (tenant_id, version) DO UPDATE SET entries = EXCLUDED.entries`,
      [tenantId, JSON.stringify(catalog), catalogPublisher],
    );
    await pool.query(
      `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)
       ON CONFLICT (tenant_id) DO UPDATE SET version = 1`,
      [tenantId],
    );
    await pool.query(
      `INSERT INTO google_calendar_settings (
         tenant_id, pix_hold_minutes, weekly_hours, services, updated_at, updated_by
       ) VALUES ($1, $2, $3::jsonb, $4::jsonb, now(), $5)
       ON CONFLICT (tenant_id) DO UPDATE
       SET pix_hold_minutes = EXCLUDED.pix_hold_minutes,
           weekly_hours = EXCLUDED.weekly_hours,
           services = EXCLUDED.services`,
      [
        tenantId,
        30,
        JSON.stringify(settings.weeklyHours),
        JSON.stringify(settings.services),
        owner,
      ],
    );
    await pool.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, 'Pix da empresa', 'EMAIL', 'pix@worker-humano.test', 'Empresa Teste', true, true)
       ON CONFLICT (tenant_id, pix_key) DO NOTHING`,
      [tenantId],
    );
  });

  beforeEach(async () => {
    if (!databaseUrl) return;
    await pool.query(`DELETE FROM conversation_jobs WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM actionable_pendencies WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM calendar_reservations WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM payment_verifications WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM quote_versions WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM quote_requests WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM opportunities WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM messages WHERE tenant_id = $1`, [tenantId]);
    await pool.query(
      `UPDATE conversations
       SET control_state = 'AI_ACTIVE', human_owner_auth_subject = NULL, last_app_echo_at = NULL
       WHERE tenant_id = $1`,
      [tenantId],
    );
  });

  afterAll(async () => {
    if (!databaseUrl) return;
    await database.close();
    await pool.end();
  });

  async function ingest(from: string, externalMessageId: string, body: string) {
    const ingested = await database.ingestWhatsAppMessages(phoneNumberId, [
      {
        externalMessageId,
        from,
        contactName: 'Cliente Humano',
        messageType: 'text',
        textBody: body,
        interaction: null,
        media: null,
        sentAt: now,
      },
    ]);
    expect(ingested).toBe(true);
  }

  async function conversationIdForWhatsappUser(whatsappUserId: string) {
    const result = await pool.query<{ id: string }>(
      `SELECT conversations.id
       FROM conversations
       JOIN contacts
         ON contacts.tenant_id = conversations.tenant_id
        AND contacts.id = conversations.contact_id
       WHERE conversations.tenant_id = $1 AND contacts.whatsapp_user_id = $2`,
      [tenantId, whatsappUserId],
    );
    return result.rows[0]!.id;
  }

  async function claimJobFor(conversationId: string) {
    await pool.query(
      `UPDATE conversation_jobs SET available_at = now() - interval '1 second'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );
    // Outros arquivos de teste usam o mesmo banco; jobs antigos não podem ser
    // confundidos com o turno deste cenário.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const job = await database.claimSalesJob();
      if (!job) break;
      if (job.conversationId === conversationId) return job;
      await database.settleSalesJob(job, {
        outcome: 'without_send',
        reason: 'worker-humano-ativo test cleanup',
      });
    }
    throw new Error('expected a claimable sales job for this conversation');
  }

  async function setHumanActive(conversationId: string) {
    await pool.query(
      `UPDATE conversations
       SET control_state = 'HUMAN_ACTIVE', human_owner_auth_subject = NULL,
           control_updated_at = now() - interval '1 minute'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
  }

  async function openHumanRequest(conversationId: string) {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'HUMAN_REQUEST', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT', 'HUMAN_REQUESTED')`,
      [tenantId, conversationId, conversationId],
    );
  }

  async function jobRow(jobId: string) {
    const result = await pool.query<{
      generation: string;
      processed_generation: string;
      last_error: string | null;
      send_state: string;
    }>(
      `SELECT generation, processed_generation, last_error, send_state
       FROM conversation_jobs WHERE id = $1`,
      [jobId],
    );
    return result.rows[0]!;
  }

  it('não chama o modelo nem aplica ação de agenda com a conversa em HUMAN_ACTIVE', async () => {
    const from = '5513997700001';
    const externalMessageId = 'wamid.worker-humano.1';
    await ingest(from, externalMessageId, 'Quero agendar um corte');
    const conversationId = await conversationIdForWhatsappUser(from);
    await setHumanActive(conversationId);

    const job = await claimJobFor(conversationId);
    const agenda = fakeAgenda();
    let decideCalls = 0;
    let sends = 0;
    const outcome = await processSalesJob({
      database,
      job,
      agenda: agenda.deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          decideCalls += 1;
          return reserveDecision(context);
        },
        sendWhatsAppText: async () => {
          sends += 1;
          return { messageId: 'should-not-send-while-human-active' };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON });
    expect(decideCalls).toBe(0);
    expect(sends).toBe(0);
    expect(agenda.calls.reserve).toHaveLength(0);
    expect(agenda.calls.cancel).toHaveLength(0);

    const inbound = await pool.query(
      `SELECT 1 FROM messages
       WHERE tenant_id = $1 AND external_message_id = $2`,
      [tenantId, externalMessageId],
    );
    expect(inbound.rowCount).toBe(1);
    const reservations = await pool.query(
      `SELECT 1 FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(reservations.rowCount).toBe(0);
    const row = await jobRow(job.id);
    expect(row.last_error).toBe(HUMAN_CONTROL_SKIP_REASON);
    expect(row.processed_generation).toBe(row.generation);
  });

  it('não chama o modelo nem aplica ação de agenda com Pendência de Handoff aberta', async () => {
    const from = '5513997700002';
    const externalMessageId = 'wamid.worker-humano.2';
    await ingest(from, externalMessageId, 'Queria remarcar meu horário');
    const conversationId = await conversationIdForWhatsappUser(from);
    // O estado sincronizado pode estar atrasado; a Pendência aberta já basta.
    await openHumanRequest(conversationId);

    const job = await claimJobFor(conversationId);
    const agenda = fakeAgenda();
    let decideCalls = 0;
    let sends = 0;
    const outcome = await processSalesJob({
      database,
      job,
      agenda: agenda.deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          decideCalls += 1;
          return reserveDecision(context);
        },
        sendWhatsAppText: async () => {
          sends += 1;
          return { messageId: 'should-not-send-with-open-pendency' };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON });
    expect(decideCalls).toBe(0);
    expect(sends).toBe(0);
    expect(agenda.calls.reserve).toHaveLength(0);

    const control = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('HUMAN_ACTIVE');
  });

  it('não aplica ação de agenda quando a pessoa assume durante a inferência', async () => {
    const from = '5513997700004';
    await ingest(from, 'wamid.worker-humano.4', 'Quero fechar um horário');
    const conversationId = await conversationIdForWhatsappUser(from);

    const job = await claimJobFor(conversationId);
    const agenda = fakeAgenda();
    let decideCalls = 0;
    let sends = 0;
    const outcome = await processSalesJob({
      database,
      job,
      agenda: agenda.deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          decideCalls += 1;
          // A pessoa assume depois de o modelo começar a responder.
          await setHumanActive(conversationId);
          return reserveDecision(context);
        },
        sendWhatsAppText: async () => {
          sends += 1;
          return { messageId: 'should-not-send-after-late-takeover' };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON });
    expect(decideCalls).toBe(1);
    expect(sends).toBe(0);
    expect(agenda.calls.reserve).toHaveLength(0);
    const reservations = await pool.query(
      `SELECT 1 FROM calendar_reservations WHERE tenant_id = $1`,
      [tenantId],
    );
    expect(reservations.rowCount).toBe(0);
  });

  it('volta a chamar o modelo e aplica a ação de agenda depois de devolver para a IA', async () => {
    const from = '5513997700003';
    const externalMessageId = 'wamid.worker-humano.3';
    await ingest(from, externalMessageId, 'Quero marcar um corte para sexta');
    const conversationId = await conversationIdForWhatsappUser(from);
    await setHumanActive(conversationId);
    await openHumanRequest(conversationId);

    const silenced = await claimJobFor(conversationId);
    let silencedDecideCalls = 0;
    const silencedOutcome = await processSalesJob({
      database,
      job: silenced,
      agenda: fakeAgenda().deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          silencedDecideCalls += 1;
          return reserveDecision(context);
        },
        sendWhatsAppText: async () => ({ messageId: 'should-not-send-silenced-turn' }),
      },
    });
    expect(silencedOutcome).toEqual({
      outcome: 'without_send',
      reason: HUMAN_CONTROL_SKIP_REASON,
    });
    expect(silencedDecideCalls).toBe(0);

    const returned = await database.returnConversationToAi(owner, tenantId, conversationId);
    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE' });

    const job = await claimJobFor(conversationId);
    const agenda = fakeAgenda();
    let decideCalls = 0;
    const sends: string[] = [];
    const outcome = await processSalesJob({
      database,
      job,
      agenda: agenda.deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          decideCalls += 1;
          return reserveDecision(context);
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: `wamid.worker-humano.returned.${sends.length}` };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'delivered', replyPartCount: 2 });
    expect(decideCalls).toBe(1);
    expect(agenda.calls.reserve).toHaveLength(1);
    expect(sends).toHaveLength(2);
    expect(sends[0]).toContain('Reservei Corte de cabelo');
  });
});
