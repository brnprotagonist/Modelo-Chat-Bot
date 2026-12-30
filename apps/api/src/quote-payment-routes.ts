import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ConfirmReservationForPaymentResult, createDatabase } from '@pulso/database';
import type { ConfirmReservationAfterPaymentResult } from './integrations/calendar-reservations.js';
import { reservationSlotLabel } from './integrations/calendar-reservations.js';
import {
  sendPaymentConfirmedNotice,
  type PaymentConfirmedNotice,
} from './payment-confirmed-notice.js';
import type { WhatsAppTextSender } from './sales/contracts.js';
import { CLOSE_SALE_QUESTION } from './sales/sale-next-step.js';
import { resendApprovedQuote, sendApprovedQuote } from './whatsapp/outbound.js';
import { createTenantRoute, TenantRouteError, type TenantActor } from './tenant-route.js';

const quoteApprovalSchema = z
  .object({
    valueType: z.enum(['ESTIMATE', 'FINAL']),
    amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    conditions: z.string().trim().min(1).max(2_000).nullable().optional(),
    /** Observação opcional do dono no pop-up de orçamento (#463). */
    note: z.string().trim().min(1).max(2_000).nullable().optional(),
  })
  .strict();
const quoteSendResolutionSchema = z
  .object({
    outcome: z.enum(['arrived', 'resend']),
  })
  .strict();
const paymentDecisionSchema = z
  .object({
    result: z.enum(['CONFIRMED', 'AMOUNT_MISMATCH', 'NOT_FOUND']),
    amountCents: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
    note: z.string().trim().min(1).max(2_000).nullable().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.result === 'CONFIRMED' && !value.amountCents) {
      context.addIssue({
        code: 'custom',
        path: ['amountCents'],
        message: 'confirmed payment requires amountCents',
      });
    }
  });

const MAX_NAMED_ITEM_CHARS = 60;
/** Palavras de uma fala do cliente: "quanto fica a escovação" não é o nome de um item. */
const CUSTOMER_SPEECH_PATTERN =
  /(?<!\p{L})(?:quanto|qual|quais|quero|queria|gostaria|preciso|tem|voc[êe]s?|oi|ol[áa]|me|pra mim)(?!\p{L})|[?!\n]/iu;

/**
 * O item do pedido, quando dá para dizê-lo numa frase. Sem ele, o cliente que falou
 * de dois assuntos não sabe de qual é o valor (Brian, 29/12/2026).
 */
function namedQuoteItem(summary: string | null | undefined): string | null {
  const item = summary
    ?.split('·', 1)[0]
    ?.trim()
    .replace(/[.,;:]+$/, '');
  if (!item || item.length > MAX_NAMED_ITEM_CHARS || CUSTOMER_SPEECH_PATTERN.test(item)) {
    return null;
  }
  return item.replace(/^\p{Lu}(?=\p{Ll})/u, (letter) => letter.toLowerCase());
}

export function renderQuoteProposal(input: {
  valueType: 'ESTIMATE' | 'FINAL';
  amountCents: number;
  conditions: string | null;
  requestSummary?: string | null;
}): string {
  const value = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(input.amountCents / 100);
  const item = namedQuoteItem(input.requestSummary);
  const verb = input.valueType === 'ESTIMATE' ? 'fica estimado em' : 'fica em';
  const parts = [
    item
      ? `Já tenho o valor: ${item} ${verb} ${value}.`
      : `Já tenho o valor pra você: ${verb} ${value}.`,
  ];
  if (input.conditions) parts.push(input.conditions);
  if (input.valueType === 'ESTIMATE') {
    parts.push('A estimativa ainda depende da visita e das medidas finais.');
  }
  // A validade de 7 dias é regra interna: o backend a aplica e o cliente não a lê. A
  // mensagem do valor termina no convite para comprar (Brian, 29/12/2026).
  parts.push(input.valueType === 'ESTIMATE' ? 'Quer seguir com a visita?' : CLOSE_SALE_QUESTION);
  return parts.join(' ');
}

