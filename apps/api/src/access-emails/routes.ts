import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { NeonAuthWebhookVerifier } from './neon-webhook.js';
import type { AccessEmailService } from './service.js';

const envelopeSchema = z.object({
  event_id: z.string().trim().min(1).max(200),
  event_type: z.string().trim().min(1).max(100),
  user: z.object({ email: z.string().trim().toLowerCase().email().max(320) }),
  event_data: z.unknown().optional(),
});

const otpSchema = z.object({
  otp_code: z.string().regex(/^\d{6}$/),
  otp_type: z.enum(['sign-in', 'email-verification', 'forget-password']),
  delivery_preference: z.enum(['email', 'sms']).optional(),
});

function createProcessedEvents(now: () => number = Date.now) {
  const seen = new Map<string, number>();
  const ttlMs = 24 * 60 * 60 * 1000;
  return {
    claim(eventId: string) {
      const at = now();
      for (const [id, claimedAt] of seen) {
        if (at - claimedAt > ttlMs) seen.delete(id);
      }
      if (seen.has(eventId)) return false;
      seen.set(eventId, at);
      return true;
    },
    release(eventId: string) {
      seen.delete(eventId);
    },
  };
}

/**
 * Os modelos de e-mail do Neon Auth chegam por este webhook; o Resend entrega.
 * A idempotência usa o id do evento em memória (24 h) e também como
 * `Idempotency-Key` no Resend, que deduplica mesmo se a API reiniciar entre as
 * tentativas de 15 s do Neon.
 */
export async function registerAccessEmailWebhook(
  app: FastifyInstance,
  options: { service: AccessEmailService; verifier: NeonAuthWebhookVerifier },
) {
  const events = createProcessedEvents();

  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );

    scope.post('/webhooks/neon-auth', async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.from('');
      const verification = await options.verifier.verify({
        rawBody,
        headers: request.headers,
      });
      if (verification.status === 'unavailable') {
        return reply.code(503).send({ error: 'webhook_verification_unavailable' });
      }
      if (verification.status === 'invalid') {
        return reply.code(401).send({ error: 'invalid_signature' });
      }

      const envelope = envelopeSchema.safeParse(verification.payload);
      if (!envelope.success) return reply.code(400).send({ error: 'invalid_neon_auth_webhook' });
      const event = envelope.data;

      if (event.event_type !== 'send.otp') {
        // Só `send.otp` está assinado no Neon; links e outros eventos não são enviados.
        request.log.info(
          { neonAuthEventId: event.event_id, neonAuthEventType: event.event_type },
          'neon auth webhook ignored',
        );
        return reply.code(200).send({ status: 'ignored' });
      }

      const otp = otpSchema.safeParse(event.event_data);
      if (!otp.success) return reply.code(400).send({ error: 'invalid_neon_auth_webhook' });
      if (otp.data.delivery_preference === 'sms') {
        // SMS pertence ao plugin de telefone do Neon; este módulo só entrega e-mail.
        request.log.info(
          { neonAuthEventId: event.event_id, neonAuthEventType: event.event_type },
          'neon auth webhook ignored',
        );
        return reply.code(200).send({ status: 'ignored' });
      }
      const emailKind =
        otp.data.otp_type === 'forget-password' ? 'password-reset-code' : 'verification-code';

      if (!events.claim(event.event_id)) {
        request.log.info(
          { neonAuthEventId: event.event_id, accessEmailKind: emailKind },
          'neon auth webhook duplicate',
        );
        return reply.code(200).send({ status: 'duplicate' });
      }

      try {
        await options.service.sendAccessEmail({
          kind: emailKind,
          to: event.user.email,
          code: otp.data.otp_code,
          idempotencyKey: event.event_id,
        });
      } catch {
        events.release(event.event_id);
        request.log.warn(
          { neonAuthEventId: event.event_id, accessEmailKind: emailKind },
          'access email delivery failed',
        );
        return reply.code(503).send({ error: 'email_delivery_failed' });
      }

      request.log.info(
        { neonAuthEventId: event.event_id, accessEmailKind: emailKind },
        'access email sent',
      );
      return reply.code(200).send({ status: 'sent' });
    });
  });
}
