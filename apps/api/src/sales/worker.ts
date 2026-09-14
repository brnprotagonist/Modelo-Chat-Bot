import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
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

class RejectedDecisionError extends Error {}

function validateDecision(input: unknown, context: ContextPack): SalesTurnDecision {
  const parsed = salesTurnDecisionSchema.safeParse(input);
  if (!parsed.success)
    throw new RejectedDecisionError('SalesTurnDecision failed schema validation');

  const unapprovedCommercialValue =
    /(?:R\$\s*\d|\b\d[\d.,]*\s*reais\b|\bdesconto\s+de\s+\d|\b\d+(?:[.,]\d+)?\s*%\s*(?:de\s+)?desconto)/i;
  const replyText = parsed.data.reply_parts.join('\n');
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
  if (parsed.data.knowledge_sources_used.some((source) => !allowedSources.has(source))) {
    throw new RejectedDecisionError(
      'AI decision cited a knowledge source outside the Context Pack',
    );
  }
  return parsed.data;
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
        quoteState: data.quoteState,
        entryFlow: data.playbook.entryFlow,
        recentMessages: data.recentMessages,
      });
      decision = validateDecision(await adapters.decide(context), context);
      if (!(await database.saveSalesDecision(job, decision))) return;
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
      await database.completeSalesReplyPart(
        job,
        sent.messageId,
        body,
        partIndex,
        partIndex === decision.reply_parts.length - 1,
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
          console.error(
            'sales worker lease renewal failed:',
            error instanceof Error ? error.message : 'unknown error',
          );
        });
      }, 30_000);
      leaseTimer.unref();
      try {
        await processJob(database, adapters, mediaAdapters, job, allowedWhatsappUserIds);
      } finally {
        clearInterval(leaseTimer);
      }
    })()
      .catch((error: unknown) => {
        console.error(
          'sales worker tick failed:',
          error instanceof Error ? error.message : 'unknown error',
        );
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
