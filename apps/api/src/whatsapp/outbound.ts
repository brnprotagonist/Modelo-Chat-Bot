import type { ClaimedSalesJob, QuoteApprovalInput, createDatabase } from '@pulso/database';
import type {
  SalesExternalAdapters,
  WhatsAppSendResult,
  WhatsAppTextSender,
} from '../sales/contracts.js';
import { MetaSendError } from '../sales/meta.js';

type Database = ReturnType<typeof createDatabase>;
type ActorScope = 'TENANT' | 'PLATFORM_SUPPORT';

type SalesSendStore = Pick<
  Database,
  | 'beginSalesSend'
  | 'completeSalesReplyPart'
  | 'discardSalesGeneration'
  | 'markSalesSendUncertain'
  | 'retrySalesGeneration'
>;

type HumanMessageStore = Pick<
  Database,
  | 'markHumanMessageAttemptFailed'
  | 'markHumanMessageAttemptUncertain'
  | 'prepareHumanMessage'
  | 'recordHumanMessage'
>;

type QuoteSendStore = Pick<
  Database,
  'completeQuoteSend' | 'markQuoteSendUncertain' | 'prepareQuoteApproval'
>;

type PaymentNotIdentifiedStore = Pick<
  Database,
  | 'completePaymentNotIdentified'
  | 'preparePaymentNotIdentified'
  | 'settlePaymentNotIdentifiedAttempt'
>;

export type OutboundMessage =
  | { type: 'text'; body: string }
  | {
      type: 'reply_buttons';
      body: string;
      buttons: Array<{ id: string; title: string }>;
    };

export type OutboundSendKind = 'ai_reply' | 'human_message' | 'quote';

export type OutboundFailure = 'retryable' | 'permanent' | 'uncertain';

export type OutboundSettlement =
  | { outcome: 'sent'; messageId: string }
  | { outcome: 'failed'; failure: 'retryable' | 'permanent'; reason: string }
  | { outcome: 'uncertain'; reason: string };

export type OutboundSendOutcome = OutboundSettlement | { outcome: 'not_reserved' };

export type OutboundFailureSettlement =
  { outcome: 'failed'; failure: 'retryable' | 'permanent' } | { outcome: 'uncertain' };

/**
 * Política por tipo de envio (#322).
 *
 * A resposta da IA e a mensagem humana tratam falha retryable/permanente como
 * `failed`. O Orçamento aprovado trata qualquer falha como `uncertain`: um
 * preço nunca é reenviado sozinho, mesmo quando a Meta devolve erro permanente.
 */
export const OUTBOUND_FAILURE_POLICY: Readonly<
  Record<OutboundSendKind, Readonly<Record<OutboundFailure, OutboundFailureSettlement>>>
> = {
  ai_reply: {
    retryable: { outcome: 'failed', failure: 'retryable' },
    permanent: { outcome: 'failed', failure: 'permanent' },
    uncertain: { outcome: 'uncertain' },
  },
  human_message: {
    retryable: { outcome: 'failed', failure: 'retryable' },
    permanent: { outcome: 'failed', failure: 'permanent' },
    uncertain: { outcome: 'uncertain' },
  },
  quote: {
    retryable: { outcome: 'uncertain' },
    permanent: { outcome: 'uncertain' },
    uncertain: { outcome: 'uncertain' },
  },
};

function settleFailure(
  kind: OutboundSendKind,
  failure: OutboundFailure,
  reason: string,
): OutboundSettlement {
  const settlement = OUTBOUND_FAILURE_POLICY[kind][failure];
  return settlement.outcome === 'failed'
    ? { outcome: 'failed', failure: settlement.failure, reason }
    : { outcome: 'uncertain', reason };
}

export function classifyOutboundSend(
  kind: OutboundSendKind,
  result: WhatsAppSendResult,
): OutboundSettlement {
  if ('messageId' in result) return { outcome: 'sent', messageId: result.messageId };
  return settleFailure(kind, result.failure, result.reason);
}

function failureFromError(error: unknown): { failure: OutboundFailure; reason: string } {
  if (error instanceof MetaSendError) return { failure: error.outcome, reason: error.message };
  return {
    failure: 'uncertain',
    reason: error instanceof Error ? error.message : 'WhatsApp send outcome is uncertain',
  };
}

type OutboundSendRequest = {
  kind: OutboundSendKind;
  reserve?: () => Promise<boolean>;
  send: () => Promise<WhatsAppSendResult>;
  settle: (settlement: OutboundSettlement) => Promise<OutboundSettlement | void>;
};

async function settleOutbound(
  request: OutboundSendRequest,
  settlement: OutboundSettlement,
): Promise<OutboundSendOutcome> {
  try {
    return (await request.settle(settlement)) ?? settlement;
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Outbound send settlement failed';
    const uncertain: OutboundSettlement = { outcome: 'uncertain', reason };
    try {
      return (await request.settle(uncertain)) ?? uncertain;
    } catch {
      return uncertain;
    }
  }
}

