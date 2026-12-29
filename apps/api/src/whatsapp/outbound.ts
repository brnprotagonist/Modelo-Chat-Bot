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
  | 'settleSalesJob'
>;

type QuoteSendStore = Pick<Database, 'completeQuoteSend' | 'markQuoteSendUncertain'>;
type QuoteApprovalStore = QuoteSendStore & Pick<Database, 'prepareQuoteApproval'>;
type QuoteResendStore = QuoteSendStore & Pick<Database, 'prepareQuoteSendResend'>;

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

/**
 * Classe de falha do envio. `outside_window` não é um erro da Meta a retentar:
 * é a recusa por janela de 24 horas fechada, que nenhuma retentativa resolve.
 */
export type OutboundFailure = 'retryable' | 'permanent' | 'uncertain' | 'outside_window';

export type OutboundSettlement =
  | { outcome: 'sent'; messageId: string }
  | { outcome: 'failed'; failure: 'retryable' | 'permanent'; reason: string }
  | { outcome: 'uncertain'; reason: string }
  | { outcome: 'without_send'; reason: string };

export type OutboundSendOutcome = OutboundSettlement | { outcome: 'not_reserved' };

export type OutboundFailureSettlement =
  | { outcome: 'failed'; failure: 'retryable' | 'permanent' }
  | { outcome: 'uncertain' }
  | { outcome: 'without_send' };

/**
 * Política por tipo de envio (#322).
 *
 * A resposta da IA e a mensagem humana tratam falha retryable/permanente como
 * `failed`. O Orçamento aprovado trata qualquer falha como `uncertain`: um
 * preço nunca é reenviado sozinho, mesmo quando a Meta devolve erro permanente.
 *
 * Fora da janela de 24 horas nada livre pode sair. A resposta da IA encerra o
 * turno sem Pendência: não há decisão a tomar nem geração a retentar, e repetir
 * "Devolver para a IA" viraria um loop de inferência paga e erro da Meta
 * (achado de produção de 08/12/2026).
 */
export const OUTBOUND_FAILURE_POLICY: Readonly<
  Record<OutboundSendKind, Readonly<Record<OutboundFailure, OutboundFailureSettlement>>>
> = {
  ai_reply: {
    retryable: { outcome: 'failed', failure: 'retryable' },
    permanent: { outcome: 'failed', failure: 'permanent' },
    uncertain: { outcome: 'uncertain' },
    outside_window: { outcome: 'without_send' },
  },
  human_message: {
    retryable: { outcome: 'failed', failure: 'retryable' },
    permanent: { outcome: 'failed', failure: 'permanent' },
    uncertain: { outcome: 'uncertain' },
    outside_window: { outcome: 'failed', failure: 'permanent' },
  },
  quote: {
    retryable: { outcome: 'uncertain' },
    permanent: { outcome: 'uncertain' },
    uncertain: { outcome: 'uncertain' },
    outside_window: { outcome: 'uncertain' },
  },
};

function settleFailure(
  kind: OutboundSendKind,
  failure: OutboundFailure,
  reason: string,
): OutboundSettlement {
  const settlement = OUTBOUND_FAILURE_POLICY[kind][failure];
  if (settlement.outcome === 'without_send') return { outcome: 'without_send', reason };
  return settlement.outcome === 'failed'
    ? { outcome: 'failed', failure: settlement.failure, reason }
    : { outcome: 'uncertain', reason };
}

export function classifyOutboundSend(
  kind: OutboundSendKind,
  result: WhatsAppSendResult,
): OutboundSettlement {
  if ('messageId' in result) return { outcome: 'sent', messageId: result.messageId };
  return settleFailure(
    kind,
    result.outsideWindow ? 'outside_window' : result.failure,
    result.reason,
  );
}

function failureFromError(error: unknown): { failure: OutboundFailure; reason: string } {
  if (error instanceof MetaSendError) {
    return {
      failure: error.outsideWindow ? 'outside_window' : error.outcome,
      reason: error.message,
    };
  }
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
      if (settlement.outcome === 'without_send') {
        // Nada foi enviado e nada há a decidir: o turno termina com o motivo
        // legível em `conversation_jobs.last_error`, sem abrir
        // SALES_DECISION_REJECTED e sem pedir nova inferência paga.
        await input.database.settleSalesJob(input.job, {
          outcome: 'without_send',
          reason: settlement.reason,
        });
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

/** Monta a mensagem do orçamento com o valor aprovado e o resumo do pedido. */
type QuoteBody = (quote: QuoteApprovalInput & { requestSummary?: string | null }) => string;

type PreparedQuoteSend = { version: number; phoneNumberId: string; to: string };

async function deliverPreparedQuote(input: {
  database: QuoteSendStore;
  sender: WhatsAppTextSender;
  authSubject: string;
  tenantId: string;
  requestId: string;
  correlationId: string | null;
  body: string;
  scope: ActorScope;
  prepared: PreparedQuoteSend;
}): Promise<QuoteOutboundResult> {
  const settled = await deliverOutbound({
    kind: 'quote',
    send: () =>
      input.sender({
        phoneNumberId: input.prepared.phoneNumberId,
        to: input.prepared.to,
        body: input.body,
      }),
    settle: async (settlement) => {
      if (settlement.outcome === 'sent') {
        const recorded = await input.database.completeQuoteSend(
          input.authSubject,
          input.tenantId,
          input.requestId,
          input.prepared.version,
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
          input.prepared.version,
          input.scope,
        );
        return { outcome: 'uncertain', reason: 'Quote send could not be recorded' };
      }
      await input.database.markQuoteSendUncertain(
        input.authSubject,
        input.tenantId,
        input.requestId,
        input.prepared.version,
        input.scope,
      );
    },
  });

  if (settled.outcome === 'sent') {
    return { status: 'sent', version: input.prepared.version, messageId: settled.messageId };
  }
  return { status: 'uncertain' };
}

export async function sendApprovedQuote(input: {
  database: QuoteApprovalStore;
  sender: WhatsAppTextSender;
  authSubject: string;
  tenantId: string;
  requestId: string;
  approval: QuoteApprovalInput;
  correlationId: string | null;
  bodyFor: QuoteBody;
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
  return deliverPreparedQuote({ ...input, body: input.bodyFor(prepared), prepared });
}

/**
 * Reenvio explícito do dono sobre a MESMA versão aprovada cujo envio ficou
 * incerto (`UNCERTAIN`): o banco rearma a versão para `SENDING` uma única vez
 * e este envio usa a mesma maquinaria e a mesma política do envio original.
 * Sucesso fecha a Pendência em `completeQuoteSend`; qualquer falha volta a
 * versão para `UNCERTAIN` com a mesma Pendência aberta.
 */
export async function resendApprovedQuote(input: {
  database: QuoteResendStore;
  sender: WhatsAppTextSender;
  authSubject: string;
  tenantId: string;
  requestId: string;
  correlationId: string | null;
  bodyFor: QuoteBody;
  scope: ActorScope;
}): Promise<QuoteOutboundResult> {
  const prepared = await input.database.prepareQuoteSendResend(
    input.authSubject,
    input.tenantId,
    input.requestId,
    input.correlationId,
    input.scope,
  );
  if (prepared.status !== 'ok') return { status: prepared.status };
  return deliverPreparedQuote({
    database: input.database,
    sender: input.sender,
    authSubject: input.authSubject,
    tenantId: input.tenantId,
    requestId: input.requestId,
    correlationId: input.correlationId,
    body: input.bodyFor(prepared),
    scope: input.scope,
    prepared,
  });
}
