import { customerWantsSlot } from './slot-offer.js';
import { AiUsageLimitError, beginMeteredAiCall, runMeteredAiCall } from '../ai-usage.js';
import { AiProviderUnavailableError } from './ai-provider-error.js';
import {
  APP_REPLY_PAUSE_REASON,
  missingMandatoryAssistantQuestions,
  type ClaimedSalesJob,
  type createDatabase,
  type SalesJobSettlement,
} from '@pulso/database';
import { createIdleWorkerScheduler, untilNextRecoverySlot } from '../idle-worker-scheduler.js';
import { operationalPeriod } from '../alerts/period.js';
import { processPendingMediaForSalesJob, type MediaExternalAdapters } from '../media.js';
import type { ContextPack, SalesExternalAdapters, SalesTurnDecision } from './contracts.js';
import {
  entryFlowDecisionSchema,
  salesTurnDecisionSchema,
  sessionReentryDecisionSchema,
} from './contracts.js';
import {
  applyAgendaAction,
  agendaTemplateReplyParts,
  agendaTimeFallbackDecision,
  loadSalesAgenda,
  type SalesAgendaDeps,
} from './agenda.js';
import {
  acceptSalesDecision,
  AgendaTimeRejectedError,
  contactStageForDecision,
  handoffCustomerMessage,
  isWaitingMessageReply,
  quoteRequestSummary,
  rejectionLogFields,
  RejectedDecisionError,
} from './decision.js';
import { deliverSalesMessages } from './delivery.js';
import {
  postSaleFallbackDecision,
  receiptVerificationDecision,
  rejectedDecisionFallback,
} from './fallback.js';
import { handoffPendencyForDecision, openHandoffPendency } from './handoff.js';
import { WHATSAPP_WINDOW_CLOSED_REASON } from './meta.js';
import { heldReservationOwnerState, releasedReservationOwnerState } from './post-reservation.js';
import {
  CUSTOMER_SERVICE_WINDOW_MS,
  deliverReservationExpiryNotice,
} from './reservation-notice.js';

export { rejectedDecisionFallback } from './fallback.js';
import { catalogScopeForTenantSlug, createSalesRound } from './round.js';
import { applyStageAndCrmAfterReply } from './stage-crm.js';

type Database = ReturnType<typeof createDatabase>;

type SalesWorkerLogger = {
  info(bindings: Record<string, unknown>, message?: string): void;
  warn(bindings: Record<string, unknown>, message?: string): void;
  error(bindings: Record<string, unknown>, message?: string): void;
};

export function shouldCreateQuoteRequest(decision: SalesTurnDecision): boolean {
  // commercial_stage is descriptive model output; the structured action and completeness are stable.
  return (
    decision.proposed_action === 'REQUEST_QUOTE' && decision.missing_required_fields.length === 0
  );
}

/**
 * Qualifica a oportunidade do turno e devolve o id aberto.
 *
 * Todo turno com decisão passa por aqui antes de abrir qualquer Pendência: o
 * pedido de orçamento aponta para a oportunidade, não para a mensagem, e um
 * turno de decisão rejeitada também precisa dela para o dono receber o alerta.
 */
async function applyOpportunityQualification(
  database: Database,
  job: ClaimedSalesJob,
  decision: SalesTurnDecision,
  firstContactSince: Date | undefined,
): Promise<string | null> {
  return database.upsertOpportunityQualification(job, {
    commercialStage: decision.commercial_stage,
    ...(firstContactSince ? { scopeStartedAt: firstContactSince } : {}),
    temperature: decision.temperature,
    signals: decision.signals,
    classificationReason: decision.classification_reason,
    ownerSummary: decision.owner_summary,
    nextBestAction: decision.next_best_action,
    proposedAction: decision.proposed_action,
    objection: decision.objection,
    factsLearned: decision.facts_learned,
    memoryUpdates: decision.memory_updates,
    opportunityUpdates: decision.opportunity_updates,
  });
}

/**
 * Abre (ou mantém) o pedido de orçamento do turno na fila do dono.
 *
 * Dois caminhos viram pedido: a ação estruturada `REQUEST_QUOTE` completa e o
 * Handoff do motivo fechado `UNCATALOGUED_QUOTE`. Devolve `true` só quando o
 * pedido existe de fato; um retorno `null` não pode ser contado como aberto.
 */
async function ensureQuoteRequestForDecision(
  database: Database,
  job: ClaimedSalesJob,
  opportunityId: string,
  decision: SalesTurnDecision,
): Promise<{ opened: boolean; item: string | null }> {
  const uncataloguedQuote = !shouldCreateQuoteRequest(decision);
  if (uncataloguedQuote && decision.handoff.reason_code !== 'UNCATALOGUED_QUOTE') {
    return { opened: false, item: null };
  }
  const request = await database.ensureQuoteRequest(
    job,
    opportunityId,
    uncataloguedQuote ? 'UNCATALOGUED_QUOTE' : undefined,
    quoteRequestSummary(decision) ?? undefined,
  );
  return { opened: request !== null, item: request?.item ?? null };
}

/**
 * Motivo gravado em `conversation_jobs.last_error` quando o turno é pulado
 * porque uma pessoa controla a conversa.
 */
export const HUMAN_CONTROL_SKIP_REASON = 'Conversation is controlled by a person';

/**
 * Motivo gravado em `conversation_jobs.last_error` quando o turno é pulado
 * porque o Meu Assistente ainda tem pergunta obrigatória em aberto.
 */
export const ASSISTANT_INCOMPLETE_SKIP_REASON = 'ASSISTANT_INCOMPLETE';

function salesLogBase(job: ClaimedSalesJob) {
  return {
    entryPoint: 'sales_worker',
    correlationId: job.id,
    salesJobId: job.id,
    tenantId: job.tenantId,
    conversationId: job.conversationId,
    generation: job.generation,
  };
}

/**
 * Registra o que o cliente enviou, sem falar com ele: processa a mídia
 * pendente e abre a verificação de pagamento de um comprovante.
 *
 * É o trabalho que continua com uma pessoa no controle da conversa. Não chama
 * o modelo de vendas nem aplica ação de agenda; devolve o desfecho de falha ou
 * o id da verificação aberta (ou `null` quando o comprovante não tinha alvo).
 */
