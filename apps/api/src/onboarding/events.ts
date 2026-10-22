import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { CoexistenceProtocolEvent } from '@pulso/database';

const envelope = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      id: z.string().optional(),
      changes: z.array(z.object({ field: z.string(), value: z.record(z.string(), z.unknown()) })),
    }),
  ),
});
const metadata = z.object({ phone_number_id: z.string().min(1) });

export function operationalWebhookBody(rawBody: Buffer): Buffer {
  const payload = envelope.parse(JSON.parse(rawBody.toString('utf8')));
  return Buffer.from(
    JSON.stringify({
      ...payload,
      entry: payload.entry.map((entry) => ({
        ...entry,
        changes: entry.changes.filter((change) =>
          ['messages', 'smb_message_echoes'].includes(change.field),
        ),
      })),
    }),
  );
}

export function parseCoexistenceEvents(rawBody: Buffer): CoexistenceProtocolEvent[] {
  const payload = envelope.parse(JSON.parse(rawBody.toString('utf8')));
  const events: CoexistenceProtocolEvent[] = [];
  const hash = createHash('sha256').update(rawBody).digest('hex');
  const digest = (kind: string, index: number) =>
    createHash('sha256').update(`${hash}:${kind}:${index}`).digest('hex');
  for (const entry of payload.entry)
    for (const change of entry.changes) {
      if (!['history', 'smb_app_state_sync', 'account_update'].includes(change.field)) continue;
      const wabaId = z.string().regex(/^\d+$/).parse(entry.id);
      if (change.field === 'history') {
        const phoneNumberId = metadata.parse(change.value.metadata).phone_number_id;
        const chunks = z
          .array(
            z.object({
              metadata: z
                .object({
                  phase: z.number().int().min(0).max(2),
                  chunk_order: z.number().int().min(0),
                  progress: z.number().int().min(0).max(100),
                })
                .optional(),
              errors: z.array(z.object({ code: z.number().int() })).optional(),
            }),
          )
          .parse(change.value.history);
        for (const chunk of chunks)
          events.push({
            kind: 'HISTORY',
            wabaId,
            phoneNumberId,
            digest: digest('HISTORY', events.length),
            phase: chunk.metadata?.phase ?? null,
            chunkOrder: chunk.metadata?.chunk_order ?? null,
            progress: chunk.metadata?.progress ?? null,
            errorCode: chunk.errors?.[0]?.code ?? null,
          });
      } else if (change.field === 'smb_app_state_sync') {
        const phoneNumberId = metadata.parse(change.value.metadata).phone_number_id;
        const contacts = z.array(z.unknown()).parse(change.value.state_sync);
        events.push({
          kind: 'CONTACTS',
          wabaId,
          phoneNumberId,
          digest: digest('CONTACTS', events.length),
          count: contacts.length,
        });
      } else if (change.value.event === 'PARTNER_REMOVED') {
        const phone = z.string().min(1).parse(change.value.phone_number).replace(/\D/g, '');
        if (!/^\d{5,20}$/.test(phone)) throw new Error('invalid_disconnected_number');
        events.push({
          kind: 'DISCONNECTED',
          wabaId,
          displayPhoneNumber: phone,
          digest: digest('DISCONNECTED', events.length),
        });
      }
    }
  return events;
}
