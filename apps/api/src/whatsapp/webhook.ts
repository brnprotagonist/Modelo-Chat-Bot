import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { IncomingWhatsAppMessage } from '@pulso/database';

const mediaSchema = z.object({
  id: z.string().min(1),
  mime_type: z.string().min(1).optional(),
  sha256: z.string().min(1).optional(),
  caption: z.string().optional(),
  filename: z.string().optional(),
  voice: z.boolean().optional(),
});

const messageSchema = z.object({
  from: z.string().min(1),
  id: z.string().min(1),
  timestamp: z.string().regex(/^\d+$/),
  type: z.string().min(1),
  text: z.object({ body: z.string() }).optional(),
  image: mediaSchema.optional(),
  audio: mediaSchema.optional(),
  document: mediaSchema.optional(),
  interactive: z
    .object({
      type: z.string().min(1),
      button_reply: z
        .object({
          id: z.string().min(1),
          title: z.string().min(1),
        })
        .optional(),
    })
    .passthrough()
    .optional(),
});

const statusSchema = z
  .object({
    id: z.string().min(1),
    status: z.string().min(1),
    timestamp: z.string().regex(/^\d+$/),
    errors: z
      .array(
        z
          .object({
            code: z.number().int(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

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
              statuses: z.array(statusSchema).optional(),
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
        const incomingMedia =
          message.type === 'image' && message.image
            ? { kind: 'IMAGE' as const, value: message.image }
            : message.type === 'audio' && message.audio
              ? { kind: 'AUDIO' as const, value: message.audio }
              : message.type === 'document' && message.document
                ? { kind: 'DOCUMENT' as const, value: message.document }
                : null;
        const interaction =
          message.type === 'interactive' &&
          message.interactive?.type === 'button_reply' &&
          message.interactive.button_reply
            ? {
                id: message.interactive.button_reply.id,
                title: message.interactive.button_reply.title,
              }
            : null;
        messages.push({
          externalMessageId: message.id,
          from: message.from,
          contactName: names.get(message.from) ?? null,
          messageType: message.type,
          textBody:
            message.text?.body ?? incomingMedia?.value.caption ?? interaction?.title ?? null,
          interaction,
          media: incomingMedia
            ? {
                externalMediaId: incomingMedia.value.id,
                kind: incomingMedia.kind,
                mimeType: incomingMedia.value.mime_type ?? null,
                filename: incomingMedia.value.filename ?? null,
                caption: incomingMedia.value.caption ?? null,
                sourceSha256: incomingMedia.value.sha256 ?? null,
              }
            : null,
          sentAt,
        });
      }
      batches.set(phoneNumberId, messages);
    }
  }

  return batches;
}

export function parseWhatsAppStatuses(rawBody: Buffer) {
  const parsedJson: unknown = JSON.parse(rawBody.toString('utf8'));
  const payload = webhookSchema.parse(parsedJson);
  const statuses: Array<{
    phoneNumberId: string;
    externalMessageId: string;
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
    occurredAt: Date;
    errorCodes: number[];
  }> = [];

  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'messages' || !change.value.statuses) continue;
      const phoneNumberId = change.value.metadata.phone_number_id;
      for (const item of change.value.statuses) {
        const normalized = item.status.toUpperCase();
        if (!['SENT', 'DELIVERED', 'READ', 'FAILED'].includes(normalized)) continue;
        const timestamp = Number(item.timestamp) * 1000;
        const occurredAt = new Date(timestamp);
        if (!Number.isFinite(timestamp) || Number.isNaN(occurredAt.getTime())) {
          throw new Error('Invalid WhatsApp status timestamp');
        }
        statuses.push({
          phoneNumberId,
          externalMessageId: item.id,
          status: normalized as 'SENT' | 'DELIVERED' | 'READ' | 'FAILED',
          occurredAt,
          errorCodes: (item.errors ?? []).map((error) => error.code),
        });
      }
    }
  }

  return statuses;
}

export function parseWhatsAppEchoes(rawBody: Buffer) {
  const payload = webhookSchema.parse(JSON.parse(rawBody.toString('utf8')));
  const echoes: Array<{
    phoneNumberId: string;
    externalMessageId: string;
    to: string;
    messageType: string;
    textBody: string | null;
    sentAt: Date;
  }> = [];
  const echoSchema = z.object({
    id: z.string().min(1),
    to: z.string().regex(/^\+?\d{5,20}$/),
    timestamp: z.string().regex(/^\d+$/),
    type: z.string().min(1),
    text: z.object({ body: z.string() }).optional(),
  });
  for (const entry of payload.entry)
    for (const change of entry.changes) {
      if (change.field !== 'smb_message_echoes') continue;
      for (const value of z.array(echoSchema).parse(change.value.message_echoes)) {
        const sentAt = new Date(Number(value.timestamp) * 1000);
        if (!Number.isFinite(sentAt.getTime())) throw new Error('invalid_echo_timestamp');
        echoes.push({
          phoneNumberId: change.value.metadata.phone_number_id,
          externalMessageId: value.id,
          to: value.to.replace(/^\+/, ''),
          messageType: value.type,
          textBody: value.text?.body ?? null,
          sentAt,
        });
      }
    }
  return echoes;
}