/** O aviso da reserva, no mesmo vocabulário do aviso de pagamento. */
function reservationNotice(
  confirmation: ConfirmReservationAfterPaymentResult,
): PaymentConfirmedNotice | null {
  if (confirmation.warning) return null;
  if (confirmation.customerNotice === 'skipped') return 'window_closed';
  return confirmation.customerNotice === 'none' ? null : confirmation.customerNotice;
}

export function registerQuotePaymentRoutes(
  app: FastifyInstance,
  database: ReturnType<typeof createDatabase>,
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>,
  sender: WhatsAppTextSender | undefined,
  reservationConfirmation?: {
    confirmReservationAfterPayment(input: {
      tenantId: string;
      conversationId: string;
      sender?: WhatsAppTextSender | null;
      reservation?: ConfirmReservationForPaymentResult | null;
    }): Promise<ConfirmReservationAfterPaymentResult>;
  } | null,
) {
  const tenantRoute = createTenantRoute({ resolveActor: resolve });

  app.get(
    '/api/quote-requests/:requestId',
    tenantRoute({
      handle: async ({ actor, params }) => {
        const requestId = (params as { requestId: string }).requestId;
        const result = await database.getQuoteRequest(
          actor.user.id,
          actor.tenant.id,
          requestId,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'quote_not_found' });
        return result.quote;
      },
    }),
  );
  app.post(
    '/api/quote-requests/:requestId/approve',
    tenantRoute({
      body: quoteApprovalSchema,
      invalid: 'invalid_quote_approval',
      handle: async ({ request, reply, actor, params, body }) => {
        if (!sender) throw new TenantRouteError(503, { error: 'whatsapp_sender_unavailable' });
        const requestId = (params as { requestId: string }).requestId;
        // `note` é a observação do pop-up; vale como condição do orçamento
        // quando `conditions` não vier explicitamente.
        const approval = {
          valueType: body.valueType,
          amountCents: body.amountCents,
          conditions: body.conditions ?? body.note ?? null,
        };
        const result = await sendApprovedQuote({
          database,
          sender,
          authSubject: actor.user.id,
          tenantId: actor.tenant.id,
          requestId,
          approval,
          correlationId: request.id,
          bodyFor: renderQuoteProposal,
          scope: actor.scope,
        });
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'quote_not_found' });
        if (result.status === 'stale')
          throw new TenantRouteError(409, { error: 'quote_revalidation_required' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'quote_not_pending' });
        if (result.status === 'sent')
          return reply.code(201).send({
            id: requestId,
            version: result.version,
            status: 'SENT',
            messageId: result.messageId,
          });
        throw new TenantRouteError(502, { error: 'quote_send_uncertain' });
      },
    }),
  );
  app.post(
    '/api/quote-requests/:requestId/send-resolution',
    tenantRoute({
      body: quoteSendResolutionSchema,
      invalid: 'invalid_quote_send_resolution',
      handle: async ({ request, reply, actor, params, body }) => {
        const requestId = (params as { requestId: string }).requestId;
        if (body.outcome === 'arrived') {
          const result = await database.resolveQuoteSendArrived(
            actor.user.id,
            actor.tenant.id,
            requestId,
            request.id,
            actor.scope,
          );
          if (result.status === 'forbidden')
            throw new TenantRouteError(403, { error: 'missing_permission' });
          if (result.status === 'not_found')
            throw new TenantRouteError(404, { error: 'quote_not_found' });
          if (result.status === 'conflict')
            throw new TenantRouteError(409, { error: 'quote_send_not_uncertain' });
          return reply.code(200).send({ sendState: 'SENT' });
        }
        if (!sender) throw new TenantRouteError(503, { error: 'whatsapp_sender_unavailable' });
        const result = await resendApprovedQuote({
          database,
          sender,
          authSubject: actor.user.id,
          tenantId: actor.tenant.id,
          requestId,
          correlationId: request.id,
          bodyFor: renderQuoteProposal,
          scope: actor.scope,
        });
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'quote_not_found' });
        if (result.status === 'conflict' || result.status === 'stale')
          throw new TenantRouteError(409, { error: 'quote_send_not_uncertain' });
        if (result.status === 'sent') return reply.code(200).send({ sendState: 'SENT' });
        throw new TenantRouteError(502, { error: 'quote_send_uncertain' });
      },
    }),
  );
  app.get(
    '/api/payment-verifications/:verificationId',
    tenantRoute({
      handle: async ({ actor, params }) => {
        const verificationId = (params as { verificationId: string }).verificationId;
        const result = await database.getPaymentVerification(
          actor.user.id,
          actor.tenant.id,
          verificationId,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'payment_verification_not_found' });
        return result.verification;
      },
    }),
  );
  app.post(
    '/api/payment-verifications/:verificationId/decision',
    tenantRoute({
      body: paymentDecisionSchema,
      invalid: 'invalid_payment_decision',
      handle: async ({ request, actor, params, body }) => {
        const verificationId = (params as { verificationId: string }).verificationId;
        const result = await database.decidePaymentVerification(
          actor.user.id,
          actor.tenant.id,
          verificationId,
          {
            result: body.result,
            amountCents: body.amountCents ?? null,
            note: body.note ?? null,
          },
          request.id,
          actor.scope,
        );
        if (result.status === 'forbidden')
          throw new TenantRouteError(403, { error: 'missing_permission' });
        if (result.status === 'not_found')
          throw new TenantRouteError(404, { error: 'payment_verification_not_found' });
        if (result.status === 'invalid')
          throw new TenantRouteError(400, { error: 'invalid_payment_decision' });
        if (result.status === 'busy')
          throw new TenantRouteError(409, { error: 'conversation_busy' });
        if (result.status === 'conflict')
          throw new TenantRouteError(409, { error: 'payment_already_decided' });
        let warning: ConfirmReservationAfterPaymentResult | null = null;
        let customerNotice: PaymentConfirmedNotice | null = null;
        if (result.result === 'CONFIRMED') {
          // O pagamento já está confirmado: uma falha daqui em diante só muda o
          // aviso ao cliente. A agenda ainda tem o retry da varredura.
          try {
            const found = await database.getPaymentVerification(
              actor.user.id,
              actor.tenant.id,
              verificationId,
              actor.scope,
            );
            if (found.status === 'ok') {
              const { conversationId, confirmedAmountCents } = found.verification;
              warning = reservationConfirmation
                ? await reservationConfirmation.confirmReservationAfterPayment({
                    tenantId: actor.tenant.id,
                    conversationId,
                    sender: sender ?? null,
                    reservation: 'reservation' in result ? result.reservation : null,
                  })
                : null;
              // A reserva confirmada já avisa o cliente com o horário.
              customerNotice = warning?.reservation
                ? reservationNotice(warning)
                : await sendPaymentConfirmedNotice({
                    database,
                    sender,
                    tenantId: actor.tenant.id,
                    verificationId,
                    conversationId,
                    amountCents: confirmedAmountCents,
                  });
            }
          } catch (error) {
            customerNotice = 'failed';
            request.log.warn({ err: error, verificationId }, 'payment confirmation notice failed');
          }
        }
        return {
          id: verificationId,
          status: result.result,
          idempotent: result.idempotent,
          ...(customerNotice ? { customerNotice } : {}),
          ...(warning?.warning
            ? {
                reservationWarning: warning.warning,
                reservationLabel: warning.reservation
                  ? reservationSlotLabel(warning.reservation.startsAt)
                  : null,
              }
            : {}),
        };
      },
    }),
  );
}