async function deliverOutbound(request: OutboundSendRequest): Promise<OutboundSendOutcome> {
  if (request.reserve && !(await request.reserve())) return { outcome: 'not_reserved' };
  let settlement: OutboundSettlement;
  try {
    settlement = classifyOutboundSend(request.kind, await request.send());
  } catch (error) {
    const { failure, reason } = failureFromError(error);
    settlement = settleFailure(request.kind, failure, reason);
  }
  return settleOutbound(request, settlement);
}

export async function sendSalesReplyPart(input: {
  database: SalesSendStore;
  adapters: SalesExternalAdapters;
  job: ClaimedSalesJob;
  message: OutboundMessage;
  partIndex: number;
  isLast: boolean;
  to: string;
  markEntryFlowSent?: boolean | undefined;
}): Promise<OutboundSendOutcome> {
  const replyButtons =
    input.message.type === 'reply_buttons' ? input.adapters.sendWhatsAppReplyButtons : undefined;
  if (input.message.type === 'reply_buttons' && !replyButtons) {
    const reason = 'WhatsApp reply-buttons sender is not configured for entry flow';
    await input.database.discardSalesGeneration(input.job, reason);
    return { outcome: 'failed', failure: 'permanent', reason };
  }

  const { message } = input;
  return deliverOutbound({
    kind: 'ai_reply',
    reserve: () => input.database.beginSalesSend(input.job),
    send: () =>
      message.type === 'reply_buttons'
        ? replyButtons!({
            phoneNumberId: input.job.phoneNumberId,
            to: input.to,
            body: message.body,
            buttons: message.buttons,
          })
        : input.adapters.sendWhatsAppText({
            phoneNumberId: input.job.phoneNumberId,
            to: input.to,
            body: message.body,
          }),
    settle: async (settlement) => {
      if (settlement.outcome === 'sent') {
        await input.database.completeSalesReplyPart(
          input.job,
          settlement.messageId,
          message.body,
          input.partIndex,
          input.isLast,
          message.type === 'reply_buttons' ? 'interactive' : 'text',
          Boolean(input.markEntryFlowSent && input.isLast),
        );
        return;
      }
      if (settlement.outcome === 'failed') {
        if (settlement.failure === 'retryable') {
          await input.database.retrySalesGeneration(input.job, settlement.reason);
        } else {
          await input.database.discardSalesGeneration(input.job, settlement.reason);
        }
        return;
      }
      await input.database.markSalesSendUncertain(input.job, settlement.reason);
    },
  });
}

export type HumanMessageOutboundResult =
  | { status: 'forbidden' | 'not_found' | 'conflict' | 'idempotency_conflict' }
  | { status: 'uncertain_attempt' }
  | { status: 'duplicate'; messageId: string }
  | { status: 'sent'; messageId: string }
  | { status: 'failed'; failure: 'retryable' | 'permanent' }
  | { status: 'uncertain' };

export async function sendHumanMessage(input: {
  database: HumanMessageStore;
  sender: WhatsAppTextSender;
  authSubject: string;
  tenantId: string;
  conversationId: string;
  idempotencyKey: string;
  body: string;
  scope: ActorScope;
  onSent?: (() => void) | undefined;
}): Promise<HumanMessageOutboundResult> {
  const prepared = await input.database.prepareHumanMessage(
    input.authSubject,
    input.tenantId,
    input.conversationId,
    input.idempotencyKey,
    input.body,
    input.scope,
  );
  if (prepared.status === 'uncertain') return { status: 'uncertain_attempt' };
  if (prepared.status === 'sent') return { status: 'duplicate', messageId: prepared.messageId };
  if (prepared.status !== 'ok') return { status: prepared.status };

  const settled = await deliverOutbound({
    kind: 'human_message',
    send: () =>
      input.sender({
        phoneNumberId: prepared.phoneNumberId,
        to: prepared.to,
        body: input.body,
      }),
    settle: async (settlement) => {
      if (settlement.outcome === 'sent') {
        try {
          await input.database.recordHumanMessage(
            input.authSubject,
            input.tenantId,
            input.conversationId,
            input.idempotencyKey,
            settlement.messageId,
            input.body,
            input.scope,
          );
        } catch (error) {
          const reason =
            error instanceof Error ? error.message : 'Human message persistence failed';
          await input.database
            .markHumanMessageAttemptUncertain(
              input.authSubject,
              input.tenantId,
              input.conversationId,
              input.idempotencyKey,
              reason,
              input.scope,
            )
            .catch(() => undefined);
          return { outcome: 'uncertain', reason };
        }
        input.onSent?.();
        return;
      }
      if (settlement.outcome === 'failed') {
        await input.database.markHumanMessageAttemptFailed(
          input.authSubject,
          input.tenantId,
          input.conversationId,
          input.idempotencyKey,
          settlement.reason,
          input.scope,
        );
        return;
      }
      await input.database
        .markHumanMessageAttemptUncertain(
          input.authSubject,
          input.tenantId,
          input.conversationId,
          input.idempotencyKey,
          settlement.reason,
          input.scope,
        )
        .catch(() => undefined);
    },
  });

  if (settled.outcome === 'sent') return { status: 'sent', messageId: settled.messageId };
  if (settled.outcome === 'failed') {
    return { status: 'failed', failure: settled.failure };
  }
  return { status: 'uncertain' };
}

