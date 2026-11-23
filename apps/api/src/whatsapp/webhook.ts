import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { IncomingWhatsAppContact, IncomingWhatsAppMessage } from '@pulso/database';

const mediaSchema = z.object({
  id: z.string().min(1),
  mime_type: z.string().min(1).optional(),
  sha256: z.string().min(1).optional(),
  caption: z.string().optional(),
  filename: z.string().optional(),
  voice: z.boolean().optional(),
});

const messageSchema = z.object({
  from: z.string().min(1).optional(),
  id: z.string().min(1),
  timestamp: z.string().regex(/^\d+$/),
  type: z.string().min(1),
  text: z.object({ body: z.string() }).optional(),
  image: mediaSchema.optional(),
  audio: mediaSchema.optional(),
  document: mediaSchema.optional(),
  history_context: z.unknown().optional(),
  group_id: z.string().optional(),
  kapso: z.object({ origin: z.string() }).passthrough().optional(),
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

function isHistoryMessage(message: {
  history_context?: unknown;
  kapso?: { origin?: string } | undefined;
}) {
  return message.history_context !== undefined || message.kapso?.origin === 'history_sync';
}

/**
 * Grupos e comunidades ficam fora do atendimento. A Meta marca a mensagem de
 * grupo com `group_id`, e o `from` é quem escreveu: sem este filtro, a IA
 * responderia no privado a um participante do grupo. Um id com `@` (como
 * `...@g.us`) também é grupo, nunca uma pessoa.
 */
export function isGroupConversation(item: { group_id?: unknown; from?: unknown; to?: unknown }) {
  if (item.group_id !== undefined) return true;
  return [item.from, item.to].some((id) => typeof id === 'string' && id.includes('@'));
}

const historyThreadSchema = z
  .object({
    id: z.string().optional(),
    context: z.object({ wa_id: z.string().optional() }).passthrough().optional(),
  })
  .passthrough();

const historyChunkSchema = z
  .object({
    threads: z.array(historyThreadSchema).optional(),
  })
  .passthrough();

/**
 * Contatos do hist�rico da coexist�ncia. A Meta entrega as mensagens antigas
 * no campo `history`; a Kapso, quando marca `origin: history_sync`, tamb�m cai
 * aqui. Corpo de mensagem nunca � lido para persist�ncia.
 */
export function parseWhatsAppHistoryContacts(
  rawBody: Buffer,
): Map<string, IncomingWhatsAppContact[]> {
  const parsedJson: unknown = JSON.parse(rawBody.toString('utf8'));
  const payload = webhookSchema.parse(parsedJson);
  const batches = new Map<string, IncomingWhatsAppContact[]>();

  const add = (phoneNumberId: string, contact: IncomingWhatsAppContact) => {
    if (!contact.from) return;
    const contacts = batches.get(phoneNumberId) ?? [];
    if (!contacts.some((item) => item.from === contact.from)) contacts.push(contact);
    batches.set(phoneNumberId, contacts);
  };

  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      const phoneNumberId = change.value.metadata.phone_number_id;
      if (change.field === 'history') {
        const history = z.array(historyChunkSchema).safeParse(change.value.history);
        if (!history.success) continue;
        for (const chunk of history.data)
          for (const thread of chunk.threads ?? []) {
            const from = thread.context?.wa_id ?? thread.id;
            if (from && !isGroupConversation({ ...thread, from }))
              add(phoneNumberId, { from, contactName: null });
          }
        continue;
      }
      if (change.field !== 'messages') continue;
      for (const message of change.value.messages ?? [])
        if (isHistoryMessage(message) && message.from && !isGroupConversation(message))
          add(phoneNumberId, {
            from: message.from,
            contactName: null,
          });
    }
  }
  return batches;
}

/** N�meros citados no payload, antes de validar a assinatura por n�mero. */
export function extractPhoneNumberIds(rawBody: Buffer): string[] {
  const parsedJson: unknown = JSON.parse(rawBody.toString('utf8'));
  if (typeof parsedJson !== 'object' || parsedJson === null) return [];
  const entries = (parsedJson as { entry?: unknown }).entry;
  if (!Array.isArray(entries)) return [];
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue;
    const changes = (entry as { changes?: unknown }).changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      if (typeof change !== 'object' || change === null) continue;
      const value = (change as { value?: unknown }).value;
      if (typeof value !== 'object' || value === null) continue;
      const metadata = (value as { metadata?: unknown }).metadata;
      if (typeof metadata !== 'object' || metadata === null) continue;
      const id = (metadata as { phone_number_id?: unknown }).phone_number_id;
      if (typeof id === 'string' && id.length > 0) ids.add(id);
    }
  }
  return [...ids];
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
        // Importa��o de hist�rico nunca vira atendimento nem corpo persistido.
        if (isHistoryMessage(message) || !message.from || isGroupConversation(message)) continue;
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

export function parseWhatsAppEchoes(rawBody: Buffer) {
  const parsedJson: unknown = JSON.parse(rawBody.toString('utf8'));
  const payload = webhookSchema.parse(parsedJson);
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

  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      if (change.field !== 'smb_message_echoes') continue;
      // O dono escrevendo num grupo pelo app não pausa conversa nenhuma.
      const individual = Array.isArray(change.value.message_echoes)
        ? change.value.message_echoes.filter(
            (echo: unknown) =>
              !(typeof echo === 'object' && echo !== null && isGroupConversation(echo)),
          )
        : change.value.message_echoes;
      const messageEchoes = z.array(echoSchema).safeParse(individual);
      if (!messageEchoes.success) throw new Error('Invalid WhatsApp message echo');
      for (const echo of messageEchoes.data) {
        const sentAt = new Date(Number(echo.timestamp) * 1000);
        if (Number.isNaN(sentAt.getTime())) throw new Error('Invalid WhatsApp echo timestamp');
        echoes.push({
          phoneNumberId: change.value.metadata.phone_number_id,
          externalMessageId: echo.id,
          to: echo.to.replace(/^\+/, ''),
          messageType: echo.type,
          textBody: echo.text?.body ?? null,
          sentAt,
        });
      }
    }
  }

  return echoes;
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
