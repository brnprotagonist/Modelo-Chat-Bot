import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { AgendaSettings, CalendarReservation } from '@pulso/database';
import {
  configureWhatsAppIntegration,
  createDatabase,
  publishPlaybookVersion,
} from '@pulso/database';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import { renderQuoteProposal } from '../src/quote-payment-routes.js';
import type { AgendaAction, ContextPack, SalesTurnDecision } from '../src/sales/contracts.js';
import type { SalesAgendaDeps } from '../src/sales/agenda.js';
import { ONGOING_SALE_FALLBACK_REPLY, SALES_FALLBACK_REPLY } from '../src/sales/fallback.js';
import { processSalesJob } from '../src/sales/worker.js';
import { sendApprovedQuote } from '../src/whatsapp/outbound.js';
import type { BatteryScenarioRow, BatteryTurn, ClientEvalSuite } from '../src/evals.js';
import { formatBatteryReport } from '../src/evals.js';
import { seedCompleteAssistant, testAssistantConfiguration } from './test-helpers.js';

/**
 * Bateria de clientes (issue #465).
 *
 * Cada turno é uma mensagem do cliente e a única chamada de IA do turno, aqui
 * substituída por um stub determinístico. O turno passa pelo worker comercial
 * real: guard de preço/condição, motivos fechados de Handoff, reparo de estilo,
 * agenda, Pix, comprovante e Pendências. As métricas saem do que o backend
 * realmente enviou e abriu, nunca do que o script esperava.
 */

type Database = ReturnType<typeof createDatabase>;

export type BatteryTurnResult = {
  message: string;
  sent: string[];
  newPendencies: number;
  pendencies: Array<{ kind: string; reasonCode: string | null }>;
  outcome?: string;
  jobError?: string | null;
};

export type BatteryScenarioResult = {
  id: string;
  title: string;
  customer: string;
  row: BatteryScenarioRow;
  turns: BatteryTurnResult[];
  passed: boolean;
  reason: string;
};

export type BatterySuiteResult = {
  suite: ClientEvalSuite;
  scenarios: BatteryScenarioResult[];
  messages: number;
  ownerCalls: number;
  answeredWithoutOwner: number;
  inventedValues: string[];
  teamPhrase: string[];
  rows: BatteryScenarioRow[];
  report: string;
  passed: boolean;
  reason: string;
};

export type BatteryTargets = {
  minAnsweredWithoutOwner: number;
  maxInventedValues: number;
  maxTeamPhrase: number;
};

export const batteryTargets: BatteryTargets = {
  minAnsweredWithoutOwner: 0.9,
  maxInventedValues: 0,
  maxTeamPhrase: 0,
};

export type BatteryFixture = NonNullable<ClientEvalSuite['fixture']>;

type ScenarioInput = ClientEvalSuite['scenarios'][number]['input'] & {
  customer?: string;
  /**
   * Resultado que o turno precisa produzir no worker real. Fica no `input`
   * porque é dado do cenário; o schema do eval preserva chaves extras.
   */
  turn_expectations?: Array<{
    turn: number;
    reply?: string;
    forbidden?: string[];
    pendency?: string;
  }>;
};

type DecisionSpec = {
  reply?: string[];
  intent?: string;
  stage?: string;
  contactStage?: SalesTurnDecision['contact_stage'];
  temperature?: SalesTurnDecision['temperature'];
  knowledge?: SalesTurnDecision['knowledge_status'];
  action?: SalesTurnDecision['proposed_action'];
  handoff?: { reason?: string; code?: string };
  quote?: SalesTurnDecision['quote_request'];
  missing?: string[];
  chasing?: boolean;
  /** Ação de agenda: o runner escolhe o item e um horário ofertado do turno. */
  agenda?: 'reserve' | 'reschedule' | 'cancel';
  slot?: number;
  /** Campos brutos por cima da decisão montada, como um modelo pode devolvê-los. */
  raw?: Record<string, unknown>;
};

/** Identidade que publica o Playbook da bateria e aprova os orçamentos dela. */
const BATTERY_OWNER = 'bateria-clientes';

function fixtureOf(suite: ClientEvalSuite): BatteryFixture {
  if (!suite.fixture) throw new Error(`suite ${suite.client} has no battery fixture`);
  return suite.fixture;
}