export type PaymentNotIdentifiedOutboundResult =
  | { status: 'forbidden' | 'not_found' | 'conflict' | 'busy' }
  | { status: 'sent'; messageId: string; idempotent: boolean }
  | { status: 'failed'; failure: 'retryable' | 'permanent' }
  | { status: 'uncertain' };

/**
 * Envia o texto único de "Pagamento não identificado". O banco reserva o envio
 * antes da Meta, então um clique duplo não manda a mensagem duas vezes.
 */
export async function sendPaymentNotIdentified(input: {
  database: PaymentNotIdentifiedStore;
  sender: WhatsAppTextSender;
  authSubject: string;
  tenantId: string;
  verificationId: string;
  reason: string;
  message: string;
  correlationId: string | null;
  scope: ActorScope;
}): Promise<PaymentNotIdentifiedOutboundResult> {
  const prepared = await input.database.preparePaymentNotIdentified(
    input.authSubject,
    input.tenantId,
    input.verificationId,
    input.reason,
    input.message,
    input.scope,
  );
  if (prepared.status !== 'ok') return { status: prepared.status };

  const settled = await deliverOutbound({
    kind: 'human_message',
    send: () =>
      input.sender({
        phoneNumberId: prepared.phoneNumberId,
        to: prepared.to,
        body: input.message,
      }),
    settle: async (settlement) => {
      if (settlement.outcome === 'sent') {
        const recorded = await input.database
          .completePaymentNotIdentified(
            input.authSubject,
            input.tenantId,
            input.verificationId,
            settlement.messageId,
            input.message,
            input.correlationId,
            input.scope,
          )
          .catch((error: unknown) => ({
            status: 'conflict' as const,
            reason: error instanceof Error ? error.message : 'payment refusal was not recorded',
          }));
        if (recorded.status === 'ok') return;
        await input.database
          .settlePaymentNotIdentifiedAttempt(
            input.authSubject,
            input.tenantId,
            input.verificationId,
            'UNCERTAIN',
            'reason' in recorded ? recorded.reason : 'payment refusal was not recorded',
            input.scope,
          )
          .catch(() => undefined);
        return { outcome: 'uncertain', reason: 'Payment refusal could not be recorded' };
      }
      await input.database
        .settlePaymentNotIdentifiedAttempt(
          input.authSubject,
          input.tenantId,
          input.verificationId,
          settlement.outcome === 'failed' ? 'FAILED' : 'UNCERTAIN',
          settlement.reason,
          input.scope,
        )
        .catch(() => undefined);
    },
  });

  if (settled.outcome === 'sent') {
    return { status: 'sent', messageId: settled.messageId, idempotent: false };
  }
  if (settled.outcome === 'failed') return { status: 'failed', failure: settled.failure };
  return { status: 'uncertain' };
}

export type QuoteOutboundResult =
  | { status: 'forbidden' | 'not_found' | 'stale' | 'conflict' }
  | { status: 'sent'; version: number; messageId: string }
  | { status: 'uncertain' };

export async function sendApprovedQuote(input: {
  database: QuoteSendStore;
  sender: WhatsAppTextSender;
  authSubject: string;
  tenantId: string;
  requestId: string;
  approval: QuoteApprovalInput;
  correlationId: string | null;
  body: string;
  scope: ActorScope;
}): Promise<QuoteOutboundResult> {
  const prepared = await input.database.prepareQuoteApproval(
    input.authSubject,
    input.tenantId,
    input.requestId,
    input.approval,
    input.correlationId,
    input.scope,
  );
  if (prepared.status !== 'ok') return { status: prepared.status };

  const settled = await deliverOutbound({
    kind: 'quote',
    send: () =>
      input.sender({
        phoneNumberId: prepared.phoneNumberId,
        to: prepared.to,
        body: input.body,
      }),
    settle: async (settlement) => {
      if (settlement.outcome === 'sent') {
        const recorded = await input.database.completeQuoteSend(
          input.authSubject,
          input.tenantId,
          input.requestId,
          prepared.version,
          settlement.messageId,
          input.body,
          input.correlationId,
          input.scope,
        );
        if (recorded) return;
        await input.database.markQuoteSendUncertain(
          input.authSubject,
          input.tenantId,
          input.requestId,
          prepared.version,
          input.scope,
        );
        return { outcome: 'uncertain', reason: 'Quote send could not be recorded' };
      }
      await input.database.markQuoteSendUncertain(
        input.authSubject,
        input.tenantId,
        input.requestId,
        prepared.version,
        input.scope,
      );
    },
  });

  if (settled.outcome === 'sent') {
    return { status: 'sent', version: prepared.version, messageId: settled.messageId };
  }
  return { status: 'uncertain' };
}