async function recordInboundEvidence(
  database: Database,
  mediaAdapters: MediaExternalAdapters | undefined,
  job: ClaimedSalesJob,
  pendingMedia?: Settled<Awaited<ReturnType<Database['listPendingMediaForSalesJob']>>>,
): Promise<
  { failure: SalesJobOutcome } | { verificationId: string | null; mediaProcessed: number }
> {
  let mediaProcessed: number;
  try {
    mediaProcessed = await processPendingMediaForSalesJob(
      database,
      mediaAdapters,
      job,
      pendingMedia ? unwrap(pendingMedia) : undefined,
    );
  } catch (error) {
    if (error instanceof AiUsageLimitError) return { failure: { outcome: 'ai_limit' } };
    return {
      failure: {
        outcome: 'retry',
        reason: error instanceof Error ? error.message : 'Media processing failed',
      },
    };
  }

  try {
    const verificationId = await database.ensurePaymentVerificationForIncoming(job);
    return { verificationId, mediaProcessed };
  } catch (error) {
    return {
      failure: {
        outcome: 'retry',
        reason: error instanceof Error ? error.message : 'Payment verification creation failed',
      },
    };
  }
}

export type SalesJobOutcome =
  | { outcome: 'delivered'; replyPartCount: number }
  | { outcome: 'send_settled' }
  | { outcome: 'superseded' }
  | SalesJobSettlement;

type SalesJobSettlementStore = Pick<Database, 'settleSalesJob'>;

type SalesJobSettlementHandlers = {
  [K in SalesJobOutcome['outcome']]: (
    database: SalesJobSettlementStore,
    job: ClaimedSalesJob,
    outcome: Extract<SalesJobOutcome, { outcome: K }>,
  ) => Promise<void>;
};

/**
 * Tabela desfecho → liquidação.
 *
 * Cada ramo do worker devolve um desfecho; este é o único lugar que decide se
 * e como o job é liquidado. `delivered` e `send_settled` já foram liquidados
 * pelo envio, e `superseded` perdeu a reivindicação dentro do banco.
 */
export const SALES_JOB_SETTLEMENTS: SalesJobSettlementHandlers = {
  delivered: async () => {},
  send_settled: async () => {},
  superseded: async () => {},
  without_send: (database, job, outcome) =>
    database.settleSalesJob(job, { outcome: 'without_send', reason: outcome.reason }),
  retry: (database, job, outcome) =>
    database.settleSalesJob(job, { outcome: 'retry', reason: outcome.reason }),
  discard: (database, job, outcome) =>
    database.settleSalesJob(job, { outcome: 'discard', reason: outcome.reason }),
  ai_limit: (database, job) => database.settleSalesJob(job, { outcome: 'ai_limit' }),
  ai_provider_budget: (database, job) =>
    database.settleSalesJob(job, { outcome: 'ai_provider_budget' }),
  send_uncertain: (database, job, outcome) =>
    database.settleSalesJob(job, { outcome: 'send_uncertain', reason: outcome.reason }),
};

/** Único ponto que liquida o job depois que o ramo devolve o desfecho. */
export async function settleSalesJob(
  database: SalesJobSettlementStore,
  job: ClaimedSalesJob,
  outcome: SalesJobOutcome,
): Promise<void> {
  const settle = SALES_JOB_SETTLEMENTS[outcome.outcome] as (
    database: SalesJobSettlementStore,
    job: ClaimedSalesJob,
    outcome: SalesJobOutcome,
  ) => Promise<void>;
  await settle(database, job, outcome);
}

export type SalesJobInput = {
  database: Database;
  adapters: SalesExternalAdapters;
  mediaAdapters?: MediaExternalAdapters | undefined;
  job: ClaimedSalesJob;
  allowedWhatsappUserIds?: ReadonlySet<string> | undefined;
  firstContactSince?: Date | undefined;
  logger?: SalesWorkerLogger | undefined;
  catalogTenantSlug?: string | undefined;
  crmEnabled?: boolean | undefined;
  /** Agenda do Google deste turno; sem ela a seção é omitida. */
  agenda?: SalesAgendaDeps | null | undefined;
  /** Avisado antes da liquidação, que solta a reserva do job. */
  onSettling?: (() => void) | undefined;
};

/**
 * Processa um job de vendas reivindicado.
 *
 * A interface é o único jeito de exercitar o worker: cada ramo devolve um
 * `SalesJobOutcome` e a liquidação acontece num único ponto antes do retorno.
 */
export async function processSalesJob(input: SalesJobInput): Promise<SalesJobOutcome> {
  const trailing: Promise<void>[] = [];
  let outcome: SalesJobOutcome;
  try {
    outcome = await runSalesJob(input, (work, event) =>
      trailing.push(
        work.then(
          () => undefined,
          (error: unknown) => logTrailingFailure(input, event, error),
        ),
      ),
    );
  } finally {
    await Promise.all(trailing);
  }
  input.onSettling?.();
  await settleSalesJob(input.database, input.job, outcome);
  return outcome;
}

/**
 * Espelha o portão da cobrança no alerta do dono (#1). Uma falha aqui nunca
 * muda o silêncio: o turno continua sem resposta e o cliente não vê erro.
 */
async function syncAiPausedAlert(
  database: SalesJobInput['database'],
  tenantId: string,
  paused: boolean,
): Promise<void> {
  // Dublês parciais de teste não expõem o alerta; a ausência não bloqueia.
  if (typeof database.syncAiPausedAlert !== 'function') return;
  await database.syncAiPausedAlert(tenantId, paused).catch(() => null);
}

type Settled<T> = Promise<{ ok: true; value: T } | { ok: false; error: unknown }>;

/**
 * Leitura começada antes de ser usada. A falha fica guardada até `unwrap`:
 * um ramo que retorna antes de ler o resultado não deixa rejeição sem dono.
 * Um erro síncrono ao começar também espera o `unwrap`, como na leitura em série.
 */
