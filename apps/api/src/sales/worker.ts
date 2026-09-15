import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import { conversationStyleWarnings } from '../evals.js';
import { processPendingMediaForSalesJob, type MediaExternalAdapters } from '../media.js';
import { buildContextPack } from './context.js';
import type {
  ContextPack,
  EntryFlowDecision,
  SalesExternalAdapters,
  SalesTurnDecision,
  SessionReentryDecision,
} from './contracts.js';
import {
  entryFlowDecisionSchema,
  salesTurnDecisionSchema,
  sessionReentryDecisionSchema,
} from './contracts.js';
import { MetaSendError } from './meta.js';

type Database = ReturnType<typeof createDatabase>;

type SalesWorkerLogger = {
  info(bindings: Record<string, unknown>, message?: string): void;
  warn(bindings: Record<string, unknown>, message?: string): void;
  error(bindings: Record<string, unknown>, message?: string): void;
};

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

class RejectedDecisionError extends Error {}

class StyleRejectedDecisionError extends RejectedDecisionError {
  constructor(
    message: string,
    readonly warnings: readonly string[],
  ) {
    super(message);
  }
}

const runtimeBlockingStyleWarnings = new Set([
  'internal_jargon',
  'corporate_language',
  'cold_technical_language',
  'long_bubble',
  'long_total_reply',
  'high_customer_repetition',
]);

const blockedMemoryKey =
  /(?:cpf|rg|documento|document|senha|password|token|secret|banco|bank|conta|account|cart[aã]o|card|biometr|sa[uú]de|health|religi|pol[ií]tic|pre[cç]o|price|valor|amount|or[cç]amento|quote|desconto|discount)/i;
const blockedMemoryValue =
  /(?:R\$\s*\d|\b\d+(?:[.,]\d+)?\s*%|\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{13,19}\b|\b(?:senha|password|token|secret)\b)/i;

const MAX_PERSISTENT_MEMORY_ITEMS = 12;
const MAX_PERSISTENT_MEMORY_VALUE_CHARS = 500;
const MAX_REPLY_PART_CHARS = 160;
const MAX_REPLY_TOTAL_CHARS = 240;

function softenColdTechnicalLanguage(value: string): string {
  return value
    .replace(/\buma triagem inicial\b/gi, 'um primeiro atendimento')
    .replace(/\btriagem inicial\b/gi, 'primeiro atendimento')
    .replace(/\borienta(?:r)? o pr[oó]ximo passo\b/gi, 'continua a conversa')
    .replace(/\bencaminha(?:r)? o atendimento\b/gi, 'leva o cliente adiante')
    .replace(/\bcom o contexto do cliente\b/gi, 'com o que ele já contou')
    .replace(/\bcontexto do cliente\b/gi, 'o que ele já contou')
    .replace(/\bsem inventar diagn[oó]stico\b/gi, 'sem chutar o que é');
}

function rebalanceReplyParts(decision: SalesTurnDecision): SalesTurnDecision {
  const replyText = decision.reply_parts.join(' ').trim();
  if (
    decision.reply_parts.length > 2 ||
    replyText.length > MAX_REPLY_TOTAL_CHARS ||
    !decision.reply_parts.some((part) => part.length > MAX_REPLY_PART_CHARS)
  ) {
    return decision;
  }

  const minSplitAt = Math.max(1, replyText.length - MAX_REPLY_PART_CHARS);
  const maxSplitAt = Math.min(MAX_REPLY_PART_CHARS, replyText.length - 1);
  let splitAt = -1;
  for (const boundary of ['. ', '? ', '! ']) {
    const index = replyText.lastIndexOf(boundary, maxSplitAt - 1);
    const candidate = index >= 0 ? index + 1 : -1;
    if (candidate >= minSplitAt) splitAt = Math.max(splitAt, candidate);
  }
  if (splitAt < 0) {
    const whitespace = replyText.lastIndexOf(' ', maxSplitAt);
    if (whitespace >= minSplitAt) splitAt = whitespace;
  }
  if (splitAt < minSplitAt || splitAt > maxSplitAt) return decision;

  const first = replyText.slice(0, splitAt).trim();
  const second = replyText.slice(splitAt).trim();
  if (
    !first ||
    !second ||
    first.length > MAX_REPLY_PART_CHARS ||
    second.length > MAX_REPLY_PART_CHARS
  ) {
    return decision;
  }

  return { ...decision, reply_parts: [first, second] };
}

