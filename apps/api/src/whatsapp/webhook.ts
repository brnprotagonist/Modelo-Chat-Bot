import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { IncomingWhatsAppMessage } from '@pulso/database';

const messageSchema = z.object({
  from: z.string().min(1),
  id: z.string().min(1),
  timestamp: z.string().regex(/^\d+$/),
  type: z.string().min(1),
  text: z.object({ body: z.string() }).optional(),
});

const webhookSchema = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z
            .object({
              messaging_product: z.literal('whatsapp'),
              metadata: z.object({
                display_phone_number: z.string().optional(),
                phone_number_id: z.string().min(1),
              }),
              contacts: z
                .array(
                  z.object({
                    profile: z.object({ name: z.string() }).optional(),
                    wa_id: z.string().min(1),
                  }),
                )
                .optional(),
              messages: z.array(messageSchema).optional(),
            })
            .passthrough(),
        }),
      ),
    }),
  ),
});

export function validMetaSignature(
  rawBody: Buffer,
  signature: string | undefined,
  appSecret: string,
) {
  if (!signature?.startsWith('sha256=')) return false;
  const provided = Buffer.from(signature.slice(7), 'hex');
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export function parseWhatsAppWebhook(rawBody: Buffer) {
  const parsedJson: unknown = JSON.parse(rawBody.toString('utf8'));
  const payload = webhookSchema.parse(parsedJson);
  const batches = new Map<string, IncomingWhatsAppMessage[]>();

  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'messages' || !change.value.messages) continue;
      const names = new Map(
        (change.value.contacts ?? []).map((contact) => [
          contact.wa_id,
          contact.profile?.name ?? null,
        ]),
      );
      const phoneNumberId = change.value.metadata.phone_number_id;
      const messages = batches.get(phoneNumberId) ?? [];
      for (const message of change.value.messages) {
        const timestamp = Number(message.timestamp) * 1000;
        const sentAt = new Date(timestamp);
        if (!Number.isFinite(timestamp) || Number.isNaN(sentAt.getTime())) {
          throw new Error('Invalid WhatsApp message timestamp');
        }
        messages.push({
          externalMessageId: message.id,
          from: message.from,
          contactName: names.get(message.from) ?? null,
          messageType: message.type,
          textBody: message.text?.body ?? null,
          sentAt,
        });
      }
      batches.set(phoneNumberId, messages);
    }
  }

  return batches;
}