function settled<T>(start: () => Promise<T>): Settled<T> {
  let promise: Promise<T>;
  try {
    promise = start();
  } catch (error) {
    promise = Promise.reject(error);
  }
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

async function unwrap<T>(result: Settled<T>): Promise<T> {
  const outcome = await result;
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

type FinishBeforeSettling = (work: Promise<unknown>, event: string) => void;

function logTrailingFailure(input: SalesJobInput, event: string, error: unknown): void {
  const reason = error instanceof Error ? error.message : 'unknown error';
  if (input.logger) {
    input.logger.error(
      { event, ...salesLogBase(input.job), reason },
      'sales turn trailing work failed',
    );
  } else {
    console.error(`${event}:`, reason);
  }
}

async function runSalesJob(
  input: SalesJobInput,
  finishBeforeSettling: FinishBeforeSettling,
): Promise<SalesJobOutcome> {
  const {
    database,
    adapters,
    mediaAdapters,
    job,
    allowedWhatsappUserIds,
    firstContactSince,
    logger,
    catalogTenantSlug,
    crmEnabled = false,
    agenda,
  } = input;

  /** Leitura de antes da mídia, reaproveitada pelo portão do Meu Assistente. */
  let preMediaData: Awaited<ReturnType<Database['loadSalesContextData']>> | null = null;
  if (allowedWhatsappUserIds?.size) {
    try {
      // Pre-round guard: the controlled test allowlist is checked before any media
      // work, so this read stays outside the round snapshot.
      const data = await database.loadSalesContextData(job);
      preMediaData = data;
      if (!allowedWhatsappUserIds.has(data.contact.whatsappUserId)) {
        return {
          outcome: 'without_send',
          reason: 'Contact is outside the controlled test allowlist',
        };
      }
    } catch (error) {
      return {
        outcome: 'retry',
        reason: error instanceof Error ? error.message : 'Controlled test allowlist check failed',
      };
    }
  }

  if (job.sendState === 'SENDING' && job.decisionGeneration === job.generation) {
    return {
      outcome: 'send_uncertain',
      reason:
        'Previous process ended after send began; automatic resend blocked to avoid duplicate WhatsApp message',
    };
  }

  // Cada ida ao banco custa centenas de milissegundos em produção. As leituras
  // dos portões não dependem umas das outras: saem juntas e são avaliadas na
  // mesma ordem de antes, com o mesmo desfecho para cada falha.
  const gates = {
    aiEnabled: settled(() => database.tenantAiEnabled(job.tenantId)),
    subscription: settled(() => database.subscriptionAllowsAi(job.tenantId, new Date())),
    sinceAiEnabled: settled(() =>
      database.conversationHasMessageSinceAiEnabled(
        job.tenantId,
        job.conversationId,
        job.latestExternalMessageId,
      ),
    ),
    messageLimit: settled(() =>
      database.messageLimitReached(job.tenantId, operationalPeriod(new Date())),
    ),
    appReplyPaused: settled(() =>
      database.conversationAppReplyPaused(job.tenantId, job.conversationId),
    ),
    silence: settled(() => database.conversationSilence(job.tenantId, job.conversationId)),
    // Só leitura: processar a mídia continua depois dos portões.
    pendingMedia: settled(() => database.listPendingMediaForSalesJob(job)),
    // A janela de 24 horas decide antes do contexto: fora dela o turno não
    // espera a leitura pesada da rodada.
    lastInbound: settled(() =>
      database.getConversationLastInbound(job.tenantId, job.conversationId),
    ),
  };

  // Portão único da assinatura: empresa sem assinatura não é bloqueada aqui;
  // pendente responde até o fim da tolerância; pausada e cancelada silenciam.
  // Conectar o WhatsApp nunca liga a IA: al�m da assinatura, a empresa precisa
  // ter `ai_enabled` verdadeiro.
  if (!(await unwrap(gates.aiEnabled))) {
    return { outcome: 'without_send', reason: 'AI is disabled for this tenant' };
  }

  if (!(await unwrap(gates.subscription))) {
    // O dono precisa saber que a cobrança pausou a IA (#1). O alerta é da
    // empresa, não de cada mensagem, e some quando o portão libera de novo.
    // Nenhuma Pendência e nenhuma mensagem ao cliente: a pausa continua
    // silenciosa para quem está esperando (decisão de 16/11/2026).
    await syncAiPausedAlert(database, job.tenantId, true);
    return {
      outcome: 'without_send',
      reason: 'Subscription does not allow AI replies',
    };
  }
  finishBeforeSettling(syncAiPausedAlert(database, job.tenantId, false), 'ai_paused_alert_failed');

  if (!(await unwrap(gates.sinceAiEnabled))) {
    return { outcome: 'without_send', reason: 'Messages arrived before the AI was turned on' };
  }

  // Limite mensal de mensagens da conta: o alerta do mês corrente bloqueia a
  // IA até o mês virar. O worker cria o alerta ao atingir o limite configurado.
  if (await unwrap(gates.messageLimit)) {
    return {
      outcome: 'without_send',
      reason: 'Monthly message limit reached for this WhatsApp account',
    };
  }

  if (await unwrap(gates.appReplyPaused)) {
    return { outcome: 'without_send', reason: APP_REPLY_PAUSE_REASON };
  }

  // Uma pessoa no controle da conversa (HUMAN_ACTIVE) silencia a fala da IA:
  // a janela de 15 minutos depois de uma ação humana ou um Assumir conversa
  // explícito. Pendência aberta não cala mais a IA (#459): o assunto em espera
  // fica com o dono e a IA continua atendendo o resto. O modelo não é chamado,
  // nenhuma ação de agenda é aplicada e nenhuma resposta sai. O registro do que
  // o cliente enviou continua: a mídia é processada e um comprovante ainda abre
  // a verificação para o dono conferir. A rodada volta quando o controle voltar
  // para a IA.
  let silence: Awaited<ReturnType<Database['conversationSilence']>>;
  try {
    silence = await unwrap(gates.silence);
  } catch (error) {
    return {
      outcome: 'retry',
      reason: error instanceof Error ? error.message : 'Conversation control read failed',
    };
  }
  if (silence.silent) {
    logger?.info(
      {
        event: 'sales_turn_silenced_by_human',
        ...salesLogBase(job),
        reason: silence.reason,
      },
      'sales turn silenced while a person controls the conversation',
    );
    const evidence = await recordInboundEvidence(database, mediaAdapters, job, gates.pendingMedia);
    if ('failure' in evidence) return evidence.failure;
    return { outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON };
  }

  // The sales round owns the Context Pack assembly and loads the conversation data
  // once, so the decision and the delivery read the same snapshot.
  const agendaDeps = agenda ?? null;
  /**
   * Leitura de antes da mídia que ainda vale para a rodada: o turno não tinha
   * mídia e não abriu verificação de pagamento, então nada que a rodada lê mudou.
   */
  let reusableData: Awaited<ReturnType<Database['loadSalesContextData']>> | null = null;
  const round = createSalesRound(
    () => (reusableData ? Promise.resolve(reusableData) : database.loadSalesContextData(job)),
    {
      catalog: catalogScopeForTenantSlug(catalogTenantSlug),
      firstContactSince,
      ...(agendaDeps
        ? {
            loadAgenda: async (context, catalog) =>
              (
                await loadSalesAgenda({
                  deps: agendaDeps,
                  tenantId: job.tenantId,
                  conversationId: job.conversationId,
                  catalog,
                  paymentPix: context.payment.pix,
                  recentMessages: context.recent_messages,
                })
              ).agenda,
            onAgendaUnavailable: (error: unknown) =>
              logger?.warn(
                {
                  event: 'sales_agenda_failed',
                  ...salesLogBase(job),
                  reason: error instanceof Error ? error.message : 'unknown error',
                },
                'sales agenda unavailable for this turn',
              ),
          }
        : {}),
      ...(crmEnabled
        ? {
            loadCrmFields: () => database.getCrmRuntimeContext(job),
            onCrmFieldsUnavailable: () =>
              logger?.warn(
                { event: 'crm_context_unavailable' },
                'CRM fields unavailable for this turn',
              ),
          }
        : {}),
      loadOpenPendencies: () => database.openPendencies(job.tenantId, job.conversationId),
    },
  );

  /**
   * Aviso determinístico da reserva expirada. Devolve o desfecho que tomou
   * conta do turno ou `null` quando não havia aviso a dar.
   */
  const deliverExpiryNotice = async (): Promise<SalesJobOutcome | null> => {
    if (!agendaDeps) return null;
    try {
      const notice = await deliverReservationExpiryNotice({
        database,
        agenda: agendaDeps,
        job,
        adapters,
        round,
        ...(logger ? { logger } : {}),
      });
      if (!notice.handled) return null;
      if (notice.outcome === 'delivered') {
        return { outcome: 'delivered', replyPartCount: notice.replyPartCount };
      }
      if (notice.outcome === 'without_send') {
        return { outcome: 'without_send', reason: notice.reason };
      }
      return { outcome: 'send_settled' };
    } catch (error) {
      return {
        outcome: 'retry',
        reason:
          error instanceof Error ? error.message : 'Reservation expiry notice delivery failed',
      };
    }
  };

  // Janela de atendimento de 24 horas do WhatsApp: fora dela a Meta só aceita
  // template aprovado, e reativação outbound está fora do MVP (AGENTS.md). O
  // turno termina antes da inferência paga e sem bloqueio — não há decisão a
  // tomar nem resposta a enviar, e pagar a IA para receber 422 transformava
  // "Devolver para a IA" num loop de custo e erro (achado de produção de
  // 08/12/2026). A conferência vem antes do contexto: a leitura da rodada já
  // saiu junto dos portões, mas fora da janela o turno não espera por ela nem
  // pelo portão do Meu Assistente. O aviso de reserva expirada continua na
  // frente porque registra `janela_fechada` e atualiza a oportunidade mesmo sem
  // enviar (A6); o inbound também continua registrado (mídia e comprovante).
  let lastInbound: Awaited<ReturnType<Database['getConversationLastInbound']>>;
  try {
    lastInbound = await unwrap(gates.lastInbound);
  } catch (error) {
    return {
      outcome: 'retry',
      reason: error instanceof Error ? error.message : 'Customer service window read failed',
    };
  }
  if (!lastInbound || Date.now() - lastInbound.receivedAt.getTime() > CUSTOMER_SERVICE_WINDOW_MS) {
    const noticeOutcome = await deliverExpiryNotice();
    if (noticeOutcome) return noticeOutcome;
    const evidence = await recordInboundEvidence(database, mediaAdapters, job, gates.pendingMedia);
    if ('failure' in evidence) return evidence.failure;
    logger?.info(
      {
        event: 'sales_turn_outside_customer_service_window',
        ...salesLogBase(job),
        lastInboundAt: lastInbound?.receivedAt.toISOString() ?? null,
      },
      'sales turn skipped outside the 24 hour customer service window',
    );
    return { outcome: 'without_send', reason: WHATSAPP_WINDOW_CLOSED_REASON };
  }

  // Portão do Meu Assistente (decisão de 01/12/2026): a IA não liga no
  // WhatsApp enquanto qualquer pergunta obrigatória estiver em aberto. Os
  // mesmos fatos que a IA receberia (perfil publicado + configuração) decidem
  // o portão; sem perfil, todas as perguntas estão em aberto. O turno não
  // chama o modelo, não envia nada e o inbound fica registrado. A rodada volta
  // sozinha na próxima mensagem depois que o dono completa o Meu Assistente.
  // Leitura própria, fora da rodada: a mídia do turno é processada depois e a
  // rodada precisa enxergar o contexto já atualizado (o cache do round é o
  // snapshot que a decisão e a entrega leem). O portão só precisa do nome e do
  // perfil publicado, e só agora: um turno barrado antes daqui não paga a
  // leitura do contexto (achado de latência de 09/12/2026).
  let gateData: Awaited<ReturnType<Database['loadSalesContextData']>>;
  try {
    gateData = preMediaData ?? (await database.loadSalesContextData(job));
  } catch (error) {
    return {
      outcome: 'retry',
      reason: error instanceof Error ? error.message : 'Assistant gate read failed',
    };
  }
  const missingAssistantQuestions = missingMandatoryAssistantQuestions({
    companyName: gateData.tenant.name,
    assistantName: gateData.profile?.name ?? null,
    objectiveText: gateData.profile?.objective_text ?? null,
    configuration: gateData.profile?.companyConfiguration ?? null,
  });
  if (missingAssistantQuestions.length > 0) {
    logger?.info(
      {
        event: 'sales_turn_paused_incomplete_assistant',
        ...salesLogBase(job),
        missingAssistantQuestions,
      },
      'sales turn paused while Meu Assistente is incomplete',
    );
    return { outcome: 'without_send', reason: ASSISTANT_INCOMPLETE_SKIP_REASON };
  }

  // A expiração da reserva acorda a conversa sem mensagem nova. O aviso é
  // determinístico, sai uma vez e não abre Handoff nem chama a IA.
  const noticeOutcome = await deliverExpiryNotice();
  if (noticeOutcome) return noticeOutcome;

  try {
    const persistedDeterministic =
      job.decisionGeneration === job.generation && job.decision
        ? [
            entryFlowDecisionSchema.safeParse(job.decision),
            sessionReentryDecisionSchema.safeParse(job.decision),
          ].find((result) => result.success)
        : null;
    if (persistedDeterministic?.success) {
      const data = await round.data();
      const delivered = await deliverSalesMessages({
        database,
        adapters,
        job,
        messages: persistedDeterministic.data.messages,
        sentReplyParts: job.sentReplyParts,
        to: data.contact.whatsappUserId,
        markEntryFlowSent: persistedDeterministic.data.kind === 'ENTRY_FLOW',
      });
      return delivered === 'delivered'
        ? { outcome: 'delivered', replyPartCount: persistedDeterministic.data.messages.length }
        : { outcome: 'send_settled' };
    }
    if (job.decisionGeneration !== job.generation) {
      // The gate read is also from before media processing, and nothing above
      // wrote to the conversation: the entry flow may fall through to the round
      // below, which still reads the media handled by this job.
      const data = gateData;
      if (data.playbook.entryFlow && !data.entryFlowSent) {
        const entryDecision = entryFlowDecisionSchema.parse({
          kind: 'ENTRY_FLOW',
          playbook_version: data.playbook.version,
          messages: data.playbook.entryFlow.messages,
        });
        if (!(await database.saveSalesDecision(job, entryDecision))) {
          return { outcome: 'superseded' };
        }
        const delivered = await deliverSalesMessages({
          database,
          adapters,
          job,
          messages: entryDecision.messages,
          sentReplyParts: 0,
          to: data.contact.whatsappUserId,
          markEntryFlowSent: true,
        });
        return delivered === 'delivered'
          ? { outcome: 'delivered', replyPartCount: entryDecision.messages.length }
          : { outcome: 'send_settled' };
      }
    }
  } catch (error) {
    return {
      outcome: 'retry',
      reason: error instanceof Error ? error.message : 'Deterministic conversation decision failed',
    };
  }

  const evidence = await recordInboundEvidence(database, mediaAdapters, job, gates.pendingMedia);
  if ('failure' in evidence) return evidence.failure;
  if (evidence.mediaProcessed === 0 && evidence.verificationId === null) reusableData = gateData;
  /** A verificação de pagamento já nasceu no registro da mensagem. */
  const paymentVerificationOpened = evidence.verificationId !== null;

  const modelCalled = !(job.decisionGeneration === job.generation && job.decision);
  const contextRead = modelCalled ? settled(() => round.context()) : null;
  const aiCall = modelCalled
    ? beginMeteredAiCall(database, {
        tenantId: job.tenantId,
        source: 'SALES',
        model: adapters.model ?? 'unreported:sales',
      })
    : null;

  let decision: SalesTurnDecision;
  let sentReplyParts = 0;
  let context: ContextPack | null = null;
  /** Rejeição que originou o Handoff deste turno, para gravar a regra e o texto. */
  let handoffRejection: unknown;
  /** Só vira `true` quando o pedido de orçamento foi aberto ou mantido de fato. */
  let quoteRequestOpened = false;
  let stageAndCrmAfterReply: (() => Promise<void>) | null = null;
  /** Item do pedido que o fluxo do orçamento abriu ou manteve neste turno. */
  let quoteRequestItem: string | null = null;
  try {
    if (job.decisionGeneration === job.generation && job.decision) {
      const parsed = salesTurnDecisionSchema.safeParse(job.decision);
      if (!parsed.success) {
        return { outcome: 'discard', reason: 'Persisted SalesTurnDecision is invalid' };
      }
      decision = parsed.data;
      sentReplyParts = job.sentReplyParts;
    } else {
      try {
        context = await unwrap(contextRead ?? settled(() => round.context()));
      } catch (error) {
        await aiCall?.abandon();
        throw error;
      }
      logger?.info(
        {
          event: 'sales_context_built',
          ...salesLogBase(job),
          recentMessageCount: context.recent_messages.length,
          contactMemoryCount: context.contact_memory.length,
          approvedSourceCount: context.approved_sources.length,
          runtimePlaybookChars: context.playbook.runtime_content.length,
          hasOpportunitySummary: context.opportunity_summary !== null,
          quoteState: context.quote_state?.status ?? 'NONE',
          playbookChangedSinceOpportunityStarted:
            context.session.playbook_changed_since_opportunity_started,
        },
        'sales context built',
      );
      const decisionStartedAt = performance.now();
      let accepted: Awaited<ReturnType<typeof acceptSalesDecision>>;
      try {
        accepted = await acceptSalesDecision(
          (prepared) =>
            runMeteredAiCall({
              database,
              tenantId: job.tenantId,
              source: 'SALES',
              model: adapters.model ?? 'unreported:sales',
              ...(aiCall ? { begun: aiCall } : {}),
              deferRecording: (recording) =>
                finishBeforeSettling(recording, 'sales_ai_usage_record_failed'),
              run: (reportUsage) => adapters.decide(prepared, { onUsage: reportUsage }),
            }),
          context,
        );
      } catch (error) {
        // Rejeição do guard e limite de uso têm o próprio caminho e não podem
        // ser mascarados. Uma falha do modelo num turno pós-venda, porém, não
        // pode terminar em silêncio: o cliente recebe o aviso de Handoff (#13).
        // Do provedor, o orçamento esgotado bloqueia o turno na hora
        // (`AI_PROVIDER_BUDGET`, sem retry). Um 429 também não ganha outra
        // inferência paga: no pós-venda ele entrega o aviso de Handoff e nos
        // demais turnos segue o fallback determinístico da decisão rejeitada.
        const providerBudget =
          error instanceof AiProviderUnavailableError && error.kind === 'BUDGET';
        const postSale =
          error instanceof AiUsageLimitError ||
          error instanceof RejectedDecisionError ||
          providerBudget
            ? null
            : postSaleFallbackDecision(context);
        if (!postSale) throw error;
        logger?.warn(
          {
            event: 'sales_post_sale_fallback',
            ...salesLogBase(job),
            reason: error instanceof Error ? error.message : 'unknown error',
          },
          'post-sale turn answered with the deterministic handoff fallback',
        );
        accepted = { decision: postSale, styleWarnings: null };
      }
      const decisionDurationMs = Math.round(performance.now() - decisionStartedAt);
      decision = accepted.decision;
      // Comprovante sem orçamento enviado nem reserva aguardando Pix é sempre
      // conferência humana: o texto do modelo não chega ao cliente e o dono
      // recebe a Pendência de pagamento. Com um alvo do fluxo do Pix, a decisão
      // do modelo é mantida e o registro da mensagem abre a verificação.
      decision = receiptVerificationDecision(context) ?? decision;
      if (accepted.styleWarnings) {
        logger?.warn(
          {
            event: 'sales_decision_style_warning',
            ...salesLogBase(job),
            warnings: accepted.styleWarnings,
          },
          'sales decision accepted with style warning',
        );
      }
      // A ação de agenda é validada contra a oferta do backend e o texto do
      // turno vira o template determinístico antes de a decisão ser gravada.
      if (context.agenda && agendaDeps && decision.agendaAction) {
        // Uma pessoa pode assumir durante a inferência. Nenhuma ação de agenda
        // pode ser aplicada depois disso, mesmo que o modelo já tenha decidido.
        let control: Awaited<ReturnType<Database['conversationSilence']>>;
        try {
          control = await database.conversationSilence(job.tenantId, job.conversationId);
        } catch (error) {
          return {
            outcome: 'retry',
            reason: error instanceof Error ? error.message : 'Conversation control read failed',
          };
        }
        if (control.silent) {
          logger?.info(
            {
              event: 'sales_agenda_action_silenced_by_human',
              ...salesLogBase(job),
              reason: control.reason,
            },
            'sales agenda action skipped while a person controls the conversation',
          );
          return { outcome: 'without_send', reason: HUMAN_CONTROL_SKIP_REASON };
        }
        const data = await round.data();
        const agendaResult = await applyAgendaAction({
          deps: agendaDeps,
          tenantId: job.tenantId,
          conversationId: job.conversationId,
          customerName: data.contact.name,
          roundId: `${job.id}:${job.generation}`,
          agenda: context.agenda,
          action: decision.agendaAction,
        });
        if (agendaResult.kind === 'handoff') {
          // Cancelar ou remarcar depois de pago é motivo fechado: o cliente
          // recebe a mensagem fixa e o dono, a Pendência.
          decision = {
            ...decision,
            reply_parts: [handoffCustomerMessage('PAID_RESCHEDULE_OR_CANCEL')!],
            proposed_action: 'HANDOFF',
            handoff: {
              requested: true,
              reason: agendaResult.reason,
              reason_code: 'PAID_RESCHEDULE_OR_CANCEL',
            },
            agendaAction: undefined,
          };
        } else if (agendaResult.kind === 'cancelled') {
          // Sem reserva nem pagamento em jogo: o resumo, a próxima ação e a
          // Etapa acompanham o cancelamento no mesmo turno (A6). O template é
          // a única fonte de horário; a IA só pode abrir com uma fala curta (A11).
          decision = {
            ...decision,
            reply_parts: agendaTemplateReplyParts({
              template: agendaResult.replyParts,
              aiParts: decision.reply_parts,
            }),
            ...releasedReservationOwnerState({
              contactStage: decision.contact_stage ?? context.contact.stage,
            }),
          };
        } else if (agendaResult.kind === 'reserved') {
          // A reserva (ou o reagendamento) que existe agora é a única citada no
          // resumo do dono; o horário anterior não fica como se fosse ativo.
          decision = {
            ...decision,
            reply_parts: agendaTemplateReplyParts({
              template: agendaResult.replyParts,
              aiParts: decision.reply_parts,
            }),
            ...heldReservationOwnerState({
              serviceName: agendaResult.serviceName,
              label: agendaResult.label,
            }),
          };
        } else if (agendaResult.kind === 'refused') {
          decision = { ...decision, reply_parts: agendaResult.replyParts };
        }
        if (agendaResult.kind !== 'none' && agendaResult.kind !== 'handoff') {
          logger?.info(
            {
              event: 'sales_agenda_action',
              ...salesLogBase(job),
              action: decision.agendaAction?.type ?? null,
              result: agendaResult.kind,
              ...(agendaResult.kind === 'refused' ? { code: agendaResult.code } : {}),
            },
            'sales agenda action applied',
          );
        }
      }
      // A mensagem fixa de espera é reservada na mesma transação que grava a
      // decisão: só consome a janela de 30 minutos o turno que realmente vence
      // a corrida. Se um inbound mais novo superou este turno, nada é gravado e
      // a geração nova ainda pode responder (revisão R1).
      const saved = isWaitingMessageReply(decision.reply_parts)
        ? await database.saveWaitingMessageDecision(job, decision, crmEnabled)
        : (await database.saveSalesDecision(job, decision, crmEnabled))
          ? ('saved' as const)
          : ('superseded' as const);
      if (saved === 'throttled') {
        logger?.info(
          {
            event: 'sales_waiting_message_throttled',
            ...salesLogBase(job),
          },
          'waiting message suppressed inside the 30 minute window',
        );
        return { outcome: 'without_send', reason: 'Waiting message already sent recently' };
      }
      if (saved === 'superseded') {
        return { outcome: 'superseded' };
      }
      logger?.info(
        {
          event: 'sales_decision_accepted',
          ...salesLogBase(job),
          commercialStage: decision.commercial_stage,
          temperature: decision.temperature,
          knowledgeStatus: decision.knowledge_status,
          proposedAction: decision.proposed_action,
          handoffRequested: decision.handoff.requested,
          factsLearnedCount: decision.facts_learned.length,
          memoryUpdateCount: decision.memory_updates.length,
          missingRequiredFieldCount: decision.missing_required_fields.length,
          model: adapters.model ?? null,
          generationAttempts: 1,
          durationMs: decisionDurationMs,
        },
        'sales decision accepted',
      );
    }
    const opportunityId = await applyOpportunityQualification(
      database,
      job,
      decision,
      firstContactSince,
    );
    if (!opportunityId) {
      return {
        outcome: 'without_send',
        reason: 'Conversation became HUMAN_ACTIVE before commercial state update',
      };
    }
    // A Etapa é do contato e a IA a move sozinha; nenhuma Etapa muda o
    // control_state nem silencia a conversa. `Comprou` nunca é aceito aqui.
    const stage = contactStageForDecision(decision);
    stageAndCrmAfterReply = () =>
      applyStageAndCrmAfterReply({
        database,
        job,
        round,
        stage,
        crmEnabled,
        logBindings: salesLogBase(job),
        logger,
      });
    // A Pendência de Handoff é aberta depois do aviso entregue, no fim deste
    // turno: criá-la antes faria o envio ser recusado e o painel afirmar que o
    // cliente foi avisado sem nenhuma mensagem ter saído (#12).
    // O pedido de orçamento, porém, entra na fila do dono ainda antes do envio,
    // como no turno da decisão aceita: o motivo fechado não pode depender do
    // caminho que a inferência tomou.
    const quoteRequest = await ensureQuoteRequestForDecision(
      database,
      job,
      opportunityId,
      decision,
    );
    quoteRequestOpened = quoteRequest.opened;
    quoteRequestItem = quoteRequest.item;
  } catch (error) {
    if (error instanceof AiUsageLimitError) return { outcome: 'ai_limit' };
    if (error instanceof AiProviderUnavailableError && error.kind === 'BUDGET') {
      // Sem retry: a chave do provedor é da plataforma e a recusa é a mesma em
      // todas as empresas. O turno termina sem mensagem ao cliente e o dono
      // recebe a Pendência própria na hora.
      logger?.warn(
        { event: 'sales_provider_budget_exhausted', ...salesLogBase(job) },
        'sales turn stopped because the AI provider budget is exhausted',
      );
      return { outcome: 'ai_provider_budget' };
    }
    if (error instanceof AgendaTimeRejectedError && (!context || customerWantsSlot(context))) {
      if (!context) return { outcome: 'discard', reason: error.message };
      try {
        // Sem segunda inferência: o backend lista os horários que ofereceu.
        decision = agendaTimeFallbackDecision(context);
        if (!(await database.saveSalesDecision(job, decision))) {
          return { outcome: 'superseded' };
        }
        logger?.info(
          {
            event: 'sales_decision_fallback',
            ...salesLogBase(job),
            fallbackAction: 'AGENDA_OFFERED_SLOTS',
            generationAttempts: 1,
          },
          'sales decision replaced with deterministic agenda fallback',
        );
      } catch (fallbackError) {
        return {
          outcome: 'discard',
          reason: fallbackError instanceof Error ? fallbackError.message : 'Agenda fallback failed',
        };
      }
    } else if (
      error instanceof RejectedDecisionError ||
      // Um 429/limite de taxa do provedor não paga outra inferência: a mesma
      // chave atende todas as empresas e a recusa se repete. O turno segue o
      // fallback determinístico da decisão rejeitada, sem segunda chamada.
      (error instanceof AiProviderUnavailableError && error.kind === 'RATE_LIMIT')
    ) {
      logger?.warn(
        {
          event: 'sales_decision_rejected',
          ...salesLogBase(job),
          reason: error.message,
          ...rejectionLogFields(error),
        },
        'sales decision rejected',
      );
      if (!context) return { outcome: 'discard', reason: error.message };
      try {
        decision = rejectedDecisionFallback(context, error);
        handoffRejection = error;
        if (!(await database.saveSalesDecision(job, decision))) {
          return { outcome: 'superseded' };
        }
        logger?.info(
          {
            event: 'sales_decision_fallback',
            ...salesLogBase(job),
            fallbackAction: decision.proposed_action,
            generationAttempts: 1,
          },
          'sales decision replaced with deterministic fallback',
        );
      } catch (fallbackError) {
        return {
          outcome: 'discard',
          reason: fallbackError instanceof Error ? fallbackError.message : error.message,
        };
      }
      if (decision.handoff.reason_code === 'UNCATALOGUED_QUOTE') {
        // A decisão rejeitada não passa pelo bloco de qualificação do turno
        // aceito. Sem este ramo, o dono nunca receberia o pedido de orçamento e
        // o turno fecharia sem alerta (produção de 09/12/2026, Blessing).
        try {
          const opportunityId = await applyOpportunityQualification(
            database,
            job,
            decision,
            firstContactSince,
          );
          if (opportunityId) {
            const quoteRequest = await ensureQuoteRequestForDecision(
              database,
              job,
              opportunityId,
              decision,
            );
            quoteRequestOpened = quoteRequest.opened;
            quoteRequestItem = quoteRequest.item;
          }
        } catch (quoteError) {
          // O job volta para a fila: o retry parte da decisão já gravada e
          // abre o pedido antes de avisar o cliente, sem segunda inferência.
          return {
            outcome: 'retry',
            reason:
              quoteError instanceof Error ? quoteError.message : 'Quote request creation failed',
          };
        }
      }
    } else {
      return {
        outcome: 'retry',
        reason: error instanceof Error ? error.message : 'Sales decision failed',
      };
    }
  }

  // O Handoff só silencia depois que o aviso ao cliente saiu. Se o envio falhar
  // ou for recusado, a liquidação já gravou o erro (retry, incerteza ou
  // descarte) e nenhuma Pendência nasce dizendo que o cliente foi avisado.
  // O turno já abriu (ou manteve) o orçamento na fila do dono. A mesma mensagem
  // não abre também uma Pendência de pergunta (achado D de 02/12/2026).
  const handoffPendency = handoffPendencyForDecision(decision, job, handoffRejection, {
    paymentVerificationOpened,
    quoteRequestOpened,
    quoteRequestItem,
  });
  const deliveryData = await round.data();
  // Todas as partes desta geração já saíram: um retry não reenvia nada e o job
  // precisa fechar em vez de ficar preso sem `processed_generation`.
  if (sentReplyParts >= decision.reply_parts.length) {
    input.onSettling?.();
    await stageAndCrmAfterReply?.();
    return { outcome: 'without_send', reason: 'Reply already delivered for this generation' };
  }
  let delivered: Awaited<ReturnType<typeof deliverSalesMessages>>;
  try {
    delivered = await deliverSalesMessages({
      database,
      adapters,
      job,
      messages: decision.reply_parts.map((body) => ({ type: 'text' as const, body })),
      sentReplyParts,
      to: deliveryData.contact.whatsappUserId,
    });
    // A última parte liquidou o job (ou o envio já gravou retry/descarte): o
    // lease não pertence mais a este worker. Avisar antes da Etapa e do CRM
    // evita `sales_lease_lost` falso quando eles passam de 30 s.
    input.onSettling?.();
  } finally {
    await stageAndCrmAfterReply?.();
  }
  if (delivered !== 'delivered') {
    logger?.warn(
      {
        event: 'sales_handoff_notice_failed',
        ...salesLogBase(job),
        handoffPending: handoffPendency !== null,
        proposedAction: decision.proposed_action,
      },
      'sales reply was not delivered; handoff pendency was not opened',
    );
    return { outcome: 'send_settled' };
  }
  if (handoffPendency) {
    // O aviso já saiu: mesmo que a Pendência falhe, a IA não pode voltar a
    // falar depois de prometer uma pessoa. A falha fica registrada aqui e em
    // `conversation_jobs.last_error`.
    // Todo comprovante abre a mesma conferência, com o arquivo e o botão de
    // confirmar. A Pendência simples fica para a conversa sem venda aberta.
    const receiptVerificationId =
      handoffPendency.kind === 'PAYMENT_VERIFICATION'
        ? await database
            .openReceiptVerification(job, handoffPendency.reasonCode)
            .catch((error: unknown) => {
              logger?.warn(
                {
                  event: 'sales_receipt_verification_failed',
                  ...salesLogBase(job),
                  reason: error instanceof Error ? error.message : 'unknown error',
                },
                'receipt verification failed; opening the plain pendency',
              );
              return null;
            })
        : null;
    const opened = receiptVerificationId
      ? { status: 'opened' as const }
      : await openHandoffPendency(
          database,
          job,
          handoffPendency,
          deliveryData.recentMessages.map(({ direction, body, media, sentAt }) => ({
            direction,
            body: body || media?.transcript || null,
            sentAt,
          })),
        );
    if (opened.status === 'held') {
      const reason = `handoff pendency failed: ${opened.error}`;
      if (logger) {
        logger.error(
          { event: 'sales_handoff_pendency_failed', ...salesLogBase(job), reason },
          'sales handoff pendency failed; conversation kept with a person',
        );
      } else {
        console.error('sales handoff pendency failed; conversation kept with a person:', reason);
      }
    }
  }
  logger?.info(
    {
      event: 'sales_message_sent',
      ...salesLogBase(job),
      replyPartCount: decision.reply_parts.length,
    },
    'sales message sent',
  );
  return { outcome: 'delivered', replyPartCount: decision.reply_parts.length };
}

export function startSalesWorker(
  database: Database,
  adapters: SalesExternalAdapters,
  mediaAdapters?: MediaExternalAdapters,
  allowedWhatsappUserIds?: ReadonlySet<string>,
  firstContactSince?: Date,
  logger?: SalesWorkerLogger,
  onProcessed?: () => void,
  catalogTenantSlug?: string,
  crmEnabled = false,
  agenda?: SalesAgendaDeps | null,
) {
  let stopped = false;
  let activeTick: Promise<void> | null = null;
  let activeHandoffSweep: Promise<void> | null = null;

  async function sweepResolvedHandoffs() {
    if (activeHandoffSweep || stopped) return;
    activeHandoffSweep = database
      .resumeResolvedHandoffs()
      .then(() => undefined)
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : 'unknown error';
        if (logger) {
          logger.error({ event: 'handoff_resume_failed', reason }, 'handoff resume failed');
        } else {
          console.error('handoff resume failed:', reason);
        }
      })
      .finally(() => {
        activeHandoffSweep = null;
      });
    await activeHandoffSweep;
  }

  async function tick() {
    if (activeTick || stopped) return;
    activeTick = (async () => {
      const job = await database.claimSalesJob();
      if (!job) return;

      // A liquidação solta a reserva; uma renovação que volta depois dela não é perda.
      let settling = false;
      const leaseTimer = setInterval(() => {
        void database
          .renewSalesLease(job)
          .then((renewed) => {
            if (renewed || settling) return;
            if (logger) {
              logger.error(
                { event: 'sales_lease_lost', ...salesLogBase(job) },
                'sales worker lease lost',
              );
            } else {
              console.error('sales worker lease lost');
            }
          })
          .catch((error: unknown) => {
            const reason = error instanceof Error ? error.message : 'unknown error';
            if (logger) {
              logger.error(
                { event: 'sales_lease_renewal_failed', ...salesLogBase(job), reason },
                'sales worker lease renewal failed',
              );
            } else {
              console.error('sales worker lease renewal failed:', reason);
            }
          });
      }, 30_000);
      leaseTimer.unref();
      try {
        await processSalesJob({
          database,
          adapters,
          mediaAdapters,
          job,
          allowedWhatsappUserIds,
          firstContactSince,
          logger,
          catalogTenantSlug,
          crmEnabled,
          agenda,
          onSettling: () => {
            settling = true;
          },
        });
      } finally {
        settling = true;
        clearInterval(leaseTimer);
        // AI decisions can create notification pendencies without a new HTTP
        // mutation. The app scheduler is woken via the callback below.
        onProcessed?.();
      }
    })()
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : 'unknown error';
        if (logger) {
          logger.error({ event: 'sales_worker_tick_failed', reason }, 'sales worker tick failed');
        } else {
          console.error('sales worker tick failed:', reason);
        }
      })
      .finally(() => {
        activeTick = null;
      });
    await activeTick;
  }

  // The handoff sweep runs only when a conversation can return to the AI: at
  // boot, after a wake (a human action restarts the 15 minutes) and when the
  // earliest window closes. A blocked conversation waits for the shared slot.
  let handoffDueAt = 0;
  async function sweepHandoffsWhenDue() {
    if (Date.now() < handoffDueAt) return;
    await sweepResolvedHandoffs();
    const next = await database.nextHandoffResumeAt();
    handoffDueAt = Math.min(
      next ? next.getTime() + 250 : Infinity,
      Date.now() + untilNextRecoverySlot(),
    );
  }

  let warmUntil = Date.now() + 60_000;
  const scheduler = createIdleWorkerScheduler(
    async () => {
      await tick();
      await sweepHandoffsWhenDue();
      const next = await database.nextSalesWakeAt();
      const dueIn = next ? Math.max(250, next.getTime() - Date.now() + 50) : Infinity;
      const handoffIn = Math.max(250, handoffDueAt - Date.now());
      return Math.min(dueIn, handoffIn, Date.now() < warmUntil ? 250 : untilNextRecoverySlot());
    },
    (error) => {
      const reason = error instanceof Error ? error.message : 'unknown error';
      logger?.error(
        { event: 'sales_worker_schedule_failed', reason },
        'sales worker schedule failed',
      );
    },
  );
  return {
    wake(delayMs = 0) {
      warmUntil = Date.now() + 60_000;
      handoffDueAt = 0;
      scheduler.wake(delayMs);
    },
    /** A panel action may open or restart a handoff window: recompute it once. */
    refreshHandoffs() {
      handoffDueAt = 0;
      scheduler.wake();
    },
    async stop() {
      stopped = true;
      scheduler.stop();
      await Promise.all([activeTick, activeHandoffSweep]);
    },
  };
}
