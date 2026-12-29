import { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  configureWhatsAppIntegration,
  createDatabase,
  migrate,
  POLICY_EXCEPTION_REASON_CODE,
  publishPlaybookVersion,
  type AgendaSettings,
  type CalendarReservation,
} from '@pulso/database';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import type { ReserveSlotInput } from '../src/integrations/calendar-reservations.js';
import type { MediaExternalAdapters } from '../src/media.js';
import type { SalesAgendaDeps } from '../src/sales/agenda.js';
import type { ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import { FITTING_FIXED_TEXTS } from '../src/sales/decision.js';
import { TIME_PREFERENCE_REPLY } from '../src/sales/unconfirmed-time.js';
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
    chargedBy: 'por sessão' as const,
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
    // A verificação referencia reserva e orçamento com RESTRICT: sai primeiro.
    await pool.query(`DELETE FROM payment_verifications WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM quote_versions WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM quote_requests WHERE tenant_id = $1`, [tenantId]);
    await pool.query(`DELETE FROM calendar_reservations WHERE tenant_id = $1`, [tenantId]);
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
       SET control_state = 'HUMAN_ACTIVE', control_mode = 'HUMAN_ACTIVITY',
           human_owner_auth_subject = NULL,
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

  async function openQuotePendency(conversationId: string) {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'QUOTE_REQUEST', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT', null)`,
      [tenantId, conversationId, conversationId],
    );
  }

  async function openQuoteSendUncertainPendency(conversationId: string) {
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'CRITICAL_BLOCK', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT', 'QUOTE_SEND_UNCERTAIN')`,
      [tenantId, `quote-send:${conversationId}`, conversationId],
    );
  }

  async function ingestImage(from: string, externalMessageId: string, caption: string | null) {
    const ingested = await database.ingestWhatsAppMessages(phoneNumberId, [
      {
        externalMessageId,
        from,
        contactName: 'Cliente Humano',
        messageType: 'image',
        textBody: caption,
        interaction: null,
        media: {
          externalMediaId: `media-${externalMessageId}`,
          kind: 'IMAGE',
          mimeType: 'image/jpeg',
          filename: null,
          caption,
          sourceSha256: null,
        },
        sentAt: now,
      },
    ]);
    expect(ingested).toBe(true);
  }

  /** Funil mínimo para a verificação de pagamento achar o alvo do comprovante. */
  async function openOpportunity(conversationId: string) {
    const contact = await pool.query<{ contact_id: string }>(
      `SELECT contact_id FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    const result = await pool.query<{
      id: string;
      contact_id: string;
      conversation_id: string;
    }>(
      `INSERT INTO opportunities (
         tenant_id, conversation_id, contact_id, commercial_stage, temperature,
         signals, signal_history, classification_reason, next_best_action,
         proposed_action, summary
       ) VALUES ($1, $2, $3, 'CLOSING', 'QUENTE', '[]', '[]', 'teste', 'aguardar',
                 'REPLY_ONLY', '{}')
       RETURNING id, contact_id, conversation_id`,
      [tenantId, conversationId, contact.rows[0]!.contact_id],
    );
    return result.rows[0]!;
  }

  async function sendQuote(
    opportunity: { id: string; contact_id: string; conversation_id: string },
    externalMessageId: string,
  ) {
    const quote = await pool.query<{ id: string }>(
      `INSERT INTO quote_requests (
         tenant_id, contact_id, conversation_id, opportunity_id, source_external_message_id,
         scope_snapshot, scope_fingerprint, status
       ) VALUES ($1, $2, $3, $4, $5, '{}'::jsonb, 'fingerprint', 'SENT')
       RETURNING id`,
      [
        tenantId,
        opportunity.contact_id,
        opportunity.conversation_id,
        opportunity.id,
        externalMessageId,
      ],
    );
    const quoteId = quote.rows[0]!.id;
    await pool.query(
      `INSERT INTO quote_versions (
         tenant_id, quote_request_id, version, value_type, amount_cents,
         approved_by_auth_subject, send_state, presented_at
       ) VALUES ($1, $2, 1, 'FINAL', 5000, $3, 'SENT', now())`,
      [tenantId, quoteId, owner],
    );
    return quoteId;
  }

  async function insertProvisionalReservation(conversationId: string) {
    const result = await pool.query<{ id: string }>(
      `INSERT INTO calendar_reservations (
         tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key
       ) VALUES (
         $1, $2, $3, 'Corte de cabelo', 'Cliente Humano',
         now() + interval '1 day', now() + interval '1 day 30 minutes',
         'AGUARDANDO_PIX', now() + interval '30 minutes', $4
       )
       RETURNING id`,
      [tenantId, conversationId, cutId, `worker-humano-${conversationId}`],
    );
    return result.rows[0]!.id;
  }

  async function mediaOf(conversationId: string) {
    const result = await pool.query<{
      id: string;
      storage_status: string;
      processing_status: string;
      mime_type: string | null;
    }>(
      `SELECT media.id, media.storage_status, media.processing_status, media.mime_type
       FROM message_media AS media
       JOIN messages
         ON messages.tenant_id = media.tenant_id
        AND messages.id = media.message_id
       WHERE media.tenant_id = $1 AND messages.conversation_id = $2
       ORDER BY media.created_at`,
      [tenantId, conversationId],
    );
    return result.rows;
  }

  async function verificationsOf(conversationId: string) {
    const result = await pool.query<{
      id: string;
      status: string;
      quote_request_id: string | null;
      quote_version: number | null;
      calendar_reservation_id: string | null;
      expected_amount_cents: string | null;
    }>(
      `SELECT id, status, quote_request_id, quote_version, calendar_reservation_id,
              expected_amount_cents::text AS expected_amount_cents
       FROM payment_verifications
       WHERE tenant_id = $1 AND conversation_id = $2
       ORDER BY created_at`,
      [tenantId, conversationId],
    );
    return result.rows;
  }

  function fakeMediaAdapters() {
    const stored: string[] = [];
    const adapters: MediaExternalAdapters = {
      downloadWhatsAppMedia: async () => ({
        bytes: Buffer.from('receipt-image'),
        mimeType: 'image/jpeg',
        sha256: 'sha-receipt',
      }),
      storeRawMedia: async ({ key }) => {
        stored.push(key);
      },
      deleteRawMedia: async () => undefined,
      transcribeAudio: async () => '',
      interpretMedia: async () => ({
        visibleFacts: ['Comprovante Pix visível na imagem.'],
        inferredFacts: [],
        uncertainty: [],
        needsMoreEvidence: false,
        suggestedQuestions: [],
      }),
    };
    return { adapters, stored };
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

  it('continua atendendo com uma Pendência de Handoff aberta (#459)', async () => {
    const from = '5513997700002';
    const externalMessageId = 'wamid.worker-humano.2';
    await ingest(from, externalMessageId, 'Queria remarcar meu horário');
    const conversationId = await conversationIdForWhatsappUser(from);
    // A Pendência aberta não cala a IA: só o assunto dela fica com o dono.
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
          return { messageId: 'sent-with-open-pendency' };
        },
      },
    });

    expect(outcome.outcome).toBe('delivered');
    expect(decideCalls).toBe(1);
    expect(sends).toBeGreaterThan(0);
    expect(agenda.calls.reserve).toHaveLength(1);

    const control = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
    const pendency = await pool.query(
      `SELECT 1 FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(pendency.rowCount).toBe(1);
  });

  it('processa a mídia e abre a verificação do comprovante com a conversa em HUMAN_ACTIVE', async () => {
    const from = '5513997700011';
    const externalMessageId = 'wamid.worker-humano.11';
    await ingestImage(from, externalMessageId, 'Segue o comprovante do Pix');
    const conversationId = await conversationIdForWhatsappUser(from);
    const opportunity = await openOpportunity(conversationId);
    const quoteId = await sendQuote(opportunity, externalMessageId);
    await setHumanActive(conversationId);

    const job = await claimJobFor(conversationId);
    const agenda = fakeAgenda();
    const media = fakeMediaAdapters();
    let decideCalls = 0;
    let sends = 0;
    const outcome = await processSalesJob({
      database,
      job,
      mediaAdapters: media.adapters,
      agenda: agenda.deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          decideCalls += 1;
          return reserveDecision(context);
        },
        sendWhatsAppText: async () => {
          sends += 1;
          return { messageId: 'should-not-send-human-active-receipt' };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON });
    // Só a fala e a agenda param: o registro do comprovante continua.
    expect(decideCalls).toBe(0);
    expect(sends).toBe(0);
    expect(agenda.calls.reserve).toHaveLength(0);
    expect(agenda.calls.cancel).toHaveLength(0);

    const stored = await mediaOf(conversationId);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      storage_status: 'STORED',
      processing_status: 'PROCESSED',
      mime_type: 'image/jpeg',
    });
    expect(media.stored).toHaveLength(1);
    // A mesma leitura que o painel usa para mostrar o comprovante.
    await expect(
      database.getConversationMedia(owner, tenantId, conversationId, stored[0]!.id),
    ).resolves.toMatchObject({ kind: 'IMAGE', mimeType: 'image/jpeg' });

    const verifications = await verificationsOf(conversationId);
    expect(verifications).toHaveLength(1);
    expect(verifications[0]).toMatchObject({
      status: 'PENDING_VERIFICATION',
      quote_request_id: quoteId,
      quote_version: 1,
      calendar_reservation_id: null,
    });

    const row = await jobRow(job.id);
    expect(row.last_error).toBe(HUMAN_CONTROL_SKIP_REASON);
  });

  it('abre a verificação com o valor da reserva provisória com a conversa em HUMAN_ACTIVE', async () => {
    const from = '5513997700012';
    const externalMessageId = 'wamid.worker-humano.12';
    // Foto sem legenda: a verificação só abre se a observação da mídia for gravada.
    await ingestImage(from, externalMessageId, null);
    const conversationId = await conversationIdForWhatsappUser(from);
    await openOpportunity(conversationId);
    const reservationId = await insertProvisionalReservation(conversationId);
    await setHumanActive(conversationId);

    const job = await claimJobFor(conversationId);
    const media = fakeMediaAdapters();
    let decideCalls = 0;
    let sends = 0;
    const outcome = await processSalesJob({
      database,
      job,
      mediaAdapters: media.adapters,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context) => {
          decideCalls += 1;
          return reserveDecision(context);
        },
        sendWhatsAppText: async () => {
          sends += 1;
          return { messageId: 'should-not-send-human-active-reservation' };
        },
      },
    });

    expect(outcome).toEqual({ outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON });
    expect(decideCalls).toBe(0);
    expect(sends).toBe(0);

    expect(await mediaOf(conversationId)).toEqual([
      expect.objectContaining({ storage_status: 'STORED' }),
    ]);
    expect(media.stored).toHaveLength(1);
    const verifications = await verificationsOf(conversationId);
    expect(verifications).toHaveLength(1);
    expect(verifications[0]).toMatchObject({
      status: 'PENDING_VERIFICATION',
      quote_request_id: null,
      calendar_reservation_id: reservationId,
      expected_amount_cents: '5000',
    });
  });

  it('responde horários com orçamento em espera e usa a espera fixa na cobrança do valor (#459)', async () => {
    const from = '5513997700021';
    await ingest(from, 'wamid.worker-espera.1', 'Quais horários vocês atendem?');
    const conversationId = await conversationIdForWhatsappUser(from);
    await openQuotePendency(conversationId);

    const firstJob = await claimJobFor(conversationId);
    const firstSends: string[] = [];
    const firstOutcome = await processSalesJob({
      database,
      job: firstJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({ reply_parts: ['Atendemos de segunda a sexta, das 9h às 18h.'] }),
        sendWhatsAppText: async ({ body }) => {
          firstSends.push(body);
          return { messageId: 'sent-hours' };
        },
      },
    });
    expect(firstOutcome.outcome).toBe('delivered');
    expect(firstSends.join(' ')).toContain('9h');

    // O cliente cobra o valor do orçamento em espera.
    await ingest(from, 'wamid.worker-espera.2', 'E o valor do orçamento?');
    const secondJob = await claimJobFor(conversationId);
    const secondSends: string[] = [];
    let context: ContextPack | null = null;
    const secondOutcome = await processSalesJob({
      database,
      job: secondJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (current) => {
          context = current;
          return validDecision({
            reply_parts: ['Já te falo o valor do orçamento.'],
            chasing_pending_subject: true,
          });
        },
        sendWhatsAppText: async ({ body }) => {
          secondSends.push(body);
          return { messageId: 'sent-waiting' };
        },
      },
    });
    expect(secondOutcome.outcome).toBe('delivered');
    expect(secondSends).toEqual(['Ainda estou cuidando do seu orçamento, já te retorno!']);
    expect(context!.open_pendencies?.[0]).toMatchObject({ subject: 'orçamento' });
    expect(context!.motor_rules.join(' ')).toContain('chasing_pending_subject');

    // Cobrança repetida dentro de 30 minutos: nada é enviado.
    await ingest(from, 'wamid.worker-espera.3', 'E aí?');
    const thirdJob = await claimJobFor(conversationId);
    let thirdDecideCalls = 0;
    let thirdSends = 0;
    const thirdOutcome = await processSalesJob({
      database,
      job: thirdJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          thirdDecideCalls += 1;
          return validDecision({ chasing_pending_subject: true, reply_parts: ['Já te falo.'] });
        },
        sendWhatsAppText: async () => {
          thirdSends += 1;
          return { messageId: 'should-not-send-inside-window' };
        },
      },
    });
    expect(thirdOutcome.outcome).toBe('without_send');
    expect(thirdDecideCalls).toBe(1);
    expect(thirdSends).toBe(0);

    // Passados 30 minutos, a espera volta uma vez.
    await pool.query(
      `UPDATE conversations
       SET last_waiting_message_at = now() - interval '31 minutes'
       WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    await ingest(from, 'wamid.worker-espera.4', 'Alguma resposta?');
    const fourthJob = await claimJobFor(conversationId);
    const fourthSends: string[] = [];
    const fourthOutcome = await processSalesJob({
      database,
      job: fourthJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({ chasing_pending_subject: true, reply_parts: ['Já te falo.'] }),
        sendWhatsAppText: async ({ body }) => {
          fourthSends.push(body);
          return { messageId: 'sent-waiting-again' };
        },
      },
    });
    expect(fourthOutcome.outcome).toBe('delivered');
    expect(fourthSends).toEqual(['Ainda estou cuidando do seu orçamento, já te retorno!']);
  });

  it('trata o envio incerto do orçamento como assunto orçamento sem calar a IA', async () => {
    const from = '5513997700041';
    await ingest(from, 'wamid.worker-incerto.1', 'Quais horários vocês atendem?');
    const conversationId = await conversationIdForWhatsappUser(from);
    await openQuoteSendUncertainPendency(conversationId);

    await ingest(from, 'wamid.worker-incerto.2', 'E o valor do orçamento?');
    const job = await claimJobFor(conversationId);
    const sends: string[] = [];
    let context: ContextPack | null = null;
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (current) => {
          context = current;
          return validDecision({
            reply_parts: ['Já te falo o valor do orçamento.'],
            chasing_pending_subject: true,
          });
        },
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: 'sent-waiting-uncertain-quote' };
        },
      },
    });
    expect(outcome.outcome).toBe('delivered');
    expect(context!.open_pendencies?.[0]).toMatchObject({ subject: 'orçamento' });
    expect(sends).toEqual(['Ainda estou cuidando do seu orçamento, já te retorno!']);
  });

  it('não consome a espera quando um inbound mais novo supera o turno (#R1)', async () => {
    const from = '5513997700029';
    await ingest(from, 'wamid.worker-espera-race.1', 'Quais horários vocês atendem?');
    const conversationId = await conversationIdForWhatsappUser(from);
    await openQuotePendency(conversationId);

    const supersededJob = await claimJobFor(conversationId);
    // O cliente escreve de novo enquanto o primeiro turno decide: a geração
    // nova invalida o claim antigo antes de a decisão ser gravada.
    await ingest(from, 'wamid.worker-espera-race.2', 'E o valor do orçamento?');

    let supersededSends = 0;
    const supersededOutcome = await processSalesJob({
      database,
      job: supersededJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({ chasing_pending_subject: true, reply_parts: ['Já te falo.'] }),
        sendWhatsAppText: async () => {
          supersededSends += 1;
          return { messageId: 'should-not-send-superseded' };
        },
      },
    });
    expect(supersededOutcome.outcome).toBe('superseded');
    expect(supersededSends).toBe(0);

    // O turno que perdeu a corrida não pode ter gasto a janela de 30 minutos:
    // o turno novo ainda responde com a espera fixa.
    const currentJob = await claimJobFor(conversationId);
    const currentSends: string[] = [];
    const currentOutcome = await processSalesJob({
      database,
      job: currentJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({ chasing_pending_subject: true, reply_parts: ['Já te falo.'] }),
        sendWhatsAppText: async ({ body }) => {
          currentSends.push(body);
          return { messageId: 'sent-waiting-current' };
        },
      },
    });
    expect(currentOutcome.outcome).toBe('delivered');
    expect(currentSends).toEqual(['Ainda estou cuidando do seu orçamento, já te retorno!']);
  });

  it('mostra ao dono o pedido novo quando uma pergunta antiga ainda está aberta', async () => {
    const from = '5513997700042';
    const oldRequest = 'Oi, vi vocês no Instagram! Vocês fazem banho e tosa?';
    const booking =
      'Sou a Ana, ele é porte médio, preciso do leva e traz. Rua das Flores, 100, Gonzaga';
    const notice = 'Vou passar seu pedido pro dono confirmar o horário e já te aviso por aqui.';

    let conversationId = '';
    const sends: string[] = [];
    const runTurn = async (id: string, body: string) => {
      // As mensagens do teste têm o mesmo `sent_at`: as anteriores ficam mais antigas.
      await pool.query(
        `UPDATE messages SET sent_at = sent_at - interval '1 minute'
         WHERE tenant_id = $1 AND conversation_id = NULLIF($2, '')::uuid`,
        [tenantId, conversationId],
      );
      await ingest(from, id, body);
      conversationId = await conversationIdForWhatsappUser(from);
      const outcome = await processSalesJob({
        database,
        job: await claimJobFor(conversationId),
        catalogTenantSlug: '*',
        adapters: {
          decide: async () =>
            validDecision({
              reply_parts: [notice],
              proposed_action: 'HANDOFF',
              handoff: {
                requested: true,
                reason: 'Confirmar o horário',
                reason_code: 'UNANSWERED_QUESTION',
              },
            }),
          sendWhatsAppText: async ({ body: sent }) => {
            sends.push(sent);
            return { messageId: `sent-${id}` };
          },
        },
      });
      expect(outcome.outcome).toBe('delivered');
    };
    const openQuestions = async () =>
      (
        await pool.query<{ request_text: string; alert_due: boolean }>(
          `SELECT request_text, push_sequence = 0 AND next_push_at <= now() AS alert_due
           FROM actionable_pendencies
           WHERE tenant_id = $1 AND conversation_id = $2
             AND kind = 'UNANSWERED_QUESTION' AND status = 'OPEN'`,
          [tenantId, conversationId],
        )
      ).rows;

    await runTurn('wamid.worker-pedido-novo.1', oldRequest);
    expect(await openQuestions()).toEqual([{ request_text: oldRequest, alert_due: true }]);
    // O aviso e o lembrete da pergunta antiga já saíram.
    await pool.query(
      `UPDATE actionable_pendencies SET push_sequence = 2, next_push_at = 'infinity'
       WHERE tenant_id = $1 AND conversation_id = $2`,
      [tenantId, conversationId],
    );

    await runTurn('wamid.worker-pedido-novo.2', booking);
    expect(await openQuestions()).toEqual([{ request_text: booking, alert_due: true }]);

    // A cobrança depois dele não apaga o pedido.
    await runTurn('wamid.worker-pedido-novo.3', 'Alguém pode me responder?');
    expect(await openQuestions()).toEqual([{ request_text: booking, alert_due: true }]);
    expect(sends).toContain(notice);
  });

  it.each([
    [
      'a trava troca o horário confirmado pela fala neutra',
      '5513997700043',
      'Fechado, sexta às 14h pro Thor',
      TIME_PREFERENCE_REPLY,
    ],
    [
      'o próprio modelo diz que a equipe confirma',
      '5513997700044',
      'Vou passar seu pedido pra equipe confirmar o horário da sexta, tá?',
      'Vou passar seu pedido pra equipe confirmar o horário da sexta, tá?',
    ],
  ])('avisa o dono do agendamento em REPLY_ONLY quando %s', async (_case, from, reply, sent) => {
    const request = 'Quero agendar banho e tosa pro Thor na sexta às 14h';
    let conversationId = '';
    for (const turn of [1, 2]) {
      await pool.query(
        `UPDATE messages SET sent_at = sent_at - interval '1 minute' WHERE tenant_id = $1`,
        [tenantId],
      );
      await ingest(from, `wamid.worker-promessa.${from}.${turn}`, request);
      conversationId = await conversationIdForWhatsappUser(from);
      const sends: string[] = [];
      const outcome = await processSalesJob({
        database,
        job: await claimJobFor(conversationId),
        catalogTenantSlug: '*',
        adapters: {
          decide: async () => validDecision({ reply_parts: [reply] }),
          sendWhatsAppText: async ({ body }) => {
            sends.push(body);
            return { messageId: `sent-promessa-${from}-${turn}` };
          },
        },
      });
      expect(outcome.outcome).toBe('delivered');
      expect(sends).toEqual([sent]);

      expect(await database.listWaitingCustomers(owner, tenantId)).toMatchObject({
        items: [{ kind: 'UNANSWERED_QUESTION', conversationId, requestText: request }],
      });
    }
    // A Pendência não cala a IA.
    expect(await database.conversationSilence(tenantId, conversationId)).toMatchObject({
      silent: false,
    });
  });

  it('bloqueia valor prometido com orçamento em espera e troca pela espera fixa (#459)', async () => {
    const from = '5513997700022';
    await ingest(from, 'wamid.worker-espera.11', 'Quanto fica o corte?');
    const conversationId = await conversationIdForWhatsappUser(from);
    await openQuotePendency(conversationId);

    const job = await claimJobFor(conversationId);
    const sends: string[] = [];
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({
            reply_parts: ['Fica R$ 40,00 com desconto.'],
            proposed_action: 'REQUEST_QUOTE',
          }),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: 'sent-waiting-guard' };
        },
      },
    });
    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual(['Ainda estou cuidando do seu orçamento, já te retorno!']);
  });

  it('não promete reembolso com reclamação em espera e leva o pedido ao responsável (#459)', async () => {
    const from = '5513997700023';
    await ingest(from, 'wamid.worker-espera.12', 'Quero meu dinheiro de volta.');
    const conversationId = await conversationIdForWhatsappUser(from);
    await pool.query(
      `INSERT INTO actionable_pendencies (
         tenant_id, kind, dedupe_key, target_type, target_id, conversation_id,
         required_permission, reason_code
       ) VALUES ($1, 'HUMAN_REQUEST', $2, 'CONVERSATION', $3, $3, 'ASSUMIR_CHAT',
                 'Cliente fez reclamação, pediu reembolso ou ameaçou cancelar')`,
      [tenantId, conversationId, conversationId],
    );

    const job = await claimJobFor(conversationId);
    const sends: string[] = [];
    const outcome = await processSalesJob({
      database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({ reply_parts: ['Pode deixar que vou aprovar seu reembolso.'] }),
        sendWhatsAppText: async ({ body }) => {
          sends.push(body);
          return { messageId: 'sent-waiting-refund-guard' };
        },
      },
    });
    expect(outcome.outcome).toBe('delivered');
    expect(sends).toEqual([FITTING_FIXED_TEXTS.COMPLAINT_AGAIN]);
  });

  it('processa a mídia e abre a verificação do comprovante com Pendência aberta, sem calar a IA', async () => {
    const from = '5513997700013';
    const externalMessageId = 'wamid.worker-humano.13';
    await ingestImage(from, externalMessageId, 'Pix feito, segue o comprovante');
    const conversationId = await conversationIdForWhatsappUser(from);
    await openOpportunity(conversationId);
    const reservationId = await insertProvisionalReservation(conversationId);
    await openHumanRequest(conversationId);

    const job = await claimJobFor(conversationId);
    const media = fakeMediaAdapters();
    let decideCalls = 0;
    let sends = 0;
    const outcome = await processSalesJob({
      database,
      job,
      mediaAdapters: media.adapters,
      agenda: fakeAgenda().deps,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () => {
          decideCalls += 1;
          return validDecision({ reply_parts: ['Recebi, já vou conferir por aqui.'] });
        },
        sendWhatsAppText: async () => {
          sends += 1;
          return { messageId: 'sent-pendency-receipt' };
        },
      },
    });

    expect(outcome.outcome).toBe('delivered');
    expect(decideCalls).toBe(1);
    expect(sends).toBe(1);

    const stored = await mediaOf(conversationId);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      storage_status: 'STORED',
      processing_status: 'PROCESSED',
    });

    const verifications = await verificationsOf(conversationId);
    expect(verifications).toHaveLength(1);
    expect(verifications[0]).toMatchObject({
      status: 'PENDING_VERIFICATION',
      calendar_reservation_id: reservationId,
    });

    const control = await pool.query<{ control_state: string }>(
      `SELECT control_state FROM conversations WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId],
    );
    expect(control.rows[0]?.control_state).toBe('AI_ACTIVE');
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
    expect(returned).toEqual({ status: 'ok', controlState: 'AI_ACTIVE', replyQueued: true });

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
    expect(sends[0]).toBe('Fechado.');
    expect(sends[1]).toContain('Perfeito, reservei sexta, 27/11 às 09:30');
    expect(sends[1]).toContain('A reserva fica segura por 30 minutos');
  });

  it('mostra a condição fora da política criada pelo Handoff como assunto condição (#A3)', async () => {
    const from = '5513997700031';
    await ingest(from, 'wamid.worker-condicao.1', 'Consigo em 6x sem juros?');
    const conversationId = await conversationIdForWhatsappUser(from);
    const firstJob = await claimJobFor(conversationId);
    const firstSends: string[] = [];
    const firstOutcome = await processSalesJob({
      database,
      job: firstJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async () =>
          validDecision({
            proposed_action: 'HANDOFF',
            reply_parts: ['Consigo sim, sem problema.'],
            handoff: {
              requested: true,
              reason: 'Cliente pediu 6x; a política permite 3x.',
              reason_code: 'COMMERCIAL_POLICY_EXCEPTION',
            },
          }),
        sendWhatsAppText: async ({ body }) => {
          firstSends.push(body);
          return { messageId: `wamid.worker-condicao.${firstSends.length}` };
        },
      },
    });
    expect(firstOutcome.outcome).toBe('delivered');

    // O caminho real do Handoff grava a frase, não o código fechado.
    const pendency = await pool.query<{ kind: string; reason_code: string }>(
      `SELECT kind, reason_code FROM actionable_pendencies
       WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
      [tenantId, conversationId],
    );
    expect(pendency.rows).toEqual([
      { kind: 'HUMAN_REQUEST', reason_code: POLICY_EXCEPTION_REASON_CODE },
    ]);

    // Na próxima mensagem, o Context Pack precisa classificar a mesma linha
    // como assunto `condição`; antes o `CASE` só conhecia o código fechado e
    // caía em `atendimento`, com uma espera genérica.
    await ingest(from, 'wamid.worker-condicao.2', 'E aí, consegue?');
    const secondJob = await claimJobFor(conversationId);
    let context: ContextPack | null = null;
    const secondOutcome = await processSalesJob({
      database,
      job: secondJob,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (current) => {
          context = current;
          return validDecision({ reply_parts: ['Deixa eu confirmar com a equipe.'] });
        },
        sendWhatsAppText: async ({ body }) => {
          return { messageId: `wamid.worker-condicao.reply.${body.length}` };
        },
      },
    });

    expect(secondOutcome.outcome).toBe('delivered');
    expect(context!.open_pendencies).toEqual([expect.objectContaining({ subject: 'condição' })]);
  });
});