function sanitizePersistentMemoryUpdates(
  updates: SalesTurnDecision['memory_updates'],
): SalesTurnDecision['memory_updates'] {
  const seen = new Set<string>();
  const safe: SalesTurnDecision['memory_updates'] = [];
  for (const item of updates) {
    const trimmedKey = item.key.trim();
    const normalizedKey = trimmedKey.toLowerCase();
    const trimmedValue = item.value.trim();
    if (
      !normalizedKey ||
      !trimmedValue ||
      seen.has(normalizedKey) ||
      blockedMemoryKey.test(normalizedKey) ||
      blockedMemoryValue.test(trimmedValue)
    ) {
      continue;
    }
    seen.add(normalizedKey);
    safe.push({
      key: trimmedKey,
      value: trimmedValue.slice(0, MAX_PERSISTENT_MEMORY_VALUE_CHARS),
    });
    if (safe.length >= MAX_PERSISTENT_MEMORY_ITEMS) break;
  }
  return safe;
}

export function validateSalesDecision(input: unknown, context: ContextPack): SalesTurnDecision {
  const parsed = salesTurnDecisionSchema.safeParse(input);
  if (!parsed.success)
    throw new RejectedDecisionError('SalesTurnDecision failed schema validation');

  const decision = rebalanceReplyParts({
    ...parsed.data,
    reply_parts: parsed.data.reply_parts.map(softenColdTechnicalLanguage),
  });
  const unapprovedCommercialValue =
    /(?:R\$\s*\d|\b\d[\d.,]*\s*reais\b|\bdesconto\s+de\s+\d|\b\d+(?:[.,]\d+)?\s*%\s*(?:de\s+)?desconto)/i;
  const replyText = decision.reply_parts.join('\n');
  const internalDecisionField =
    /(?:^|\n)\s*['"]?(?:intent|commercial_stage|temperature|classification_reason|next_best_action|proposed_action|knowledge_status|reply_parts|facts_learned|memory_updates|opportunity_updates)['"]?\b/i;
  if (internalDecisionField.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to expose an internal decision field');
  }

  if (unapprovedCommercialValue.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to state an unapproved price or discount');
  }

  const unauthorizedPaymentConfirmation =
    /(?:\b(?:pagamento|pix|recebimento)\b.{0,30}\bconfirmad[oa]\b|\bconfirmad[oa]\b.{0,30}\b(?:pagamento|pix|recebimento)\b)/i;
  if (unauthorizedPaymentConfirmation.test(replyText)) {
    throw new RejectedDecisionError('AI reply attempted to confirm payment without authorization');
  }

  const allowedSources = new Set([
    `playbook:${context.playbook.version}`,
    ...context.approved_sources,
  ]);
  if (decision.knowledge_sources_used.some((source) => !allowedSources.has(source))) {
    throw new RejectedDecisionError(
      'AI decision cited a knowledge source outside the Context Pack',
    );
  }
  const handoffAction = decision.proposed_action === 'HANDOFF';
  if (handoffAction !== decision.handoff.requested) {
    throw new RejectedDecisionError('AI decision has inconsistent handoff state');
  }

  const lastCustomerMessage =
    [...context.recent_messages].reverse().find((message) => message.direction === 'INBOUND')
      ?.body ?? '';
  const styleWarnings: string[] = [
    ...conversationStyleWarnings(decision.reply_parts, lastCustomerMessage).filter((warning) =>
      runtimeBlockingStyleWarnings.has(warning),
    ),
  ];
  if (decision.reply_parts.length > 2) {
    styleWarnings.push('too_many_reply_parts');
  }
  if (handoffAction && decision.reply_parts.length !== 1) {
    styleWarnings.push('handoff_must_be_one_short_message');
  }
  if (
    handoffAction &&
    /\b(?:pode|consegue)\s+(?:assumir|atender|organizar|responder|trabalhar|entender|manter)\b/i.test(
      replyText,
    )
  ) {
    styleWarnings.push('handoff_repeated_product_pitch');
  }
  if (styleWarnings.length > 0) {
    throw new StyleRejectedDecisionError(
      `AI reply failed conversation style guardrails: ${styleWarnings.join(', ')}`,
      styleWarnings,
    );
  }

  return {
    ...decision,
    memory_updates: sanitizePersistentMemoryUpdates(decision.memory_updates),
  };
}

async function sendDeterministicDecision(
  database: Database,
  adapters: SalesExternalAdapters,
  job: ClaimedSalesJob,
  decision: EntryFlowDecision | SessionReentryDecision,
  sentReplyParts: number,
  to: string,
  markEntryFlowSent = false,
): Promise<void> {
  for (let partIndex = sentReplyParts; partIndex < decision.messages.length; partIndex += 1) {
    const message = decision.messages[partIndex]!;
    if (message.type === 'reply_buttons' && !adapters.sendWhatsAppReplyButtons) {
      await database.discardSalesGeneration(
        job,
        'WhatsApp reply-buttons sender is not configured for entry flow',
      );
      return;
    }
    if (!(await database.beginSalesSend(job))) return;
    try {
      const sent =
        message.type === 'reply_buttons'
          ? await adapters.sendWhatsAppReplyButtons!({
              phoneNumberId: job.phoneNumberId,
              to,
              body: message.body,
              buttons: message.buttons,
            })
          : await adapters.sendWhatsAppText({
              phoneNumberId: job.phoneNumberId,
              to,
              body: message.body,
            });
      const isLast = partIndex === decision.messages.length - 1;
      await database.completeSalesReplyPart(
        job,
        sent.messageId,
        message.body,
        partIndex,
        isLast,
        message.type === 'reply_buttons' ? 'interactive' : 'text',
        markEntryFlowSent && isLast,
      );
    } catch (error) {
      if (error instanceof MetaSendError) {
        if (error.outcome === 'retryable') {
          await database.retrySalesGeneration(job, error.message);
          return;
        }
        if (error.outcome === 'permanent') {
          await database.discardSalesGeneration(job, error.message);
          return;
        }
      }
      await database.markSalesSendUncertain(
        job,
        error instanceof Error
          ? error.message
          : 'Meta deterministic message send outcome is uncertain',
      );
      return;
    }
  }
}

async function processJob(
  database: Database,
  adapters: SalesExternalAdapters,
  mediaAdapters: MediaExternalAdapters | undefined,
  job: ClaimedSalesJob,
  allowedWhatsappUserIds?: ReadonlySet<string>,
  logger?: SalesWorkerLogger,
): Promise<void> {
  if (allowedWhatsappUserIds?.size) {
    try {
      const data = await database.loadSalesContextData(job);
      if (!allowedWhatsappUserIds.has(data.contact.whatsappUserId)) {
        await database.finishSalesGenerationWithoutSend(
          job,
          'Contact is outside the controlled test allowlist',
        );
        return;
      }
    } catch (error) {
      await database.retrySalesGeneration(
        job,
        error instanceof Error ? error.message : 'Controlled test allowlist check failed',
      );
      return;
    }
  }

  if (job.sendState === 'SENDING' && job.decisionGeneration === job.generation) {
    await database.markSalesSendUncertain(
      job,
      'Previous process ended after send began; automatic resend blocked to avoid duplicate WhatsApp message',
    );
    return;
  }

  try {
    const persistedDeterministic =
      job.decisionGeneration === job.generation && job.decision
        ? [
            entryFlowDecisionSchema.safeParse(job.decision),
            sessionReentryDecisionSchema.safeParse(job.decision),
          ].find((result) => result.success)
        : null;
    if (persistedDeterministic?.success) {
      const data = await database.loadSalesContextData(job);
      await sendDeterministicDecision(
        database,
        adapters,
        job,
        persistedDeterministic.data,
        job.sentReplyParts,
        data.contact.whatsappUserId,
        persistedDeterministic.data.kind === 'ENTRY_FLOW',
      );
      return;
    }
    if (job.decisionGeneration !== job.generation) {
      const data = await database.loadSalesContextData(job);
      if (data.playbook.entryFlow && !data.entryFlowSent) {
        const entryDecision = entryFlowDecisionSchema.parse({
          kind: 'ENTRY_FLOW',
          playbook_version: data.playbook.version,
          messages: data.playbook.entryFlow.messages,
        });
        if (!(await database.saveSalesDecision(job, entryDecision))) return;
        await sendDeterministicDecision(
          database,
          adapters,
          job,
          entryDecision,
          0,
          data.contact.whatsappUserId,
          true,
        );
        return;
      }
      if (data.reentryAfterIdle) {
        const reentryDecision = sessionReentryDecisionSchema.parse({
          kind: 'SESSION_REENTRY',
          messages: [
            {
              type: 'text',
              body: 'Oii! Quer continuar de onde a gente parou ou é um assunto novo?',
            },
          ],
        });
        if (!(await database.saveSalesDecision(job, reentryDecision))) return;
        await sendDeterministicDecision(
          database,
          adapters,
          job,
          reentryDecision,
          0,
          data.contact.whatsappUserId,
        );
        return;
      }
    }
  } catch (error) {
    await database.retrySalesGeneration(
      job,
      error instanceof Error ? error.message : 'Deterministic conversation decision failed',
    );
    return;
  }

  try {
    await processPendingMediaForSalesJob(database, mediaAdapters, job);
  } catch (error) {
    await database.retrySalesGeneration(
      job,
      error instanceof Error ? error.message : 'Media processing failed',
    );
    return;
  }

  try {
    await database.ensurePaymentVerificationForIncoming(job);
  } catch (error) {
    await database.retrySalesGeneration(
      job,
      error instanceof Error ? error.message : 'Payment verification creation failed',
    );
    return;
  }

  let decision: SalesTurnDecision;
  let sentReplyParts = 0;
  try {
    if (job.decisionGeneration === job.generation && job.decision) {
      const parsed = salesTurnDecisionSchema.safeParse(job.decision);
      if (!parsed.success) {
        await database.discardSalesGeneration(job, 'Persisted SalesTurnDecision is invalid');
        return;
      }
      decision = parsed.data;
      sentReplyParts = job.sentReplyParts;
    } else {
      const data = await database.loadSalesContextData(job);
      const context = buildContextPack({
        tenant: data.tenant,
        contact: data.contact,
        playbookVersion: data.playbook.version,
        playbookMarkdown: data.playbook.contentMarkdown,
        approvedSources: data.playbook.sourceRefs,
        opportunitySummary: data.opportunitySummary,
        contactMemory: data.contactMemory,
        quoteState: data.quoteState,
        entryFlow: data.playbook.entryFlow,
        recentMessages: data.recentMessages,
      });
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
        },
        'sales context built',
      );
      try {
        decision = validateSalesDecision(await adapters.decide(context), context);
      } catch (error) {
        if (!(error instanceof StyleRejectedDecisionError)) throw error;
        logger?.warn(
          {
            event: 'sales_decision_style_retry',
            ...salesLogBase(job),
            warnings: error.warnings,
          },
          'sales decision style retry',
        );
        const repairContext: ContextPack = {
          ...context,
          motor_rules: [
            ...context.motor_rules,
            `A resposta anterior foi rejeitada por estilo (${error.warnings.join(', ')}). Gere uma nova decisão. Use 1 mensagem curta, no máximo 160 caracteres. Se for HANDOFF, apenas confirme o encaminhamento e não reapresente o produto ou serviço.`,
          ],
        };
        decision = validateSalesDecision(await adapters.decide(repairContext), repairContext);
      }
      if (!(await database.saveSalesDecision(job, decision))) return;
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
        },
        'sales decision accepted',
      );
    }
    const opportunityId = await database.upsertOpportunityQualification(job, {
      commercialStage: decision.commercial_stage,
      temperature: decision.temperature,
      signals: decision.signals,
      classificationReason: decision.classification_reason,
      nextBestAction: decision.next_best_action,
      proposedAction: decision.proposed_action,
      objection: decision.objection,
      factsLearned: decision.facts_learned,
      memoryUpdates: decision.memory_updates,
      opportunityUpdates: decision.opportunity_updates,
    });
    if (!opportunityId) {
      await database.finishSalesGenerationWithoutSend(
        job,
        'Conversation became HUMAN_ACTIVE before commercial state update',
      );
      return;
    }
    const blockingKnowledgeIssue =
      decision.knowledge_status !== 'SUFFICIENT' &&
      (decision.proposed_action === 'HANDOFF' || decision.handoff.requested);
    if (blockingKnowledgeIssue) {
      await database.ensureActionablePendency({
        tenantId: job.tenantId,
        kind: 'CRITICAL_BLOCK',
        dedupeKey: `knowledge:${job.conversationId}`,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode:
          decision.knowledge_status === 'CONFLICT' ? 'KNOWLEDGE_CONFLICT' : 'KNOWLEDGE_GAP',
      });
    } else if (decision.proposed_action === 'HANDOFF' || decision.handoff.requested) {
      await database.ensureActionablePendency({
        tenantId: job.tenantId,
        kind: 'HUMAN_REQUEST',
        dedupeKey: job.conversationId,
        targetType: 'CONVERSATION',
        targetId: job.conversationId,
        conversationId: job.conversationId,
        requiredPermission: 'ASSUMIR_CHAT',
        reasonCode: decision.handoff.reason ?? 'HUMAN_REQUESTED',
      });
    }
    if (
      decision.proposed_action === 'REQUEST_QUOTE' &&
      decision.commercial_stage === 'QUOTE_READY' &&
      decision.missing_required_fields.length === 0
    ) {
      await database.ensureQuoteRequest(job, opportunityId);
    }
  } catch (error) {
    if (error instanceof RejectedDecisionError) {
      logger?.warn(
        { event: 'sales_decision_rejected', ...salesLogBase(job), reason: error.message },
        'sales decision rejected',
      );
      await database.discardSalesGeneration(job, error.message);
      return;
    }
    await database.retrySalesGeneration(
      job,
      error instanceof Error ? error.message : 'Sales decision failed',
    );
    return;
  }

  const context = await database.loadSalesContextData(job);
  for (let partIndex = sentReplyParts; partIndex < decision.reply_parts.length; partIndex += 1) {
    if (!(await database.beginSalesSend(job))) return;
    const body = decision.reply_parts[partIndex]!;
    try {
      const sent = await adapters.sendWhatsAppText({
        phoneNumberId: job.phoneNumberId,
        to: context.contact.whatsappUserId,
        body,
      });
      const isLast = partIndex === decision.reply_parts.length - 1;
      await database.completeSalesReplyPart(job, sent.messageId, body, partIndex, isLast);
      if (isLast) {
        logger?.info(
          {
            event: 'sales_message_sent',
            ...salesLogBase(job),
            replyPartCount: decision.reply_parts.length,
          },
          'sales message sent',
        );
      }
    } catch (error) {
      if (error instanceof MetaSendError) {
        if (error.outcome === 'retryable') {
          await database.retrySalesGeneration(job, error.message);
          return;
        }
        if (error.outcome === 'permanent') {
          await database.discardSalesGeneration(job, error.message);
          return;
        }
      }
      await database.markSalesSendUncertain(
        job,
        error instanceof Error ? error.message : 'Meta send outcome is uncertain',
      );
      return;
    }
  }
}

export function startSalesWorker(
  database: Database,
  adapters: SalesExternalAdapters,
  mediaAdapters?: MediaExternalAdapters,
  allowedWhatsappUserIds?: ReadonlySet<string>,
  logger?: SalesWorkerLogger,
) {
  let stopped = false;
  let activeTick: Promise<void> | null = null;

  async function tick() {
    if (activeTick || stopped) return;
    activeTick = (async () => {
      const job = await database.claimSalesJob();
      if (!job) return;

      const leaseTimer = setInterval(() => {
        void database.renewSalesLease(job).catch((error: unknown) => {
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
        await processJob(database, adapters, mediaAdapters, job, allowedWhatsappUserIds, logger);
      } finally {
        clearInterval(leaseTimer);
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

  const timer = setInterval(() => void tick(), 250);
  timer.unref();
  void tick();

  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await activeTick;
    },
  };
}
