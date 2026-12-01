import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { createDatabase } from '@pulso/database';
import type { WhatsAppTextSender } from './sales/contracts.js';
import { sendPaymentNotIdentified } from './whatsapp/outbound.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const notIdentifiedSchema = z
  .object({
    reason: z.string().trim().min(1).max(2_000),
    message: z.string().trim().min(1).max(2_000),
  })
  .strict();

/**
 * Card "Comprovante enviado" do CRM. O GET esconde os comprovantes de quem não
 * tem `APROVAR_PAGAMENTOS`; o POST abaixo é o único caminho de recusa e o
 * Confirmar pagamento continua em `/api/payment-verifications/:id/decision`.
 */
export function registerPaymentCardRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  sender: WhatsAppTextSender | undefined,
  enabled: boolean,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });
  const feature = () => (enabled ? null : { status: 404, body: { error: 'crm_disabled' } });

  app.get(
    '/api/crm/payment-cards',
    tenantRoute({
      feature,
      handle: ({ actor }) =>
        database.listPaymentCards(actor.authSubject, actor.tenant.id, actor.scope),
    }),
  );
  app.post(
    '/api/payment-verifications/:verificationId/not-identified',
    tenantRoute({
      feature,
      params: z.object({ verificationId: z.string().uuid() }).strict(),
      body: notIdentifiedSchema,
      invalid: 'invalid_payment_not_identified',
      handle: async ({ request, actor, params, body }) => {
        if (!sender) throw new TenantRouteError(503, { error: 'whatsapp_sender_unavailable' });
        // O texto do botão é do backend. Comprovante de reserva usa o texto
        // fixo com valor e chave do tenant; orçamento sem reserva mantém o
        // texto revisado pelo dono no painel (#462).
        const text = await database.getPaymentNotIdentifiedText(
          actor.authSubject,
          actor.tenant.id,
          params.verificationId,
          body.message,
          actor.scope,
        );
        if (text.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (text.status === 'not_found')
          throw new TenantRouteError(404, { error: 'payment_verification_not_found' });
        const result = await sendPaymentNotIdentified({
          database,
          sender,
          authSubject: actor.authSubject,
          tenantId: actor.tenant.id,
          verificationId: params.verificationId,
          reason: body.reason,
          message: text.message,
          correlationId: request.id,
          scope: actor.scope,
        });
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'payment_verification_not_found' });
        if (result.status === 'busy')
          throw new TenantRouteError(409, { error: 'conversation_busy' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'payment_already_decided' });
        if (result.status === 'failed')
          throw new TenantRouteError(502, {
            error:
              result.failure === 'permanent'
                ? 'payment_message_rejected'
                : 'payment_message_failed',
          });
        if (result.status === 'uncertain')
          throw new TenantRouteError(502, { error: 'payment_message_uncertain' });
        if (result.status !== 'sent')
          throw new TenantRouteError(409, { error: 'payment_already_decided' });
        return {
          id: params.verificationId,
          status: 'NOT_FOUND',
          idempotent: result.idempotent,
          messageId: result.messageId,
        };
      },
    }),
  );
}
