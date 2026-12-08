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
  | 'settleSalesJob'
>;

/**
 * Desfecho da entrega: `delivered` quando todas as partes foram confirmadas;
 * `settled_elsewhere` quando o módulo de envio já gravou retry, descarte ou
 * incerteza para o job, e o worker não deve liquidar de novo.
 */
export type SalesDeliveryOutcome = 'delivered' | 'settled_elsewhere';

export async function deliverSalesMessages(input: {
  database: SalesDeliveryStore;
  adapters: SalesExternalAdapters;
  job: ClaimedSalesJob;
  messages: readonly OutboundMessage[];
  sentReplyParts: number;
  to: string;
  markEntryFlowSent?: boolean;
}): Promise<SalesDeliveryOutcome> {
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
    if (result.outcome !== 'sent') return 'settled_elsewhere';
  }
  return 'delivered';
}
