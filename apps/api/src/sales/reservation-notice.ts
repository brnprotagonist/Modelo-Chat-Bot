import type {
  CalendarReservation,
  ClaimedSalesJob,
  SalesContextData,
  createDatabase,
} from '@pulso/database';
import {
  AGENDA_NO_FREE_SLOTS,
  agendaOfferReplyParts,
  agendaSlotLabel,
  loadSalesAgenda,
  type SalesAgendaDeps,
  type SalesAgendaLogger,
} from './agenda.js';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './contracts.js';
import { deliverSalesMessages } from './delivery.js';
import { releasedReservationOwnerState } from './post-reservation.js';
import type { SalesRound } from './round.js';

type Database = ReturnType<typeof createDatabase>;

/** Janela de atendimento do WhatsApp: 24 horas desde a última mensagem do cliente. */
export const CUSTOMER_SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
export const RESERVATION_NOTICE_SKIPPED_REASON = 'janela_fechada';

export type ReservationNoticeOutcome =
  | { handled: false }
  | { handled: true; outcome: 'delivered'; replyPartCount: number }
  | { handled: true; outcome: 'send_settled' }
  | { handled: true; outcome: 'without_send'; reason: string };

export type ReservationNoticeInput = {
  database: Database;
  agenda: SalesAgendaDeps;
  job: ClaimedSalesJob;
  adapters: SalesExternalAdapters;
  round: SalesRound;
  logger?: ReservationNoticeLogger | undefined;
  now?: (() => Date) | undefined;
};

type ReservationNoticeLogger = SalesAgendaLogger & {
  info?(input: Record<string, unknown>, message: string): void;
};

/** Texto determinístico do aviso seguido da oferta fresca do mesmo serviço. */
export function reservationExpiryNoticeReplyParts(input: {
  reservation: Pick<CalendarReservation, 'catalogItemId' | 'serviceName' | 'startsAt'>;
  agenda: ContextPack['agenda'] | null;
}): string[] {
  const first = `O prazo do Pix venceu e a reserva de ${input.reservation.serviceName} para ${agendaSlotLabel(input.reservation.startsAt)} foi cancelada.`;
  const service = input.agenda?.services.find(
    (item) => item.catalogItemId === input.reservation.catalogItemId,
  );
  const offer = service
    ? agendaOfferReplyParts(
        { ...input.agenda!, services: [service] },
        { catalogItemId: service.catalogItemId },
      )
    : [AGENDA_NO_FREE_SLOTS];
  return [first, ...offer];
}

function expiryNoticeDecision(input: {
  playbookVersion: string;
  state: ReturnType<typeof releasedReservationOwnerState>;
  replyParts: string[];
}): SalesTurnDecision {
  // A reserva não existe mais: resumo, próxima ação e Etapa são derivados
  // desse estado, não do turno em que a reserva nasceu (A6).
  const { state } = input;
  return {
    reply_parts: input.replyParts,
    intent: 'AGENDA',
    commercial_stage: 'AGENDAMENTO',
    contact_stage: state.contact_stage,
    temperature: 'MORNO',
    signals: ['a reserva provisória expirou sem Pix'],
    classification_reason:
      'Aviso determinístico de expiração da reserva provisória, sem nova inferência.',
    owner_summary: state.owner_summary,
    objection: null,
    facts_learned: [],
    media_observations: [],
    knowledge_sources_used: [`playbook:${input.playbookVersion}`],
    knowledge_status: 'SUFFICIENT',
    missing_required_fields: [],
    next_best_action: state.next_best_action,
    proposed_action: 'REPLY_ONLY',
    handoff: { requested: false, reason: null },
    memory_updates: [],
    opportunity_updates: [],
  };
}

/**
 * Atualiza o resumo do dono, a próxima ação e a Etapa antes do aviso. Roda em
 * qualquer despertar de expiração, com a janela aberta ou não: o painel não
 * pode continuar mostrando a reserva que deixou de existir (A6).
 */
async function refreshOpportunityAfterExpiry(input: {
  database: Database;
  job: ClaimedSalesJob;
  data: SalesContextData;
  state: ReturnType<typeof releasedReservationOwnerState>;
}): Promise<void> {
  const { database, job, data, state } = input;
  await database.upsertOpportunityQualification(job, {
    commercialStage: 'AGENDAMENTO',
    temperature: 'MORNO',
    signals: ['a reserva provisória expirou sem Pix'],
    classificationReason: 'Estado comercial atualizado depois da expiração da reserva provisória.',
    ownerSummary: state.owner_summary,
    nextBestAction: state.next_best_action,
    proposedAction: 'REPLY_ONLY',
    objection: null,
    factsLearned: [],
    memoryUpdates: [],
    opportunityUpdates: [],
  });
  if (state.contact_stage !== data.contact.stage) {
    await database.moveContactStageForAI(job.tenantId, data.contact.id, state.contact_stage);
  }
}

