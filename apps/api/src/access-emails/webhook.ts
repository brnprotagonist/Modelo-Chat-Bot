import type { FastifyInstance } from 'fastify';
import type { createDatabase } from '@pulso/database';
import type { AccessEmailMessage, AccessEmailSender } from './sender.js';
import {
  WebhookJwksUnavailableError,
  WebhookPayloadError,
  WebhookVerificationError,
  type NeonAuthWebhookEvent,
  type NeonAuthWebhookVerifier,
} from './signature.js';

type AccessEmailDatabase = Pick<ReturnType<typeof createDatabase>, 'deliverAccessEmailOnce'>;

export type AccessEmailWebhookOptions = {
  database: AccessEmailDatabase;
  verify: NeonAuthWebhookVerifier;
  sender: AccessEmailSender | null;
};

function accessEmailForEvent(event: NeonAuthWebhookEvent): AccessEmailMessage | null {
  if (event.event_type !== 'send.otp' || !event.event_data) return null;
  const { otp_code: code, otp_type: otpType } = event.event_data;
  if (otpType === 'email-verification' || otpType === 'sign-in') {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw new WebhookPayloadError('invalid_otp');
    }
    return { kind: 'verification-code', to: event.user.email, code };
  }
  if (otpType === 'forget-password') {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      throw new WebhookPayloadError('invalid_otp');
    }
    return { kind: 'password-reset-code', to: event.user.email, code };
  }
  return null;
}

export async function registerAccessEmailWebhookRoutes(
  app: FastifyInstance,
  options: AccessEmailWebhookOptions,
) {
  await app.register(async (routes) => {
    routes.removeAllContentTypeParsers();
    routes.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) =>
      done(null, body),
    );

    routes.post('/webhooks/neon-auth', async (request, reply) => {
      const rawBody = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      let event: NeonAuthWebhookEvent;
      try {
        event = await options.verify(rawBody, request.headers);
      } catch (error) {
        if (error instanceof WebhookVerificationError) {
          request.log.warn({ reason: error.reason }, 'neon auth webhook rejected');
          return reply.code(401).send({ error: 'invalid_signature' });
        }
        if (error instanceof WebhookJwksUnavailableError) {
          request.log.error({ reason: error.message }, 'neon auth jwks unavailable');
          return reply.code(503).send({ error: 'signature_verification_unavailable' });
        }
        if (error instanceof WebhookPayloadError) {
          request.log.warn({ reason: error.message }, 'neon auth webhook payload rejected');
          return reply.code(400).send({ error: 'invalid_payload' });
        }
        throw error;
      }

      let message: AccessEmailMessage | null;
      try {
        message = accessEmailForEvent(event);
      } catch (error) {
        if (error instanceof WebhookPayloadError) {
          request.log.warn({ reason: error.message }, 'neon auth webhook payload rejected');
          return reply.code(400).send({ error: 'invalid_payload' });
        }
        throw error;
      }
      if (!message) return reply.code(200).send({ received: true });
      if (!options.sender) return reply.code(503).send({ error: 'email_not_configured' });

      const sender = options.sender;
      try {
        const delivered = await options.database.deliverAccessEmailOnce(
          event.event_id,
          event.event_type,
          () => sender.send(message),
        );
        request.log.info(
          {
            eventId: event.event_id,
            eventType: event.event_type,
            emailKind: message.kind,
            delivered,
          },
          'neon auth access email',
        );
      } catch {
        request.log.error(
          { eventId: event.event_id, eventType: event.event_type, emailKind: message.kind },
          'neon auth access email failed',
        );
        return reply.code(502).send({ error: 'email_delivery_failed' });
      }
      return reply.code(200).send({ received: true });
    });
  });
}