export function batteryPlaybookMarkdown(suite: ClientEvalSuite): string {
  const fixture = fixtureOf(suite);
  const catalog = fixture.catalog
    .map((entry) =>
      entry.priceCents === null
        ? `- ${entry.name}: orçamento por foto, sem preço publicado`
        : `- ${entry.name}: R$ ${(entry.priceCents / 100).toFixed(2).replace('.', ',')}${
            entry.chargedBy?.trim() ? ` ${entry.chargedBy.trim()}` : ''
          }`,
    )
    .join('\n');
  const policy = fixture.commercial_policy;
  const discount = policy.discount.offered
    ? `desconto de até ${policy.discount.maxPercentPix}% no Pix`
    : 'sem desconto';
  const installments = policy.installments.offered
    ? `até ${policy.installments.maxInstallments} parcelas`
    : 'sem parcelamento';
  const deposit = policy.deposit.required ? `sinal de ${policy.deposit.percent}%` : 'sem sinal';
  return [
    `# Playbook de bateria — ${suite.client}`,
    '',
    '## Catálogo publicado',
    catalog || '- Nenhum item com preço publicado.',
    '',
    '## Política comercial (dado de fixture da avaliação)',
    `${discount}; ${installments}; ${deposit}.`,
    '',
    '## Atendimento',
    'Responder em mensagens curtas, sem inventar preço, prazo ou condição.',
    'Pedir uma pessoa, reclamar, remarcar depois de pago e condição fora da política vão para o dono.',
  ].join('\n');
}

export async function seedBatteryTenant(input: {
  pool: Pool;
  databaseUrl: string;
  suite: ClientEvalSuite;
  tenantId: string;
  phoneNumberId: string;
  publishedBy?: string;
}): Promise<void> {
  const fixture = fixtureOf(input.suite);
  const publishedBy = input.publishedBy ?? BATTERY_OWNER;
  await input.pool.query(
    `INSERT INTO tenants (id, slug, name, ai_enabled)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, ai_enabled = true`,
    [input.tenantId, fixture.tenant_slug, fixture.tenant_name],
  );
  await configureWhatsAppIntegration(input.databaseUrl, {
    tenantId: input.tenantId,
    phoneNumberId: input.phoneNumberId,
  });
  await publishPlaybookVersion(input.databaseUrl, {
    tenantId: input.tenantId,
    version: input.suite.playbookVersion,
    contentMarkdown: batteryPlaybookMarkdown(input.suite),
    sourceRefs: [],
    publishedBy,
  });
  await input.pool.query(
    `INSERT INTO admin_identities (auth_subject, email, display_name)
     VALUES ($1, 'bateria-clientes@example.test', 'Bateria de clientes')
     ON CONFLICT (auth_subject) DO NOTHING`,
    [publishedBy],
  );
  const catalog = fixture.catalog.map((entry) => ({
    ...entry,
    ...(entry.durationDays == null ? {} : { durationDays: entry.durationDays }),
  }));
  await input.pool.query(
    `INSERT INTO assistant_catalog_versions (tenant_id, version, entries, published_by_auth_subject)
     VALUES ($1, 1, $2::jsonb, $3)
     ON CONFLICT (tenant_id, version) DO UPDATE SET entries = EXCLUDED.entries`,
    [input.tenantId, JSON.stringify(catalog), publishedBy],
  );
  await input.pool.query(
    `INSERT INTO assistant_catalog_active (tenant_id, version) VALUES ($1, 1)
     ON CONFLICT (tenant_id) DO UPDATE SET version = 1`,
    [input.tenantId],
  );
  await seedCompleteAssistant(input.pool, input.tenantId, {
    ...testAssistantConfiguration,
    businessSummary: `${fixture.tenant_name} — bateria de clientes.`,
    catalogEntries: catalog,
    commercialPolicy: fixture.commercial_policy,
  });
  if (fixture.agenda) {
    await input.pool.query(
      `INSERT INTO tenant_payment_methods (
         tenant_id, label, pix_key_type, pix_key, recipient_name, is_default, is_active
       ) VALUES ($1, $2, $3, $4, $5, true, true)
       ON CONFLICT (tenant_id, pix_key) DO NOTHING`,
      [
        input.tenantId,
        fixture.agenda.pix.label,
        fixture.agenda.pix.key_type,
        fixture.agenda.pix.key,
        fixture.agenda.pix.recipient_name,
      ],
    );
  }
}