/**
 * Aviso de reserva expirada (#440). O worker é acordado pelo job de expiração
 * sem mensagem nova; este caminho responde uma vez, sem chamar a IA e sem
 * Handoff. A janela de 24 horas vem da última mensagem de entrada.
 */
export async function deliverReservationExpiryNotice(
  input: ReservationNoticeInput,
): Promise<ReservationNoticeOutcome> {
  const { database, agenda, job, adapters } = input;
  const latest = await database.getLatestReservationForConversation(
    job.tenantId,
    job.conversationId,
  );
  if (
    !latest ||
    latest.status !== 'EXPIRADA' ||
    latest.cancelReason !== 'reservation_expired' ||
    latest.paymentConfirmedAt !== null
  ) {
    return { handled: false };
  }

  const now = input.now ? input.now() : new Date();
  const lastInbound = await database.getConversationLastInbound(job.tenantId, job.conversationId);

  if (latest.customerNotifiedAt) {
    // Aviso já saiu. Sem mensagem nova depois dele, o despertar veio da
    // expiração e não há o que responder.
    if (!lastInbound || lastInbound.receivedAt.getTime() <= latest.customerNotifiedAt.getTime()) {
      return {
        handled: true,
        outcome: 'without_send',
        reason: 'Reservation expiry notice already handled',
      };
    }
    return { handled: false };
  }

  // Só o despertar da expiração responde com o aviso. Uma mensagem do cliente
  // depois da expiração é um turno da IA: o aviso não pode consumi-lo em vez
  // de responder à mensagem.
  if (
    latest.expiredAt &&
    lastInbound &&
    lastInbound.receivedAt.getTime() > latest.expiredAt.getTime()
  ) {
    return { handled: false };
  }

  // O estado comercial acompanha a reserva perdida mesmo quando o aviso não
  // pode sair: o resumo e a próxima ação não podem descrever a reserva antiga.
  const data = await input.round.data();
  const lostState = releasedReservationOwnerState({
    expired: true,
    contactStage: data.contact.stage,
  });
  await refreshOpportunityAfterExpiry({ database, job, data, state: lostState });

  const windowOpen =
    lastInbound !== null &&
    now.getTime() - lastInbound.receivedAt.getTime() <= CUSTOMER_SERVICE_WINDOW_MS;
  if (!windowOpen) {
    await database.markReservationCustomerNotice(job.tenantId, latest.id, {
      skippedReason: RESERVATION_NOTICE_SKIPPED_REASON,
    });
    input.logger?.warn(
      {
        event: 'sales_reservation_notice_skipped',
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        reservationId: latest.id,
        reason: RESERVATION_NOTICE_SKIPPED_REASON,
      },
      'reservation expiry notice skipped outside the customer service window',
    );
    return {
      handled: true,
      outcome: 'without_send',
      reason: 'Reservation expiry notice skipped: customer service window closed',
    };
  }

  let freshAgenda: ContextPack['agenda'] | null = null;
  try {
    const loaded = await loadSalesAgenda({
      deps: agenda,
      tenantId: job.tenantId,
      conversationId: job.conversationId,
      catalog: data.catalog?.entries ?? [],
      paymentPix: data.paymentPix
        ? {
            label: data.paymentPix.label,
            key_type: data.paymentPix.keyType,
            key: data.paymentPix.key,
            recipient_name: data.paymentPix.recipientName,
          }
        : null,
    });
    freshAgenda = loaded.agenda;
  } catch (error) {
    input.logger?.warn(
      {
        event: 'sales_reservation_notice_agenda_failed',
        tenantId: job.tenantId,
        conversationId: job.conversationId,
        reservationId: latest.id,
        reason: error instanceof Error ? error.message : 'unknown error',
      },
      'reservation expiry notice sent without fresh agenda slots',
    );
  }

  const parts = reservationExpiryNoticeReplyParts({
    reservation: latest,
    agenda: freshAgenda,
  });
  const decision = expiryNoticeDecision({
    playbookVersion: data.playbook.version,
    state: lostState,
    replyParts: parts,
  });
  if (!(await database.saveSalesDecision(job, decision))) {
    return { handled: true, outcome: 'send_settled' };
  }
  const delivered = await deliverSalesMessages({
    database,
    adapters,
    job,
    messages: parts.map((body) => ({ type: 'text' as const, body })),
    sentReplyParts: 0,
    to: data.contact.whatsappUserId,
  });
  if (delivered !== 'delivered') return { handled: true, outcome: 'send_settled' };

  await database.markReservationCustomerNotice(job.tenantId, latest.id, { notified: true });
  input.logger?.info?.(
    {
      event: 'sales_reservation_notice_sent',
      tenantId: job.tenantId,
      conversationId: job.conversationId,
      reservationId: latest.id,
      replyPartCount: parts.length,
    },
    'reservation expiry notice sent',
  );
  return { handled: true, outcome: 'delivered', replyPartCount: parts.length };
}
