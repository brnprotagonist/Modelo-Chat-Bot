import type { ClaimedSalesJob, createDatabase } from '@pulso/database';
import type { SalesExternalAdapters } from './contracts.js';
import { MetaSendError } from './meta.js';

type Database = ReturnType<typeof createDatabase>;
type SalesDeliveryStore = Pick<
  Database,
  | 'beginSalesSend'
  | 'completeSalesReplyPart'
  | 'discardSalesGeneration'
  | 'markSalesSendUncertain'
  | 'retrySalesGeneration'
>;

type DeliverableMessage =
  | { type: 'text'; body: string }
  | {
      type: 'reply_buttons';
      body: string;
      buttons: Array<{ id: string; title: string }>;
    };

export async function deliverSalesMessages(input: {
  database: SalesDeliveryStore;
  adapters: SalesExternalAdapters;
  job: ClaimedSalesJob;
  messages: readonly DeliverableMessage[];
  sentReplyParts: number;
  to: string;
  markEntryFlowSent?: boolean;
}): Promise<boolean> {
  for (let partIndex = input.sentReplyParts; partIndex < input.messages.length; partIndex += 1) {
    const message = input.messages[partIndex]!;
    if (message.type === 'reply_buttons' && !input.adapters.sendWhatsAppReplyButtons) {
      await input.database.discardSalesGeneration(
        input.job,
        'WhatsApp reply-buttons sender is not configured for entry flow',
      );
      return false;
    }
    if (!(await input.database.beginSalesSend(input.job))) return false;

    try {
      const sent =
        message.type === 'reply_buttons'
          ? await input.adapters.sendWhatsAppReplyButtons!({
              phoneNumberId: input.job.phoneNumberId,
              to: input.to,
              body: message.body,
              buttons: message.buttons,
            })
          : await input.adapters.sendWhatsAppText({
              phoneNumberId: input.job.phoneNumberId,
              to: input.to,
              body: message.body,
            });
      const isLast = partIndex === input.messages.length - 1;
      await input.database.completeSalesReplyPart(
        input.job,
        sent.messageId,
        message.body,
        partIndex,
        isLast,
        message.type === 'reply_buttons' ? 'interactive' : 'text',
        Boolean(input.markEntryFlowSent && isLast),
      );
    } catch (error) {
      if (error instanceof MetaSendError) {
        if (error.outcome === 'retryable') {
          await input.database.retrySalesGeneration(input.job, error.message);
          return false;
        }
        if (error.outcome === 'permanent') {
          await input.database.discardSalesGeneration(input.job, error.message);
          return false;
        }
      }
      await input.database.markSalesSendUncertain(
        input.job,
        error instanceof Error ? error.message : 'Meta send outcome is uncertain',
      );
      return false;
    }
  }
  return true;
}