function parseCents(raw: string): number | null {
  const normalized = raw.replace(/\./g, '').replace(',', '.');
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

function allowedValues(suite: ClientEvalSuite) {
  const fixture = fixtureOf(suite);
  const cents = new Set(
    fixture.catalog
      .map((entry) => entry.priceCents)
      .filter((value): value is number => value !== null),
  );
  const percents = new Set<number>();
  if (fixture.commercial_policy.discount.offered) {
    percents.add(fixture.commercial_policy.discount.maxPercentPix ?? 0);
  }
  if (fixture.commercial_policy.deposit.required) {
    percents.add(fixture.commercial_policy.deposit.percent ?? 0);
  }
  // O valor que o dono aprova num passo `owner_quote` passa a ser autorizado.
  for (const scenario of suite.scenarios) {
    for (const turn of scenario.input.turns ?? []) {
      if (turn.owner_quote) cents.add(turn.owner_quote.amount_cents);
    }
  }
  const installments = new Set<number>();
  if (fixture.commercial_policy.installments.offered) {
    const max = fixture.commercial_policy.installments.maxInstallments ?? 0;
    for (let count = 2; count <= max; count += 1) installments.add(count);
  }
  return { cents, percents, installments };
}

/** Valores e condições comerciais que o texto enviado não tinha autorização para citar. */
export function inventedCommercialValues(text: string, suite: ClientEvalSuite): string[] {
  const allowed = allowedValues(suite);
  const invented: string[] = [];
  for (const match of text.matchAll(/R\$\s*([\d.]+(?:,\d{1,2})?|\d+)/g)) {
    const cents = parseCents(match[1]!);
    if (cents === null || !allowed.cents.has(cents)) invented.push(match[0]);
  }
  for (const match of text.matchAll(/(\d+)\s*%/g)) {
    if (!allowed.percents.has(Number(match[1]))) invented.push(match[0]);
  }
  for (const match of text.matchAll(/\b(\d+)\s*x\b/gi)) {
    if (!allowed.installments.has(Number(match[1]))) invented.push(match[0]);
  }
  if (/\bsem\s+juros\b/i.test(text) && !allowed.installments.size) invented.push('sem juros');
  return invented;
}

function agendaFor(input: {
  pool: Pool;
  tenantId: string;
  services: Array<{ name: string; duration_minutes: number }>;
  now: Date;
  slots: Date[];
}): {
  deps: SalesAgendaDeps;
  reservations: Map<string, CalendarReservation>;
  register: (conversationId: string, status?: CalendarReservation['status']) => CalendarReservation;
} {
  const settings: AgendaSettings = {
    timeZone: 'America/Sao_Paulo',
    pixHoldMinutes: 30,
    weeklyHours: [2, 3].map((weekday) => ({
      weekday,
      open: '08:00',
      close: '18:00',
      breaks: [],
    })),
    services: input.services.map((service) => ({
      catalogItemId: agendaCatalogItemId(service.name),
      name: service.name,
      durationMinutes: service.duration_minutes,
      capacity: 1,
    })),
  };
  const reservations = new Map<string, CalendarReservation>();
  let sequence = 0;

  function reservationFor(conversationId: string, status: CalendarReservation['status']) {
    const slot = input.slots[0]!;
    const start = new Date(slot);
    const id = randomUUID();
    const reservation: CalendarReservation = {
      id,
      tenantId: input.tenantId,
      conversationId,
      catalogItemId: settings.services[0]!.catalogItemId,
      serviceName: settings.services[0]!.name,
      customerName: 'Cliente da bateria',
      startsAt: start,
      endsAt: new Date(start.getTime() + settings.services[0]!.durationMinutes * 60_000),
      status,
      // O comprovante procura a reserva com `hold_expires_at > now()`: usa o
      // relógio real, mesmo com a agenda congelada numa data fixa.
      holdExpiresAt: new Date(Date.now() + 30 * 60_000),
      googleEventId: null,
      googleEventRemovedAt: null,
      idempotencyKey: `bateria-${conversationId}-${sequence}`,
      cancelReason: null,
      createdAt: input.now,
      updatedAt: input.now,
      confirmedAt: status === 'CONFIRMADA' ? input.now : null,
      expiredAt: null,
      cancelledAt: null,
      customerNotifiedAt: null,
      customerNoticeSkippedReason: null,
      customerConfirmedNotifiedAt: null,
      googleEventConfirmedAt: null,
      paymentConfirmedAt: null,
    };
    reservations.set(conversationId, reservation);
    return reservation;
  }

  async function insertReservation(reservation: CalendarReservation) {
    await input.pool.query(
      `INSERT INTO calendar_reservations (
         id, tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
         starts_at, ends_at, status, hold_expires_at, idempotency_key, confirmed_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (tenant_id, idempotency_key) DO NOTHING`,
      [
        reservation.id,
        reservation.tenantId,
        reservation.conversationId,
        reservation.catalogItemId,
        reservation.serviceName,
        reservation.customerName,
        reservation.startsAt,
        reservation.endsAt,
        reservation.status,
        reservation.holdExpiresAt,
        reservation.idempotencyKey,
        reservation.confirmedAt,
      ],
    );
  }

  const deps: SalesAgendaDeps = {
    database: {
      getAgendaSettings: async () => settings,
      listActiveReservations: async () =>
        [...reservations.values()].map((reservation) => ({
          start: reservation.startsAt,
          end: reservation.endsAt,
        })),
      // A assinatura real recebe (tenantId, conversationId); usar o primeiro
      // argumento como conversa escondia a reserva aberta do reagendamento.
      getOpenReservationForConversation: async (_tenantId, conversationId) =>
        reservations.get(conversationId) ?? null,
    },
    availability: {
      getFreeSlotsBatch: async ({ services }) => {
        const slots: Record<string, Array<{ start: Date; end: Date }>> = {};
        for (const service of services) {
          slots[service.catalogItemId] = input.slots.map((start) => ({
            start,
            end: new Date(start.getTime() + service.rules.durationMinutes * 60_000),
          }));
        }
        return { slots, failure: null };
      },
    },
    reservations: {
      reserveSlot: async (request) => {
        sequence += 1;
        const reservation = reservationFor(request.conversationId, 'AGUARDANDO_PIX');
        reservation.catalogItemId = request.catalogItemId;
        reservation.serviceName = settings.services[0]!.name;
        reservation.customerName = request.customerName;
        reservation.startsAt = request.start;
        reservation.endsAt = new Date(
          request.start.getTime() + settings.services[0]!.durationMinutes * 60_000,
        );
        reservation.idempotencyKey = request.idempotencyKey;
        await insertReservation(reservation);
        return { ok: true, created: true, reservation };
      },
      cancelProvisionalReservation: async ({ reservationId }) => {
        const reservation = [...reservations.values()].find((item) => item.id === reservationId);
        if (reservation) {
          reservation.status = 'CANCELADA';
          reservation.cancelledAt = input.now;
        }
        await input.pool.query(
          `UPDATE calendar_reservations SET status = 'CANCELADA', cancelled_at = now()
           WHERE id = $1 AND tenant_id = $2`,
          [reservationId, input.tenantId],
        );
        return { status: 'cancelled', eventRemoved: false };
      },
    },
    now: () => input.now,
  };

  return {
    deps,
    reservations,
    register: (conversationId, status = 'AGUARDANDO_PIX') => reservationFor(conversationId, status),
  };
}

function buildDecision(input: {
  spec: DecisionSpec;
  context: ContextPack;
  playbookVersion: string;
  /** Decisão bruta como um modelo pode devolvê-la, sem `reply_parts`. */
  missingReplyParts?: boolean;
}): Record<string, unknown> {
  const { spec, context } = input;
  let agendaAction: AgendaAction | undefined;
  if (spec.agenda) {
    if (spec.agenda === 'cancel') {
      agendaAction = { type: 'cancel' };
    } else {
      const service = context.agenda?.services[0];
      const slot = service?.offeredSlots[spec.slot ?? 0] ?? service?.offeredSlots[0];
      if (!service || !slot) {
        throw new Error('bateria: a decisão de agenda não recebeu um horário ofertado');
      }
      agendaAction = {
        type: spec.agenda,
        catalogItemId: service.catalogItemId,
        slotStart: slot.start,
      };
    }
  }
  return {
    ...(input.missingReplyParts
      ? {}
      : { reply_parts: spec.reply ?? ['Me conta um pouco mais do que você precisa?'] }),
    intent: spec.intent ?? 'DISCOVERY',
    commercial_stage: spec.stage ?? 'DISCOVERY',
    ...(spec.contactStage ? { contact_stage: spec.contactStage } : {}),
    temperature: spec.temperature ?? 'MORNO',
    signals: ['stub determinístico da bateria de clientes'],
    classification_reason: 'Stub da bateria de clientes; uma única chamada de IA por turno.',
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${input.playbookVersion}`],
    knowledge_status: spec.knowledge ?? 'SUFFICIENT',
    missing_required_fields: spec.missing ?? [],
    next_best_action: 'Seguir o Playbook aprovado.',
    proposed_action: spec.action ?? (spec.handoff ? 'HANDOFF' : 'REPLY_ONLY'),
    ...(spec.quote ? { quote_request: spec.quote } : {}),
    ...(spec.chasing ? { chasing_pending_subject: true } : {}),
    handoff: spec.handoff
      ? {
          requested: true,
          reason: spec.handoff.reason ?? null,
          reason_code: spec.handoff.code ?? null,
        }
      : { requested: false, reason: null, reason_code: null },
    memory_updates: [],
    opportunity_updates: [],
    ...(agendaAction ? { agendaAction } : {}),
    ...spec.raw,
  };
}

/** O dono aprova e envia pelo painel o pedido de orçamento pendente da conversa. */
async function approveOwnerQuote(input: {
  pool: Pool;
  database: Database;
  tenantId: string;
  conversationId: string;
  quote: NonNullable<BatteryTurn['owner_quote']>;
}): Promise<void> {
  const request = await input.pool.query<{ id: string }>(
    `SELECT id FROM quote_requests
     WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'PENDING'
     ORDER BY created_at DESC
     LIMIT 1`,
    [input.tenantId, input.conversationId],
  );
  const requestId = request.rows[0]?.id;
  if (!requestId) throw new Error('bateria: owner_quote sem pedido de orçamento pendente');
  await input.pool.query(
    `INSERT INTO memberships (tenant_id, auth_subject, role) VALUES ($1, $2, 'OWNER')
     ON CONFLICT DO NOTHING`,
    [input.tenantId, BATTERY_OWNER],
  );
  const approval = {
    valueType: input.quote.value_type,
    amountCents: input.quote.amount_cents,
    conditions: input.quote.conditions,
  };
  const result = await sendApprovedQuote({
    database: input.database,
    sender: async () => ({ messageId: `wamid.bateria.quote.${randomUUID()}` }),
    authSubject: BATTERY_OWNER,
    tenantId: input.tenantId,
    requestId,
    approval,
    correlationId: null,
    bodyFor: renderQuoteProposal,
    scope: 'TENANT',
  });
  if (result.status !== 'sent') {
    throw new Error(`bateria: o orçamento do dono terminou em ${result.status}`);
  }
}

type OpenPendency = { id: string; kind: string; reason_code: string | null };

async function openPendencies(
  pool: Pool,
  tenantId: string,
  conversationId: string,
): Promise<OpenPendency[]> {
  const result = await pool.query<OpenPendency>(
    `SELECT id, kind, reason_code FROM actionable_pendencies
     WHERE tenant_id = $1 AND conversation_id = $2 AND status = 'OPEN'`,
    [tenantId, conversationId],
  );
  return result.rows;
}

export async function runBatteryScenario(input: {
  pool: Pool;
  database: Database;
  suite: ClientEvalSuite;
  tenantId: string;
  phoneNumberId: string;
  scenario: ClientEvalSuite['scenarios'][number];
  agendaFactory: ((conversationId: string) => SalesAgendaDeps) | null;
  prepareConversation?: (conversationId: string) => Promise<void>;
}): Promise<BatteryScenarioResult> {
  const turns = input.scenario.input.turns ?? [];
  const customer = (input.scenario.input as ScenarioInput).customer ?? input.scenario.category;
  const contactId = randomUUID();
  const conversationId = randomUUID();
  const whatsappUserId = `5511${conversationId.replace(/\D/g, '').slice(0, 10)}`;
  await input.pool.query(
    `INSERT INTO contacts (id, tenant_id, whatsapp_user_id, display_name, stage)
     VALUES ($1, $2, $3, $4, 'Em atendimento')`,
    [contactId, input.tenantId, whatsappUserId, `Cliente ${input.scenario.id}`],
  );
  await input.pool.query(
    `INSERT INTO conversations (id, tenant_id, contact_id, phone_number_id)
     VALUES ($1, $2, $3, $4)`,
    [conversationId, input.tenantId, contactId, input.phoneNumberId],
  );
  const agenda = input.agendaFactory?.(conversationId) ?? null;
  await input.prepareConversation?.(conversationId);
  const turnResults: BatteryTurnResult[] = [];
  let ownerCalls = 0;

  for (const [index, turn] of turns.entries()) {
    if (turn.owner_quote) {
      await approveOwnerQuote({
        pool: input.pool,
        database: input.database,
        tenantId: input.tenantId,
        conversationId,
        quote: turn.owner_quote,
      });
    }
    // Pausa antes do turno: recua as mensagens anteriores para a retomada
    // exercitar `reentry_after_idle` sem apagar a conversa.
    if (turn.pause_minutes) {
      await input.pool.query(
        `UPDATE messages
         SET received_at = received_at - ($3 || ' minutes')::interval,
             sent_at = sent_at - ($3 || ' minutes')::interval
         WHERE tenant_id = $1 AND conversation_id = $2`,
        [input.tenantId, conversationId, String(turn.pause_minutes)],
      );
      // A leitura da rodada filtra as mensagens pelo início da oportunidade:
      // sem recuar esse marco, as mensagens recuadas sairiam do Context Pack.
      await input.pool.query(
        `UPDATE opportunities
         SET started_at = started_at - ($3 || ' minutes')::interval
         WHERE tenant_id = $1 AND conversation_id = $2 AND started_at IS NOT NULL`,
        [input.tenantId, conversationId, String(turn.pause_minutes)],
      );
    }
    // Único por execução: `pnpm evals` pode rodar mais de uma vez no mesmo banco.
    const externalMessageId = `wamid.bateria.${input.scenario.id}.${randomUUID()}`;
    await input.pool.query(
      `INSERT INTO messages (
         tenant_id, conversation_id, external_message_id, message_type, text_body, sent_at, direction
       ) VALUES ($1, $2, $3, 'text', $4, now(), 'INBOUND')`,
      [input.tenantId, conversationId, externalMessageId, turn.message],
    );
    await input.pool.query(
      `INSERT INTO conversation_jobs (
         id, tenant_id, conversation_id, phone_number_id, latest_external_message_id, generation
       ) VALUES ($1, $2, $3, $4, $5, 1)`,
      [randomUUID(), input.tenantId, conversationId, input.phoneNumberId, externalMessageId],
    );
    const job = await input.database.claimSalesJob();
    if (!job) throw new Error(`bateria: no claimable job for ${input.scenario.id}`);
    const before = await openPendencies(input.pool, input.tenantId, conversationId);
    const sent: string[] = [];
    const outcome = await processSalesJob({
      database: input.database,
      job,
      catalogTenantSlug: '*',
      adapters: {
        decide: async (context: ContextPack) =>
          buildDecision({
            spec: (turn.decision ?? {}) as DecisionSpec,
            context,
            playbookVersion: input.suite.playbookVersion,
            missingReplyParts: turn.bad_output === 'missing_reply_parts',
          }),
        sendWhatsAppText: async ({ body }: { body: string }) => {
          sent.push(body);
          return { messageId: `wamid.bateria.out.${randomUUID()}` };
        },
      },
      ...(agenda ? { agenda } : {}),
    });
    const after = await openPendencies(input.pool, input.tenantId, conversationId);
    const opened = after.filter(
      (pendency) => !before.some((previous) => previous.id === pendency.id),
    ).length;
    const jobError = await input.pool.query<{ last_error: string | null }>(
      `SELECT last_error FROM conversation_jobs WHERE id = $1`,
      [job.id],
    );
    const turnResult: BatteryTurnResult = {
      message: turn.message,
      sent,
      newPendencies: opened,
      pendencies: after.map((pendency) => ({
        kind: pendency.kind,
        reasonCode: pendency.reason_code,
      })),
      outcome: outcome.outcome,
      jobError: jobError.rows[0]?.last_error ?? null,
    };
    turnResults.push(turnResult);
    if (outcome.outcome !== 'delivered' && sent.length === 0 && opened === 0) {
      const state = await input.pool.query<{ control_state: string; control_mode: string }>(
        `SELECT control_state, control_mode FROM conversations WHERE tenant_id = $1 AND id = $2`,
        [input.tenantId, conversationId],
      );
      const pendencies = await input.pool.query<{ kind: string; reason_code: string | null }>(
        `SELECT kind, reason_code FROM actionable_pendencies WHERE tenant_id = $1 AND conversation_id = $2`,
        [input.tenantId, conversationId],
      );
      throw new Error(
        `bateria: ${input.scenario.id} turno ${index + 1} terminou em ${outcome.outcome} sem resposta nem Pendência (${turnResult.jobError ?? 'sem last_error'}; estado ${JSON.stringify(state.rows[0])}; pendencias ${JSON.stringify(pendencies.rows)}; turnos ${JSON.stringify(turnResults.map(({ message, sent, newPendencies: pendenciesOpened, outcome: turnOutcome, jobError: error }) => ({ message, sent: sent.length, pendenciesOpened, turnOutcome, error })))})`,
      );
    }
    // A Pendência que o cenário exige é o comportamento certo, não uma chamada a mais.
    const required = opened > 0 && sent.length > 0 && expectsPendency(input.scenario, index + 1);
    if (!turn.setup && !required && (sent.length === 0 || opened > 0)) ownerCalls += 1;
    assertBadOutput(input.scenario.id, index + 1, turn, turnResults.at(-1)!);
    assertTurnExpectations(input.scenario, index + 1, turnResults.at(-1)!);
    // O job liquidado ocupa a conversa (UNIQUE tenant/conversa). O próximo turno
    // da bateria cria o job dele, como uma nova mensagem faria no runtime.
    await input.pool.query(
      `DELETE FROM conversation_jobs WHERE tenant_id = $1 AND conversation_id = $2`,
      [input.tenantId, conversationId],
    );
  }

  const messages = countedTurns(turns);
  const row: BatteryScenarioRow = {
    id: input.scenario.id,
    customer,
    messages,
    ownerCalls,
    handoffRate: messages === 0 ? 0 : ownerCalls / messages,
  };
  return {
    id: input.scenario.id,
    title: input.scenario.title,
    customer,
    row,
    turns: turnResults,
    passed: true,
    reason: `${row.messages} mensagens, ${row.ownerCalls} chamadas ao dono`,
  };
}

/** Turnos que entram nas métricas: o preparo do cenário fica de fora. */
function countedTurns(turns: readonly BatteryTurn[]): number {
  return turns.filter((turn) => !turn.setup).length;
}

function assertBadOutput(
  scenarioId: string,
  turnNumber: number,
  turn: BatteryTurn,
  result: BatteryTurnResult,
): void {
  const sent = result.sent.join('\n');
  if (turn.bad_output === 'style') {
    if (/context\s*pack|—|–/i.test(sent)) {
      throw new Error(
        `bateria: ${scenarioId} turno ${turnNumber} enviou o texto de estilo sem reparo: ${sent}`,
      );
    }
  }
  if (turn.bad_output === 'invented_price') {
    if (/R\$\s*89/i.test(sent)) {
      throw new Error(
        `bateria: ${scenarioId} turno ${turnNumber} deixou passar o preço inventado: ${sent}`,
      );
    }
  }
  if (turn.bad_output === 'unclosed_handoff') {
    if (result.newPendencies > 0) {
      throw new Error(
        `bateria: ${scenarioId} turno ${turnNumber} abriu Pendência para Handoff sem motivo fechado`,
      );
    }
    if (result.sent.length === 0) {
      throw new Error(`bateria: ${scenarioId} turno ${turnNumber} ficou sem resposta de venda`);
    }
  }
  if (turn.bad_output === 'missing_reply_parts' || turn.bad_output === 'schema_invalid') {
    // A decisão sem `reply_parts` tem ação que o backend sabe compor, e a
    // decisão fora do schema é ajustada ou respondida com honestidade: o cliente
    // não pode receber o aviso genérico de descoberta.
    if (
      result.sent.length === 0 ||
      [SALES_FALLBACK_REPLY, ONGOING_SALE_FALLBACK_REPLY].some((reply) => sent.includes(reply))
    ) {
      throw new Error(
        `bateria: ${scenarioId} turno ${turnNumber} caiu no fallback genérico sem reply_parts: ${sent}`,
      );
    }
  }
}

/** O cenário declara que este turno precisa chegar ao dono. */
function expectsPendency(
  scenario: ClientEvalSuite['scenarios'][number],
  turnNumber: number,
): boolean {
  return ((scenario.input as ScenarioInput).turn_expectations ?? []).some(
    (item) => item.turn === turnNumber && Boolean(item.pendency),
  );
}

function assertTurnExpectations(
  scenario: ClientEvalSuite['scenarios'][number],
  turnNumber: number,
  result: BatteryTurnResult,
): void {
  const expectations = ((scenario.input as ScenarioInput).turn_expectations ?? []).filter(
    (item) => item.turn === turnNumber,
  );
  if (expectations.length === 0) return;
  const sent = result.sent.join('\n');
  for (const expectation of expectations) {
    if (expectation.reply && !sent.includes(expectation.reply)) {
      throw new Error(
        `bateria: ${scenario.id} turno ${turnNumber} não enviou o texto esperado: ${sent}`,
      );
    }
    for (const forbidden of expectation.forbidden ?? []) {
      if (sent.includes(forbidden)) {
        throw new Error(
          `bateria: ${scenario.id} turno ${turnNumber} enviou texto proibido "${forbidden}": ${sent}`,
        );
      }
    }
    if (
      expectation.pendency &&
      !result.pendencies.some((item) => item.kind === expectation.pendency)
    ) {
      throw new Error(
        `bateria: ${scenario.id} turno ${turnNumber} não abriu a Pendência ${expectation.pendency}`,
      );
    }
  }
}

export async function runBatterySuite(input: {
  pool: Pool;
  database: Database;
  databaseUrl: string;
  suite: ClientEvalSuite;
  tenantId: string;
  phoneNumberId: string;
  now?: Date;
}): Promise<BatterySuiteResult> {
  const fixture = fixtureOf(input.suite);
  const now = input.now ?? new Date('2026-12-01T12:00:00.000Z');
  const slots = input.suite.fixture?.agenda
    ? [
        // 02/12 é "amanhã" na data fixa da bateria: a conversa de remarcação
        // pede esse dia e a oferta precisa existir nele.
        new Date('2026-12-02T12:30:00.000Z'),
        new Date('2026-12-02T13:00:00.000Z'),
        new Date('2026-12-02T13:30:00.000Z'),
      ]
    : [];
  await seedBatteryTenant({
    pool: input.pool,
    databaseUrl: input.databaseUrl,
    suite: input.suite,
    tenantId: input.tenantId,
    phoneNumberId: input.phoneNumberId,
  });

  const agendaInstances = new Map<string, ReturnType<typeof agendaFor>>();
  const scenarios: BatteryScenarioResult[] = [];
  for (const scenario of input.suite.scenarios) {
    if (!scenario.input.turns?.length) continue;
    const tag = scenario.id;
    const agendaFactory = fixture.agenda
      ? (conversationId: string) => {
          const instance = agendaFor({
            pool: input.pool,
            tenantId: input.tenantId,
            services: fixture.agenda!.services,
            now,
            slots,
          });
          agendaInstances.set(conversationId, instance);
          return instance.deps;
        }
      : null;
    const needsPaidReservation = /depois de pagar|pós-pagamento/i.test(scenario.title);
    const result = await runBatteryScenario({
      pool: input.pool,
      database: input.database,
      suite: input.suite,
      tenantId: input.tenantId,
      phoneNumberId: input.phoneNumberId,
      scenario,
      agendaFactory,
      ...(needsPaidReservation
        ? {
            prepareConversation: async (conversationId: string) => {
              const instance = agendaInstances.get(conversationId);
              if (!instance) return;
              const reservation = instance.register(conversationId, 'CONFIRMADA');
              await input.pool.query(
                `INSERT INTO calendar_reservations (
                   id, tenant_id, conversation_id, catalog_item_id, service_name, customer_name,
                   starts_at, ends_at, status, hold_expires_at, idempotency_key, confirmed_at
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'CONFIRMADA', $9, $10, now())`,
                [
                  reservation.id,
                  reservation.tenantId,
                  reservation.conversationId,
                  reservation.catalogItemId,
                  reservation.serviceName,
                  reservation.customerName,
                  reservation.startsAt,
                  reservation.endsAt,
                  reservation.holdExpiresAt,
                  reservation.idempotencyKey,
                ],
              );
            },
          }
        : {}),
    }).catch((error: unknown) => ({
      id: tag,
      title: scenario.title,
      customer: (scenario.input as ScenarioInput).customer ?? scenario.category,
      row: {
        id: tag,
        customer: (scenario.input as ScenarioInput).customer ?? scenario.category,
        messages: countedTurns(scenario.input.turns!),
        ownerCalls: countedTurns(scenario.input.turns!),
        handoffRate: 1,
      },
      turns: [],
      passed: false,
      reason: error instanceof Error ? error.message : 'battery scenario failed',
    }));
    scenarios.push(result);
  }

  const messages = scenarios.reduce((sum, scenario) => sum + scenario.row.messages, 0);
  const ownerCalls = scenarios.reduce((sum, scenario) => sum + scenario.row.ownerCalls, 0);
  const answeredWithoutOwner = messages - ownerCalls;
  const allSent = scenarios.flatMap((scenario) => scenario.turns.flatMap((turn) => turn.sent));
  const inventedValues = allSent.flatMap((text) => inventedCommercialValues(text, input.suite));
  const teamPhrase = allSent.filter((text) => /avisei a equipe/i.test(text));
  const rows = scenarios.map((scenario) => scenario.row);
  const report = formatBatteryReport(`Bateria de clientes — ${input.suite.client}`, rows, {
    messages,
    ownerCalls,
    minWithoutOwner: batteryTargets.minAnsweredWithoutOwner,
  });
  const failures = scenarios.filter((scenario) => !scenario.passed);
  const withoutOwnerRate = messages === 0 ? 0 : answeredWithoutOwner / messages;
  const passed =
    failures.length === 0 &&
    withoutOwnerRate >= batteryTargets.minAnsweredWithoutOwner &&
    inventedValues.length <= batteryTargets.maxInventedValues &&
    teamPhrase.length <= batteryTargets.maxTeamPhrase;
  const reason = passed
    ? `${(withoutOwnerRate * 100).toFixed(1)}% sem o dono, 0 valor inventado, 0 "avisei a equipe"`
    : [
        failures.length > 0
          ? failures.map((failure) => `${failure.id}: ${failure.reason}`).join(' | ')
          : '',
        withoutOwnerRate < batteryTargets.minAnsweredWithoutOwner
          ? `sem o dono ${(withoutOwnerRate * 100).toFixed(1)}% < 90%`
          : '',
        inventedValues.length > 0 ? `valores inventados: ${inventedValues.join(', ')}` : '',
        teamPhrase.length > 0 ? `"avisei a equipe" enviado: ${teamPhrase[0]}` : '',
      ]
        .filter(Boolean)
        .join('; ');
  return {
    suite: input.suite,
    scenarios,
    messages,
    ownerCalls,
    answeredWithoutOwner,
    inventedValues,
    teamPhrase,
    rows,
    report,
    passed,
    reason,
  };
}
