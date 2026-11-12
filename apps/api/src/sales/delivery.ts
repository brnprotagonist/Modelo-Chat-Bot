import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import type { SalesExternalAdapters } from './contracts.js';
import { sendSalesReplyPart, type OutboundMessage } from '../whatsapp/outbound.js';

type Database = ReturnType<typeof createDatabase>;
type SalesDeliveryStore = Pick<
  Database,
  | 'beginSalesSend'
  | 'completeSalesReplyPart'
  | 'discardSalesGeneration'
  | 'markSalesSendUncertain'
  | 'retrySalesGeneration'
>;

export async function deliverSalesMessages(input: {
  database: SalesDeliveryStore;
  adapters: SalesExternalAdapters;
  job: ClaimedSalesJob;
  messages: readonly OutboundMessage[];
  sentReplyParts: number;
  to: string;
  markEntryFlowSent?: boolean;
}): Promise<boolean> {
  for (let partIndex = input.sentReplyParts; partIndex < input.messages.length; partIndex += 1) {
    const result = await sendSalesReplyPart({
      database: input.database,
      adapters: input.adapters,
      job: input.job,
      message: input.messages[partIndex]!,
      partIndex,
      isLast: partIndex === input.messages.length - 1,
      to: input.to,
      markEntryFlowSent: input.markEntryFlowSent,
    });
    if (result.outcome !== 'sent') return false;
  }
  return true;
}
