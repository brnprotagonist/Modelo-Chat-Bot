import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/** Hash estável para eventos sem `X-Idempotency-Key`. */
export function fallbackEventKey(rawBody: Buffer): string {
  return `sha256:${createHash('sha256').update(rawBody).digest('hex')}`;
}

/** Formato documentado: HMAC-SHA256 hexadecimal do corpo bruto. */
export function validKapsoSignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (typeof signature !== 'string' || signature.length === 0) return false;
  const received = signature.startsWith('sha256=') ? signature.slice(7) : signature;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(received, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

const envelope = z
  .object({
    id: z.string().min(1).max(200).optional(),
    event: z.string().min(1).max(120).optional(),
    occurred_at: z.string().optional(),
    phone_number_id: z.string().min(1).max(64).optional(),
    project: z.object({ id: z.string().min(1).max(120) }).optional(),
    project_id: z.string().min(1).max(120).optional(),
    customer: z
      .object({ id: z.string().min(1).max(120) })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type KapsoProjectEvent = {
  event: string;
  eventKey: string;
  projectId: string;
  phoneNumberId: string | null;
  customerId: string | null;
  occurredAt: Date | null;
};

/**
 * Lê o envelope do webhook de projeto. A assinatura só é validada depois,
 * depois de a conta dona do `project.id` ser encontrada.
 */
export function parseKapsoProjectEvent(
  rawBody: Buffer,
  headers: { event: string | undefined; idempotencyKey: string | undefined },
): KapsoProjectEvent {
  const parsed = envelope.parse(JSON.parse(rawBody.toString('utf8')));
  const projectId = parsed.project?.id ?? parsed.project_id;
  if (!projectId) throw new Error('missing_kapso_project');
  const event = headers.event ?? parsed.event;
  if (!event) throw new Error('missing_kapso_event');
  const occurredAt = parsed.occurred_at ? new Date(parsed.occurred_at) : null;
  return {
    event,
    eventKey: headers.idempotencyKey ?? parsed.id ?? fallbackEventKey(rawBody),
    projectId,
    phoneNumberId: parsed.phone_number_id ?? null,
    customerId: parsed.customer?.id ?? null,
    occurredAt:
      occurredAt && !Number.isNaN(occurredAt.getTime()) ? occurredAt : null,
  };
}
